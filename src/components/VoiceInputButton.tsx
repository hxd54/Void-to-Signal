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
        onHint?.('Smart AI is turned off in Local Only mode.');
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
      onHint?.('Turn off Local Only to use Smart AI voice cleanup.');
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

    const useSmart = voiceMode === 'smart' || !hasWebSpeech;
    if (useSmart) {
      if (localOnly) {
        onHint?.('Live dictation is unavailable here, and Smart AI is off in Local Only mode.');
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
    <div className="flex items-center gap-2 shrink-0">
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
        className={`relative flex items-center gap-1.5 border font-mono-signal text-[10px] uppercase tracking-[0.12em] transition-colors whitespace-nowrap disabled:opacity-55 ${
          compact ? 'h-7 px-2' : 'h-7 px-2.5'
        } ${
          isListening
            ? 'border-[#FF4F17] bg-[#FF4F17]/15 text-[#ECEAE2]'
            : 'border-[var(--hairline)] bg-[#171714] text-[#ECEAE2] hover:border-[var(--hairline-strong)]'
        }`}
      >
        {isTranscribing ? (
          <Loader2 className="h-3 w-3 animate-spin text-[#FF4F17]" />
        ) : isListening ? (
          <Square className="h-2.5 w-2.5 fill-[#FF4F17] text-[#FF4F17]" />
        ) : (
          <Mic className="h-3 w-3 text-[#ECEAE2]" />
        )}
        {isTranscribing ? (
          <span>WAIT</span>
        ) : isListening ? (
          <span>REC {seconds}S</span>
        ) : !compact ? (
          <span>REC</span>
        ) : null}
      </button>

      {showModeToggle && (
        <div
          className="flex items-center border border-[var(--hairline)] bg-[#090908]"
          role="group"
          aria-label="Voice mode"
          title="Live dictation runs in-browser; Smart AI sends audio to free demo Gemini."
        >
          <button
            type="button"
            disabled={!hasWebSpeech || isListening || isTranscribing}
            onClick={() => setVoiceMode('live')}
            className={`px-2 py-1 font-mono-signal text-[10px] uppercase tracking-[0.08em] transition-colors whitespace-nowrap disabled:opacity-35 ${
              voiceMode === 'live' && hasWebSpeech
                ? 'bg-[#ECEAE2] text-[#090908]'
                : 'text-[#8E8B82] hover:text-[#ECEAE2]'
            }`}
          >
            [LIVE]
          </button>
          <button
            type="button"
            disabled={localOnly || isListening || isTranscribing}
            onClick={() => setVoiceMode('smart')}
            title={
              localOnly
                ? 'Disabled while Local Only is active'
                : 'Smart AI sends audio to free demo Gemini'
            }
            className={`px-2 py-1 font-mono-signal text-[10px] uppercase tracking-[0.08em] transition-colors whitespace-nowrap disabled:opacity-30 ${
              voiceMode === 'smart' && !localOnly
                ? 'bg-[#FF4F17] text-[#090908]'
                : 'text-[#8E8B82] hover:text-[#ECEAE2]'
            }`}
          >
            [SMART]
          </button>
        </div>
      )}
    </div>
  );
}
