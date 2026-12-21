import { KIND_LABEL_MAP, type EngineName, type SignalGraph } from '../../shared/schema';
import type { NodePosition } from './storage';

export function buildMarkdownOutline(
  graph: SignalGraph,
  completedActionIds: Set<string>,
  engine: EngineName
): string {
  const lines: string[] = [
    `# ${graph.title}`,
    '',
    `> ${graph.summary}`,
    '',
    `Engine: ${engine.toUpperCase()}`,
    '',
  ];

  for (const cluster of graph.clusters) {
    const clusterNodes = graph.nodes.filter((n) => n.clusterId === cluster.id);
    if (clusterNodes.length === 0) continue;
    lines.push(`## ${cluster.label} (${KIND_LABEL_MAP[cluster.kind]})`);
    for (const node of clusterNodes) {
      const prefix = node.isAction
        ? completedActionIds.has(node.id)
          ? '- [x] '
          : '- [ ] '
        : '- ';
      const detailSuffix =
        node.detail && node.detail !== node.label ? ` — ${node.detail}` : '';
      lines.push(`${prefix}**${node.label}**${detailSuffix}`);
    }
    lines.push('');
  }

  if (graph.edges.length > 0) {
    const labelById = new Map(graph.nodes.map((n) => [n.id, n.label]));
    lines.push('## Connections');
    for (const edge of graph.edges) {
      const fromLabel = labelById.get(edge.from) ?? edge.from;
      const toLabel = labelById.get(edge.to) ?? edge.to;
      lines.push(`- ${fromLabel} → *${edge.relation}* → ${toLabel}`);
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'void-signal-map';
}

export function downloadJsonExport(
  graph: SignalGraph,
  completedActionIds: Set<string>,
  engine: EngineName
): void {
  const payload = {
    app: 'Void → Signal (HXD)',
    exportedAt: new Date().toISOString(),
    engine,
    completedActionIds: Array.from(completedActionIds),
    ...graph,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(blob, `${slugifyTitle(graph.title)}.json`);
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      if (lines.length === maxLines - 1) {
        const rest = words.slice(i).join(' ');
        let clipped = rest;
        while (clipped.length > 0 && ctx.measureText(`${clipped}…`).width > maxWidth) {
          clipped = clipped.slice(0, -1).trimEnd();
        }
        lines.push(ctx.measureText(rest).width > maxWidth ? `${clipped}…` : rest);
        return lines;
      }
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Renders the organized constellation onto a high-DPI dark offscreen HTML5 Canvas
 * and downloads it as a PNG. Awaits `document.fonts.ready` first for crisp typography.
 */
export async function exportConstellationPng(
  graph: SignalGraph,
  positions: Record<string, NodePosition>,
  completedActionIds: Set<string>,
  engine: EngineName
): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const CARD_W = 224;
  const CARD_H = 92;
  const PADDING = 130;
  const HEADER_H = 104;
  const FOOTER_H = 68;

  const fallbackPoints = graph.nodes.map((node, i) => {
    const pos = positions[node.id];
    if (pos) return pos;
    const angle = (i / Math.max(1, graph.nodes.length)) * Math.PI * 2;
    return { x: Math.cos(angle) * 280, y: Math.sin(angle) * 200 };
  });

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of fallbackPoints) {
    minX = Math.min(minX, pt.x - CARD_W / 2);
    maxX = Math.max(maxX, pt.x + CARD_W / 2);
    minY = Math.min(minY, pt.y - CARD_H / 2);
    maxY = Math.max(maxY, pt.y + CARD_H / 2);
  }

  const width = Math.max(1160, Math.round(maxX - minX + PADDING * 2));
  const height = Math.max(760, Math.round(maxY - minY + HEADER_H + FOOTER_H + PADDING * 1.4));
  const scale = 2;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(scale, scale);

  // Obsidian background
  ctx.fillStyle = '#0B0D12';
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient glow
  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.48,
    40,
    width * 0.5,
    height * 0.48,
    Math.max(width, height) * 0.62
  );
  glow.addColorStop(0, 'rgba(56, 189, 248, 0.08)');
  glow.addColorStop(1, 'rgba(5, 5, 7, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Dot grid
  ctx.fillStyle = 'rgba(148, 163, 184, 0.1)';
  for (let gx = 24; gx < width; gx += 32) {
    for (let gy = 24; gy < height; gy += 32) {
      ctx.fillRect(gx, gy, 1.2, 1.2);
    }
  }

  const offsetX = width / 2 - (minX + maxX) / 2;
  const offsetY = HEADER_H + (height - HEADER_H - FOOTER_H) / 2 - (minY + maxY) / 2;
  const clusterById = new Map(graph.clusters.map((c) => [c.id, c]));
  const coordById = new Map<string, NodePosition>();
  graph.nodes.forEach((node, i) => {
    const pt = fallbackPoints[i];
    coordById.set(node.id, { x: pt.x + offsetX, y: pt.y + offsetY });
  });

  // Soft cluster halos
  for (const cluster of graph.clusters) {
    const members = graph.nodes
      .filter((n) => n.clusterId === cluster.id)
      .map((n) => coordById.get(n.id))
      .filter((p): p is NodePosition => Boolean(p));
    if (members.length === 0) continue;
    const cx = members.reduce((sum, p) => sum + p.x, 0) / members.length;
    const cy = members.reduce((sum, p) => sum + p.y, 0) / members.length;
    const radius =
      Math.max(
        130,
        ...members.map((p) => Math.hypot(p.x - cx, p.y - cy) + 115)
      );
    const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, radius);
    halo.addColorStop(0, `${cluster.color}18`);
    halo.addColorStop(1, `${cluster.color}00`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Curved edges
  ctx.lineWidth = 1.4;
  for (const edge of graph.edges) {
    const a = coordById.get(edge.from);
    const b = coordById.get(edge.to);
    if (!a || !b) continue;
    const fromNode = graph.nodes.find((n) => n.id === edge.from);
    const color = fromNode ? (clusterById.get(fromNode.clusterId)?.color ?? '#38BDF8') : '#38BDF8';
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const cpx = mx - dy * 0.14;
    const cpy = my + dx * 0.14;

    ctx.strokeStyle = `${color}66`;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(cpx, cpy, b.x, b.y);
    ctx.stroke();

    // Small arrowhead near target
    ctx.fillStyle = `${color}AA`;
    ctx.beginPath();
    ctx.arc((cpx + b.x) / 2, (cpy + b.y) / 2, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Nodes
  for (const node of graph.nodes) {
    const pt = coordById.get(node.id);
    if (!pt) continue;
    const cluster = clusterById.get(node.clusterId);
    const accent = cluster?.color ?? '#38BDF8';
    const isDone = node.isAction && completedActionIds.has(node.id);
    const x = pt.x - CARD_W / 2;
    const y = pt.y - CARD_H / 2;

    drawRoundedRect(ctx, x, y, CARD_W, CARD_H, 12);
    ctx.fillStyle = isDone ? 'rgba(15, 20, 28, 0.72)' : 'rgba(17, 21, 30, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = isDone ? 'rgba(148, 163, 184, 0.2)' : `${accent}58`;
    ctx.stroke();

    // Wrapped label (up to 3 clean lines, no redundant cluster eyebrow)
    ctx.textBaseline = 'top';
    ctx.font = '500 13px "Space Grotesk", system-ui, sans-serif';
    ctx.fillStyle = isDone ? 'rgba(148, 163, 184, 0.65)' : '#F1F5F9';
    const labelText = node.isAction ? `${isDone ? '☑' : '☐'} ${node.label}` : node.label;
    const lines = wrapTextLines(ctx, labelText, CARD_W - 28, 3);
    lines.forEach((line, idx) => {
      const ly = y + 14 + idx * 17;
      ctx.fillText(line, x + 14, ly);
      if (isDone) {
        const w = ctx.measureText(line).width;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 14, ly + 7);
        ctx.lineTo(x + 14 + w, ly + 7);
        ctx.stroke();
      }
    });

    // Bottom subtle accent dot + priority dots
    ctx.beginPath();
    ctx.arc(x + 17, y + CARD_H - 13, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = isDone ? 'rgba(148, 163, 184, 0.35)' : accent;
    ctx.fill();

    for (let p = 0; p < 3; p++) {
      ctx.beginPath();
      ctx.arc(x + CARD_W - 14 - (2 - p) * 8, y + CARD_H - 13, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = p < node.priority ? accent : 'rgba(148, 163, 184, 0.22)';
      ctx.fill();
    }
  }

  // Header
  ctx.textBaseline = 'top';
  ctx.font = '700 22px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = '#F1F5F9';
  ctx.fillText(graph.title, 44, 30);

  ctx.font = '400 13px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(graph.summary, 44, 60);

  ctx.font = '500 11px "JetBrains Mono", monospace';
  ctx.fillStyle = '#38BDF8';
  const brand = 'VOID → SIGNAL  |  HXD';
  ctx.fillText(brand, width - 44 - ctx.measureText(brand).width, 36);

  // Footer legend & engine badge
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(44, height - FOOTER_H);
  ctx.lineTo(width - 44, height - FOOTER_H);
  ctx.stroke();

  let lx = 44;
  ctx.font = '500 11px "JetBrains Mono", monospace';
  for (const cluster of graph.clusters) {
    ctx.fillStyle = cluster.color;
    ctx.beginPath();
    ctx.arc(lx + 4, height - FOOTER_H / 2 + 1, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#CBD5E1';
    ctx.textBaseline = 'middle';
    const text = cluster.label;
    ctx.fillText(text, lx + 14, height - FOOTER_H / 2 + 1);
    lx += ctx.measureText(text).width + 38;
  }

  const engineLabel = `ENGINE: ${engine.toUpperCase()}`;
  ctx.fillStyle = '#94A3B8';
  ctx.textBaseline = 'middle';
  ctx.fillText(engineLabel, width - 44 - ctx.measureText(engineLabel).width, height - FOOTER_H / 2 + 1);

  await new Promise<void>((resolve) => {
    canvas.toBlob((blob) => {
      if (blob) {
        triggerDownload(blob, `${slugifyTitle(graph.title)}.png`);
      }
      resolve();
    }, 'image/png');
  });
}
