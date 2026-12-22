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
            ? 'Smart voice quota is resting — try Live dictation or typing.'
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
      onHint?.('Turn off Local-Only to use Smart AI voice cleanup.');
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
    <div className="flex items-center gap-2 shrink-0">
      <button
        type="button"
        onClick={handleToggle}
        disabled={isTranscribing}
        title={
          isListening
            ? 'Stop recording'
            : voiceMode === 'smart' || !hasWebSpeech
              ? 'Record voice note with Smart AI cleanup (up to 60s)'
              : 'Speak thoughts with live browser dictation'
        }
        aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
        aria-pressed={isListening}
        className={`relative flex items-center justify-center gap-2 rounded-[9px] border font-medium transition-colors whitespace-nowrap disabled:opacity-55 warm-focus ${
          compact ? 'h-10 w-10 sm:h-9 sm:w-9' : 'h-10 px-3.5 text-[13px]'
        } ${
          isListening
            ? 'animate-mic-ring border-[#F26430] bg-[#F26430]/16 text-[#F4F2EC]'
            : 'border-[var(--hairline-strong)] bg-[#22221F] text-[#F4F2EC] hover:bg-[#2A2A26]'
        }`}
      >
        {isTranscribing ? (
          <Loader2 className="h-4 w-4 animate-spin text-[#F26430]" />
        ) : isListening ? (
          <Square className="h-3 w-3 fill-[#F26430] text-[#F26430]" />
        ) : (
          <Mic className="h-4 w-4 text-[#F26430]" />
        )}
        {!compact && (
          <span className={isListening ? 'font-num text-[12px]' : ''}>
            {isTranscribing ? 'Transcribing…' : isListening ? `Stop · ${seconds}s` : 'Speak'}
          </span>
        )}
      </button>

      {showModeToggle && (
        <div
          className="inline-flex items-center rounded-[9px] border border-[var(--hairline)] bg-[#141413] p-0.5"
          role="group"
          aria-label="Voice mode"
          title="Live dictation stays in your browser. Smart AI sends audio to the server for cleanup."
        >
          <button
            type="button"
            disabled={!hasWebSpeech || isListening || isTranscribing}
            onClick={() => setVoiceMode('live')}
            className={`rounded-[7px] px-2.5 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap disabled:opacity-35 ${
              voiceMode === 'live' && hasWebSpeech
                ? 'bg-[#2A2A26] text-[#F4F2EC]'
                : 'text-[#9D9A91] hover:text-[#F4F2EC]'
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
                ? 'Turn off Local-Only to use Smart AI'
                : 'Smart AI sends audio for cleaner transcription'
            }
            className={`rounded-[7px] px-2.5 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap disabled:opacity-30 ${
              voiceMode === 'smart' && !localOnly
                ? 'bg-[#F26430] text-[#0B0B0A]'
                : 'text-[#9D9A91] hover:text-[#F4F2EC]'
            }`}
          >
            Smart AI
          </button>
        </div>
      )}
    </div>
  );
}
