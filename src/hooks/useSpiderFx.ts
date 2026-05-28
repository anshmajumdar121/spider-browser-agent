// hooks/useSpiderFx.ts
// CH-16: Spider Sense FX system — unified state + audio for scan/lock/handoff/error.
//
// fxState drives all visual FX in ChatInput (pulse rings, radar sweep, signal flash).
// Audio cues respect the soundEnabled flag passed in.
// reducedMotion is read once from matchMedia and exposed to consumers.

import { useState, useCallback, useEffect, useRef } from 'react';

export type SpiderFxState = 'idle' | 'scanning' | 'locked' | 'handoff' | 'error' | 'senses';

// ── Audio cues ────────────────────────────────────────────────────────────────

function makeAudio() {
  function play(
    freq1: number, freq2: number,
    duration: number, gain = 0.06,
  ) {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const g   = ctx.createGain();
      osc.connect(g);
      g.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq1, ctx.currentTime);
      if (freq2 !== freq1) {
        osc.frequency.exponentialRampToValueAtTime(freq2, ctx.currentTime + duration * 0.65);
      }
      g.gain.setValueAtTime(gain, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
      osc.start();
      osc.stop(ctx.currentTime + duration + 0.02);
    } catch { /* AudioContext unavailable */ }
  }

  // Sensor enable: 3 ascending tones in quick succession (danger-sense cue)
  function sensorEnable() {
    try {
      const ctx = new AudioContext();
      const tones = [600, 840, 1080];
      tones.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g   = ctx.createGain();
        osc.connect(g); g.connect(ctx.destination);
        osc.type = 'sine';
        const start = ctx.currentTime + i * 0.08;
        osc.frequency.setValueAtTime(freq, start);
        g.gain.setValueAtTime(0.045, start);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.12);
        osc.start(start);
        osc.stop(start + 0.13);
      });
    } catch { /* AudioContext unavailable */ }
  }

  return {
    scanStart:     () => play(520,  560, 0.07, 0.04),  // radar ping
    scanSuccess:   () => play(660,  990, 0.20, 0.07),  // upward chirp
    actionSuccess: () => play(880, 1046, 0.14, 0.05),  // confirmation tap
    scanError:     () => play(320,  270, 0.18, 0.04),  // downward tone
    sendTap:       () => play(720,  720, 0.05, 0.035), // very short tap on send
    senses:        () => play(420,  840, 0.25, 0.045), // airy ascending pulse
    sensorEnable,                                       // 3-tone enable cue
    sensorPulse:   () => play(740, 1040, 0.10, 0.04),  // mid pulse during active
  };
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useSpiderFx(soundEnabled: boolean) {
  const [fxState, setFxState] = useState<SpiderFxState>('idle');

  // CH-16.5: detect reduced-motion preference once
  const reducedMotion = useRef(
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  ).current;

  // Stable audio reference
  const audio = useRef(makeAudio()).current;

  // Sound-gated play
  const sfx = useCallback((fn: () => void) => {
    if (soundEnabled) fn();
  }, [soundEnabled]);

  // Auto-reset transient states after animation completes
  useEffect(() => {
    if (fxState === 'locked' || fxState === 'handoff' || fxState === 'error') {
      const t = setTimeout(() => setFxState('idle'), 1600);
      return () => clearTimeout(t);
    }
    if (fxState === 'senses') {
      const t = setTimeout(() => setFxState('idle'), 1400);
      return () => clearTimeout(t);
    }
  }, [fxState]);

  /** Call immediately when user clicks Scan. */
  const startScan = useCallback(() => {
    setFxState('scanning');
    sfx(audio.scanStart);
  }, [sfx, audio]);

  /** Call when page snapshot arrives successfully. */
  const lockSignal = useCallback(() => {
    setFxState('locked');
    sfx(audio.scanSuccess);
  }, [sfx, audio]);

  /** Call when a chat action button triggers a tab handoff. */
  const signalHandoff = useCallback(() => {
    setFxState('handoff');
    sfx(audio.actionSuccess);
  }, [sfx, audio]);

  /** Call when scan fails. */
  const signalError = useCallback(() => {
    setFxState('error');
    sfx(audio.scanError);
  }, [sfx, audio]);

  const resetFx = useCallback(() => setFxState('idle'), []);

  /** Trigger the "Spider Senses" button: sound + brief ripple state. */
  const triggerSenses = useCallback(() => {
    setFxState('senses');
    sfx(audio.senses);
  }, [sfx, audio]);

  /** Play a soft tap on send (no state change). */
  const playSendTap = useCallback(() => {
    sfx(audio.sendTap);
  }, [sfx, audio]);

  /** Play the 3-tone sensor enable cue (used by useSpiderSensor). */
  const playSensorEnable = useCallback(() => {
    sfx(audio.sensorEnable);
  }, [sfx, audio]);

  /** Play a mid pulse cue (used when scan/task fires during active sensor). */
  const playSensorPulse = useCallback(() => {
    sfx(audio.sensorPulse);
  }, [sfx, audio]);

  return {
    fxState,
    reducedMotion,
    startScan,
    lockSignal,
    signalHandoff,
    signalError,
    triggerSenses,
    playSendTap,
    playSensorEnable,
    playSensorPulse,
    resetFx,
  };
}
