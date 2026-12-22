import {
  Download,
  Flashlight,
  HelpCircle,
  Layers,
  Maximize2,
  Minimize2,
  Moon,
  MoreHorizontal,
  PenLine,
  Plus,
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
  onOpenQuickAdd: () => void;
  onOpenMaps: () => void;
  onOpenShortcuts: () => void;
  onOpenMoreSheet: () => void;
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
  onOpenQuickAdd,
  onOpenMaps,
  onOpenShortcuts,
  onOpenMoreSheet,
  onToggleFloodlight,
  onToggleAudio,
  onToggleFullscreen,
  onOpenExport,
  onReturnToVoid,
}: TopBarProps) {
  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-3 px-4 pb-2 pt-[max(12px,env(safe-area-inset-top))] sm:px-6 sm:pt-4">
      {/* Left: Brand wordmark */}
      <button
        type="button"
        onClick={onStartEdit}
        disabled={mode === 'IGNITION'}
        className="pointer-events-auto flex min-h-[40px] items-center gap-1.5 whitespace-nowrap shrink-0 text-left disabled:opacity-55 warm-focus rounded-[8px]"
        title="Back to start"
      >
        <span className="font-brand text-[23px] sm:text-[26px] leading-none text-[#F4F2EC]">
          <span className="text-[#9D9A91]">Void</span>
          <span className="mx-1.5 inline-block text-[14px] text-[#F26430] align-middle">→</span>
          <span className="italic">Signal</span>
        </span>
      </button>

      {/* Center (Desktop Signal only): Map | List segmented switch */}
      {mode === 'SIGNAL' && (
        <div
          className="pointer-events-auto hidden md:flex items-center rounded-[10px] border border-[var(--hairline)] bg-[#1C1C1A]/95 p-0.5"
          role="tablist"
          aria-label="Switch view"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'FIELD'}
            onClick={() => onChangeViewMode('FIELD')}
            title="Map view (V)"
            className={`h-8 rounded-[8px] px-4 text-[13px] font-medium transition-colors whitespace-nowrap ${
              viewMode === 'FIELD'
                ? 'bg-[#2E2E2A] text-[#F4F2EC]'
                : 'text-[#9D9A91] hover:text-[#F4F2EC]'
            }`}
          >
            Map
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'LEDGER'}
            onClick={() => onChangeViewMode('LEDGER')}
            title="List view (V)"
            className={`h-8 rounded-[8px] px-4 text-[13px] font-medium transition-colors whitespace-nowrap ${
              viewMode === 'LEDGER'
                ? 'bg-[#2E2E2A] text-[#F4F2EC]'
                : 'text-[#9D9A91] hover:text-[#F4F2EC]'
            }`}
          >
            List
          </button>
        </div>
      )}

      {/* Right: Mobile minimal 2-zone header vs Desktop calm single-line actions */}
      {mode === 'SIGNAL' ? (
        <>
          {/* Mobile (< 768px): Void + More */}
          <div className="pointer-events-auto flex md:hidden items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onReturnToVoid}
              aria-label="Back to Void"
              className="warm-ghost-btn flex min-h-[40px] items-center gap-1.5 px-3 text-[13px] font-medium whitespace-nowrap"
            >
              <Moon className="h-4 w-4 text-[#9D9A91]" />
              <span>Void</span>
            </button>
            <button
              type="button"
              onClick={onOpenMoreSheet}
              aria-label="More options"
              className="warm-ghost-btn flex h-[40px] w-[40px] items-center justify-center text-[#F4F2EC]"
            >
              <MoreHorizontal className="h-4.5 w-4.5" />
            </button>
          </div>

          {/* Desktop (>= 768px): + Add, Maps, Export, Void, Fullscreen */}
          <div className="pointer-events-auto hidden md:flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenQuickAdd}
              className="warm-ghost-btn flex h-9 items-center gap-1.5 px-3 text-[13px] font-medium whitespace-nowrap"
              title="Add a new thought"
            >
              <Plus className="h-3.5 w-3.5 text-[#F26430]" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={onOpenMaps}
              className="warm-ghost-btn flex h-9 items-center gap-1.5 px-3 text-[13px] font-medium whitespace-nowrap"
              title="Saved maps"
            >
              <Layers className="h-3.5 w-3.5 text-[#9D9A91]" />
              <span>Maps</span>
              {savedMapsCount > 0 && (
                <span className="font-num text-[11px] text-[#9D9A91]">{savedMapsCount}</span>
              )}
            </button>
            <button
              type="button"
              onClick={onOpenExport}
              className="warm-ghost-btn flex h-9 items-center gap-1.5 px-3 text-[13px] font-medium whitespace-nowrap"
              title="Export & share"
            >
              <Download className="h-3.5 w-3.5 text-[#9D9A91]" />
              <span>Export</span>
            </button>
            <button
              type="button"
              onClick={onReturnToVoid}
              className="warm-ghost-btn flex h-9 items-center gap-1.5 px-3 text-[13px] font-medium text-[#9D9A91] hover:text-[#F4F2EC] whitespace-nowrap"
              title="Return to flashlight view"
            >
              <Moon className="h-3.5 w-3.5" />
              <span>Void</span>
            </button>
            <button
              type="button"
              onClick={onToggleAudio}
              aria-pressed={audioEnabled}
              aria-label={audioEnabled ? 'Mute sound' : 'Turn on sound'}
              title={audioEnabled ? 'Sound on' : 'Sound muted'}
              className={`warm-ghost-btn flex h-9 w-9 items-center justify-center ${
                audioEnabled ? 'text-[#F26430]' : 'text-[#9D9A91] hover:text-[#F4F2EC]'
              }`}
            >
              {audioEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onOpenShortcuts}
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              className="warm-ghost-btn flex h-9 w-9 items-center justify-center text-[#9D9A91] hover:text-[#F4F2EC]"
            >
              <HelpCircle className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-pressed={isFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
              className="warm-ghost-btn flex h-9 w-9 items-center justify-center text-[#9D9A91] hover:text-[#F4F2EC]"
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          </div>
        </>
      ) : (
        /* SWEEP / IGNITION top controls */
        <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onStartEdit}
            disabled={mode === 'IGNITION'}
            title="Edit thoughts"
            className="warm-ghost-btn flex min-h-[40px] sm:h-9 items-center gap-1.5 px-3 text-[13px] font-medium disabled:opacity-40 whitespace-nowrap"
          >
            <PenLine className="h-3.5 w-3.5 text-[#9D9A91]" />
            <span className="hidden sm:inline">Edit</span>
          </button>
          <button
            type="button"
            onClick={onToggleFloodlight}
            disabled={mode === 'IGNITION'}
            title="Toggle light (L)"
            aria-pressed={floodlight}
            className={`flex min-h-[40px] sm:h-9 items-center gap-1.5 rounded-[10px] border px-3 text-[13px] font-medium transition-colors disabled:opacity-40 whitespace-nowrap ${
              floodlight
                ? 'border-[#F4F2EC] bg-[#F4F2EC] text-[#0B0B0A]'
                : 'border-[var(--hairline)] bg-[#1C1C1A]/80 text-[#F4F2EC] hover:border-[var(--hairline-strong)]'
            }`}
          >
            <Flashlight className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Light On</span>
          </button>
          <button
            type="button"
            onClick={onToggleAudio}
            aria-pressed={audioEnabled}
            aria-label={audioEnabled ? 'Mute sound' : 'Turn on sound'}
            title={audioEnabled ? 'Sound on' : 'Sound muted'}
            className={`warm-ghost-btn flex h-[40px] w-[40px] sm:h-9 sm:w-9 items-center justify-center ${
              audioEnabled ? 'text-[#F26430]' : 'text-[#9D9A91] hover:text-[#F4F2EC]'
            }`}
          >
            {audioEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
            className="warm-ghost-btn hidden sm:flex h-9 w-9 items-center justify-center text-[#9D9A91] hover:text-[#F4F2EC]"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      )}
    </header>
  );
}
