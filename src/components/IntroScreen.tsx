import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Eye,
  Maximize2,
  Minimize2,
  NotebookPen,
  Plus,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  KIND_COLOR_MAP,
  KIND_LABEL_MAP,
  MAX_RAW_TEXT_LENGTH,
  type SignalKind,
} from '../../shared/schema';
import { DEFAULT_BRAIN_DUMP, PRESET_DUMPS } from '../utils/storage';
import { parseTaggedFragment, splitFragments } from '../utils/localClusterer';
import { VoiceInputButton } from './VoiceInputButton';

type SelectorMode = 'auto' | Exclude<SignalKind, 'signal'>;

const SELECTOR_OPTIONS: Array<{ id: SelectorMode; label: string; color: string }> = [
  { id: 'auto', label: 'Auto', color: '#38BDF8' },
  { id: 'idea', label: 'Idea', color: KIND_COLOR_MAP.idea },
  { id: 'action', label: 'Action', color: KIND_COLOR_MAP.action },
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
}: IntroScreenProps) {
  const [draft, setDraft] = useState(initialText);
  const [selectedType, setSelectedType] = useState<SelectorMode>('auto');
  const [quickLine, setQuickLine] = useState('');
  const [interimText, setInterimText] = useState('');
  const [voiceHint, setVoiceHint] = useState<string | null>(null);

  const bgRef = useRef<HTMLDivElement | null>(null);
  const targetRef = useRef({ x: 640, y: 360 });
  const currentRef = useRef({ x: 640, y: 360 });
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDraft(initialText);
  }, [initialText]);

  // Subtle cursor-tracking cyan halo behind the intro card.
  useEffect(() => {
    const el = bgRef.current;
    if (!el) return;
    targetRef.current = { x: el.clientWidth * 0.5, y: el.clientHeight * 0.38 };
    currentRef.current = { ...targetRef.current };
    el.style.setProperty('--intro-x', `${currentRef.current.x}px`);
    el.style.setProperty('--intro-y', `${currentRef.current.y}px`);

    if (reducedMotion) return;

    let rafId = 0;
    const tick = () => {
      currentRef.current.x += (targetRef.current.x - currentRef.current.x) * 0.14;
      currentRef.current.y += (targetRef.current.y - currentRef.current.y) * 0.14;
      el.style.setProperty('--intro-x', `${currentRef.current.x.toFixed(1)}px`);
      el.style.setProperty('--intro-y', `${currentRef.current.y.toFixed(1)}px`);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [reducedMotion]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = bgRef.current?.getBoundingClientRect();
    if (!rect) return;
    targetRef.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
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
      // If textarea has focus and a cursor offset in Auto mode, insert smoothly at cursor.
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

  // Never hit a dead end: empty box loads the everyday Daily Reset preset automatically.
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
      ref={bgRef}
      onPointerMove={handlePointerMove}
      className="relative flex h-[100dvh] w-full flex-col overflow-y-auto signal-scroll bg-[#050507] text-[#F1F5F9]"
    >
      {/* Subtle architectural dot texture & cursor-tracking cyan halo */}
      <div className="pointer-events-none fixed inset-0 void-grid-subtle opacity-45" />
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          background: reducedMotion
            ? 'radial-gradient(620px circle at 50% 34%, rgba(56, 189, 248, 0.11), transparent 70%)'
            : 'radial-gradient(520px circle at var(--intro-x, 50%) var(--intro-y, 38%), rgba(56, 189, 248, 0.13), rgba(5, 5, 7, 0) 68%)',
        }}
      />

      {/* Top minimal wordmark bar + Resume + Fullscreen */}
      <div className="relative z-10 flex w-full items-center justify-between gap-2 px-4 py-4 sm:px-6">
        <div className="flex items-center gap-2.5 whitespace-nowrap">
          <span className="font-display text-[15px] sm:text-[17px] font-bold tracking-[0.06em] text-[#F1F5F9]">
            VOID <span className="text-[#38BDF8]">→</span> SIGNAL
          </span>
          <span className="font-mono-signal text-[10px] tracking-[0.16em] text-[#94A3B8] border border-[var(--border-dim)] bg-[#0B0D12]/80 px-1.5 py-0.5 rounded">
            HXD
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasSavedMap && (
            <button
              type="button"
              onClick={onResumeLastMap}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-dim)] bg-[#0B0D12]/82 px-3 text-[12px] font-medium text-[#CBD5E1] transition-colors hover:border-[var(--border-active)] hover:text-[#F1F5F9] whitespace-nowrap"
            >
              <span className="hidden sm:inline">Resume last map</span>
              <span className="sm:hidden">Resume</span>
              {savedMapTitle && (
                <span className="hidden md:inline max-w-[140px] truncate text-[#94A3B8] font-mono-signal text-[11px]">
                  · {savedMapTitle}
                </span>
              )}
              <ArrowRight className="h-3.5 w-3.5 text-[#38BDF8]" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-dim)] bg-[#0B0D12]/82 text-[#94A3B8] transition-colors hover:border-[var(--border-active)] hover:text-[#F1F5F9]"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Centered clean intro column */}
      <div className="relative z-10 mx-auto flex w-full max-w-[740px] flex-1 flex-col justify-center px-4 pb-8 pt-2 sm:px-6">
        <div className="text-center">
          <h1 className="font-display text-[clamp(2rem,4.5vw,3.1rem)] font-bold tracking-[-0.025em] leading-[1.08] text-[#F1F5F9]">
            Void <span className="text-[#38BDF8]">→</span> Signal
          </h1>
          <p className="mx-auto mt-2.5 max-w-[540px] text-[14.5px] sm:text-[15.5px] leading-relaxed text-[#94A3B8]">
            Pour out scattered thoughts, illuminate connections, and snap them into clear action.
          </p>

          {/* Compact horizontal 3-step guide */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-[12px] text-[#CBD5E1]">
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <NotebookPen className="h-3.5 w-3.5 text-[#A78BFA]" />
              <span>1. Pour it out</span>
            </span>
            <ArrowRight className="h-3 w-3 text-[#94A3B8]/50" aria-hidden="true" />
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <Eye className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>2. Illuminate</span>
            </span>
            <ArrowRight className="h-3 w-3 text-[#94A3B8]/50" aria-hidden="true" />
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <Sparkles className="h-3.5 w-3.5 text-[#34D399]" />
              <span>3. Organize</span>
            </span>
          </div>
        </div>

        {/* Main input panel */}
        <div className="mt-6 rounded-2xl border border-[var(--border-dim)] bg-[#0B0D12]/88 p-4 shadow-[0_24px_64px_rgba(0,0,0,0.52)] backdrop-blur-xl sm:p-5">
          {/* Top textbox toolbar: quiet label + hybrid voice controls */}
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-signal text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]">
              Your Thoughts
            </span>
            <VoiceInputButton
              localOnly={localOnly}
              onFinalText={handleVoiceFinalText}
              onInterimText={setInterimText}
              onHint={setVoiceHint}
            />
          </div>

          {/* Removable chips for explicitly tagged thoughts */}
          {taggedLines.length > 0 && (
            <div className="mb-3 flex max-h-[88px] flex-wrap gap-1.5 overflow-y-auto signal-scroll">
              {taggedLines.slice(0, 14).map((item) => {
                const color = KIND_COLOR_MAP[item.kind];
                return (
                  <span
                    key={`${item.lineIndex}-${item.text.slice(0, 12)}`}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-[11.5px] text-[#E2E8F0]"
                    style={{
                      borderColor: `${color}45`,
                      backgroundColor: `${color}12`,
                    }}
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span
                      className="font-mono-signal text-[9.5px] uppercase tracking-[0.08em]"
                      style={{ color }}
                    >
                      {KIND_LABEL_MAP[item.kind]}
                    </span>
                    <span className="max-w-[180px] truncate text-[#E2E8F0]">{item.text}</span>
                    <button
                      type="button"
                      onClick={() => removeTaggedLine(item.lineIndex)}
                      className="ml-0.5 text-[#94A3B8] hover:text-[#F1F5F9]"
                      aria-label={`Remove ${item.text}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
              {taggedLines.length > 14 && (
                <span className="self-center px-1 font-mono-signal text-[10.5px] text-[#94A3B8]">
                  +{taggedLines.length - 14} more
                </span>
              )}
            </div>
          )}

          {/* Unified multiline input box (starts EMPTY by default with relatable placeholder) */}
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_RAW_TEXT_LENGTH))}
            maxLength={MAX_RAW_TEXT_LENGTH}
            rows={5}
            placeholder="Pour out what's on your mind — errands, weekend plans, goals, random ideas, things you're stuck on..."
            className="min-h-[140px] w-full resize-y rounded-xl border border-[var(--border-dim)] bg-[#050507]/90 p-3.5 text-[13.5px] leading-relaxed text-[#F1F5F9] placeholder-[#94A3B8]/45 outline-none transition-colors focus:border-[var(--border-active)] signal-scroll sm:min-h-[156px] sm:p-4"
            aria-label="Brain-dump thoughts input"
          />

          {/* Live interim dictation line or calm voice hint */}
          {(interimText || voiceHint) && (
            <div className="mt-2 rounded-lg border border-[var(--border-dim)] bg-[#11151E]/75 px-3 py-1.5 text-[12px] leading-snug text-[#CBD5E1]">
              {interimText ? (
                <span className="italic text-[#BAE6FD]">Listening: {interimText}</span>
              ) : (
                <span className="text-[#94A3B8]">{voiceHint}</span>
              )}
            </div>
          )}

          {/* Inline Type Selector pills directly under the box */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Thought type selector"
            >
              {SELECTOR_OPTIONS.map((opt) => {
                const active = selectedType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectType(opt.id)}
                    aria-pressed={active}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'text-[#F1F5F9]'
                        : 'border-[var(--border-dim)] bg-transparent text-[#94A3B8] hover:text-[#E2E8F0]'
                    }`}
                    style={
                      active
                        ? {
                            borderColor: `${opt.color}88`,
                            backgroundColor: `${opt.color}1C`,
                          }
                        : undefined
                    }
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: opt.color }}
                    />
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="font-mono-signal text-[11px] text-[#94A3B8]">
              <span>
                {fragmentCount} {fragmentCount === 1 ? 'thought' : 'thoughts'}
              </span>
              <span className="mx-1.5 text-[#94A3B8]/40">·</span>
              <span className={charCount >= MAX_RAW_TEXT_LENGTH ? 'text-[#FB7185]' : ''}>
                {charCount.toLocaleString()}/{MAX_RAW_TEXT_LENGTH.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Quick single-thought adder shown when a non-Auto tag pill is active */}
          {selectedType !== 'auto' && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--border-dim)] bg-[#050507]/80 px-2.5 py-2">
              <span
                className="shrink-0 rounded px-1.5 py-0.5 font-mono-signal text-[10px] uppercase tracking-[0.08em]"
                style={{
                  color: KIND_COLOR_MAP[selectedType],
                  backgroundColor: `${KIND_COLOR_MAP[selectedType]}18`,
                }}
              >
                [{selectedType}]
              </span>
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
                placeholder={`Type a ${selectedType} and press Enter to add…`}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-[#F1F5F9] placeholder-[#94A3B8]/45 outline-none"
                aria-label={`Add tagged ${selectedType}`}
              />
              <button
                type="button"
                onClick={appendTaggedThought}
                disabled={!quickLine.trim()}
                className="flex h-7 items-center gap-1 rounded-md border border-[var(--border-dim)] bg-[#11151E] px-2.5 text-[11.5px] font-medium text-[#E2E8F0] transition-colors hover:border-[var(--border-active)] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3 w-3" />
                Add Thought
              </button>
            </div>
          )}

          {/* Everyday preset chips */}
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-dim)] pt-3.5">
            <span className="mr-1 font-mono-signal text-[10px] uppercase tracking-[0.12em] text-[#94A3B8]">
              Try:
            </span>
            {PRESET_DUMPS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setDraft(preset.text)}
                className="rounded-lg border border-[var(--border-dim)] bg-[#11151E]/80 px-2.5 py-1 text-[11.5px] font-medium text-[#CBD5E1] transition-colors hover:border-[var(--border-active)] hover:text-[#F1F5F9] whitespace-nowrap"
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setDraft('')}
              className="rounded-lg border border-[var(--border-dim)] bg-transparent px-2.5 py-1 text-[11.5px] font-medium text-[#94A3B8] transition-colors hover:border-[#FB7185]/45 hover:text-[#FB7185] whitespace-nowrap"
            >
              Clear
            </button>
          </div>

          {/* Primary & secondary action row (empty box auto-loads Daily Reset) */}
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={handleEnterClick}
              disabled={overLimit}
              className="ignite-btn flex h-11 flex-1 items-center justify-center gap-2 rounded-xl px-5 text-[14px] font-semibold text-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <Eye className="h-4 w-4 text-[#38BDF8]" />
              {draft.trim() ? 'Enter the Void' : 'Enter the Void (Daily Reset)'}
            </button>
            <button
              type="button"
              onClick={handleOrganizeClick}
              disabled={overLimit}
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-dim)] bg-[#11151E]/85 px-5 text-[13.5px] font-medium text-[#E2E8F0] transition-colors hover:border-[var(--border-active)] hover:text-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              Organize Now
              <ArrowRight className="h-3.5 w-3.5 text-[#38BDF8]" />
            </button>
          </div>
        </div>

        {/* Local-only toggle + privacy notes */}
        <div className="mt-4 flex flex-col items-center justify-center gap-2 text-center">
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onToggleLocalOnly}
              aria-pressed={localOnly}
              className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                localOnly
                  ? 'border-[#34D399]/60 bg-[#34D399]/16 text-[#D1FAE5]'
                  : 'border-[var(--border-dim)] bg-[#0B0D12]/80 text-[#94A3B8] hover:border-[#94A3B8]/40 hover:text-[#E2E8F0]'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Local-Only (No AI)
            </button>
            <p className="text-[11.5px] leading-snug text-[#94A3B8]/85">
              Free demo AI may process text to improve models — avoid passwords or private data.
            </p>
          </div>
          <p className="max-w-[600px] text-[10.5px] leading-snug text-[#94A3B8]/65">
            Browser dictation runs on-device in Firefox; Chrome/Safari may use their speech service. Smart AI sends audio to free demo Gemini.
          </p>
        </div>
      </div>
    </div>
  );
}
