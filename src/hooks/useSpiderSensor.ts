// hooks/useSpiderSensor.ts
// Persistent "Spider Senses" sensor mode — a 3-state toggle:
//   off     → no ambient visuals, neutral chat shell
//   arming  → one-shot startup pulse + sound, transitions to active after ~1200ms
//   active  → persistent ambient amber glow on chat shell
//
// While active, scan/task events call triggerPulse() to briefly intensify the
// visuals (extra ripple burst). Mode is independent of the transient
// useSpiderFx system — they layer cleanly.

import { useState, useCallback, useEffect, useRef } from 'react';

export type SensorMode = 'off' | 'arming' | 'active';

const ARMING_DURATION_MS = 1200;
const PULSE_DURATION_MS  = 700;

interface SensorOptions {
  /** Audio cue to play when entering sensor mode. */
  onEnableSound?:  () => void;
  /** Audio cue to play on pulse (scan/task during active mode). */
  onPulseSound?:   () => void;
}

export function useSpiderSensor(opts: SensorOptions = {}) {
  const [mode,  setMode]  = useState<SensorMode>('off');
  const [pulse, setPulse] = useState(false);

  const armTimerRef    = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pulseTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearArmTimer = () => {
    if (armTimerRef.current) { clearTimeout(armTimerRef.current); armTimerRef.current = null; }
  };
  const clearPulseTimer = () => {
    if (pulseTimerRef.current) { clearTimeout(pulseTimerRef.current); pulseTimerRef.current = null; }
  };

  /** Enter sensor mode: arming → active. */
  const enable = useCallback(() => {
    if (mode !== 'off') return;
    clearArmTimer();
    setMode('arming');
    opts.onEnableSound?.();
    armTimerRef.current = setTimeout(() => {
      setMode('active');
      armTimerRef.current = null;
    }, ARMING_DURATION_MS);
  }, [mode, opts]);

  /** Exit sensor mode immediately. */
  const disable = useCallback(() => {
    clearArmTimer();
    clearPulseTimer();
    setPulse(false);
    setMode('off');
  }, []);

  /** Toggle on/off. Clicks while arming are ignored. */
  const toggle = useCallback(() => {
    if (mode === 'off')    enable();
    if (mode === 'active') disable();
    // 'arming' → no-op (debounce double-clicks during startup)
  }, [mode, enable, disable]);

  /** Briefly intensify the visuals during active mode (no-op when off/arming). */
  const triggerPulse = useCallback(() => {
    if (mode !== 'active') return;
    clearPulseTimer();
    setPulse(true);
    opts.onPulseSound?.();
    pulseTimerRef.current = setTimeout(() => {
      setPulse(false);
      pulseTimerRef.current = null;
    }, PULSE_DURATION_MS);
  }, [mode, opts]);

  // Cleanup timers on unmount
  useEffect(() => () => { clearArmTimer(); clearPulseTimer(); }, []);

  return { mode, pulse, enable, disable, toggle, triggerPulse };
}
