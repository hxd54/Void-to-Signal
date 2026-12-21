import { ArrowRight, Check, X } from 'lucide-react';
import {
  KIND_COLOR_MAP,
  KIND_LABEL_MAP,
  SIGNAL_KINDS,
  type SignalGraph,
  type SignalKind,
} from '../../shared/schema';

interface InspectorPanelProps {
  graph: SignalGraph;
  nodeId: string | null;
  completedActionIds: Set<string>;
  onClose: () => void;
  onSelectNode: (id: string) => void;
  onToggleAction: (id: string) => void;
  onRetagNode: (id: string, nextKind: SignalKind) => void;
}

const PRIORITY_LABELS: Record<1 | 2 | 3, string> = {
  1: 'Low',
  2: 'Medium',
  3: 'High',
};

export function InspectorPanel({
  graph,
  nodeId,
  completedActionIds,
  onClose,
  onSelectNode,
  onToggleAction,
  onRetagNode,
}: InspectorPanelProps) {
  if (!nodeId) return null;
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node) return null;

  const cluster = graph.clusters.find((c) => c.id === node.clusterId);
  const currentKind: SignalKind = cluster?.kind ?? 'signal';
  const accent = cluster?.color ?? KIND_COLOR_MAP[currentKind];
  const isDone = node.isAction && completedActionIds.has(node.id);

  const actionNodes = graph.nodes.filter((n) => n.isAction);
  const doneCount = actionNodes.filter((n) => completedActionIds.has(n.id)).length;

  const outgoing = graph.edges
    .filter((e) => e.from === node.id)
    .map((e) => ({
      relation: e.relation,
      target: graph.nodes.find((n) => n.id === e.to),
    }))
    .filter((item): item is { relation: string; target: NonNullable<typeof item.target> } =>
      Boolean(item.target)
    );

  const incoming = graph.edges
    .filter((e) => e.to === node.id)
    .map((e) => ({
      relation: e.relation,
      source: graph.nodes.find((n) => n.id === e.from),
    }))
    .filter((item): item is { relation: string; source: NonNullable<typeof item.source> } =>
      Boolean(item.source)
    );

  return (
    <aside
      className="animate-drawer-in fixed right-3 bottom-16 top-[116px] z-30 flex w-[calc(100vw-24px)] max-w-[348px] flex-col rounded-2xl border border-[var(--border-dim)] bg-[#0B0D12]/94 shadow-2xl backdrop-blur-xl sm:right-4 sm:bottom-16 sm:top-[116px]"
      aria-label="Node inspector"
    >
      {/* Top cluster bar */}
      <div className="flex items-start justify-between gap-3 border-b border-[var(--border-dim)] px-4 py-3.5">
        <div className="min-w-0">
          <div className="font-mono-signal text-[10px] uppercase tracking-[0.14em]" style={{ color: accent }}>
            {cluster?.label ?? 'Signal'}
          </div>
          <h3
            className={`mt-1.5 font-display text-[17px] font-semibold leading-snug ${
              isDone ? 'text-[#94A3B8] line-through' : 'text-[#F1F5F9]'
            }`}
          >
            {node.label}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] transition-colors hover:bg-white/5 hover:text-[#F1F5F9]"
          aria-label="Close inspector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto signal-scroll px-4 py-4 space-y-4">
        {/* Click-to-Retag category pills */}
        <div>
          <p className="mb-2 font-mono-signal text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]">
            Category
          </p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Retag node category">
            {SIGNAL_KINDS.map((kind) => {
              const color = KIND_COLOR_MAP[kind];
              const active = currentKind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => {
                    if (!active) onRetagNode(node.id, kind);
                  }}
                  aria-pressed={active}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'text-[#F1F5F9]'
                      : 'border-[var(--border-dim)] bg-[#11151E]/60 text-[#94A3B8] hover:text-[#E2E8F0]'
                  }`}
                  style={
                    active
                      ? {
                          borderColor: `${color}99`,
                          backgroundColor: `${color}22`,
                        }
                      : undefined
                  }
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
                  {KIND_LABEL_MAP[kind]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Detail */}
        <div className="border-t border-[var(--border-dim)] pt-3.5">
          <p className="mb-1.5 font-mono-signal text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]">
            Detail
          </p>
          <p className="text-[13.5px] leading-relaxed text-[#CBD5E1]">{node.detail}</p>
        </div>

        {/* Priority */}
        <div className="flex items-center justify-between border-t border-[var(--border-dim)] pt-3.5">
          <span className="font-mono-signal text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]">
            Priority
          </span>
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1">
              {[1, 2, 3].map((p) => (
                <span
                  key={p}
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor:
                      p <= node.priority ? accent : 'rgba(148, 163, 184, 0.22)',
                  }}
                />
              ))}
            </span>
            <span className="font-mono-signal text-[11px] text-[#E2E8F0]">
              {PRIORITY_LABELS[node.priority]}
            </span>
          </div>
        </div>

        {/* Action checkbox toggle */}
        {node.isAction && (
          <div className="rounded-xl border border-[var(--border-dim)] bg-[#11151E]/80 p-3">
            <button
              type="button"
              onClick={() => onToggleAction(node.id)}
              className="flex w-full items-center gap-3 text-left"
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                  isDone
                    ? 'border-[#34D399] bg-[#34D399]/20 text-[#34D399]'
                    : 'border-[#94A3B8]/45 bg-transparent hover:border-[#34D399]'
                }`}
              >
                {isDone && <Check className="h-3.5 w-3.5" strokeWidth={2.6} />}
              </span>
              <span className="text-[13px] font-medium text-[#F1F5F9]">
                {isDone ? 'Completed' : 'Mark action complete'}
              </span>
            </button>
            <div className="mt-2.5 flex items-center justify-between font-mono-signal text-[10px] text-[#94A3B8]">
              <span>Action progress</span>
              <span>
                {doneCount} / {actionNodes.length}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/5">
              <div
                className="h-full rounded-full bg-[#34D399] transition-all duration-300"
                style={{
                  width: `${actionNodes.length > 0 ? Math.round((doneCount / actionNodes.length) * 100) : 0}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Relations */}
        {(outgoing.length > 0 || incoming.length > 0) && (
          <div className="border-t border-[var(--border-dim)] pt-3.5 space-y-2.5">
            <p className="font-mono-signal text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]">
              Connections ({outgoing.length + incoming.length})
            </p>

            {outgoing.map((item, idx) => (
              <button
                key={`out-${item.target.id}-${idx}`}
                type="button"
                onClick={() => onSelectNode(item.target.id)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-dim)] bg-[#11151E]/60 px-3 py-2 text-left transition-colors hover:border-[var(--border-active)]"
              >
                <div className="min-w-0">
                  <span className="block font-mono-signal text-[10px] uppercase tracking-[0.1em] text-[#94A3B8]">
                    {item.relation}
                  </span>
                  <span className="block truncate text-[12.5px] font-medium text-[#E2E8F0]">
                    {item.target.label}
                  </span>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
              </button>
            ))}

            {incoming.map((item, idx) => (
              <button
                key={`in-${item.source.id}-${idx}`}
                type="button"
                onClick={() => onSelectNode(item.source.id)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-dim)] bg-[#11151E]/60 px-3 py-2 text-left transition-colors hover:border-[var(--border-active)]"
              >
                <div className="min-w-0">
                  <span className="block font-mono-signal text-[10px] uppercase tracking-[0.1em] text-[#94A3B8]">
                    from · {item.relation}
                  </span>
                  <span className="block truncate text-[12.5px] font-medium text-[#E2E8F0]">
                    {item.source.label}
                  </span>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 rotate-180 text-[#94A3B8]" />
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
