import {
  KIND_COLOR_MAP,
  KIND_LABEL_MAP,
  WEEKDAY_ICS,
  formatRoutineSchedule,
  isRoutineDoneToday,
  type EffortEstimate,
  type EngineName,
  type RoutineTimeWindow,
  type SignalGraph,
  type SignalKind,
} from '../../shared/schema';
import type { NodePosition } from './storage';

const EFFORT_MINUTES: Record<EffortEstimate, number> = {
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h+': 60,
};

const WINDOW_START_HOUR: Record<RoutineTimeWindow, number> = {
  morning: 8,
  afternoon: 13,
  evening: 19,
  anytime: 10,
};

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
    const clusterNodes = graph.nodes
      .filter((n) => n.clusterId === cluster.id)
      .sort((a, b) => a.priority - b.priority || (a.rank ?? 0) - (b.rank ?? 0));
    if (clusterNodes.length === 0) continue;
    lines.push(`## ${cluster.label} (${KIND_LABEL_MAP[cluster.kind]})`);
    for (const node of clusterNodes) {
      const isRoutine = cluster.kind === 'routine';
      const done = isRoutine
        ? isRoutineDoneToday(node.routine)
        : node.isAction && completedActionIds.has(node.id);
      const prefix =
        node.isAction || isRoutine ? (done ? '- [x] ' : '- [ ] ') : '- ';
      const prioTag = `[P${node.priority}] `;
      const kindTag = isRoutine ? '(Routine) ' : '';
      const effortSuffix = node.effort ? ` (${node.effort})` : '';
      const cadenceSuffix = isRoutine && node.routine ? ` — *${formatRoutineSchedule(node.routine)}*` : '';
      const detailSuffix =
        node.detail && node.detail !== node.label ? ` — ${node.detail}` : '';
      lines.push(
        `${prefix}${kindTag}${prioTag}**${node.label}**${effortSuffix}${cadenceSuffix}${detailSuffix}`
      );
      if (node.checklist && node.checklist.length > 0) {
        for (const sub of node.checklist) {
          lines.push(`  - [${sub.done ? 'x' : ' '}] ${sub.text}`);
        }
      }
      if (node.notes && node.notes.trim()) {
        lines.push(`  > ${node.notes.replace(/\r?\n/g, ' ')}`);
      }
    }
    lines.push('');
  }

  if (graph.edges.length > 0) {
    const labelById = new Map(graph.nodes.map((n) => [n.id, n.label]));
    lines.push('## Connections');
    for (const edge of graph.edges) {
      const fromLabel = labelById.get(edge.from) ?? edge.from;
      const toLabel = labelById.get(edge.to) ?? edge.to;
      const arrow = edge.bidirectional ? '↔' : '→';
      lines.push(`- ${fromLabel} ${arrow} *${edge.relation}* ${arrow} ${toLabel}`);
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}

/**
 * Generates a crisp plain-text checklist formatted for WhatsApp/messaging apps.
 */
export function buildWhatsAppChecklist(
  graph: SignalGraph,
  completedActionIds: Set<string>
): string {
  const lines: string[] = [`*${graph.title}*`, graph.summary, ''];

  for (const cluster of graph.clusters) {
    const clusterNodes = graph.nodes
      .filter((n) => n.clusterId === cluster.id)
      .sort((a, b) => a.priority - b.priority || (a.rank ?? 0) - (b.rank ?? 0));
    if (clusterNodes.length === 0) continue;
    lines.push(`*${cluster.label}*`);
    for (const node of clusterNodes) {
      const isRoutine = cluster.kind === 'routine';
      const done = isRoutine
        ? isRoutineDoneToday(node.routine)
        : node.isAction && completedActionIds.has(node.id);
      const bullet = node.isAction || isRoutine ? (done ? '☑' : '☐') : '•';
      const effort = node.effort ? ` [${node.effort}]` : '';
      const prio = node.priority === 1 ? ' [P1]' : '';
      const cadence = isRoutine && node.routine ? ` (${formatRoutineSchedule(node.routine)})` : '';
      lines.push(`${bullet} ${node.label}${prio}${effort}${cadence}`);
      if (node.checklist && node.checklist.length > 0) {
        for (const sub of node.checklist) {
          lines.push(`  ${sub.done ? '☑' : '☐'} ${sub.text}`);
        }
      }
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}

function formatIcsLocalDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `T${pad(date.getHours())}${pad(date.getMinutes())}00`
  );
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function buildRrule(routine: NonNullable<SignalGraph['nodes'][number]['routine']>): string {
  switch (routine.cadence) {
    case 'daily':
      return 'FREQ=DAILY';
    case 'weekdays':
      return 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
    case 'weekly': {
      const days = routine.days && routine.days.length > 0 ? routine.days : [1];
      return `FREQ=WEEKLY;BYDAY=${days.map((d) => WEEKDAY_ICS[d]).join(',')}`;
    }
    case 'custom': {
      const days =
        routine.days && routine.days.length > 0 ? routine.days : [1, 2, 3, 4, 5];
      return `FREQ=WEEKLY;BYDAY=${days.map((d) => WEEKDAY_ICS[d]).join(',')}`;
    }
  }
}

/**
 * Pure client-side RFC 5545 `.ics` generator emitting:
 * - Unchecked one-off Action blocks starting tomorrow at 09:00 (sorted P1 -> P3)
 * - Recurring Routine events with valid RRULE rules in their chosen time window.
 */
export function exportCalendarIcs(
  graph: SignalGraph,
  completedActionIds: Set<string>
): number {
  const clusterKindById = new Map(graph.clusters.map((c) => [c.id, c.kind]));
  const pendingActions = graph.nodes
    .filter((n) => n.isAction && !completedActionIds.has(n.id))
    .sort((a, b) => a.priority - b.priority || (a.rank ?? 0) - (b.rank ?? 0));

  const routines = graph.nodes.filter((n) => clusterKindById.get(n.clusterId) === 'routine');

  if (pendingActions.length === 0 && routines.length === 0) return 0;

  const startCursor = new Date();
  startCursor.setDate(startCursor.getDate() + 1);
  startCursor.setHours(9, 0, 0, 0);

  const stamp = `${formatIcsLocalDate(new Date())}Z`;
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HXD//Void to Signal//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(graph.title)}`,
  ];

  pendingActions.forEach((node, idx) => {
    const minutes = node.effort ? EFFORT_MINUTES[node.effort] : 30;
    const evStart = new Date(startCursor.getTime());
    const evEnd = new Date(startCursor.getTime() + minutes * 60_000);
    startCursor.setTime(evEnd.getTime());

    const uid = `vs-act-${idx}-${Date.now().toString(36)}@hxd.local`;
    const subLines =
      node.checklist && node.checklist.length > 0
        ? `\n\nSub-tasks:\n${node.checklist.map((s) => `${s.done ? '[x]' : '[ ]'} ${s.text}`).join('\n')}`
        : '';
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${formatIcsLocalDate(evStart)}`);
    lines.push(`DTEND:${formatIcsLocalDate(evEnd)}`);
    lines.push(`PRIORITY:${node.priority === 1 ? 1 : node.priority === 2 ? 5 : 9}`);
    lines.push(`SUMMARY:${escapeIcsText(`[P${node.priority}] ${node.label}`)}`);
    lines.push(
      `DESCRIPTION:${escapeIcsText(`${node.detail}${subLines}\n\nFrom Void → Signal (${graph.title})`)}`
    );
    lines.push('END:VEVENT');
  });

  routines.forEach((node, idx) => {
    const routine = node.routine ?? {
      cadence: 'daily' as const,
      timeWindow: 'morning' as const,
      history: [],
    };
    const minutes = node.effort ? EFFORT_MINUTES[node.effort] : 20;
    const evStart = new Date();
    evStart.setDate(evStart.getDate() + 1);
    evStart.setHours(WINDOW_START_HOUR[routine.timeWindow], 0, 0, 0);
    const evEnd = new Date(evStart.getTime() + minutes * 60_000);

    const uid = `vs-rtn-${idx}-${Date.now().toString(36)}@hxd.local`;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${formatIcsLocalDate(evStart)}`);
    lines.push(`DTEND:${formatIcsLocalDate(evEnd)}`);
    lines.push(`RRULE:${buildRrule(routine)}`);
    lines.push(`SUMMARY:${escapeIcsText(`↻ ${node.label}`)}`);
    lines.push(
      `DESCRIPTION:${escapeIcsText(`${node.detail}\nSchedule: ${formatRoutineSchedule(routine)}\n\nFrom Void → Signal (${graph.title})`)}`
    );
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], {
    type: 'text/calendar;charset=utf-8',
  });
  triggerDownload(blob, `${slugifyTitle(graph.title)}-schedule.ics`);
  return pendingActions.length + routines.length;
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
    version: 2,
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

export async function exportConstellationPng(
  graph: SignalGraph,
  positions: Record<string, NodePosition>,
  completedActionIds: Set<string>,
  engine: EngineName
): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const CARD_W = 240;
  const CARD_H = 112;
  const PADDING = 148;
  const HEADER_H = 128;
  const FOOTER_H = 74;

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
    minY = Math.min(minY, pt.y - CARD_H / 2 - 44);
    maxY = Math.max(maxY, pt.y + CARD_H / 2);
  }

  const width = Math.max(1220, Math.round(maxX - minX + PADDING * 2));
  const height = Math.max(820, Math.round(maxY - minY + HEADER_H + FOOTER_H + PADDING * 1.1));
  const scale = 2;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(scale, scale);

  const drawRoundRect = (rx: number, ry: number, rw: number, rh: number, radius: number) => {
    const r = Math.min(radius, rw / 2, rh / 2);
    ctx.beginPath();
    ctx.moveTo(rx + r, ry);
    ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, r);
    ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, r);
    ctx.arcTo(rx, ry + rh, rx, ry, r);
    ctx.arcTo(rx, ry, rx + rw, ry, r);
    ctx.closePath();
  };

  // Matte warm graphite background
  ctx.fillStyle = '#141413';
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.48,
    40,
    width * 0.5,
    height * 0.48,
    Math.max(width, height) * 0.65
  );
  glow.addColorStop(0, 'rgba(255, 246, 224, 0.05)');
  glow.addColorStop(1, 'rgba(11, 11, 10, 0.3)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Quiet warm dot pattern
  ctx.fillStyle = 'rgba(244, 242, 236, 0.055)';
  for (let gx = 32; gx < width; gx += 32) {
    for (let gy = 32; gy < height; gy += 32) {
      ctx.beginPath();
      ctx.arc(gx, gy, 0.9, 0, Math.PI * 2);
      ctx.fill();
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

  // Gentle curved connection lines with readable labels
  for (const edge of graph.edges) {
    const a = coordById.get(edge.from);
    const b = coordById.get(edge.to);
    if (!a || !b) continue;
    const fromNode = graph.nodes.find((n) => n.id === edge.from);
    const fromCluster = fromNode ? clusterById.get(fromNode.clusterId) : undefined;
    const isBlocker = fromCluster?.kind === 'blocker' || edge.relation.toLowerCase().includes('block');
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const cpx = mx - dy * 0.13;
    const cpy = my + dx * 0.13;

    ctx.strokeStyle = isBlocker ? 'rgba(217, 107, 107, 0.6)' : 'rgba(244, 242, 236, 0.18)';
    ctx.lineWidth = isBlocker ? 1.4 : 1.1;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(cpx, cpy, b.x, b.y);
    ctx.stroke();

    const tx = 0.25 * a.x + 0.5 * cpx + 0.25 * b.x;
    const ty = 0.25 * a.y + 0.5 * cpy + 0.25 * b.y;
    const relLabel = edge.relation;
    ctx.font = '500 9.5px "Hanken Grotesk", system-ui, sans-serif';
    const tw = ctx.measureText(relLabel).width;
    ctx.fillStyle = '#141413';
    drawRoundRect(tx - tw / 2 - 6, ty - 9, tw + 12, 18, 6);
    ctx.fill();
    ctx.fillStyle = isBlocker ? '#D96B6B' : 'rgba(157, 154, 145, 0.85)';
    ctx.textBaseline = 'middle';
    ctx.fillText(relLabel, tx - tw / 2, ty + 0.5);
  }

  // Clean Hanken Grotesk cluster headings with semantic colored dots
  for (const cluster of graph.clusters) {
    const members = graph.nodes
      .filter((n) => n.clusterId === cluster.id)
      .map((n) => coordById.get(n.id))
      .filter((p): p is NodePosition => Boolean(p));
    if (members.length === 0) continue;
    const leftX = Math.min(...members.map((p) => p.x - CARD_W / 2));
    const rightX = Math.max(...members.map((p) => p.x + CARD_W / 2));
    const topY = Math.min(...members.map((p) => p.y - CARD_H / 2)) - 14;
    const dotColor = KIND_COLOR_MAP[cluster.kind];

    ctx.strokeStyle = 'rgba(244, 242, 236, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftX, topY);
    ctx.lineTo(rightX, topY);
    ctx.stroke();

    ctx.fillStyle = dotColor;
    ctx.beginPath();
    ctx.arc(leftX + 5, topY - 15, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.textBaseline = 'bottom';
    ctx.font = '600 16px "Hanken Grotesk", system-ui, sans-serif';
    ctx.fillStyle = '#F4F2EC';
    ctx.fillText(cluster.label, leftX + 16, topY - 7);

    const countLabel = `${members.length}`;
    ctx.font = '500 11px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#9D9A91';
    ctx.fillText(countLabel, rightX - ctx.measureText(countLabel).width, topY - 9);
  }

  // Elevated soft rounded cards
  graph.nodes.forEach((node) => {
    const pt = coordById.get(node.id);
    if (!pt) return;
    const cluster = clusterById.get(node.clusterId);
    const kind: SignalKind = cluster?.kind ?? 'signal';
    const isBlocker = kind === 'blocker';
    const isRoutine = kind === 'routine';
    const isP1 = node.priority === 1;
    const isDone = isRoutine
      ? isRoutineDoneToday(node.routine)
      : node.isAction && completedActionIds.has(node.id);
    const x = pt.x - CARD_W / 2;
    const y = pt.y - CARD_H / 2;
    const semanticColor = KIND_COLOR_MAP[kind];

    drawRoundRect(x, y, CARD_W, CARD_H, 12);
    ctx.fillStyle = isDone ? '#181916' : '#1C1C1A';
    ctx.fill();

    ctx.lineWidth = 1;
    ctx.strokeStyle = isDone
      ? 'rgba(94, 168, 138, 0.38)'
      : isBlocker
        ? 'rgba(217, 107, 107, 0.42)'
        : isP1
          ? 'rgba(242, 100, 48, 0.38)'
          : 'rgba(244, 242, 236, 0.09)';
    ctx.stroke();

    // Header row: semantic dot + plain label + optional right badge
    ctx.fillStyle = isDone ? '#5EA88A' : semanticColor;
    ctx.beginPath();
    ctx.arc(x + 17, y + 19, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.textBaseline = 'middle';
    ctx.font = '500 10.5px "Hanken Grotesk", system-ui, sans-serif';
    ctx.fillStyle = '#9D9A91';
    ctx.fillText(KIND_LABEL_MAP[kind], x + 26, y + 19);

    ctx.font = '500 9.5px "IBM Plex Mono", monospace';
    let rightCursor = x + CARD_W - 14;
    if (isDone) {
      const ok = 'Done';
      ctx.fillStyle = '#5EA88A';
      rightCursor -= ctx.measureText(ok).width;
      ctx.fillText(ok, rightCursor, y + 19);
    } else if (node.effort) {
      ctx.fillStyle = '#9D9A91';
      rightCursor -= ctx.measureText(node.effort).width;
      ctx.fillText(node.effort, rightCursor, y + 19);
    }
    if (isP1 && !isDone) {
      const pTag = 'P1';
      ctx.fillStyle = '#F26430';
      const w = ctx.measureText(pTag).width;
      ctx.fillText(pTag, rightCursor - w - (node.effort ? 8 : 0), y + 19);
    }

    // Main text
    ctx.textBaseline = 'top';
    ctx.font = '500 13px "Hanken Grotesk", system-ui, sans-serif';
    ctx.fillStyle = isDone ? '#9D9A91' : '#F4F2EC';
    const labelText = node.isAction || isRoutine ? `${isDone ? '●' : '○'} ${node.label}` : node.label;
    const lines = wrapTextLines(ctx, labelText, CARD_W - 28, 3);
    lines.forEach((line, lIdx) => {
      const ly = y + 36 + lIdx * 17;
      ctx.fillText(line, x + 14, ly);
      if (isDone) {
        const w = ctx.measureText(line).width;
        ctx.strokeStyle = 'rgba(157, 154, 145, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 14, ly + 7);
        ctx.lineTo(x + 14 + w, ly + 7);
        ctx.stroke();
      }
    });

    // Footer metadata only if present
    ctx.font = '400 10px "IBM Plex Mono", monospace';
    ctx.textBaseline = 'bottom';
    if (node.checklist && node.checklist.length > 0) {
      const doneSub = node.checklist.filter((s) => s.done).length;
      ctx.fillStyle = doneSub === node.checklist.length ? '#5EA88A' : '#9D9A91';
      ctx.fillText(`${doneSub}/${node.checklist.length}`, x + 14, y + CARD_H - 10);
    } else if (isRoutine && node.routine) {
      ctx.font = '400 10.5px "Hanken Grotesk", system-ui, sans-serif';
      ctx.fillStyle = '#9D9A91';
      ctx.fillText(formatRoutineSchedule(node.routine), x + 14, y + CARD_H - 10);
    }
  });

  // Clean header
  ctx.textBaseline = 'top';
  ctx.font = '400 30px "Instrument Serif", Georgia, serif';
  ctx.fillStyle = '#F4F2EC';
  const brand = 'Void → Signal';
  ctx.fillText(brand, width - 52 - ctx.measureText(brand).width, 40);

  ctx.font = '500 10.5px "IBM Plex Mono", monospace';
  ctx.fillStyle = '#9D9A91';
  const edition = `${engine}`;
  ctx.fillText(edition, width - 52 - ctx.measureText(edition).width, 76);

  ctx.font = '600 28px "Hanken Grotesk", system-ui, sans-serif';
  ctx.fillStyle = '#F4F2EC';
  ctx.fillText(graph.title, 52, 42);

  ctx.font = '400 14px "Hanken Grotesk", system-ui, sans-serif';
  ctx.fillStyle = '#9D9A91';
  ctx.fillText(graph.summary, 52, 80);

  // Bottom legend with semantic dots
  ctx.strokeStyle = 'rgba(244, 242, 236, 0.09)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(52, height - FOOTER_H + 0.5);
  ctx.lineTo(width - 52, height - FOOTER_H + 0.5);
  ctx.stroke();

  let lx = 52;
  ctx.font = '500 12px "Hanken Grotesk", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  for (const cluster of graph.clusters) {
    ctx.fillStyle = KIND_COLOR_MAP[cluster.kind];
    ctx.beginPath();
    ctx.arc(lx + 4, height - FOOTER_H + 34, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#9D9A91';
    ctx.fillText(cluster.label, lx + 14, height - FOOTER_H + 34);
    lx += ctx.measureText(cluster.label).width + 36;
  }

  const stamp = new Date().toISOString().slice(0, 10);
  ctx.font = '400 11px "IBM Plex Mono", monospace';
  ctx.fillStyle = '#9D9A91';
  ctx.fillText(stamp, width - 52 - ctx.measureText(stamp).width, height - FOOTER_H + 34);

  await new Promise<void>((resolve) => {
    canvas.toBlob((blob) => {
      if (blob) {
        triggerDownload(blob, `${slugifyTitle(graph.title)}-map.png`);
      }
      resolve();
    }, 'image/png');
  });
}
