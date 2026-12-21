import {
  Download,
  Flashlight,
  HelpCircle,
  Layers,
  Maximize2,
  Minimize2,
  Moon,
  PenLine,
  Volume2,
  VolumeX,
} from 'lucide-react';

export type WorkspaceViewMode = 'FIELD' | 'LEDGER';

interface TopBarProps {
  mode: 'SWEEP' | 'IGNITION' | 'SIGNAL';
  viewMode: WorkspaceViewMode;
  floodlight: boolean;
  audioEnabled: boolean;
  isFullscreen: boolean;
  savedMapsCount: number;
  onStartEdit: () => void;
  onChangeViewMode: (next: WorkspaceViewMode) => void;
  onOpenMaps: () => void;
  onOpenShortcuts: () => void;
  onToggleFloodlight: () => void;
  onToggleAudio: () => void;
  onToggleFullscreen: () => void;
  onOpenExport: () => void;
  onReturnToVoid: () => void;
}

export function TopBar({
  mode,
  viewMode,
  floodlight,
  audioEnabled,
  isFullscreen,
  savedMapsCount,
  onStartEdit,
  onChangeViewMode,
  onOpenMaps,
  onOpenShortcuts,
  onToggleFloodlight,
  onToggleAudio,
  onToggleFullscreen,
  onOpenExport,
  onReturnToVoid,
}: TopBarProps) {
  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-4 pt-4 pb-2 sm:px-7 sm:pt-5 sm:pb-3">
      {/* Left: editorial wordmark + FIELD / LEDGER switch */}
      <div className="pointer-events-auto flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onStartEdit}
          disabled={mode === 'IGNITION'}
          className="flex items-baseline gap-2.5 whitespace-nowrap shrink-0 text-left disabled:opacity-55"
          title="Back to Start / Edit"
        >
          <span className="font-editorial text-[21px] sm:text-[24px] leading-none text-[#ECEAE2]">
            <span className="text-[#8E8B82]">Void</span>
            <span className="mx-1.5 font-mono-signal text-[11px] text-[#FF4F17] align-middle">→</span>
            <span className="italic">Signal</span>
          </span>
          <span className="hidden lg:inline font-mono-signal text-[9.5px] uppercase tracking-[0.2em] text-[#8E8B82] border-l border-[var(--hairline)] pl-2.5">
            HXD / 01
          </span>
        </button>

        {mode === 'SIGNAL' && (
          <div
            className="flex items-center border border-[var(--hairline)] bg-[#090908] shrink-0"
            role="tablist"
            aria-label="Workspace view mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'FIELD'}
              onClick={() => onChangeViewMode('FIELD')}
              title="Spatial drafting constellation (V)"
              className={`h-8 px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.12em] transition-colors border-r border-[var(--hairline)] whitespace-nowrap ${
                viewMode === 'FIELD'
                  ? 'bg-[#ECEAE2] text-[#090908]'
                  : 'text-[#8E8B82] hover:bg-[#171714] hover:text-[#ECEAE2]'
              }`}
            >
              Field
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'LEDGER'}
              onClick={() => onChangeViewMode('LEDGER')}
              title="Structured todo, routine & priority ledger (V)"
              className={`h-8 px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.12em] transition-colors whitespace-nowrap ${
                viewMode === 'LEDGER'
                  ? 'bg-[#ECEAE2] text-[#090908]'
                  : 'text-[#8E8B82] hover:bg-[#171714] hover:text-[#ECEAE2]'
              }`}
            >
              Ledger
            </button>
          </div>
        )}
      </div>

      {/* Right: sharp hairline instrument controls */}
      <div className="pointer-events-auto flex items-center shrink-0 border border-[var(--hairline)] bg-[#090908]">
        <button
          type="button"
          onClick={onOpenMaps}
          disabled={mode === 'IGNITION'}
          title="Saved Maps"
          aria-label="Open saved maps"
          className="flex h-8 items-center gap-1.5 border-r border-[var(--hairline)] px-2 sm:px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.12em] text-[#ECEAE2] transition-colors hover:bg-[#171714] disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          <Layers className="h-3 w-3 text-[#8E8B82]" />
          <span className="hidden md:inline">Maps</span>
          {savedMapsCount > 0 && (
            <span className="hidden sm:inline text-[#8E8B82]">
              [{String(savedMapsCount).padStart(2, '0')}]
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onStartEdit}
          disabled={mode === 'IGNITION'}
          title="Edit source dump"
          className="flex h-8 items-center gap-1.5 border-r border-[var(--hairline)] px-2 sm:px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.12em] text-[#ECEAE2] transition-colors hover:bg-[#171714] disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          <PenLine className="h-3 w-3 text-[#8E8B82]" />
          <span className="hidden sm:inline">Edit</span>
        </button>

        {mode !== 'SIGNAL' ? (
          <button
            type="button"
            onClick={onToggleFloodlight}
            disabled={mode === 'IGNITION'}
            title="Toggle Floodlight (L)"
            aria-pressed={floodlight}
            className={`flex h-8 items-center gap-1.5 border-r border-[var(--hairline)] px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.12em] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 ${
              floodlight
                ? 'bg-[#ECEAE2] text-[#090908]'
                : 'text-[#ECEAE2] hover:bg-[#171714]'
            }`}
          >
            <Flashlight className="h-3 w-3" />
            <span className="hidden sm:inline">Flood</span>
            <span className="hidden md:inline opacity-60">[L]</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onOpenExport}
              className="flex h-8 items-center gap-1.5 border-r border-[var(--hairline)] px-2 sm:px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.12em] text-[#ECEAE2] transition-colors hover:bg-[#171714] whitespace-nowrap shrink-0"
              title="Print & Export"
            >
              <Download className="h-3 w-3 text-[#FF4F17]" />
              <span className="hidden sm:inline">Export</span>
            </button>
            <button
              type="button"
              onClick={onReturnToVoid}
              title="Return to Sweep Void"
              className="hidden sm:flex h-8 items-center gap-1.5 border-r border-[var(--hairline)] px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.12em] text-[#8E8B82] transition-colors hover:bg-[#171714] hover:text-[#ECEAE2] whitespace-nowrap shrink-0"
            >
              <Moon className="h-3 w-3" />
              <span>Void</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onOpenShortcuts}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          className="hidden sm:flex h-8 w-8 items-center justify-center border-r border-[var(--hairline)] text-[#8E8B82] transition-colors hover:bg-[#171714] hover:text-[#ECEAE2] shrink-0"
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleAudio}
          aria-pressed={audioEnabled}
          aria-label={audioEnabled ? 'Mute audio chime' : 'Enable audio chime'}
          title={audioEnabled ? 'Audio on' : 'Audio muted'}
          className={`flex h-8 w-8 items-center justify-center border-r border-[var(--hairline)] transition-colors shrink-0 ${
            audioEnabled
              ? 'bg-[#171714] text-[#FF4F17]'
              : 'text-[#8E8B82] hover:bg-[#171714] hover:text-[#ECEAE2]'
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
          className="flex h-8 w-8 items-center justify-center text-[#8E8B82] transition-colors hover:bg-[#171714] hover:text-[#ECEAE2] shrink-0"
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
