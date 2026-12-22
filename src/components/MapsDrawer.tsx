import { useEffect, useRef, useState } from 'react';
import { Check, Download, FolderOpen, Pencil, Trash2, Upload, X } from 'lucide-react';
import type { SavedMapRecord } from '../utils/storage';

interface MapsDrawerProps {
  open: boolean;
  maps: SavedMapRecord[];
  activeMapId: string | null;
  onClose: () => void;
  onSelectMap: (record: SavedMapRecord) => void;
  onRenameMap: (id: string, nextTitle: string) => void;
  onDeleteMap: (id: string) => void;
  onBackupAll: () => void;
  onImportFile: (file: File) => Promise<{ ok: true; message: string } | { ok: false; error: string }>;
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
  onBackupAll,
  onImportFile,
}: MapsDrawerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setEditingId(null);
      setImportError(null);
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

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    setImporting(true);
    try {
      const result = await onImportFile(file);
      if (!result.ok) {
        setImportError(result.error);
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0B0B0A]/65 md:items-stretch md:justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="maps-drawer-title"
    >
      <div
        className="animate-drawer-in flex w-full max-h-[84dvh] flex-col rounded-t-[20px] border-t border-[var(--hairline-strong)] bg-[#1C1C1A] pb-[max(16px,env(safe-area-inset-bottom))] md:h-full md:max-h-none md:max-w-[420px] md:rounded-none md:rounded-l-[16px] md:border-t-0 md:border-l md:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[#F4F2EC]/20 md:hidden" aria-hidden="true" />
        <div className="flex items-center justify-between border-b border-[var(--hairline)] px-5 py-4">
          <div className="min-w-0">
            <h2
              id="maps-drawer-title"
              className="text-[19px] font-semibold tracking-[-0.015em] text-[#F4F2EC]"
            >
              Saved Maps
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#9D9A91]">
              {maps.length} of 15 stored in this browser
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="warm-ghost-btn flex h-10 w-10 md:h-9 md:w-9 shrink-0 items-center justify-center rounded-[10px] text-[#9D9A91] hover:text-[#F4F2EC]"
            aria-label="Close saved maps"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Backup & Import controls + honest browser storage notice */}
        <div className="border-b border-[var(--hairline)] px-4 py-3 space-y-2.5 bg-[#181816]">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={onBackupAll}
              disabled={maps.length === 0}
              className="warm-ghost-btn flex min-h-[42px] items-center justify-center gap-1.5 rounded-[10px] px-3 text-[12.5px] font-medium whitespace-nowrap disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 text-[#5EA88A] shrink-0" />
              Backup All Maps (.json)
            </button>
            <button
              type="button"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
              className="warm-ghost-btn flex min-h-[42px] items-center justify-center gap-1.5 rounded-[10px] px-3 text-[12.5px] font-medium whitespace-nowrap disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5 text-[#F26430] shrink-0" />
              {importing ? 'Importing…' : 'Import JSON'}
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleFileChange(e)}
            className="sr-only"
            aria-label="Import Void to Signal JSON file"
          />

          {importError && (
            <p
              role="alert"
              className="rounded-[9px] border border-[#D96B6B]/35 bg-[#D96B6B]/10 px-3 py-2 text-[12px] leading-relaxed text-[#F4F2EC]"
            >
              {importError}
            </p>
          )}

          <p className="text-[11.5px] leading-relaxed text-[#9D9A91]">
            Saved in this browser — clearing site data or long inactivity in Safari can remove it. Download a Backup (.json) to keep maps permanently.
          </p>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto soft-scroll p-4">
          {pickUpCandidate && (
            <button
              type="button"
              onClick={() => {
                onSelectMap(pickUpCandidate);
                onClose();
              }}
              className="flex min-h-[54px] w-full items-center justify-between gap-3 rounded-[12px] border border-[#5EA88A]/35 bg-[#5EA88A]/10 px-4 py-3 text-left transition-colors hover:border-[#5EA88A]/65"
            >
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-[#5EA88A]">
                  Continue where you left off
                </div>
                <p className="mt-0.5 truncate text-[14px] font-medium text-[#F4F2EC]">
                  {pickUpCandidate.title}
                </p>
              </div>
              <span className="shrink-0 font-mono-signal text-[12px] text-[#5EA88A]">
                {getActionStats(pickUpCandidate).unfinished} left
              </span>
            </button>
          )}

          {maps.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center">
              <FolderOpen className="h-6 w-6 text-[#9D9A91]/55" />
              <p className="text-[14.5px] font-medium text-[#F4F2EC]">No saved maps yet</p>
              <p className="max-w-[260px] text-[13px] leading-relaxed text-[#9D9A91]">
                Every organized map is saved automatically on this device, or import a JSON backup above.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {maps.map((record) => {
                const isActive = record.id === activeMapId;
                const stats = getActionStats(record);
                const isEditing = editingId === record.id;

                return (
                  <li
                    key={record.id}
                    className={`rounded-[12px] border transition-colors ${
                      isActive
                        ? 'border-[#F26430]/50 bg-[#23221F]'
                        : 'border-[var(--hairline)] bg-[#161614] hover:border-[var(--hairline-strong)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 px-3.5 py-3">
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
                            className="flex items-center gap-2"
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
                              className="w-full rounded-[8px] border border-[#F26430] bg-[#141413] px-2.5 py-1.5 text-base sm:text-[13.5px] font-medium text-[#F4F2EC] outline-none"
                              aria-label="Rename saved map"
                            />
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => commitRename(record.id)}
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#F4F2EC] text-[#0B0B0A]"
                              aria-label="Confirm rename"
                            >
                              <Check className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-2">
                              {isActive && (
                                <span
                                  className="h-1.5 w-1.5 rounded-full bg-[#F26430] shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <p className="truncate text-[14.5px] font-medium text-[#F4F2EC]">
                                {record.title}
                              </p>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-[#9D9A91]">
                              <span>{formatRelativeTime(record.updatedAt)}</span>
                              <span>·</span>
                              <span className="font-mono-signal">{record.graph.nodes.length} items</span>
                              {stats.total > 0 && (
                                <>
                                  <span>·</span>
                                  <span
                                    className={`font-mono-signal ${
                                      stats.done === stats.total ? 'text-[#5EA88A]' : 'text-[#F4F2EC]/80'
                                    }`}
                                  >
                                    {stats.done}/{stats.total} done
                                  </span>
                                </>
                              )}
                            </div>
                          </>
                        )}
                      </button>

                      {!isEditing && (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(record.id);
                              setDraftTitle(record.title);
                            }}
                            className="flex h-10 w-10 md:h-8 md:w-8 items-center justify-center rounded-[8px] text-[#9D9A91] hover:bg-[#262622] hover:text-[#F4F2EC]"
                            aria-label={`Rename ${record.title}`}
                            title="Rename"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteMap(record.id);
                            }}
                            className="flex h-10 w-10 md:h-8 md:w-8 items-center justify-center rounded-[8px] text-[#9D9A91] hover:bg-[#D96B6B]/14 hover:text-[#D96B6B]"
                            aria-label={`Delete ${record.title}`}
                            title="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
