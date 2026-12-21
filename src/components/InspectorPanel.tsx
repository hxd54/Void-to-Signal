import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  GripVertical,
  Link2,
  Pencil,
  Plus,
  Search,
  Split,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import {
  EFFORT_OPTIONS,
  KIND_CODE_MAP,
  KIND_GLYPH_MAP,
  RELATION_PRESETS,
  ROUTINE_CADENCES,
  ROUTINE_TIME_WINDOWS,
  SIGNAL_KINDS,
  WEEKDAY_LABELS,
  createDefaultRoutineConfig,
  getLast7DateKeys,
  isRoutineDoneToday,
  type ChecklistItem,
  type EffortEstimate,
  type RoutineConfig,
  type SignalEdge,
  type SignalGraph,
  type SignalKind,
} from '../../shared/schema';

interface InspectorPanelProps {
  graph: SignalGraph;
  nodeId: string | null;
  completedActionIds: Set<string>;
  autoEditNodeId?: string | null;
  focusLinkSearchSeq?: number;
  onAutoEditHandled?: () => void;
  onClose: () => void;
  onSelectNode: (id: string, centerCamera?: boolean) => void;
  onToggleAction: (id: string) => void;
  onToggleRoutineToday: (id: string) => void;
  onUpdateRoutine: (id: string, routine: RoutineConfig) => void;
  onRetagNode: (id: string, nextKind: SignalKind) => void;
  onEditNode: (id: string, label: string, detail: string, notes?: string) => void;
  onSetPriority: (id: string, priority: 1 | 2 | 3) => void;
  onSetEffort: (id: string, effort: EffortEstimate | undefined) => void;
  onUpdateChecklist: (id: string, checklist: ChecklistItem[]) => void;
  onPromoteChecklistItem: (nodeId: string, itemId: string) => void;
  onDuplicateNode: (id: string) => void;
  onSplitLinesIntoCards: (id: string) => void;
  onDeleteNode: (id: string) => void;
  onAddEdge: (from: string, to: string, relation?: string) => void;
  onRemoveEdge: (edgeId: string) => void;
  onReverseEdge: (edgeId: string) => void;
  onUpdateEdge: (edgeId: string, patch: Partial<Pick<SignalEdge, 'relation' | 'bidirectional'>>) => void;
  onCreateLinkedNode: (sourceId: string, kind: SignalKind, direction: 'out' | 'in', label?: string) => void;
  onStartFocus15: (id: string) => void;
}

const PRIORITY_BUTTONS: Array<{ value: 1 | 2 | 3; label: string }> = [
  { value: 1, label: 'P1' },
  { value: 2, label: 'P2' },
  { value: 3, label: 'P3' },
];

export function InspectorPanel({
  graph,
  nodeId,
  completedActionIds,
  autoEditNodeId,
  focusLinkSearchSeq,
  onAutoEditHandled,
  onClose,
  onSelectNode,
  onToggleAction,
  onToggleRoutineToday,
  onUpdateRoutine,
  onRetagNode,
  onEditNode,
  onSetPriority,
  onSetEffort,
  onUpdateChecklist,
  onPromoteChecklistItem,
  onDuplicateNode,
  onSplitLinesIntoCards,
  onDeleteNode,
  onAddEdge,
  onRemoveEdge,
  onReverseEdge,
  onUpdateEdge,
  onCreateLinkedNode,
  onStartFocus15,
}: InspectorPanelProps) {
  const [editing, setEditing] = useState(false);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftDetail, setDraftDetail] = useState('');
  const [draftNotes, setDraftNotes] = useState('');

  const [newSubText, setNewSubText] = useState('');
  const [dragSubIdx, setDragSubIdx] = useState<number | null>(null);

  const [linkQuery, setLinkQuery] = useState('');
  const [linkDirection, setLinkDirection] = useState<'out' | 'in'>('out');
  const linkSearchRef = useRef<HTMLInputElement | null>(null);

  const node = nodeId ? graph.nodes.find((n) => n.id === nodeId) ?? null : null;

  useEffect(() => {
    if (!node) {
      setEditing(false);
      return;
    }
    setDraftLabel(node.label);
    setDraftDetail(node.detail);
    setDraftNotes(node.notes ?? '');
    if (autoEditNodeId && autoEditNodeId === node.id) {
      setEditing(true);
      onAutoEditHandled?.();
    } else {
      setEditing(false);
    }
  }, [node?.id, autoEditNodeId, onAutoEditHandled]);

  useEffect(() => {
    if (focusLinkSearchSeq && node) {
      requestAnimationFrame(() => linkSearchRef.current?.focus());
    }
  }, [focusLinkSearchSeq, node]);

  const clusterById = useMemo(
    () => new Map(graph.clusters.map((c) => [c.id, c])),
    [graph.clusters]
  );

  const linkCandidates = useMemo(() => {
    if (!node) return [];
    const q = linkQuery.trim().toLowerCase();
    return graph.nodes
      .filter((n) => n.id !== node.id)
      .filter((n) => {
        if (!q) return true;
        const kind = clusterById.get(n.clusterId)?.kind ?? 'signal';
        return (
          n.label.toLowerCase().includes(q) ||
          n.detail.toLowerCase().includes(q) ||
          KIND_CODE_MAP[kind].toLowerCase().includes(q) ||
          kind.includes(q)
        );
      })
      .slice(0, 6);
  }, [graph.nodes, node, linkQuery, clusterById]);

  const last7Keys = useMemo(() => getLast7DateKeys(), []);

  if (!nodeId || !node) return null;

  const cluster = clusterById.get(node.clusterId);
  const currentKind: SignalKind = cluster?.kind ?? 'signal';
  const isBlocker = currentKind === 'blocker';
  const isRoutine = currentKind === 'routine';
  const isDone = isRoutine
    ? isRoutineDoneToday(node.routine)
    : node.isAction && completedActionIds.has(node.id);
  const routineCfg = node.routine ?? createDefaultRoutineConfig();

  const checklist = node.checklist ?? [];
  const subDoneCount = checklist.filter((i) => i.done).length;

  const outgoing = graph.edges
    .filter((e) => e.from === node.id)
    .map((e) => ({
      edge: e,
      target: graph.nodes.find((n) => n.id === e.to),
    }))
    .filter((item): item is { edge: SignalEdge; target: NonNullable<typeof item.target> } =>
      Boolean(item.target)
    );

  const incoming = graph.edges
    .filter((e) => e.to === node.id)
    .map((e) => ({
      edge: e,
      source: graph.nodes.find((n) => n.id === e.from),
    }))
    .filter((item): item is { edge: SignalEdge; source: NonNullable<typeof item.source> } =>
      Boolean(item.source)
    );

  const actionNodes = graph.nodes.filter((n) => n.isAction);
  const doneCount = actionNodes.filter((n) => completedActionIds.has(n.id)).length;

  const canSplit =
    `${node.detail}\n${node.notes ?? ''}`
      .split(/\r?\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2).length >= 2;

  const handleSaveEdit = () => {
    const cleanLabel = draftLabel.trim().slice(0, 80);
    const cleanDetail = draftDetail.trim().slice(0, 220) || cleanLabel;
    const cleanNotes = draftNotes.trim().slice(0, 2000) || undefined;
    if (cleanLabel) {
      onEditNode(node.id, cleanLabel, cleanDetail, cleanNotes);
    }
    setEditing(false);
  };

  const handleAddChecklist = () => {
    const text = newSubText.trim().slice(0, 120);
    if (!text) return;
    const item: ChecklistItem = {
      id: `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      text,
      done: false,
    };
    onUpdateChecklist(node.id, [...checklist, item]);
    setNewSubText('');
  };

  const handleReorderChecklist = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    const next = [...checklist];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onUpdateChecklist(node.id, next);
  };

  const toggleRoutineDay = (dayIdx: number) => {
    const current = routineCfg.days && routineCfg.days.length > 0 ? [...routineCfg.days] : [1, 2, 3, 4, 5];
    const next = current.includes(dayIdx)
      ? current.filter((d) => d !== dayIdx)
      : [...current, dayIdx].sort((a, b) => a - b);
    onUpdateRoutine(node.id, {
      ...routineCfg,
      cadence: 'custom',
      days: next.length > 0 ? next : [dayIdx],
    });
  };

  return (
    <aside
      className="animate-drawer-in fixed right-4 bottom-[84px] top-[102px] z-30 flex w-[calc(100vw-32px)] max-w-[368px] flex-col border border-[var(--hairline-strong)] bg-[#171714] sm:right-6 sm:top-[112px] sm:bottom-[88px]"
      aria-label="Node inspector"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[var(--hairline)] px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 font-mono-signal text-[10px] uppercase tracking-[0.16em]">
            <span className={isBlocker || node.priority === 1 ? 'text-[#FF4F17]' : 'text-[#8E8B82]'}>
              [{KIND_CODE_MAP[currentKind]}] {KIND_GLYPH_MAP[currentKind]}
            </span>
            {node.priority === 1 && !isDone && (
              <span className="border border-[#FF4F17] px-1 text-[9px] text-[#FF4F17]">P1</span>
            )}
            <span className="text-[#8E8B82]/50">/</span>
            <span className="truncate text-[#8E8B82]">{cluster?.label ?? 'Signal'}</span>
          </div>

          {editing ? (
            <input
              type="text"
              autoFocus
              value={draftLabel}
              onChange={(e) => setDraftLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSaveEdit();
                } else if (e.key === 'Escape') {
                  setDraftLabel(node.label);
                  setDraftDetail(node.detail);
                  setDraftNotes(node.notes ?? '');
                  setEditing(false);
                }
              }}
              maxLength={80}
              placeholder="Card title…"
              className="mt-2 w-full border border-[#FF4F17] bg-[#090908] px-2.5 py-1.5 text-[14px] font-medium text-[#ECEAE2] outline-none"
              aria-label="Edit card title"
            />
          ) : (
            <h3
              onDoubleClick={() => {
                setDraftLabel(node.label);
                setDraftDetail(node.detail);
                setDraftNotes(node.notes ?? '');
                setEditing(true);
              }}
              title="Double-click to edit"
              className={`mt-1.5 cursor-text font-editorial text-[24px] leading-[1.08] ${
                isDone ? 'text-[#8E8B82] line-through' : 'text-[#ECEAE2]'
              }`}
            >
              {node.label}
            </h3>
          )}
        </div>

        <div className="flex shrink-0 items-center border border-[var(--hairline)] bg-[#090908]">
          {!editing && (
            <button
              type="button"
              onClick={() => {
                setDraftLabel(node.label);
                setDraftDetail(node.detail);
                setDraftNotes(node.notes ?? '');
                setEditing(true);
              }}
              className="flex h-7 w-7 items-center justify-center border-r border-[var(--hairline)] text-[#8E8B82] hover:bg-[#121210] hover:text-[#ECEAE2]"
              aria-label="Edit thought"
              title="Edit text"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onDeleteNode(node.id)}
            className="flex h-7 w-7 items-center justify-center border-r border-[var(--hairline)] text-[#8E8B82] hover:bg-[#FF4F17]/15 hover:text-[#FF4F17]"
            aria-label="Delete thought"
            title="Delete slip (Backspace)"
          >
            <Trash2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center text-[#8E8B82] hover:bg-[#121210] hover:text-[#ECEAE2]"
            aria-label="Close inspector"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto signal-scroll px-4 py-3.5 space-y-4">
        {editing && (
          <div className="space-y-2.5 border border-[var(--hairline)] bg-[#121210] p-3">
            <label className="block font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
              Detail Summary
            </label>
            <textarea
              value={draftDetail}
              onChange={(e) => setDraftDetail(e.target.value)}
              rows={2}
              maxLength={220}
              placeholder="Short context…"
              className="w-full resize-none border border-[var(--hairline)] bg-[#090908] px-2.5 py-1.5 text-[12.5px] leading-relaxed text-[#ECEAE2] outline-none focus:border-[#FF4F17]"
            />
            <label className="block font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
              Extended Notes
            </label>
            <textarea
              value={draftNotes}
              onChange={(e) => setDraftNotes(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSaveEdit();
                } else if (e.key === 'Escape') {
                  setEditing(false);
                }
              }}
              rows={3}
              maxLength={2000}
              placeholder="Longer notes, links, or multi-line items to split…"
              className="w-full resize-y border border-[var(--hairline)] bg-[#090908] px-2.5 py-1.5 text-[12.5px] leading-relaxed text-[#ECEAE2] outline-none focus:border-[#FF4F17]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-2.5 py-1 font-mono-signal text-[10px] uppercase tracking-[0.1em] text-[#8E8B82] hover:text-[#ECEAE2]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={!draftLabel.trim()}
                className="instrument-primary-btn px-3 py-1 font-mono-signal text-[10px] uppercase tracking-[0.12em] disabled:opacity-40"
              >
                Save
              </button>
            </div>
          </div>
        )}

        {/* Classification + Quick conversions */}
        <div className="space-y-2">
          <p className="font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
            Classification
          </p>
          <div className="grid grid-cols-3 gap-1" role="group" aria-label="Retag node category">
            {SIGNAL_KINDS.map((kind) => {
              const active = currentKind === kind;
              const isBlk = kind === 'blocker';
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => {
                    if (!active) onRetagNode(node.id, kind);
                  }}
                  aria-pressed={active}
                  className={`border px-2 py-1 font-mono-signal text-[10px] uppercase tracking-[0.06em] transition-colors whitespace-nowrap ${
                    active
                      ? isBlk
                        ? 'border-[#FF4F17] bg-[#FF4F17] text-[#090908]'
                        : 'border-[#ECEAE2] bg-[#ECEAE2] text-[#090908]'
                      : 'border-[var(--hairline)] bg-[#121210] text-[#8E8B82] hover:border-[var(--hairline-strong)] hover:text-[#ECEAE2]'
                  }`}
                >
                  [{KIND_CODE_MAP[kind]}]
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-1 pt-0.5">
            {currentKind !== 'action' && (
              <button
                type="button"
                onClick={() => onRetagNode(node.id, 'action')}
                className="instrument-ghost-btn px-2 py-1 font-mono-signal text-[9.5px] uppercase tracking-[0.08em]"
              >
                → Make Action
              </button>
            )}
            {currentKind !== 'routine' && (
              <button
                type="button"
                onClick={() => onRetagNode(node.id, 'routine')}
                className="instrument-ghost-btn px-2 py-1 font-mono-signal text-[9.5px] uppercase tracking-[0.08em]"
              >
                → Make Routine
              </button>
            )}
            <button
              type="button"
              onClick={() => onDuplicateNode(node.id)}
              className="instrument-ghost-btn flex items-center gap-1 px-2 py-1 font-mono-signal text-[9.5px] uppercase tracking-[0.08em]"
            >
              <Copy className="h-2.5 w-2.5" />
              Duplicate
            </button>
            {canSplit && (
              <button
                type="button"
                onClick={() => onSplitLinesIntoCards(node.id)}
                className="instrument-ghost-btn flex items-center gap-1 px-2 py-1 font-mono-signal text-[9.5px] uppercase tracking-[0.08em]"
                title="Split multi-line detail/notes into linked sibling cards"
              >
                <Split className="h-2.5 w-2.5" />
                Split Lines
              </button>
            )}
          </div>
        </div>

        {/* Priority & Effort controls */}
        <div className="grid grid-cols-2 gap-3 border-t border-[var(--hairline)] pt-3.5">
          <div>
            <p className="mb-1.5 font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
              Priority
            </p>
            <div className="grid grid-cols-3 border border-[var(--hairline)]">
              {PRIORITY_BUTTONS.map((btn, idx) => {
                const active = node.priority === btn.value;
                return (
                  <button
                    key={btn.value}
                    type="button"
                    onClick={() => onSetPriority(node.id, btn.value)}
                    aria-pressed={active}
                    className={`h-8 font-mono-signal text-[10px] uppercase transition-colors ${
                      idx < 2 ? 'border-r border-[var(--hairline)]' : ''
                    } ${
                      active
                        ? btn.value === 1
                          ? 'bg-[#FF4F17] text-[#090908] font-medium'
                          : 'bg-[#ECEAE2] text-[#090908]'
                        : 'bg-[#121210] text-[#8E8B82] hover:text-[#ECEAE2]'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="mb-1.5 font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
              Effort
            </p>
            <div className="grid grid-cols-4 border border-[var(--hairline)]">
              {EFFORT_OPTIONS.map((opt, idx) => {
                const active = node.effort === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => onSetEffort(node.id, active ? undefined : opt)}
                    aria-pressed={active}
                    className={`h-8 font-mono-signal text-[9.5px] uppercase transition-colors ${
                      idx < 3 ? 'border-r border-[var(--hairline)]' : ''
                    } ${
                      active
                        ? 'bg-[#ECEAE2] text-[#090908]'
                        : 'bg-[#121210] text-[#8E8B82] hover:text-[#ECEAE2]'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Reading detail & notes */}
        {!editing && (
          <div className="border-t border-[var(--hairline)] pt-3.5 space-y-2">
            <p className="font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
              Note
            </p>
            <p className="text-[13px] leading-relaxed text-[#ECEAE2]/88">{node.detail}</p>
            {node.notes && (
              <p className="border-l border-[var(--hairline-strong)] pl-2.5 text-[12px] leading-relaxed text-[#8E8B82] whitespace-pre-wrap">
                {node.notes}
              </p>
            )}
          </div>
        )}

        {/* Action toggle + Focus 15m */}
        {node.isAction && (
          <div className="space-y-2.5 border border-[var(--hairline)] bg-[#121210] p-3">
            <button
              type="button"
              onClick={() => onToggleAction(node.id)}
              className="flex w-full items-center gap-2.5 text-left"
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center border transition-colors ${
                  isDone
                    ? 'border-[#A3B18A] bg-[#A3B18A]/20 text-[#A3B18A]'
                    : 'border-[#8E8B82] bg-transparent hover:border-[#ECEAE2]'
                }`}
              >
                {isDone && <Check className="h-3 w-3" strokeWidth={2.6} />}
              </span>
              <span className="font-mono-signal text-[10.5px] uppercase tracking-[0.1em] text-[#ECEAE2]">
                {isDone ? 'Cleared' : 'Mark Cleared'}
              </span>
            </button>

            {!isDone && (
              <button
                type="button"
                onClick={() => onStartFocus15(node.id)}
                className="instrument-primary-btn flex h-8 w-full items-center justify-center gap-2 font-mono-signal text-[10px] font-medium uppercase tracking-[0.14em]"
              >
                <Timer className="h-3.5 w-3.5" />
                Focus 15m
              </button>
            )}

            <div className="flex items-center justify-between font-mono-signal text-[9.5px] uppercase tracking-[0.12em] text-[#8E8B82]">
              <span>Cleared</span>
              <span className="text-[#A3B18A]">
                {doneCount} / {actionNodes.length}
              </span>
            </div>
            <div className="h-[2px] w-full bg-[var(--hairline)]">
              <div
                className="h-full bg-[#A3B18A] transition-all duration-300"
                style={{
                  width: `${actionNodes.length > 0 ? Math.round((doneCount / actionNodes.length) * 100) : 0}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Routine controls */}
        {isRoutine && (
          <div className="space-y-3 border border-[var(--hairline)] bg-[#121210] p-3">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => onToggleRoutineToday(node.id)}
                className="flex items-center gap-2.5 text-left"
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center border transition-colors ${
                    isDone
                      ? 'border-[#A3B18A] bg-[#A3B18A]/25 text-[#A3B18A]'
                      : 'border-[#8E8B82] bg-transparent hover:border-[#ECEAE2]'
                  }`}
                >
                  {isDone && <Check className="h-3 w-3" strokeWidth={2.6} />}
                </span>
                <span className="font-mono-signal text-[10.5px] uppercase tracking-[0.1em] text-[#ECEAE2]">
                  {isDone ? 'Done Today' : 'Check In Today'}
                </span>
              </button>
              <div className="flex items-center gap-1" title="Last 7 days">
                {last7Keys.map((dk) => {
                  const hit = routineCfg.history.includes(dk);
                  return (
                    <span
                      key={dk}
                      className="h-2 w-2 border"
                      style={{
                        borderColor: hit ? '#A3B18A' : 'rgba(236, 234, 226, 0.2)',
                        backgroundColor: hit ? '#A3B18A' : 'transparent',
                      }}
                    />
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-1.5 font-mono-signal text-[9px] uppercase tracking-[0.14em] text-[#8E8B82]">
                Cadence
              </p>
              <div className="grid grid-cols-4 border border-[var(--hairline)]">
                {ROUTINE_CADENCES.map((cad, idx) => {
                  const active = routineCfg.cadence === cad;
                  return (
                    <button
                      key={cad}
                      type="button"
                      onClick={() =>
                        onUpdateRoutine(node.id, {
                          ...routineCfg,
                          cadence: cad,
                          days:
                            cad === 'weekly'
                              ? routineCfg.days?.slice(0, 1) ?? [1]
                              : cad === 'custom'
                                ? routineCfg.days ?? [1, 3, 5]
                                : undefined,
                        })
                      }
                      className={`h-7 font-mono-signal text-[9px] uppercase transition-colors ${
                        idx < 3 ? 'border-r border-[var(--hairline)]' : ''
                      } ${
                        active
                          ? 'bg-[#ECEAE2] text-[#090908]'
                          : 'bg-[#090908] text-[#8E8B82] hover:text-[#ECEAE2]'
                      }`}
                    >
                      {cad}
                    </button>
                  );
                })}
              </div>

              {(routineCfg.cadence === 'custom' || routineCfg.cadence === 'weekly') && (
                <div className="mt-1.5 grid grid-cols-7 border border-[var(--hairline)]">
                  {WEEKDAY_LABELS.map((lbl, dIdx) => {
                    const active = (routineCfg.days ?? [1]).includes(dIdx);
                    return (
                      <button
                        key={dIdx}
                        type="button"
                        onClick={() => {
                          if (routineCfg.cadence === 'weekly') {
                            onUpdateRoutine(node.id, { ...routineCfg, days: [dIdx] });
                          } else {
                            toggleRoutineDay(dIdx);
                          }
                        }}
                        className={`h-7 font-mono-signal text-[9.5px] transition-colors ${
                          dIdx < 6 ? 'border-r border-[var(--hairline)]' : ''
                        } ${
                          active
                            ? 'bg-[#ECEAE2] text-[#090908]'
                            : 'bg-[#090908] text-[#8E8B82] hover:text-[#ECEAE2]'
                        }`}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <p className="mb-1.5 font-mono-signal text-[9px] uppercase tracking-[0.14em] text-[#8E8B82]">
                Window
              </p>
              <div className="grid grid-cols-4 border border-[var(--hairline)]">
                {ROUTINE_TIME_WINDOWS.map((win, idx) => {
                  const active = routineCfg.timeWindow === win;
                  return (
                    <button
                      key={win}
                      type="button"
                      onClick={() => onUpdateRoutine(node.id, { ...routineCfg, timeWindow: win })}
                      className={`h-7 font-mono-signal text-[9px] uppercase transition-colors ${
                        idx < 3 ? 'border-r border-[var(--hairline)]' : ''
                      } ${
                        active
                          ? 'bg-[#ECEAE2] text-[#090908]'
                          : 'bg-[#090908] text-[#8E8B82] hover:text-[#ECEAE2]'
                      }`}
                    >
                      {win === 'afternoon' ? 'aftn' : win}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onCreateLinkedNode(node.id, 'routine', 'out')}
                className="instrument-ghost-btn h-7 font-mono-signal text-[9px] uppercase tracking-[0.08em]"
              >
                + Chain Routine
              </button>
              <button
                type="button"
                onClick={() => onCreateLinkedNode(node.id, 'action', 'in')}
                className="instrument-ghost-btn h-7 font-mono-signal text-[9px] uppercase tracking-[0.08em]"
              >
                + Setup Action
              </button>
            </div>
          </div>
        )}

        {/* Inline Sub-Tasks Checklist on EVERY card */}
        <div className="border-t border-[var(--hairline)] pt-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <p className="font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
              Sub-Tasks
            </p>
            {checklist.length > 0 && (
              <span
                className={`font-mono-signal text-[9.5px] ${
                  subDoneCount === checklist.length ? 'text-[#A3B18A]' : 'text-[#8E8B82]'
                }`}
              >
                {subDoneCount}/{checklist.length}
              </span>
            )}
          </div>

          {checklist.length > 0 && (
            <div className="space-y-1">
              {checklist.map((item, idx) => (
                <div
                  key={item.id}
                  draggable
                  onDragStart={() => setDragSubIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragSubIdx !== null) {
                      handleReorderChecklist(dragSubIdx, idx);
                    }
                    setDragSubIdx(null);
                  }}
                  className="group flex items-center gap-1.5 border border-[var(--hairline)] bg-[#121210] px-2 py-1.5"
                >
                  <GripVertical className="h-3 w-3 shrink-0 cursor-grab text-[#8E8B82]/50" />
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateChecklist(
                        node.id,
                        checklist.map((c) => (c.id === item.id ? { ...c, done: !c.done } : c))
                      )
                    }
                    className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center border ${
                      item.done
                        ? 'border-[#A3B18A] bg-[#A3B18A]/20 text-[#A3B18A]'
                        : 'border-[#8E8B82]'
                    }`}
                    aria-label={item.done ? 'Mark sub-task incomplete' : 'Mark sub-task complete'}
                  >
                    {item.done && <Check className="h-2.5 w-2.5" strokeWidth={2.8} />}
                  </button>
                  <span
                    className={`flex-1 text-[12px] leading-snug ${
                      item.done ? 'text-[#8E8B82] line-through' : 'text-[#ECEAE2]'
                    }`}
                  >
                    {item.text}
                  </span>
                  <button
                    type="button"
                    onClick={() => onPromoteChecklistItem(node.id, item.id)}
                    className="hidden group-hover:flex sm:flex items-center gap-0.5 px-1 font-mono-signal text-[9px] uppercase text-[#8E8B82] hover:text-[#FF4F17]"
                    title="Promote to standalone [ACT] card wired from this slip"
                  >
                    <ArrowUpRight className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateChecklist(
                        node.id,
                        checklist.filter((c) => c.id !== item.id)
                      )
                    }
                    className="text-[#8E8B82]/70 hover:text-[#FF4F17]"
                    aria-label="Delete sub-task"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center border border-[var(--hairline)] bg-[#090908]">
            <input
              type="text"
              value={newSubText}
              onChange={(e) => setNewSubText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddChecklist();
                }
              }}
              placeholder="Add sub-task & press Enter…"
              className="flex-1 bg-transparent px-2.5 py-1.5 text-[12px] text-[#ECEAE2] placeholder-[#8E8B82]/55 outline-none"
              aria-label="Add sub-task"
            />
            <button
              type="button"
              onClick={handleAddChecklist}
              disabled={!newSubText.trim()}
              className="flex h-7 w-7 items-center justify-center border-l border-[var(--hairline)] text-[#8E8B82] hover:text-[#ECEAE2] disabled:opacity-35"
              aria-label="Add sub-task"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Search-and-Link Picker & Connected Slips */}
        <div className="border-t border-[var(--hairline)] pt-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
              Links ({String(outgoing.length + incoming.length).padStart(2, '0')})
            </p>
            <button
              type="button"
              onClick={() => setLinkDirection((d) => (d === 'out' ? 'in' : 'out'))}
              className="border border-[var(--hairline)] bg-[#090908] px-1.5 py-0.5 font-mono-signal text-[9px] uppercase tracking-[0.08em] text-[#ECEAE2] hover:border-[#FF4F17]"
              title="Toggle direction for newly created link"
            >
              {linkDirection === 'out' ? 'This → Target' : 'Target → This'}
            </button>
          </div>

          {/* Search box */}
          <div className="flex items-center border border-[var(--hairline)] bg-[#090908] px-2">
            <Search className="h-3 w-3 shrink-0 text-[#8E8B82]" />
            <input
              ref={linkSearchRef}
              type="text"
              value={linkQuery}
              onChange={(e) => setLinkQuery(e.target.value)}
              placeholder="+ Link to thought…"
              className="flex-1 bg-transparent px-2 py-1.5 text-[12px] text-[#ECEAE2] placeholder-[#8E8B82]/55 outline-none"
              aria-label="Search thoughts to link"
            />
            {linkQuery && (
              <button
                type="button"
                onClick={() => setLinkQuery('')}
                className="text-[#8E8B82] hover:text-[#ECEAE2]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {(linkQuery.trim().length > 0 || outgoing.length + incoming.length === 0) &&
            linkCandidates.length > 0 && (
              <div className="space-y-1 border border-[var(--hairline)] bg-[#090908] p-1.5">
                {linkCandidates.map((cand) => {
                  const ck = clusterById.get(cand.clusterId)?.kind ?? 'signal';
                  return (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => {
                        if (linkDirection === 'out') {
                          onAddEdge(node.id, cand.id);
                        } else {
                          onAddEdge(cand.id, node.id);
                        }
                        setLinkQuery('');
                      }}
                      className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-[#171714]"
                    >
                      <span className="min-w-0 truncate text-[12px] text-[#ECEAE2]">
                        <span className="mr-1.5 font-mono-signal text-[9px] text-[#8E8B82]">
                          [{KIND_CODE_MAP[ck]}]
                        </span>
                        {cand.label}
                      </span>
                      <Link2 className="h-3 w-3 shrink-0 text-[#FF4F17]" />
                    </button>
                  );
                })}
              </div>
            )}

          {/* Quick create linked sibling */}
          <div className="grid grid-cols-3 gap-1">
            {(['action', 'idea', 'routine'] as SignalKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() =>
                  onCreateLinkedNode(node.id, k, linkDirection, linkQuery.trim() || undefined)
                }
                className="instrument-ghost-btn h-7 font-mono-signal text-[9px] uppercase tracking-[0.06em]"
              >
                + {KIND_CODE_MAP[k]}
              </button>
            ))}
          </div>

          {/* Outgoing */}
          {outgoing.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <p className="font-mono-signal text-[9px] uppercase tracking-[0.14em] text-[#8E8B82]">
                Outgoing →
              </p>
              {outgoing.map(({ edge, target }) => (
                <div
                  key={edge.id}
                  className="border border-[var(--hairline)] bg-[#121210] p-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectNode(target.id, true)}
                      className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-[#ECEAE2] hover:text-[#FF4F17]"
                    >
                      {target.label}
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onUpdateEdge(edge.id, { bidirectional: !edge.bidirectional })}
                        className={`px-1 py-0.5 font-mono-signal text-[10px] leading-none ${
                          edge.bidirectional ? 'text-[#FF4F17]' : 'text-[#8E8B82] hover:text-[#ECEAE2]'
                        }`}
                        title={edge.bidirectional ? 'Switch to one-way (→)' : 'Switch to two-way (↔)'}
                        aria-label="Toggle bidirectional link"
                      >
                        ↔
                      </button>
                      <button
                        type="button"
                        onClick={() => onReverseEdge(edge.id)}
                        className="p-1 text-[#8E8B82] hover:text-[#ECEAE2]"
                        title="Reverse direction"
                        aria-label="Reverse link direction"
                      >
                        <ArrowLeftRight className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectNode(target.id, true)}
                        className="p-1 text-[#8E8B82] hover:text-[#FF4F17]"
                        title="Jump to slip"
                        aria-label="Jump to linked slip"
                      >
                        <ArrowRight className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveEdge(edge.id)}
                        className="p-1 text-[#8E8B82] hover:text-[#FF4F17]"
                        title="Unlink"
                        aria-label="Remove link"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <select
                    value={RELATION_PRESETS.includes(edge.relation as (typeof RELATION_PRESETS)[number]) ? edge.relation : '__custom__'}
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        onUpdateEdge(edge.id, { relation: e.target.value });
                      }
                    }}
                    className="w-full border border-[var(--hairline)] bg-[#090908] px-1.5 py-1 font-mono-signal text-[9.5px] uppercase text-[#8E8B82] outline-none focus:border-[#FF4F17]"
                    aria-label="Edit relation label"
                  >
                    {RELATION_PRESETS.map((rel) => (
                      <option key={rel} value={rel}>
                        {rel}
                      </option>
                    ))}
                    {!RELATION_PRESETS.includes(edge.relation as (typeof RELATION_PRESETS)[number]) && (
                      <option value="__custom__">{edge.relation}</option>
                    )}
                  </select>
                </div>
              ))}
            </div>
          )}

          {/* Incoming */}
          {incoming.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <p className="font-mono-signal text-[9px] uppercase tracking-[0.14em] text-[#8E8B82]">
                ← Incoming
              </p>
              {incoming.map(({ edge, source }) => (
                <div
                  key={edge.id}
                  className="border border-[var(--hairline)] bg-[#121210] p-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectNode(source.id, true)}
                      className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-[#ECEAE2] hover:text-[#FF4F17]"
                    >
                      {source.label}
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onUpdateEdge(edge.id, { bidirectional: !edge.bidirectional })}
                        className={`px-1 py-0.5 font-mono-signal text-[10px] leading-none ${
                          edge.bidirectional ? 'text-[#FF4F17]' : 'text-[#8E8B82] hover:text-[#ECEAE2]'
                        }`}
                        title={edge.bidirectional ? 'Switch to one-way (→)' : 'Switch to two-way (↔)'}
                        aria-label="Toggle bidirectional link"
                      >
                        ↔
                      </button>
                      <button
                        type="button"
                        onClick={() => onReverseEdge(edge.id)}
                        className="p-1 text-[#8E8B82] hover:text-[#ECEAE2]"
                        title="Reverse direction"
                        aria-label="Reverse link direction"
                      >
                        <ArrowLeftRight className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectNode(source.id, true)}
                        className="p-1 text-[#8E8B82] hover:text-[#FF4F17]"
                        title="Jump to slip"
                        aria-label="Jump to linked slip"
                      >
                        <ArrowRight className="h-3 w-3 rotate-180" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveEdge(edge.id)}
                        className="p-1 text-[#8E8B82] hover:text-[#FF4F17]"
                        title="Unlink"
                        aria-label="Remove link"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <select
                    value={RELATION_PRESETS.includes(edge.relation as (typeof RELATION_PRESETS)[number]) ? edge.relation : '__custom__'}
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        onUpdateEdge(edge.id, { relation: e.target.value });
                      }
                    }}
                    className="w-full border border-[var(--hairline)] bg-[#090908] px-1.5 py-1 font-mono-signal text-[9.5px] uppercase text-[#8E8B82] outline-none focus:border-[#FF4F17]"
                    aria-label="Edit incoming relation label"
                  >
                    {RELATION_PRESETS.map((rel) => (
                      <option key={rel} value={rel}>
                        {rel}
                      </option>
                    ))}
                    {!RELATION_PRESETS.includes(edge.relation as (typeof RELATION_PRESETS)[number]) && (
                      <option value="__custom__">{edge.relation}</option>
                    )}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
