import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Maximize2, Minimize2, Plus, ShieldCheck, Upload, X } from 'lucide-react';
import {
  KIND_COLOR_MAP,
  KIND_LABEL_MAP,
  MAX_RAW_TEXT_LENGTH,
  type SignalKind,
} from '../../shared/schema';
import { DEFAULT_BRAIN_DUMP, PRESET_DUMPS } from '../utils/storage';
import { parseTaggedFragment, splitFragments } from '../utils/localClusterer';
import { VoiceInputButton } from './VoiceInputButton';
import { FilmGrainOverlay } from './DarkroomChrome';

type SelectorMode = 'auto' | Exclude<SignalKind, 'signal'>;

const SELECTOR_OPTIONS: Array<{ id: SelectorMode; label: string; color?: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'action', label: 'Action', color: KIND_COLOR_MAP.action },
  { id: 'routine', label: 'Routine', color: KIND_COLOR_MAP.routine },
  { id: 'idea', label: 'Idea', color: KIND_COLOR_MAP.idea },
  { id: 'question', label: 'Question', color: KIND_COLOR_MAP.question },
  { id: 'blocker', label: 'Blocker', color: KIND_COLOR_MAP.blocker },
];

interface IntroScreenProps {
  initialText: string;
  localOnly: boolean;
  hasSavedMap: boolean;
  savedMapTitle?: string;
  isFullscreen: boolean;
  reducedMotion: boolean;
  onToggleLocalOnly: () => void;
  onToggleFullscreen: () => void;
  onEnterVoid: (text: string) => void;
  onOrganizeNow: (text: string) => void;
  onResumeLastMap: () => void;
  onRestoreFile: (file: File) => Promise<{ ok: true; message: string } | { ok: false; error: string }>;
}

export function IntroScreen({
  initialText,
  localOnly,
  hasSavedMap,
  savedMapTitle,
  isFullscreen,
  reducedMotion,
  onToggleLocalOnly,
  onToggleFullscreen,
  onEnterVoid,
  onOrganizeNow,
  onResumeLastMap,
  onRestoreFile,
}: IntroScreenProps) {
  const [draft, setDraft] = useState(initialText);
  const [selectedType, setSelectedType] = useState<SelectorMode>('auto');
  const [quickLine, setQuickLine] = useState('');
  const [interimText, setInterimText] = useState('');
  const [voiceHint, setVoiceHint] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const targetRef = useRef({ x: 500, y: 220 });
  const currentRef = useRef({ x: 500, y: 220 });
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const handleRestoreChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoreError(null);
    setRestoring(true);
    try {
      const result = await onRestoreFile(file);
      if (!result.ok) {
        setRestoreError(result.error);
      }
    } finally {
      setRestoring(false);
    }
  };

  useEffect(() => {
    setDraft(initialText);
  }, [initialText]);

  // Soft warm tungsten glow drifting gently behind the heading.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    targetRef.current = { x: el.clientWidth * 0.5, y: Math.min(260, el.clientHeight * 0.3) };
    currentRef.current = { ...targetRef.current };
    el.style.setProperty('--torch-x', `${currentRef.current.x}px`);
    el.style.setProperty('--torch-y', `${currentRef.current.y}px`);

    if (reducedMotion) return;

    let rafId = 0;
    const tick = () => {
      currentRef.current.x += (targetRef.current.x - currentRef.current.x) * 0.1;
      currentRef.current.y += (targetRef.current.y - currentRef.current.y) * 0.1;
      el.style.setProperty('--torch-x', `${currentRef.current.x.toFixed(1)}px`);
      el.style.setProperty('--torch-y', `${currentRef.current.y.toFixed(1)}px`);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [reducedMotion]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    targetRef.current = {
      x: Math.max(-60, Math.min(rect.width + 60, e.clientX - rect.left)),
      y: Math.max(-60, Math.min(rect.height + 60, e.clientY - rect.top)),
    };
  };

  const taggedLines = useMemo(() => {
    const lines = draft.replace(/\r\n/g, '\n').split('\n');
    const items: Array<{ lineIndex: number; kind: SignalKind; text: string }> = [];
    lines.forEach((raw, idx) => {
      const parsed = parseTaggedFragment(raw);
      if (parsed.explicitKind && parsed.text) {
        items.push({ lineIndex: idx, kind: parsed.explicitKind, text: parsed.text });
      }
    });
    return items;
  }, [draft]);

  const fragmentCount = useMemo(() => splitFragments(draft).length, [draft]);
  const charCount = draft.length;
  const overLimit = charCount > MAX_RAW_TEXT_LENGTH;

  const appendTaggedThought = () => {
    const clean = quickLine.trim();
    if (!clean || selectedType === 'auto') return;
    const taggedLine = `[${selectedType}] ${clean}`;
    setDraft((prev) => {
      const base = prev.trimEnd();
      const next = base ? `${base}\n${taggedLine}` : taggedLine;
      return next.slice(0, MAX_RAW_TEXT_LENGTH);
    });
    setQuickLine('');
    quickInputRef.current?.focus();
  };

  const handleVoiceFinalText = (incoming: string) => {
    const lines = incoming
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const prefix = selectedType !== 'auto' ? `[${selectedType}] ` : '';
    const formatted = lines.map((line) => `${prefix}${line}`).join('\n');

    setDraft((prev) => {
      const ta = textareaRef.current;
      if (ta && document.activeElement === ta && selectedType === 'auto') {
        const start = ta.selectionStart ?? prev.length;
        const end = ta.selectionEnd ?? prev.length;
        const before = prev.slice(0, start);
        const after = prev.slice(end);
        const needsLeadingNl = before.length > 0 && !/\n$/.test(before) && !/\s$/.test(before);
        const insert = `${needsLeadingNl ? '\n' : ''}${formatted}`;
        return `${before}${insert}${after}`.slice(0, MAX_RAW_TEXT_LENGTH);
      }
      const base = prev.trimEnd();
      return (base ? `${base}\n${formatted}` : formatted).slice(0, MAX_RAW_TEXT_LENGTH);
    });
  };

  const removeTaggedLine = (lineIndex: number) => {
    setDraft((prev) => {
      const lines = prev.replace(/\r\n/g, '\n').split('\n');
      if (lineIndex < 0 || lineIndex >= lines.length) return prev;
      lines.splice(lineIndex, 1);
      return lines.join('\n');
    });
  };

  const handleSelectType = (mode: SelectorMode) => {
    setSelectedType(mode);
    if (mode !== 'auto') {
      requestAnimationFrame(() => quickInputRef.current?.focus());
    }
  };

  const handleEnterClick = () => {
    const resolved = draft.trim() ? draft : DEFAULT_BRAIN_DUMP;
    onEnterVoid(resolved);
  };

  const handleOrganizeClick = () => {
    const resolved = draft.trim() ? draft : DEFAULT_BRAIN_DUMP;
    onOrganizeNow(resolved);
  };

  return (
    <div
      ref={rootRef}
      onPointerMove={handlePointerMove}
      className="relative flex h-[100dvh] w-full flex-col overflow-y-auto soft-scroll bg-[#0B0B0A] text-[#F4F2EC]"
    >
      <FilmGrainOverlay />

      {/* Gentle warm tungsten halo gliding behind the headline */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background: reducedMotion
            ? 'radial-gradient(560px circle at 50% 24%, rgba(255, 246, 224, 0.11), rgba(242, 100, 48, 0.03) 45%, transparent 72%)'
            : 'radial-gradient(520px circle at var(--torch-x, 50%) var(--torch-y, 26%), rgba(255, 246, 224, 0.14), rgba(242, 100, 48, 0.025) 42%, transparent 72%)',
        }}
      />

      {/* Minimal top strip */}
      <header className="relative z-10 flex shrink-0 items-center justify-between gap-3 px-4 pb-2 pt-[max(14px,env(safe-area-inset-top))] sm:px-8 sm:pt-6">
        <span className="text-[13px] font-medium tracking-tight text-[#9D9A91] whitespace-nowrap">
          HXD
        </span>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={restoring}
            onClick={() => restoreInputRef.current?.click()}
            className="flex min-h-[40px] items-center gap-1.5 rounded-[9px] px-2.5 text-[12.5px] font-medium text-[#9D9A91] transition-colors hover:text-[#F4F2EC] disabled:opacity-50 whitespace-nowrap warm-focus"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">{restoring ? 'Restoring…' : 'Restore'}</span>
            <span className="hidden sm:inline">
              {restoring ? 'Restoring…' : 'Restore from backup'}
            </span>
          </button>
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleRestoreChange(e)}
            className="sr-only"
            aria-label="Restore Void to Signal backup file"
          />
          {hasSavedMap && (
            <button
              type="button"
              onClick={onResumeLastMap}
              className="warm-ghost-btn flex min-h-[40px] items-center gap-2 px-3.5 text-[13px] font-medium whitespace-nowrap warm-focus"
            >
              <span>Resume</span>
              {savedMapTitle && (
                <span className="hidden sm:inline max-w-[140px] truncate text-[#9D9A91] font-normal">
                  · {savedMapTitle}
                </span>
              )}
              <ArrowRight className="h-3.5 w-3.5 text-[#F26430]" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
            className="warm-ghost-btn hidden sm:flex h-10 w-10 items-center justify-center text-[#9D9A91] hover:text-[#F4F2EC] warm-focus"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      {restoreError && (
        <div className="relative z-10 mx-auto mt-1 w-full max-w-[640px] px-4 sm:px-6">
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-[10px] border border-[#D96B6B]/35 bg-[#1C1C1A] px-3.5 py-2.5 text-[12.5px] text-[#F4F2EC]"
          >
            <span>{restoreError}</span>
            <button
              type="button"
              onClick={() => setRestoreError(null)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-[#9D9A91] hover:text-[#F4F2EC]"
              aria-label="Dismiss restore error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Calm, centered single-column workspace */}
      <div className="relative z-10 mx-auto flex w-full max-w-[640px] flex-1 flex-col justify-center px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-4 sm:px-6 sm:pb-10 sm:pt-6">
        <div className="text-center">
          <h1 className="font-brand text-[clamp(3rem,11vw,5.25rem)] leading-[0.94] text-[#F4F2EC] text-balance select-none">
            <span className="text-[#9D9A91]">Void</span>
            <span className="mx-2.5 inline-block text-[0.5em] text-[#F26430] align-middle">→</span>
            <span className="italic">Signal</span>
          </h1>
          <p className="mx-auto mt-3.5 max-w-[460px] text-[15px] leading-[1.55] text-[#9D9A91] sm:text-[16px]">
            Write or speak messy thoughts. Shine a light. Turn them into a clear plan.
          </p>
          <p className="mt-2.5 text-[12.5px] tracking-[0.04em] text-[#9D9A91]/70">
            Dump <span className="mx-1.5" aria-hidden="true">·</span> Illuminate{' '}
            <span className="mx-1.5" aria-hidden="true">·</span> Organize
          </p>
        </div>

        {/* One clean elevated writing surface */}
        <div className="mt-7 rounded-[14px] border border-[var(--hairline)] bg-[#1C1C1A] p-3.5 sm:mt-9 sm:p-5">
          {/* Toolbar: Voice controls + count */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--hairline)] pb-3">
            <VoiceInputButton
              localOnly={localOnly}
              onFinalText={handleVoiceFinalText}
              onInterimText={setInterimText}
              onHint={setVoiceHint}
            />
            <span className="font-num text-[11.5px] text-[#9D9A91]">
              {fragmentCount} {fragmentCount === 1 ? 'thought' : 'thoughts'}
              {charCount > 0 && (
                <>
                  <span className="mx-1.5 text-[#F4F2EC]/20">·</span>
                  <span className={charCount >= MAX_RAW_TEXT_LENGTH ? 'text-[#D96B6B]' : ''}>
                    {charCount.toLocaleString()}/{MAX_RAW_TEXT_LENGTH.toLocaleString()}
                  </span>
                </>
              )}
            </span>
          </div>

          {/* Removable tagged thoughts */}
          {taggedLines.length > 0 && (
            <div className="mt-3 flex max-h-[88px] flex-wrap gap-1.5 overflow-y-auto soft-scroll border-b border-[var(--hairline)] pb-3">
              {taggedLines.slice(0, 14).map((item) => (
                <span
                  key={`${item.lineIndex}-${item.text.slice(0, 12)}`}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-[8px] border border-[var(--hairline)] bg-[#141413] px-2.5 py-1 text-[12px] text-[#F4F2EC]"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: KIND_COLOR_MAP[item.kind] }}
                    aria-hidden="true"
                  />
                  <span className="text-[#9D9A91]">{KIND_LABEL_MAP[item.kind]}</span>
                  <span className="max-w-[160px] truncate">{item.text}</span>
                  <button
                    type="button"
                    onClick={() => removeTaggedLine(item.lineIndex)}
                    className="ml-0.5 text-[#9D9A91] hover:text-[#F26430]"
                    aria-label={`Remove ${item.text}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
              {taggedLines.length > 14 && (
                <span className="self-center px-1 font-num text-[11px] text-[#9D9A91]">
                  +{taggedLines.length - 14}
                </span>
              )}
            </div>
          )}

          {/* Spacious textarea (16px on mobile to prevent iOS zoom) */}
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_RAW_TEXT_LENGTH))}
            maxLength={MAX_RAW_TEXT_LENGTH}
            rows={6}
            placeholder="Pour out what's on your mind — errands, weekend plans, goals, random ideas, things you're stuck on..."
            className="min-h-[150px] w-full resize-y border-0 bg-transparent py-3.5 text-base leading-[1.6] text-[#F4F2EC] placeholder-[#9D9A91]/60 outline-none soft-scroll sm:min-h-[176px] sm:text-[15.5px]"
            aria-label="Write your thoughts"
          />

          {/* Live voice feedback */}
          {(interimText || voiceHint) && (
            <div className="mb-3 rounded-[8px] border border-[var(--hairline)] bg-[#141413] px-3 py-2 text-[13px] text-[#F4F2EC]">
              {interimText ? (
                <span>{interimText}</span>
              ) : (
                <span className="text-[#9D9A91]">{voiceHint}</span>
              )}
            </div>
          )}

          {/* Calm category tag buttons */}
          <div
            className="flex flex-wrap items-center gap-1.5 border-t border-[var(--hairline)] pt-3"
            role="group"
            aria-label="Tag a thought type"
          >
            {SELECTOR_OPTIONS.map((opt) => {
              const active = selectedType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectType(opt.id)}
                  aria-pressed={active}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border px-2.5 text-[12.5px] font-medium transition-colors whitespace-nowrap sm:min-h-[32px] ${
                    active
                      ? 'border-[var(--hairline-strong)] bg-[#2A2A26] text-[#F4F2EC]'
                      : 'border-transparent text-[#9D9A91] hover:bg-[#232320] hover:text-[#F4F2EC]'
                  }`}
                >
                  {opt.color && (
                    <span
                      className="h-1.5 w-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: opt.color }}
                      aria-hidden="true"
                    />
                  )}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Inline quick-add line when a specific type is selected */}
          {selectedType !== 'auto' && (
            <div className="mt-2.5 flex items-center gap-2 rounded-[10px] border border-[var(--hairline)] bg-[#141413] px-3 py-1.5">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: KIND_COLOR_MAP[selectedType] }}
                aria-hidden="true"
              />
              <input
                ref={quickInputRef}
                type="text"
                value={quickLine}
                onChange={(e) => setQuickLine(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    appendTaggedThought();
                  }
                }}
                placeholder={`Add a ${KIND_LABEL_MAP[selectedType].toLowerCase()}…`}
                className="min-w-0 flex-1 bg-transparent py-1 text-base text-[#F4F2EC] placeholder-[#9D9A91]/60 outline-none sm:text-[14px]"
                aria-label={`Add a ${KIND_LABEL_MAP[selectedType]}`}
              />
              <button
                type="button"
                onClick={appendTaggedThought}
                disabled={!quickLine.trim()}
                className="warm-ghost-btn flex h-9 items-center gap-1 px-3 text-[12.5px] font-medium disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
          )}

          {/* Primary actions */}
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={handleEnterClick}
              disabled={overLimit}
              className="warm-primary-btn flex min-h-[48px] flex-1 items-center justify-center gap-2 px-5 text-[14.5px] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap warm-focus"
            >
              <span>{draft.trim() ? 'Enter the Void' : 'Enter the Void'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleOrganizeClick}
              disabled={overLimit}
              className="warm-ghost-btn flex min-h-[48px] items-center justify-center gap-2 px-5 text-[14px] font-medium disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap warm-focus"
            >
              Organize Now
            </button>
          </div>
          {!draft.trim() && (
            <p className="mt-2 text-center text-[12px] text-[#9D9A91]/75">
              Empty? Starting loads the Daily Reset example so you can try it immediately.
            </p>
          )}
        </div>

        {/* Quiet preset links below the card */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[13px]">
          <span className="text-[#9D9A91]/70">Try:</span>
          {PRESET_DUMPS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setDraft(preset.text)}
              className="min-h-[32px] text-[#F4F2EC]/80 underline-offset-4 transition-colors hover:text-[#F26430] hover:underline whitespace-nowrap"
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setDraft('')}
            className="min-h-[32px] text-[#9D9A91] underline-offset-4 transition-colors hover:text-[#F4F2EC] hover:underline whitespace-nowrap"
          >
            Clear
          </button>
        </div>

        {/* Subtle footer strip */}
        <footer className="mt-8 flex flex-col items-center justify-between gap-3 border-t border-[var(--hairline)] pt-4 text-center sm:flex-row sm:text-left">
          <button
            type="button"
            onClick={onToggleLocalOnly}
            aria-pressed={localOnly}
            className={`inline-flex min-h-[36px] items-center gap-2 rounded-[8px] border px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              localOnly
                ? 'border-[#5EA88A]/45 bg-[#5EA88A]/12 text-[#5EA88A]'
                : 'border-[var(--hairline)] text-[#9D9A91] hover:border-[var(--hairline-strong)] hover:text-[#F4F2EC]'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Local-Only {localOnly ? 'on' : 'off'}
          </button>

          <p className="max-w-[420px] text-[12px] leading-relaxed text-[#9D9A91]/85">
            Free demo AI may process pasted text or Smart AI audio — avoid private details. Live dictation stays in your browser.
          </p>
        </footer>
      </div>
    </div>
  );
}
