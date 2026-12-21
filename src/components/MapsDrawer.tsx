import { useEffect, useState } from 'react';
import { Check, FolderOpen, Pencil, Trash2, X } from 'lucide-react';
import type { SavedMapRecord } from '../utils/storage';

interface MapsDrawerProps {
  open: boolean;
  maps: SavedMapRecord[];
  activeMapId: string | null;
  onClose: () => void;
  onSelectMap: (record: SavedMapRecord) => void;
  onRenameMap: (id: string, nextTitle: string) => void;
  onDeleteMap: (id: string) => void;
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getActionStats(record: SavedMapRecord): { total: number; done: number; unfinished: number } {
  const actionIds = record.graph.nodes.filter((n) => n.isAction).map((n) => n.id);
  const doneSet = new Set(record.completedActionIds);
  const done = actionIds.filter((id) => doneSet.has(id)).length;
  return { total: actionIds.length, done, unfinished: Math.max(0, actionIds.length - done) };
}

export function MapsDrawer({
  open,
  maps,
  activeMapId,
  onClose,
  onSelectMap,
  onRenameMap,
  onDeleteMap,
}: MapsDrawerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  useEffect(() => {
    if (!open) {
      setEditingId(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingId) {
          setEditingId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, editingId, onClose]);

  if (!open) return null;

  const pickUpCandidate = maps.find((m) => getActionStats(m).unfinished > 0) ?? null;

  const commitRename = (id: string) => {
    const clean = draftTitle.trim();
    if (clean) {
      onRenameMap(id, clean);
    }
    setEditingId(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#090908]/70"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="maps-drawer-title"
    >
      <div
        className="animate-drawer-in flex h-full w-full max-w-[420px] flex-col border-l border-[var(--hairline-strong)] bg-[#121210]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--hairline)] px-5 py-4">
          <div className="min-w-0">
            <h2
              id="maps-drawer-title"
              className="font-editorial text-[26px] leading-none text-[#ECEAE2]"
            >
              Saved <span className="italic">Index</span>
            </h2>
            <p className="mt-1 font-mono-signal text-[10px] uppercase tracking-[0.16em] text-[#8E8B82]">
              {String(maps.length).padStart(2, '0')} / 15 local sheets
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="instrument-ghost-btn flex h-8 w-8 shrink-0 items-center justify-center text-[#8E8B82] hover:text-[#ECEAE2]"
            aria-label="Close saved maps"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto signal-scroll p-4">
          {pickUpCandidate && (
            <button
              type="button"
              onClick={() => {
                onSelectMap(pickUpCandidate);
                onClose();
              }}
              className="flex w-full items-center justify-between gap-3 border border-[#A3B18A]/55 bg-[#A3B18A]/10 px-3.5 py-2.5 text-left transition-colors hover:border-[#A3B18A]"
            >
              <div className="min-w-0">
                <div className="font-mono-signal text-[9.5px] uppercase tracking-[0.14em] text-[#A3B18A]">
                  Pick up unfinished steps
                </div>
                <p className="mt-0.5 truncate text-[13px] font-medium text-[#ECEAE2]">
                  {pickUpCandidate.title}
                </p>
              </div>
              <span className="shrink-0 font-mono-signal text-[10.5px] text-[#A3B18A]">
                {getActionStats(pickUpCandidate).unfinished} LEFT
              </span>
            </button>
          )}

          {maps.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center">
              <FolderOpen className="h-6 w-6 text-[#8E8B82]/50" />
              <p className="text-[13.5px] font-medium text-[#ECEAE2]">Archive empty</p>
              <p className="max-w-[240px] font-mono-signal text-[10.5px] leading-relaxed text-[#8E8B82]">
                Organized sheets are stored automatically in this browser.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--hairline)] border-y border-[var(--hairline)]">
              {maps.map((record, idx) => {
                const isActive = record.id === activeMapId;
                const stats = getActionStats(record);
                const isEditing = editingId === record.id;

                return (
                  <li
                    key={record.id}
                    className={`transition-colors ${
                      isActive ? 'bg-[#171714] border-l-2 border-l-[#FF4F17]' : 'hover:bg-[#171714]/60'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 px-3 py-3">
                      <span className="mt-0.5 font-mono-signal text-[10px] text-[#8E8B82]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (!isEditing) {
                            onSelectMap(record);
                            onClose();
                          }
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        {isEditing ? (
                          <div
                            className="flex items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="text"
                              autoFocus
                              value={draftTitle}
                              onChange={(e) => setDraftTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitRename(record.id);
                                } else if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  setEditingId(null);
                                }
                              }}
                              onBlur={() => commitRename(record.id)}
                              maxLength={60}
                              className="w-full border border-[#FF4F17] bg-[#090908] px-2 py-1 text-[13px] font-medium text-[#ECEAE2] outline-none"
                              aria-label="Rename saved map"
                            />
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => commitRename(record.id)}
                              className="flex h-7 w-7 shrink-0 items-center justify-center bg-[#ECEAE2] text-[#090908]"
                              aria-label="Confirm rename"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <p className="truncate text-[13.5px] font-medium text-[#ECEAE2]">
                              {record.title}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono-signal text-[10px] text-[#8E8B82]">
                              <span>{formatRelativeTime(record.updatedAt)}</span>
                              <span>{String(record.graph.nodes.length).padStart(2, '0')} slips</span>
                              {stats.total > 0 && (
                                <span
                                  className={
                                    stats.done === stats.total ? 'text-[#A3B18A]' : 'text-[#ECEAE2]/75'
                                  }
                                >
                                  {stats.done}/{stats.total} cleared
                                </span>
                              )}
                            </div>
                          </>
                        )}
                      </button>

                      {!isEditing && (
                        <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(record.id);
                              setDraftTitle(record.title);
                            }}
                            className="flex h-7 w-7 items-center justify-center text-[#8E8B82] hover:bg-[#090908] hover:text-[#ECEAE2]"
                            aria-label={`Rename ${record.title}`}
                            title="Rename"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteMap(record.id);
                            }}
                            className="flex h-7 w-7 items-center justify-center text-[#8E8B82] hover:bg-[#FF4F17]/15 hover:text-[#FF4F17]"
                            aria-label={`Delete ${record.title}`}
                            title="Delete"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
