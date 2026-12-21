import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, FileJson, Image as ImageIcon, Link2, X } from 'lucide-react';
import type { EngineName, SignalGraph } from '../../shared/schema';
import type { NodePosition } from '../utils/storage';
import {
  buildMarkdownOutline,
  downloadJsonExport,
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
  const [shareStatus, setShareStatus] = useState<'idle' | 'copied' | 'too_large' | 'error'>('idle');
  const [exportingPng, setExportingPng] = useState(false);

  useEffect(() => {
    if (!open) return;
    setShareStatus('idle');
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

  const actionNodes = graph.nodes.filter((n) => n.isAction);
  const doneCount = actionNodes.filter((n) => completedActionIds.has(n.id)).length;

  const handleCopyMarkdown = async () => {
    const ok = await copyText(markdown);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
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
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-drawer-title"
    >
      <div
        className="animate-drawer-in flex h-full w-full max-w-[460px] flex-col border-l border-[var(--border-dim)] bg-[#0B0D12] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-dim)] px-5 py-4">
          <div className="min-w-0">
            <h2
              id="export-drawer-title"
              className="truncate font-display text-[17px] font-semibold text-[#F1F5F9]"
            >
              Summary & Export
            </h2>
            <p className="mt-0.5 font-mono-signal text-[11px] uppercase tracking-[0.12em] text-[#38BDF8]">
              ENGINE: {engine.toUpperCase()}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] transition-colors hover:bg-white/5 hover:text-[#F1F5F9]"
            aria-label="Close export drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-5 overflow-y-auto signal-scroll p-5">
          {/* 1-line summary */}
          <div>
            <p className="font-display text-[18px] font-semibold text-[#F1F5F9]">{graph.title}</p>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#CBD5E1]">{graph.summary}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-signal text-[11px] text-[#94A3B8]">
              <span>{graph.clusters.length} clusters</span>
              <span>{graph.nodes.length} nodes</span>
              <span>{graph.edges.length} links</span>
              {actionNodes.length > 0 && (
                <span className="text-[#34D399]">
                  {doneCount}/{actionNodes.length} actions done
                </span>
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
                className="ignite-btn flex h-10 items-center justify-center gap-2 rounded-lg px-3 text-[12.5px] font-semibold text-[#E0F2FE] disabled:opacity-50"
              >
                <ImageIcon className="h-3.5 w-3.5 text-[#38BDF8]" />
                {exportingPng ? 'Rendering…' : 'Export PNG'}
              </button>
              <button
                type="button"
                onClick={() => downloadJsonExport(graph, completedActionIds, engine)}
                className="flex h-10 items-center justify-center gap-2 rounded-lg border border-[var(--border-dim)] bg-[#11151E] px-3 text-[12.5px] font-medium text-[#E2E8F0] transition-colors hover:border-[var(--border-active)]"
              >
                <FileJson className="h-3.5 w-3.5 text-[#38BDF8]" />
                Download JSON
              </button>
            </div>

            <button
              type="button"
              onClick={handleShareLink}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-dim)] bg-[#11151E] px-3 text-[12.5px] font-medium text-[#E2E8F0] transition-colors hover:border-[var(--border-active)]"
            >
              {shareStatus === 'copied' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#34D399]" />
                  Share Link Copied
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5 text-[#38BDF8]" />
                  Share Link
                </>
              )}
            </button>

            {shareStatus === 'too_large' && (
              <p className="rounded-lg border border-[#FBBF24]/30 bg-[#FBBF24]/10 px-3 py-2 text-[11.5px] text-[#FDE68A]">
                This constellation is too large for a compact URL link — use Download JSON or Export PNG instead.
              </p>
            )}
            {shareStatus === 'error' && (
              <p className="rounded-lg border border-[#FB7185]/30 bg-[#FB7185]/10 px-3 py-2 text-[11.5px] text-[#FECDD3]">
                Could not copy link automatically. Try Download JSON instead.
              </p>
            )}
          </div>

          {/* Markdown outline */}
          <div className="flex flex-1 flex-col">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono-signal text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]">
                Markdown Outline
              </span>
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="flex items-center gap-1.5 rounded-md border border-[var(--border-dim)] bg-[#11151E] px-2.5 py-1 text-[11px] font-medium text-[#E2E8F0] transition-colors hover:border-[var(--border-active)]"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-[#34D399]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-[#94A3B8]" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="min-h-[200px] flex-1 overflow-auto signal-scroll rounded-xl border border-[var(--border-dim)] bg-[#050507] p-4 font-mono-signal text-[11.5px] leading-relaxed text-[#CBD5E1] whitespace-pre-wrap">
              {markdown}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
