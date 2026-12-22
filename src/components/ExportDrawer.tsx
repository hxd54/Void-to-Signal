import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarPlus,
  Check,
  Copy,
  FileJson,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  Upload,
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
  onImportFile: (file: File) => Promise<{ ok: true; message: string } | { ok: false; error: string }>;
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
  onImportFile,
}: ExportDrawerProps) {
  const [copied, setCopied] = useState(false);
  const [waCopied, setWaCopied] = useState(false);
  const [icsNote, setIcsNote] = useState<string | null>(null);
  const [shareStatus, setShareStatus] = useState<'idle' | 'copied' | 'too_large' | 'error'>('idle');
  const [exportingPng, setExportingPng] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setShareStatus('idle');
    setIcsNote(null);
    setImportError(null);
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
        `Exported ${count} ${count === 1 ? 'event' : 'events'} (actions and recurring routines).`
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
      aria-labelledby="export-drawer-title"
    >
      <div
        className="animate-drawer-in flex w-full max-h-[84dvh] flex-col rounded-t-[20px] border-t border-[var(--hairline-strong)] bg-[#1C1C1A] pb-[max(16px,env(safe-area-inset-bottom))] md:h-full md:max-h-none md:max-w-[440px] md:rounded-none md:rounded-l-[16px] md:border-t-0 md:border-l md:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[#F4F2EC]/20 md:hidden" aria-hidden="true" />
        <div className="flex items-center justify-between border-b border-[var(--hairline)] px-5 py-4">
          <div className="min-w-0">
            <h2
              id="export-drawer-title"
              className="text-[19px] font-semibold tracking-[-0.015em] text-[#F4F2EC]"
            >
              Export &amp; Backup
            </h2>
            <p className="mt-0.5 font-mono-signal text-[11px] text-[#9D9A91]">
              engine: <span className="text-[#F4F2EC]">{engine}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="warm-ghost-btn flex h-10 w-10 md:h-9 md:w-9 shrink-0 items-center justify-center rounded-[10px] text-[#9D9A91] hover:text-[#F4F2EC]"
            aria-label="Close export and backup"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-5 overflow-y-auto soft-scroll p-5">
          {/* Summary */}
          <div className="border-b border-[var(--hairline)] pb-4">
            <p className="text-[17px] font-semibold leading-snug text-[#F4F2EC]">{graph.title}</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-[#9D9A91]">{graph.summary}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#9D9A91]">
              <span className="font-mono-signal">{graph.clusters.length} groups</span>
              <span>·</span>
              <span className="font-mono-signal">{graph.nodes.length} items</span>
              <span>·</span>
              <span className="font-mono-signal">{graph.edges.length} links</span>
              {actionNodes.length > 0 && (
                <>
                  <span>·</span>
                  <span className="font-mono-signal text-[#5EA88A]">
                    {doneCount}/{actionNodes.length} done
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Export action buttons */}
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleExportPng}
                disabled={exportingPng}
                className="warm-primary-btn flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] px-3 text-[13.5px] font-medium disabled:opacity-50"
              >
                <ImageIcon className="h-4 w-4" />
                {exportingPng ? 'Saving…' : 'Download PNG'}
              </button>
              <button
                type="button"
                onClick={() => downloadJsonExport(graph, completedActionIds, engine)}
                className="warm-ghost-btn flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] px-3 text-[13.5px] font-medium"
              >
                <FileJson className="h-4 w-4 text-[#9D9A91]" />
                JSON File
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleExportIcs}
                disabled={pendingCount === 0}
                className="warm-ghost-btn flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] px-3 text-[13px] font-medium disabled:opacity-40"
              >
                <CalendarPlus className="h-4 w-4 text-[#5EA88A]" />
                Calendar (.ics)
              </button>
              <button
                type="button"
                onClick={handleCopyWhatsApp}
                className="warm-ghost-btn flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] px-3 text-[13px] font-medium"
              >
                {waCopied ? (
                  <>
                    <Check className="h-4 w-4 text-[#5EA88A]" />
                    Copied
                  </>
                ) : (
                  <>
                    <MessageSquare className="h-4 w-4 text-[#9D9A91]" />
                    WhatsApp List
                  </>
                )}
              </button>
            </div>

            {icsNote && (
              <p className="rounded-[10px] border border-[#5EA88A]/30 bg-[#5EA88A]/10 px-3.5 py-2.5 text-[12.5px] text-[#5EA88A]">
                {icsNote}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleShareLink}
                className="warm-ghost-btn flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] px-3 text-[13px] font-medium"
              >
                {shareStatus === 'copied' ? (
                  <>
                    <Check className="h-4 w-4 text-[#5EA88A]" />
                    Link Copied
                  </>
                ) : (
                  <>
                    <Link2 className="h-4 w-4 text-[#F26430]" />
                    Share Link
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className="warm-ghost-btn flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] px-3 text-[13px] font-medium disabled:opacity-50"
              >
                <Upload className="h-4 w-4 text-[#9D9A91]" />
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
                className="rounded-[10px] border border-[#D96B6B]/35 bg-[#D96B6B]/10 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#F4F2EC]"
              >
                {importError}
              </p>
            )}

            {shareStatus === 'too_large' && (
              <p className="rounded-[10px] border border-[#F26430]/35 bg-[#F26430]/10 px-3.5 py-2.5 text-[12.5px] text-[#F4F2EC]">
                Too large for a link — try JSON File or Download PNG instead.
              </p>
            )}
            {shareStatus === 'error' && (
              <p className="rounded-[10px] border border-[#D96B6B]/35 bg-[#D96B6B]/10 px-3.5 py-2.5 text-[12.5px] text-[#F4F2EC]">
                Could not copy link automatically. Try JSON File instead.
              </p>
            )}
          </div>

          {/* Markdown outline */}
          <div className="flex flex-1 flex-col">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#9D9A91]">Markdown</span>
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="warm-ghost-btn flex min-h-[34px] items-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-medium"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#5EA88A]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-[#9D9A91]" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="min-h-[160px] flex-1 overflow-auto soft-scroll rounded-[12px] border border-[var(--hairline)] bg-[#141413] p-4 font-mono-signal text-[11.5px] leading-relaxed text-[#F4F2EC]/88 whitespace-pre-wrap">
              {markdown}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
