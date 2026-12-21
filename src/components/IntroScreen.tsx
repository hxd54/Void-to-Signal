import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Maximize2, Minimize2, Plus, X } from 'lucide-react';
import {
  KIND_CODE_MAP,
  MAX_RAW_TEXT_LENGTH,
  type SignalKind,
} from '../../shared/schema';
import { DEFAULT_BRAIN_DUMP, PRESET_DUMPS } from '../utils/storage';
import { parseTaggedFragment, splitFragments } from '../utils/localClusterer';
import { VoiceInputButton } from './VoiceInputButton';
import { DraftingCropFrame, FilmGrainOverlay } from './DarkroomChrome';

type SelectorMode = 'auto' | Exclude<SignalKind, 'signal'>;

const SELECTOR_OPTIONS: Array<{ id: SelectorMode; code: string; label: string }> = [
  { id: 'auto', code: 'AUTO', label: 'Auto' },
  { id: 'idea', code: 'IDEA', label: 'Idea' },
  { id: 'action', code: 'ACT', label: 'Action' },
  { id: 'routine', code: 'RTN', label: 'Routine' },
  { id: 'question', code: 'QST', label: 'Question' },
  { id: 'blocker', code: 'BLK', label: 'Blocker' },
];

const PROCESS_STEPS = [
  { num: '01', label: 'POUR' },
  { num: '02', label: 'ILLUMINATE' },
  { num: '03', label: 'ALIGN' },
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

  const rootRef = useRef<HTMLDivElement | null>(null);
  const leftRef = useRef<HTMLDivElement | null>(null);
  const targetRef = useRef({ x: 320, y: 340 });
  const currentRef = useRef({ x: 320, y: 340 });
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDraft(initialText);
  }, [initialText]);

  // Subtle warm tungsten cursor glow gliding behind the left anchor column.
  useEffect(() => {
    const el = leftRef.current;
    if (!el) return;
    targetRef.current = { x: el.clientWidth * 0.42, y: el.clientHeight * 0.44 };
    currentRef.current = { ...targetRef.current };
    el.style.setProperty('--torch-x', `${currentRef.current.x}px`);
    el.style.setProperty('--torch-y', `${currentRef.current.y}px`);

    if (reducedMotion) return;

    let rafId = 0;
    const tick = () => {
      currentRef.current.x += (targetRef.current.x - currentRef.current.x) * 0.12;
      currentRef.current.y += (targetRef.current.y - currentRef.current.y) * 0.12;
      el.style.setProperty('--torch-x', `${currentRef.current.x.toFixed(1)}px`);
      el.style.setProperty('--torch-y', `${currentRef.current.y.toFixed(1)}px`);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [reducedMotion]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = leftRef.current?.getBoundingClientRect();
    if (!rect) return;
    targetRef.current = {
      x: Math.max(-80, Math.min(rect.width + 80, e.clientX - rect.left)),
      y: Math.max(-80, Math.min(rect.height + 80, e.clientY - rect.top)),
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
      className="relative flex h-[100dvh] w-full flex-col overflow-y-auto signal-scroll bg-[#090908] text-[#ECEAE2]"
    >
      {/* Static analog film grain & Swiss 1px registration frame */}
      <FilmGrainOverlay />
      <DraftingCropFrame inset={12} />

      {/* Top instrument header bar */}
      <header className="relative z-20 flex shrink-0 items-center justify-between gap-3 border-b border-[var(--hairline)] px-6 py-3.5 sm:px-9">
        <div className="flex items-center gap-3 font-mono-signal text-[10.5px] uppercase tracking-[0.2em] text-[#8E8B82]">
          <span className="text-[#ECEAE2]">HXD</span>
          <span aria-hidden="true">/</span>
          <span className="hidden sm:inline">Field Instrument 01</span>
          <span className="sm:hidden">FI-01</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasSavedMap && (
            <button
              type="button"
              onClick={onResumeLastMap}
              className="instrument-ghost-btn flex h-8 items-center gap-2 px-3 font-mono-signal text-[10.5px] uppercase tracking-[0.12em] whitespace-nowrap"
            >
              <span>Resume</span>
              {savedMapTitle && (
                <span className="hidden md:inline max-w-[140px] truncate text-[#8E8B82] normal-case tracking-normal">
                  · {savedMapTitle}
                </span>
              )}
              <ArrowUpRight className="h-3 w-3 text-[#FF4F17]" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
            className="instrument-ghost-btn flex h-8 w-8 items-center justify-center text-[#8E8B82] hover:text-[#ECEAE2]"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </header>

      {/* Main asymmetric two-column Swiss split */}
      <div className="relative z-10 grid flex-1 grid-cols-1 lg:grid-cols-12">
        {/* LEFT COLUMN: Atmospheric editorial anchor with warm tungsten cursor glow */}
        <section
          ref={leftRef}
          className="relative flex flex-col justify-between overflow-hidden border-b border-[var(--hairline)] px-6 py-8 sm:px-9 lg:col-span-5 lg:border-b-0 lg:border-r lg:py-12"
        >
          {/* Warm tungsten optical wash */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background: reducedMotion
                ? 'radial-gradient(480px circle at 38% 42%, rgba(255, 244, 214, 0.13), rgba(217, 130, 54, 0.04) 45%, transparent 72%)'
                : 'radial-gradient(440px circle at var(--torch-x, 42%) var(--torch-y, 44%), rgba(255, 244, 214, 0.16), rgba(217, 130, 54, 0.045) 42%, transparent 72%)',
            }}
          />

          <div className="relative z-10 flex items-center gap-2 font-mono-signal text-[10px] uppercase tracking-[0.22em] text-[#8E8B82]">
            <span className="inline-block h-1.5 w-1.5 bg-[#FF4F17]" aria-hidden="true" />
            <span>Optical Darkroom · Spatial Index</span>
          </div>

          <div className="relative z-10 my-8 lg:my-0">
            <h1 className="font-editorial leading-[0.88] text-[clamp(3.6rem,7.8vw,6.8rem)] select-none">
              <span className="block font-normal text-[#8E8B82]/85">Void</span>
              <span className="my-2 flex items-center gap-3 pl-1" aria-hidden="true">
                <span className="h-px w-16 sm:w-24 bg-[#ECEAE2]/35" />
                <span className="h-1.5 w-1.5 bg-[#FF4F17]" />
              </span>
              <span className="block italic text-[#ECEAE2]">Signal</span>
            </h1>

            <p className="mt-6 max-w-[340px] text-[14px] leading-[1.6] text-[#8E8B82]">
              Scatter unformed thoughts across matte darkness, sweep warm light to inspect links, and align them into clear action slips.
            </p>
          </div>

          {/* Vertical numbered 3-step index */}
          <ol className="relative z-10 space-y-2 border-t border-[var(--hairline)] pt-5 font-mono-signal text-[11px] uppercase tracking-[0.18em]">
            {PROCESS_STEPS.map((step) => (
              <li key={step.num} className="flex items-center gap-4">
                <span className="text-[#8E8B82]">{step.num}</span>
                <span className="h-px w-5 bg-[var(--hairline-strong)]" aria-hidden="true" />
                <span className="text-[#ECEAE2]">{step.label}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* RIGHT COLUMN: Ruled flat drafting desk input */}
        <section className="relative flex flex-col justify-between bg-[#0C0C0A] px-6 py-7 sm:px-10 lg:col-span-7 lg:py-11">
          <div className="flex flex-1 flex-col justify-center">
            {/* Ruled top strip: title + voice toggle */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] pb-3">
              <div className="flex items-center gap-2.5 font-mono-signal text-[10.5px] uppercase tracking-[0.18em] text-[#8E8B82]">
                <span>01</span>
                <span>—</span>
                <span className="text-[#ECEAE2]">Input Sheet</span>
              </div>
              <VoiceInputButton
                localOnly={localOnly}
                onFinalText={handleVoiceFinalText}
                onInterimText={setInterimText}
                onHint={setVoiceHint}
              />
            </div>

            {/* Removable tagged slip chips */}
            {taggedLines.length > 0 && (
              <div className="mt-3 flex max-h-[84px] flex-wrap gap-1.5 overflow-y-auto signal-scroll border-b border-[var(--hairline)] pb-3">
                {taggedLines.slice(0, 14).map((item) => (
                  <span
                    key={`${item.lineIndex}-${item.text.slice(0, 12)}`}
                    className={`inline-flex max-w-full items-center gap-1.5 border px-2 py-0.5 text-[11.5px] ${
                      item.kind === 'blocker'
                        ? 'border-[#FF4F17]/55 bg-[#FF4F17]/10 text-[#ECEAE2]'
                        : 'border-[var(--hairline)] bg-[#171714] text-[#ECEAE2]'
                    }`}
                  >
                    <span
                      className={`font-mono-signal text-[9.5px] uppercase tracking-[0.08em] ${
                        item.kind === 'blocker' ? 'text-[#FF4F17]' : 'text-[#8E8B82]'
                      }`}
                    >
                      [{KIND_CODE_MAP[item.kind]}]
                    </span>
                    <span className="max-w-[180px] truncate">{item.text}</span>
                    <button
                      type="button"
                      onClick={() => removeTaggedLine(item.lineIndex)}
                      className="text-[#8E8B82] hover:text-[#FF4F17]"
                      aria-label={`Remove ${item.text}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {taggedLines.length > 14 && (
                  <span className="self-center px-1 font-mono-signal text-[10px] text-[#8E8B82]">
                    +{taggedLines.length - 14}
                  </span>
                )}
              </div>
            )}

            {/* Flat ruled textarea — zero outer card shadow, sharp hairline bottom rule */}
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, MAX_RAW_TEXT_LENGTH))}
              maxLength={MAX_RAW_TEXT_LENGTH}
              rows={7}
              placeholder="Pour out what's on your mind — errands, weekend plans, goals, random ideas, things you're stuck on..."
              className="min-h-[168px] w-full resize-y border-0 border-b border-[var(--hairline)] bg-transparent py-4 text-[14.5px] leading-[1.65] text-[#ECEAE2] placeholder-[#8E8B82]/55 outline-none transition-colors focus:border-[#ECEAE2]/50 signal-scroll sm:min-h-[210px]"
              aria-label="Brain-dump thoughts input"
            />

            {/* Interim speech line or voice status */}
            {(interimText || voiceHint) && (
              <div className="mt-2.5 border-l-2 border-[#FF4F17] bg-[#171714] px-3 py-1.5 font-mono-signal text-[11px] text-[#ECEAE2]">
                {interimText ? (
                  <span>LIVE: {interimText}</span>
                ) : (
                  <span className="text-[#8E8B82]">{voiceHint}</span>
                )}
              </div>
            )}

            {/* Bracketed inline type selector & counter */}
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex flex-wrap items-center gap-1"
                role="group"
                aria-label="Thought type selector"
              >
                {SELECTOR_OPTIONS.map((opt) => {
                  const active = selectedType === opt.id;
                  const isBlocker = opt.id === 'blocker';
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectType(opt.id)}
                      aria-pressed={active}
                      className={`px-2 py-1 font-mono-signal text-[10.5px] uppercase tracking-[0.08em] transition-colors border whitespace-nowrap ${
                        active
                          ? isBlocker
                            ? 'border-[#FF4F17] bg-[#FF4F17]/15 text-[#FF4F17]'
                            : 'border-[#ECEAE2] bg-[#ECEAE2] text-[#090908]'
                          : 'border-transparent text-[#8E8B82] hover:border-[var(--hairline)] hover:text-[#ECEAE2]'
                      }`}
                    >
                      [{opt.code}]
                    </button>
                  );
                })}
              </div>

              <div className="font-mono-signal text-[10.5px] text-[#8E8B82]">
                <span>{String(fragmentCount).padStart(2, '0')} ITEMS</span>
                <span className="mx-2 text-[#ECEAE2]/20">/</span>
                <span className={charCount >= MAX_RAW_TEXT_LENGTH ? 'text-[#FF4F17]' : ''}>
                  {charCount.toLocaleString()}/{MAX_RAW_TEXT_LENGTH.toLocaleString()}
                </span>
              </div>
            </div>

            {/* Single tagged entry row when a non-AUTO code is active */}
            {selectedType !== 'auto' && (
              <div className="mt-3 flex items-center gap-2 border-y border-[var(--hairline)] bg-[#121210] px-2.5 py-2">
                <span
                  className={`shrink-0 font-mono-signal text-[10px] uppercase tracking-[0.1em] ${
                    selectedType === 'blocker' ? 'text-[#FF4F17]' : 'text-[#ECEAE2]'
                  }`}
                >
                  [{KIND_CODE_MAP[selectedType]}]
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
                  placeholder={`Type a ${selectedType} and press Enter…`}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-[#ECEAE2] placeholder-[#8E8B82]/55 outline-none"
                  aria-label={`Add tagged ${selectedType}`}
                />
                <button
                  type="button"
                  onClick={appendTaggedThought}
                  disabled={!quickLine.trim()}
                  className="instrument-ghost-btn flex h-7 items-center gap-1 px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.1em] disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3 w-3" />
                  Add
                </button>
              </div>
            )}

            {/* Subtle preset text links */}
            <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono-signal text-[10.5px]">
              <span className="uppercase tracking-[0.16em] text-[#8E8B82]/75">Samples:</span>
              {PRESET_DUMPS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setDraft(preset.text)}
                  className="border-b border-transparent pb-0.5 text-[#ECEAE2]/75 transition-colors hover:border-[#FF4F17] hover:text-[#ECEAE2] whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setDraft('')}
                className="border-b border-transparent pb-0.5 text-[#8E8B82] transition-colors hover:border-[#FF4F17] hover:text-[#FF4F17] whitespace-nowrap"
              >
                Clear
              </button>
            </div>

            {/* Sharp primary & secondary action row */}
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
              <button
                type="button"
                onClick={handleEnterClick}
                disabled={overLimit}
                className="instrument-primary-btn flex h-12 flex-1 items-center justify-center gap-2.5 px-6 font-mono-signal text-[11.5px] font-medium uppercase tracking-[0.16em] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
              >
                <span>{draft.trim() ? 'Enter the Void' : 'Enter the Void · Daily Reset'}</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleOrganizeClick}
                disabled={overLimit}
                className="instrument-ghost-btn flex h-12 items-center justify-center gap-2 px-6 font-mono-signal text-[11px] uppercase tracking-[0.16em] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
              >
                Organize Now
              </button>
            </div>
          </div>

          {/* Bottom quiet hairline footer */}
          <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--hairline)] pt-4">
            <button
              type="button"
              onClick={onToggleLocalOnly}
              aria-pressed={localOnly}
              className={`flex h-7 items-center gap-2 border px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.14em] transition-colors whitespace-nowrap shrink-0 ${
                localOnly
                  ? 'border-[#A3B18A] bg-[#A3B18A]/12 text-[#A3B18A]'
                  : 'border-[var(--hairline)] text-[#8E8B82] hover:border-[var(--hairline-strong)] hover:text-[#ECEAE2]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 ${localOnly ? 'bg-[#A3B18A]' : 'bg-[#8E8B82]/50'}`}
                aria-hidden="true"
              />
              Local Only {localOnly ? '[ON]' : '[OFF]'}
            </button>

            <p className="max-w-[520px] font-mono-signal text-[9.5px] leading-relaxed text-[#8E8B82]">
              Free demo AI may process text or Smart AI audio — avoid private data. Live dictation runs in-browser.
            </p>
          </footer>
        </section>
      </div>
    </div>
  );
}
