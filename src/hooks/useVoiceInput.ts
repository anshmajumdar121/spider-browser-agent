// src/hooks/useVoiceInput.ts
// Shared Web Speech API hook — used in both ChatInput and AgentTab.
// Toggles continuous=false recognition; fires onTranscript when speech ends.

import { useState, useRef, useCallback } from 'react';

interface SpeechRecognitionLike {
  continuous:     boolean;
  interimResults: boolean;
  lang:           string;
  onresult: ((event: {
    results: { [i: number]: { [i: number]: { transcript: string } } };
  }) => void) | null;
  onerror: (() => void) | null;
  onend:   (() => void) | null;
  start(): void;
  stop():  void;
}

export function useVoiceInput(onTranscript: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const toggle = useCallback(() => {
    const w = window as unknown as Record<string, unknown>;
    const Ctor = (w['SpeechRecognition'] ?? w['webkitSpeechRecognition']) as
      | (new () => SpeechRecognitionLike)
      | undefined;

    if (!Ctor) {
      // Silently do nothing — button stays hidden when not supported
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }

    const rec = new Ctor();
    rec.continuous     = false;
    rec.interimResults = false;
    rec.lang           = 'en-US';

    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? '';
      if (transcript) onTranscript(transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend   = () => setListening(false);

    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }, [listening, onTranscript]);

  /** True if the browser supports Web Speech API */
  const supported = typeof window !== 'undefined' &&
    !!(
      (window as unknown as Record<string, unknown>)['SpeechRecognition'] ??
      (window as unknown as Record<string, unknown>)['webkitSpeechRecognition']
    );

  return { listening, toggle, supported };
}
