import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import { startWavRecording, type WavRecorderHandle } from '../utils/voiceRecorder';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export type VoiceMode = 'live' | 'smart';

interface VoiceInputButtonProps {
  localOnly: boolean;
  compact?: boolean;
  showModeToggle?: boolean;
  onFinalText: (text: string) => void;
  onInterimText?: (text: string) => void;
  onHint?: (message: string | null) => void;
}

const MAX_WAV_BYTES = 4 * 1024 * 1024;

export function VoiceInputButton({
  localOnly,
  compact = false,
  showModeToggle = true,
  onFinalText,
  onInterimText,
  onHint,
}: VoiceInputButtonProps) {
  const hasWebSpeech = Boolean(getSpeechRecognitionCtor());
  const [voiceMode, setVoiceMode] = useState<VoiceMode>(hasWebSpeech ? 'live' : 'smart');
  const [status, setStatus] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const [seconds, setSeconds] = useState(0);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<WavRecorderHandle | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const manualStopRef = useRef(false);
  const lastModeRef = useRef<VoiceMode>(voiceMode);
  lastModeRef.current = voiceMode;

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setSeconds(0);
  }, []);

  const startTimer = useCallback(() => {
    stopTimer();
    timerRef.current = setInterval(() => {
      setSeconds((s) => s + 1);
    }, 1000);
  }, [stopTimer]);

  useEffect(() => {
    return () => {
      manualStopRef.current = true;
      stopTimer();
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore cleanup errors
      }
      recorderRef.current?.cancel();
    };
  }, [stopTimer]);

  // If user toggles Local-Only while on Smart AI, keep dictation cleanly on Live mode.
  useEffect(() => {
    if (localOnly && voiceMode === 'smart' && hasWebSpeech) {
      setVoiceMode('live');
    }
  }, [localOnly, voiceMode, hasWebSpeech]);

  const stopAndTranscribeSmart = useCallback(async () => {
    const handle = recorderRef.current;
    recorderRef.current = null;
    stopTimer();
    if (!handle) {
      setStatus('idle');
      return;
    }

    setStatus('transcribing');
    onHint?.('Transcribing audio…');

    try {
      const wavBlob = await handle.stop();
      if (wavBlob.size < 2000) {
        onHint?.('No speech captured — try speaking closer to the mic.');
        setStatus('idle');
        return;
      }
      if (wavBlob.size > MAX_WAV_BYTES) {
        onHint?.('Recording was too long — keep voice notes under 60 seconds.');
        setStatus('idle');
        return;
      }

      if (localOnly) {
        onHint?.('Smart AI is turned off in Local-Only mode.');
        setStatus('idle');
        return;
      }

      const res = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav' },
        body: wavBlob,
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        text?: string;
        fallback?: boolean;
        reason?: string;
      };

      if (data.text && data.text.trim()) {
        onFinalText(data.text.trim());
        onHint?.(null);
      } else {
        onHint?.(
          data.reason === 'quota'
            ? 'Smart Voice quota is resting — try Live dictation or typing.'
            : 'Could not transcribe audio right now — try Live dictation or typing.'
        );
      }
    } catch {
      onHint?.('Voice transcription unavailable right now — try Live dictation or typing.');
    } finally {
      setStatus('idle');
    }
  }, [localOnly, onFinalText, onHint, stopTimer]);

  const startLiveSpeech = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      onHint?.('Live dictation is not supported in this browser — switch to Smart AI.');
      return;
    }

    manualStopRef.current = false;
    onHint?.(null);

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US';

    rec.onresult = (event) => {
      let interim = '';
      let finals = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finals += transcript;
        } else {
          interim += transcript;
        }
      }
      if (finals.trim()) {
        onFinalText(finals.trim());
      }
      onInterimText?.(interim.trim());
    };

    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        onHint?.('Microphone permission denied — allow mic access in your browser settings.');
        manualStopRef.current = true;
      } else if (event.error === 'no-speech') {
        onHint?.('No speech heard — try speaking a little louder.');
      } else if (event.error === 'audio-capture') {
        onHint?.('No microphone found on this device.');
        manualStopRef.current = true;
      } else if (event.error !== 'aborted') {
        onHint?.('Live dictation paused — tap Mic to continue.');
      }
    };

    rec.onend = () => {
      onInterimText?.('');
      recognitionRef.current = null;
      if (!manualStopRef.current && lastModeRef.current === 'live') {
        stopTimer();
        setStatus('idle');
        return;
      }
      stopTimer();
      setStatus('idle');
    };

    try {
      rec.start();
      recognitionRef.current = rec;
      setStatus('listening');
      startTimer();
    } catch {
      onHint?.('Could not start microphone — tap again or check browser permissions.');
      setStatus('idle');
    }
  }, [onFinalText, onInterimText, onHint, startTimer, stopTimer]);

  const startSmartRecording = useCallback(async () => {
    if (localOnly) {
      onHint?.('Turn off Local-Only (No AI) to use Smart AI voice cleanup.');
      return;
    }

    onHint?.(null);
    try {
      const handle = await startWavRecording(() => {
        void stopAndTranscribeSmart();
      });
      recorderRef.current = handle;
      setStatus('listening');
      startTimer();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'AUDIO_UNSUPPORTED') {
        onHint?.('Audio recording is not supported in this browser.');
      } else {
        onHint?.('Microphone access denied — allow mic permissions to record.');
      }
      setStatus('idle');
    }
  }, [localOnly, onHint, startTimer, stopAndTranscribeSmart]);

  const handleToggle = () => {
    if (status === 'transcribing') return;

    if (status === 'listening') {
      manualStopRef.current = true;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore stop race
        }
        recognitionRef.current = null;
        onInterimText?.('');
        stopTimer();
        setStatus('idle');
      } else if (recorderRef.current) {
        void stopAndTranscribeSmart();
      }
      return;
    }

    // Decide Layer A (Live) vs Layer B (Smart AI / fallback).
    const useSmart = voiceMode === 'smart' || !hasWebSpeech;
    if (useSmart) {
      if (localOnly) {
        onHint?.('Live dictation is unavailable here, and Smart AI is off in Local-Only mode.');
        return;
      }
      void startSmartRecording();
    } else {
      startLiveSpeech();
    }
  };

  const isListening = status === 'listening';
  const isTranscribing = status === 'transcribing';

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={handleToggle}
        disabled={isTranscribing}
        title={
          isListening
            ? 'Stop listening'
            : voiceMode === 'smart' || !hasWebSpeech
              ? 'Smart AI voice note (up to 60s)'
              : 'Live browser dictation'
        }
        aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
        aria-pressed={isListening}
        className={`relative flex items-center gap-1.5 rounded-lg border text-[11.5px] font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
          compact ? 'h-7 px-2' : 'h-8 px-2.5'
        } ${
          isListening
            ? 'border-[#38BDF8] bg-[#38BDF8]/20 text-[#E0F2FE] shadow-[0_0_16px_rgba(56,189,248,0.35)]'
            : 'border-[var(--border-dim)] bg-[#11151E]/80 text-[#CBD5E1] hover:border-[var(--border-active)] hover:text-[#F1F5F9]'
        }`}
      >
        {isListening && (
          <span className="pointer-events-none absolute -inset-0.5 rounded-[9px] border border-[#38BDF8]/60 animate-pulse" />
        )}
        {isTranscribing ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
        ) : isListening ? (
          <Square className="h-3 w-3 fill-[#38BDF8] text-[#38BDF8]" />
        ) : (
          <Mic className="h-3.5 w-3.5 text-[#38BDF8]" />
        )}
        {isTranscribing ? (
          <span>Cleaning…</span>
        ) : isListening ? (
          <span className="font-mono-signal text-[10.5px]">
            Listening… {seconds}s
          </span>
        ) : !compact ? (
          <span>Mic</span>
        ) : null}
      </button>

      {showModeToggle && (
        <div
          className="flex items-center rounded-lg border border-[var(--border-dim)] bg-[#050507]/85 p-0.5"
          role="group"
          aria-label="Voice mode"
          title="Browser dictation runs on-device in Firefox; Chrome/Safari may use their speech service. Smart AI sends audio to free demo Gemini."
        >
          <button
            type="button"
            disabled={!hasWebSpeech || isListening || isTranscribing}
            onClick={() => setVoiceMode('live')}
            className={`rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors whitespace-nowrap disabled:opacity-40 ${
              voiceMode === 'live' && hasWebSpeech
                ? 'bg-white/10 text-[#F1F5F9]'
                : 'text-[#94A3B8] hover:text-[#E2E8F0]'
            }`}
          >
            Live
          </button>
          <button
            type="button"
            disabled={localOnly || isListening || isTranscribing}
            onClick={() => setVoiceMode('smart')}
            title={
              localOnly
                ? 'Disabled while Local-Only (No AI) is active'
                : 'Smart AI sends audio to free demo Gemini'
            }
            className={`rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors whitespace-nowrap disabled:opacity-35 ${
              voiceMode === 'smart' && !localOnly
                ? 'bg-[#A78BFA]/22 text-[#EDE9FE]'
                : 'text-[#94A3B8] hover:text-[#E2E8F0]'
            }`}
          >
            Smart AI
          </button>
        </div>
      )}
    </div>
  );
}
