import { sanitizeSignalGraph, type EngineName, type SignalGraph } from '../../shared/schema';

export interface SharedMapPayload {
  graph: SignalGraph;
  engine: EngineName;
  completedActionIds: string[];
}

export const MAX_SHARE_HASH_LENGTH = 14000;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array | null {
  try {
    const clean = b64url.replace(/-/g, '+').replace(/_/g, '/');
    const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export type EncodeShareResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'too_large' | 'error' };

/**
 * Safely encodes the active graph, engine label, and checked actions into a
 * compact URL hash (`#map=...`). Refuses payloads exceeding sensible URL bounds.
 */
export function encodeShareLink(
  graph: SignalGraph,
  engine: EngineName,
  completedActionIds: Set<string>
): EncodeShareResult {
  try {
    const compact = {
      v: 1,
      e: engine,
      c: Array.from(completedActionIds),
      g: {
        title: graph.title,
        summary: graph.summary,
        clusters: graph.clusters,
        nodes: graph.nodes,
        edges: graph.edges,
      },
    };
    const json = JSON.stringify(compact);
    const bytes = new TextEncoder().encode(json);
    const encoded = bytesToBase64Url(bytes);

    if (encoded.length > MAX_SHARE_HASH_LENGTH) {
      return { ok: false, reason: 'too_large' };
    }

    const base = `${window.location.origin}${window.location.pathname}${window.location.search}`;
    return { ok: true, url: `${base}#map=${encoded}` };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/**
 * Decodes and strictly validates `#map=...` from the URL hash using
 * sanitizeSignalGraph so malformed or untrusted payloads never crash the app.
 */
export function decodeShareLinkFromHash(hashString: string): SharedMapPayload | null {
  if (!hashString || !hashString.startsWith('#map=')) return null;
  const encoded = hashString.slice('#map='.length).trim();
  if (!encoded || encoded.length > MAX_SHARE_HASH_LENGTH + 200) return null;

  const bytes = base64UrlToBytes(encoded);
  if (!bytes) return null;

  try {
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return null;

    const rawGraph = parsed.g ?? parsed;
    const graph = sanitizeSignalGraph(rawGraph);
    if (!graph) return null;

    const rawEngine = parsed.e;
    const engine: EngineName =
      rawEngine === 'flash-lite' || rawEngine === 'gemma-4' || rawEngine === 'local'
        ? rawEngine
        : 'local';

    const validNodeIds = new Set(graph.nodes.map((n) => n.id));
    const completedActionIds = Array.isArray(parsed.c)
      ? parsed.c
          .filter((id): id is string => typeof id === 'string' && validNodeIds.has(id))
      : [];

    return { graph, engine, completedActionIds };
  } catch {
    return null;
  }
}
