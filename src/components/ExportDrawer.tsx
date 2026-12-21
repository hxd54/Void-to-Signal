import { useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  Check,
  Copy,
  FileJson,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  X,
} from 'lucide-react';
import type { EngineName, SignalGraph } from '../../shared/schema';
import type { NodePosition } from '../utils/storage';
import {
  buildMarkdownOutline,
  buildWhatsAppChecklist,
  downloadJsonExport,
  exportCalendarIcs,
  exportConstellationPng,
} from '../utils/export';
import { encodeShareLink } from '../utils/shareLink';

interface ExportDrawerProps {
  open: boolean;
  graph: SignalGraph | null;
  positions: Record<string, NodePosition>;
  completedActionIds: Set<string>;
  engine: EngineName;
  onClose: () => void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

export function ExportDrawer({
  open,
  graph,
  positions,
  completedActionIds,
  engine,
  onClose,
}: ExportDrawerProps) {
  const [copied, setCopied] = useState(false);
  const [waCopied, setWaCopied] = useState(false);
  const [icsNote, setIcsNote] = useState<string | null>(null);
  const [shareStatus, setShareStatus] = useState<'idle' | 'copied' | 'too_large' | 'error'>('idle');
  const [exportingPng, setExportingPng] = useState(false);

  useEffect(() => {
    if (!open) return;
    setShareStatus('idle');
    setIcsNote(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const markdown = useMemo(() => {
    if (!graph) return '';
    return buildMarkdownOutline(graph, completedActionIds, engine);
  }, [graph, completedActionIds, engine]);

  if (!open || !graph) return null;

  const clusterKindById = new Map(graph.clusters.map((c) => [c.id, c.kind]));
  const actionNodes = graph.nodes.filter((n) => n.isAction);
  const routineNodes = graph.nodes.filter((n) => clusterKindById.get(n.clusterId) === 'routine');
  const doneCount = actionNodes.filter((n) => completedActionIds.has(n.id)).length;
  const pendingCount = actionNodes.length - doneCount + routineNodes.length;

  const handleCopyMarkdown = async () => {
    const ok = await copyText(markdown);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleCopyWhatsApp = async () => {
    const checklist = buildWhatsAppChecklist(graph, completedActionIds);
    const ok = await copyText(checklist);
    if (ok) {
      setWaCopied(true);
      setTimeout(() => setWaCopied(false), 1800);
    }
  };

  const handleExportIcs = () => {
    const count = exportCalendarIcs(graph, completedActionIds);
    if (count === 0) {
      setIcsNote('No unchecked actions or routines to schedule.');
    } else {
      setIcsNote(
        `Exported ${count} ${count === 1 ? 'event' : 'events'} (actions + recurring routines).`
      );
    }
  };

  const handleShareLink = async () => {
    const result = encodeShareLink(graph, engine, completedActionIds);
    if (!result.ok) {
      setShareStatus(result.reason === 'too_large' ? 'too_large' : 'error');
      return;
    }
    const ok = await copyText(result.url);
    if (ok) {
      setShareStatus('copied');
      setTimeout(() => setShareStatus('idle'), 2400);
    } else {
      setShareStatus('error');
    }
  };

  const handleExportPng = async () => {
    if (exportingPng) return;
    setExportingPng(true);
    try {
      await exportConstellationPng(graph, positions, completedActionIds, engine);
    } finally {
      setExportingPng(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#090908]/70"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-drawer-title"
    >
      <div
        className="animate-drawer-in flex h-full w-full max-w-[460px] flex-col border-l border-[var(--hairline-strong)] bg-[#121210]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--hairline)] px-5 py-4">
          <div className="min-w-0">
            <h2
              id="export-drawer-title"
              className="font-editorial text-[26px] leading-none text-[#ECEAE2]"
            >
              Print &amp; <span className="italic">Export</span>
            </h2>
            <p className="mt-1 font-mono-signal text-[10px] uppercase tracking-[0.16em] text-[#8E8B82]">
              ENGINE: <span className="text-[#ECEAE2]">{engine.toUpperCase()}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="instrument-ghost-btn flex h-8 w-8 shrink-0 items-center justify-center text-[#8E8B82] hover:text-[#ECEAE2]"
            aria-label="Close export drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-5 overflow-y-auto signal-scroll p-5">
          {/* Summary */}
          <div className="border-b border-[var(--hairline)] pb-4">
            <p className="font-editorial text-[22px] leading-tight text-[#ECEAE2]">{graph.title}</p>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#8E8B82]">{graph.summary}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-signal text-[10px] uppercase tracking-[0.12em] text-[#8E8B82]">
              <span>{String(graph.clusters.length).padStart(2, '0')} groups</span>
              <span>{String(graph.nodes.length).padStart(2, '0')} slips</span>
              <span>{String(graph.edges.length).padStart(2, '0')} links</span>
              {actionNodes.length > 0 && (
                <span className="text-[#A3B18A]">
                  Cleared {doneCount}/{actionNodes.length}
                </span>
              )}
            </div>
          </div>

          {/* Export action buttons */}
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleExportPng}
                disabled={exportingPng}
                className="instrument-primary-btn flex h-10 items-center justify-center gap-2 px-3 font-mono-signal text-[10.5px] font-medium uppercase tracking-[0.12em] disabled:opacity-50"
              >
                <ImageIcon className="h-3.5 w-3.5" />
                {exportingPng ? 'Printing…' : 'Studio PNG'}
              </button>
              <button
                type="button"
                onClick={() => downloadJsonExport(graph, completedActionIds, engine)}
                className="instrument-ghost-btn flex h-10 items-center justify-center gap-2 px-3 font-mono-signal text-[10.5px] uppercase tracking-[0.12em]"
              >
                <FileJson className="h-3.5 w-3.5 text-[#8E8B82]" />
                JSON File
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleExportIcs}
                disabled={pendingCount === 0}
                className="instrument-ghost-btn flex h-10 items-center justify-center gap-2 px-3 font-mono-signal text-[10px] uppercase tracking-[0.08em] disabled:opacity-40"
              >
                <CalendarPlus className="h-3.5 w-3.5 text-[#A3B18A]" />
                Export .ics
              </button>
              <button
                type="button"
                onClick={handleCopyWhatsApp}
                className="instrument-ghost-btn flex h-10 items-center justify-center gap-2 px-3 font-mono-signal text-[10px] uppercase tracking-[0.08em]"
              >
                {waCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#A3B18A]" />
                    Copied
                  </>
                ) : (
                  <>
                    <MessageSquare className="h-3.5 w-3.5 text-[#8E8B82]" />
                    WhatsApp List
                  </>
                )}
              </button>
            </div>

            {icsNote && (
              <p className="border-l-2 border-[#A3B18A] bg-[#171714] px-3 py-2 font-mono-signal text-[10.5px] text-[#A3B18A]">
                {icsNote}
              </p>
            )}

            <button
              type="button"
              onClick={handleShareLink}
              className="instrument-ghost-btn flex h-10 w-full items-center justify-center gap-2 px-3 font-mono-signal text-[10.5px] uppercase tracking-[0.12em]"
            >
              {shareStatus === 'copied' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#A3B18A]" />
                  Share Link Copied
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5 text-[#FF4F17]" />
                  Copy Share Link
                </>
              )}
            </button>

            {shareStatus === 'too_large' && (
              <p className="border-l-2 border-[#FF4F17] bg-[#171714] px-3 py-2 font-mono-signal text-[10.5px] text-[#ECEAE2]">
                Too large for a URL link — use JSON File or Studio PNG instead.
              </p>
            )}
            {shareStatus === 'error' && (
              <p className="border-l-2 border-[#FF4F17] bg-[#171714] px-3 py-2 font-mono-signal text-[10.5px] text-[#ECEAE2]">
                Could not copy link automatically. Try JSON File instead.
              </p>
            )}
          </div>

          {/* Markdown outline */}
          <div className="flex flex-1 flex-col">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono-signal text-[9.5px] uppercase tracking-[0.16em] text-[#8E8B82]">
                Markdown Sheet
              </span>
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="instrument-ghost-btn flex items-center gap-1.5 px-2.5 py-1 font-mono-signal text-[10px] uppercase tracking-[0.1em]"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-[#A3B18A]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-[#8E8B82]" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="min-h-[200px] flex-1 overflow-auto signal-scroll border border-[var(--hairline)] bg-[#090908] p-4 font-mono-signal text-[11px] leading-relaxed text-[#ECEAE2]/88 whitespace-pre-wrap">
              {markdown}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
