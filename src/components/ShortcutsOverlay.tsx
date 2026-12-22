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
      { keys: 'V', label: 'Switch between Map and List view' },
      { keys: 'F', label: 'Toggle fullscreen' },
      { keys: 'L', label: 'Toggle soft light in Void view' },
      { keys: 'Ctrl / Cmd + 0', label: 'Fit all thoughts on screen' },
      { keys: 'Ctrl / Cmd + / -', label: 'Zoom in or out' },
    ],
  },
  {
    title: 'Editing & Linking',
    items: [
      { keys: 'C', label: 'Toggle Connect mode' },
      { keys: 'Shift + Click', label: 'Link one thought to several others' },
      { keys: 'Double-click card', label: 'Edit card title inline' },
      { keys: 'Double-click map', label: 'Add a new thought right there' },
      { keys: 'Ctrl / Cmd + Z', label: 'Undo last change' },
      { keys: 'Ctrl / Cmd + Shift + Z', label: 'Redo change' },
      { keys: 'Del / Backspace', label: 'Delete selected card or link' },
      { keys: 'Esc', label: 'Cancel or close active panel' },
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0B0B0A]/70 md:items-center md:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-title"
    >
      <div
        className="animate-sheet-up md:animate-drawer-in flex max-h-[84dvh] w-full flex-col rounded-t-[20px] border-t border-[var(--hairline-strong)] bg-[#1C1C1A] pb-[max(16px,env(safe-area-inset-bottom))] md:max-w-[560px] md:rounded-[16px] md:border md:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[#F4F2EC]/20 md:hidden" aria-hidden="true" />
        <div className="flex items-center justify-between border-b border-[var(--hairline)] px-5 py-4">
          <div>
            <h2
              id="shortcuts-title"
              className="text-[19px] font-semibold tracking-[-0.015em] text-[#F4F2EC]"
            >
              Shortcuts &amp; Tips
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#9D9A91]">
              On phones, pinch to zoom and tap any card to edit or link.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="warm-ghost-btn flex h-10 w-10 md:h-9 md:w-9 shrink-0 items-center justify-center rounded-[10px] text-[#9D9A91] hover:text-[#F4F2EC]"
            aria-label="Close shortcuts"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="grid gap-6 overflow-y-auto soft-scroll p-5 sm:grid-cols-2">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-3">
              <p className="border-b border-[var(--hairline)] pb-2 text-[13px] font-medium text-[#9D9A91]">
                {group.title}
              </p>
              <div className="space-y-2.5">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-start justify-between gap-3 text-[13px]"
                  >
                    <span className="leading-snug text-[#F4F2EC]/88">{item.label}</span>
                    <kbd className="shrink-0 rounded-[6px] border border-[var(--hairline-strong)] bg-[#141413] px-2 py-0.5 font-mono-signal text-[11px] text-[#F26430]">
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
