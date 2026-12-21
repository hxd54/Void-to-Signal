import { useEffect } from 'react';
import { X } from 'lucide-react';

interface ShortcutsOverlayProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string; label: string }>;
}> = [
  {
    title: 'Navigation & Views',
    items: [
      { keys: 'V', label: 'Toggle [FIELD] / [LEDGER] view' },
      { keys: 'F', label: 'Toggle fullscreen' },
      { keys: 'L', label: 'Toggle floodlight (Sweep / Chaos)' },
      { keys: 'Ctrl / Cmd + 0', label: 'Fit constellation to frame' },
      { keys: 'Ctrl / Cmd + / -', label: 'Zoom in / out' },
    ],
  },
  {
    title: 'Editing & Linking',
    items: [
      { keys: 'C', label: 'Toggle Quick Link mode' },
      { keys: 'Shift + Click', label: 'Keep source locked while linking' },
      { keys: 'Double-click card', label: 'Edit slip title inline' },
      { keys: 'Double-click canvas', label: 'Drop a new slip at cursor' },
      { keys: 'Ctrl / Cmd + Z', label: 'Undo last change' },
      { keys: 'Ctrl / Cmd + Shift + Z', label: 'Redo change' },
      { keys: 'Del / Backspace', label: 'Delete selected slip or unlink edge' },
      { keys: 'Esc', label: 'Cancel / close active mode' },
    ],
  },
];

export function ShortcutsOverlay({ open, onClose }: ShortcutsOverlayProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#090908]/78 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-title"
    >
      <div
        className="animate-drawer-in w-full max-w-[540px] border border-[var(--hairline-strong)] bg-[#121210]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--hairline)] px-5 py-4">
          <div>
            <h2
              id="shortcuts-title"
              className="font-editorial text-[26px] leading-none text-[#ECEAE2]"
            >
              Keyboard <span className="italic">Index</span>
            </h2>
            <p className="mt-1 font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
              HXD / QUICK REFERENCE
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="instrument-ghost-btn flex h-8 w-8 items-center justify-center text-[#8E8B82] hover:text-[#ECEAE2]"
            aria-label="Close keyboard shortcuts"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-6 p-5 sm:grid-cols-2">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-2.5">
              <p className="border-b border-[var(--hairline)] pb-1.5 font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
                {group.title}
              </p>
              <div className="space-y-2">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-start justify-between gap-3 text-[12px]"
                  >
                    <span className="leading-snug text-[#ECEAE2]/86">{item.label}</span>
                    <kbd className="shrink-0 border border-[var(--hairline-strong)] bg-[#090908] px-1.5 py-0.5 font-mono-signal text-[9.5px] uppercase tracking-[0.06em] text-[#FF4F17]">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
