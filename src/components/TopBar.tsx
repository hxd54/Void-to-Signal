import {
  Download,
  Flashlight,
  Maximize2,
  Minimize2,
  Moon,
  PenLine,
  Volume2,
  VolumeX,
} from 'lucide-react';

interface TopBarProps {
  mode: 'SWEEP' | 'IGNITION' | 'SIGNAL';
  floodlight: boolean;
  audioEnabled: boolean;
  isFullscreen: boolean;
  onStartEdit: () => void;
  onToggleFloodlight: () => void;
  onToggleAudio: () => void;
  onToggleFullscreen: () => void;
  onOpenExport: () => void;
  onReturnToVoid: () => void;
}

export function TopBar({
  mode,
  floodlight,
  audioEnabled,
  isFullscreen,
  onStartEdit,
  onToggleFloodlight,
  onToggleAudio,
  onToggleFullscreen,
  onOpenExport,
  onReturnToVoid,
}: TopBarProps) {
  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-3 px-4 py-3.5 sm:px-6 sm:py-4">
      {/* Left: wordmark + tiny HXD badge */}
      <button
        type="button"
        onClick={onStartEdit}
        disabled={mode === 'IGNITION'}
        className="pointer-events-auto flex items-center gap-2.5 whitespace-nowrap shrink-0 text-left disabled:opacity-60"
        title="Back to Start / Edit"
      >
        <span className="font-display text-[15px] sm:text-[17px] font-bold tracking-[0.06em] text-[#F1F5F9]">
          VOID <span className="text-[#38BDF8]">→</span> SIGNAL
        </span>
        <span className="font-mono-signal text-[10px] tracking-[0.16em] text-[#94A3B8] border border-[var(--border-dim)] bg-[#0B0D12]/80 px-1.5 py-0.5 rounded">
          HXD
        </span>
      </button>

      {/* Right: compact floating actions */}
      <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={onStartEdit}
          disabled={mode === 'IGNITION'}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-dim)] bg-[#0B0D12]/82 px-2.5 sm:px-3 text-[12px] font-medium text-[#E2E8F0] backdrop-blur-md transition-colors hover:border-[var(--border-active)] hover:text-[#F1F5F9] disabled:opacity-45 whitespace-nowrap shrink-0"
        >
          <PenLine className="h-3.5 w-3.5 text-[#38BDF8]" />
          <span className="hidden sm:inline">Start / Edit</span>
        </button>

        {mode !== 'SIGNAL' ? (
          <button
            type="button"
            onClick={onToggleFloodlight}
            disabled={mode === 'IGNITION'}
            title="Toggle Floodlight (L)"
            aria-pressed={floodlight}
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 text-[12px] font-medium backdrop-blur-md transition-colors disabled:opacity-45 whitespace-nowrap shrink-0 ${
              floodlight
                ? 'border-[#38BDF8]/60 bg-[#38BDF8]/16 text-[#E0F2FE]'
                : 'border-[var(--border-dim)] bg-[#0B0D12]/82 text-[#CBD5E1] hover:border-[var(--border-active)] hover:text-[#F1F5F9]'
            }`}
          >
            <Flashlight className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Floodlight</span>
            <kbd className="hidden md:inline font-mono-signal text-[10px] text-[#94A3B8] ml-0.5">
              L
            </kbd>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onOpenExport}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-dim)] bg-[#0B0D12]/82 px-2.5 sm:px-3 text-[12px] font-medium text-[#E2E8F0] backdrop-blur-md transition-colors hover:border-[var(--border-active)] hover:text-[#F1F5F9] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span className="hidden sm:inline">Summary & Export</span>
            </button>
            <button
              type="button"
              onClick={onReturnToVoid}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-dim)] bg-[#0B0D12]/82 px-2.5 sm:px-3 text-[12px] font-medium text-[#CBD5E1] backdrop-blur-md transition-colors hover:border-[#94A3B8]/40 hover:text-[#F1F5F9] whitespace-nowrap shrink-0"
            >
              <Moon className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Return to Void</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onToggleAudio}
          aria-pressed={audioEnabled}
          aria-label={audioEnabled ? 'Mute audio chime' : 'Enable audio chime'}
          title={audioEnabled ? 'Audio on' : 'Audio muted'}
          className={`flex h-9 w-9 items-center justify-center rounded-lg border backdrop-blur-md transition-colors shrink-0 ${
            audioEnabled
              ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]'
              : 'border-[var(--border-dim)] bg-[#0B0D12]/82 text-[#94A3B8] hover:border-[#94A3B8]/40 hover:text-[#F1F5F9]'
          }`}
        >
          {audioEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={onToggleFullscreen}
          aria-pressed={isFullscreen}
          aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-dim)] bg-[#0B0D12]/82 text-[#94A3B8] backdrop-blur-md transition-colors hover:border-[var(--border-active)] hover:text-[#F1F5F9] shrink-0"
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </header>
  );
}
