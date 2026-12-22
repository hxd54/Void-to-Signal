import {
  Download,
  HelpCircle,
  Layers,
  List,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PenLine,
  Plus,
  Redo2,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { WorkspaceViewMode } from './TopBar';

interface MobileBottomNavProps {
  viewMode: WorkspaceViewMode;
  onChangeViewMode: (next: WorkspaceViewMode) => void;
  onOpenQuickAdd: () => void;
  onOpenMore: () => void;
}

export function MobileBottomNav({
  viewMode,
  onChangeViewMode,
  onOpenQuickAdd,
  onOpenMore,
}: MobileBottomNavProps) {
  return (
    <nav
      aria-label="Primary mobile navigation"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--hairline)] bg-[#0B0B0A]/95 pb-safe md:hidden"
    >
      <div className="grid grid-cols-4 items-center px-1 pt-1 pb-1.5">
        <button
          type="button"
          onClick={() => onChangeViewMode('FIELD')}
          aria-current={viewMode === 'FIELD' ? 'page' : undefined}
          className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-[10px] text-[11px] font-medium transition-colors ${
            viewMode === 'FIELD' ? 'text-[#F26430]' : 'text-[#9D9A91]'
          }`}
        >
          <MapIcon className="h-[20px] w-[20px]" strokeWidth={viewMode === 'FIELD' ? 2.2 : 1.75} />
          <span>Map</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeViewMode('LEDGER')}
          aria-current={viewMode === 'LEDGER' ? 'page' : undefined}
          className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-[10px] text-[11px] font-medium transition-colors ${
            viewMode === 'LEDGER' ? 'text-[#F26430]' : 'text-[#9D9A91]'
          }`}
        >
          <List className="h-[20px] w-[20px]" strokeWidth={viewMode === 'LEDGER' ? 2.2 : 1.75} />
          <span>List</span>
        </button>

        <button
          type="button"
          onClick={onOpenQuickAdd}
          className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-[10px] text-[11px] font-medium text-[#F4F2EC] transition-colors active:bg-[#1C1C1A]"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#F26430] text-[#0B0B0A]">
            <Plus className="h-4 w-4" strokeWidth={2.4} />
          </span>
          <span>Add</span>
        </button>

        <button
          type="button"
          onClick={onOpenMore}
          className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-[10px] text-[11px] font-medium text-[#9D9A91] transition-colors active:bg-[#1C1C1A] active:text-[#F4F2EC]"
        >
          <MoreHorizontal className="h-[20px] w-[20px]" />
          <span>More</span>
        </button>
      </div>
    </nav>
  );
}

interface MoreOptionsSheetProps {
  open: boolean;
  audioEnabled: boolean;
  isFullscreen: boolean;
  savedMapsCount: number;
  canUndo: boolean;
  canRedo: boolean;
  onClose: () => void;
  onOpenMaps: () => void;
  onOpenExport: () => void;
  onStartEdit: () => void;
  onToggleAudio: () => void;
  onToggleFullscreen: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenShortcuts: () => void;
}

export function MoreOptionsSheet({
  open,
  audioEnabled,
  isFullscreen,
  savedMapsCount,
  canUndo,
  canRedo,
  onClose,
  onOpenMaps,
  onOpenExport,
  onStartEdit,
  onToggleAudio,
  onToggleFullscreen,
  onUndo,
  onRedo,
  onOpenShortcuts,
}: MoreOptionsSheetProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0B0B0A]/65 md:hidden"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="More options"
    >
      <div
        className="animate-sheet-up flex w-full max-h-[84dvh] flex-col rounded-t-[20px] border-t border-[var(--hairline-strong)] bg-[#1C1C1A] pb-[max(16px,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[#F4F2EC]/20" aria-hidden="true" />
        <div className="flex items-center justify-between border-b border-[var(--hairline)] px-5 py-3.5">
          <h2 className="text-[17px] font-semibold text-[#F4F2EC]">More</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="flex h-10 w-10 items-center justify-center rounded-[10px] text-[#9D9A91] hover:bg-[#262622] hover:text-[#F4F2EC]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto soft-scroll p-3 space-y-1.5">
          <div className="grid grid-cols-2 gap-2 pb-1.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={() => {
                onUndo();
                onClose();
              }}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-[var(--hairline)] bg-[#141413] text-[14px] font-medium text-[#F4F2EC] disabled:opacity-35"
            >
              <Undo2 className="h-4 w-4 text-[#9D9A91]" />
              Undo
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={() => {
                onRedo();
                onClose();
              }}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-[var(--hairline)] bg-[#141413] text-[14px] font-medium text-[#F4F2EC] disabled:opacity-35"
            >
              <Redo2 className="h-4 w-4 text-[#9D9A91]" />
              Redo
            </button>
          </div>

          {[
            {
              label: `Saved Maps${savedMapsCount > 0 ? ` (${savedMapsCount})` : ''}`,
              icon: <Layers className="h-4.5 w-4.5 text-[#9D9A91]" />,
              onClick: () => {
                onClose();
                onOpenMaps();
              },
            },
            {
              label: 'Export & Share',
              icon: <Download className="h-4.5 w-4.5 text-[#F26430]" />,
              onClick: () => {
                onClose();
                onOpenExport();
              },
            },
            {
              label: 'Edit Source Thoughts',
              icon: <PenLine className="h-4.5 w-4.5 text-[#9D9A91]" />,
              onClick: () => {
                onClose();
                onStartEdit();
              },
            },
            {
              label: audioEnabled ? 'Sound Effects: On' : 'Sound Effects: Off',
              icon: audioEnabled ? (
                <Volume2 className="h-4.5 w-4.5 text-[#5EA88A]" />
              ) : (
                <VolumeX className="h-4.5 w-4.5 text-[#9D9A91]" />
              ),
              onClick: () => {
                onToggleAudio();
              },
            },
            {
              label: isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen',
              icon: isFullscreen ? (
                <Minimize2 className="h-4.5 w-4.5 text-[#9D9A91]" />
              ) : (
                <Maximize2 className="h-4.5 w-4.5 text-[#9D9A91]" />
              ),
              onClick: () => {
                onClose();
                onToggleFullscreen();
              },
            },
            {
              label: 'Help & Shortcuts',
              icon: <HelpCircle className="h-4.5 w-4.5 text-[#9D9A91]" />,
              onClick: () => {
                onClose();
                onOpenShortcuts();
              },
            },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="flex min-h-[50px] w-full items-center gap-3.5 rounded-[12px] px-4 text-left text-[15px] font-medium text-[#F4F2EC] transition-colors active:bg-[#262622]"
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
