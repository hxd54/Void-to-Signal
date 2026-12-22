import {
  MAX_RAW_TEXT_LENGTH,
  getTodayDateKey,
  migrateGraph,
  type EngineName,
  type SignalGraph,
} from '../../shared/schema';
import {
  MAPS_SHELF_KEY,
  MAX_SAVED_MAPS,
  safeSetStorageItem,
  type NodePosition,
  type SavedMapRecord,
} from './storage';

export const BACKUP_FORMAT_APP = 'void-signal' as const;
export const BACKUP_FORMAT_VERSION = 1 as const;
export const MAX_BACKUP_FILE_BYTES = 2 * 1024 * 1024; // 2 MB strict import cap

export interface BackupBundleV1 {
  app: typeof BACKUP_FORMAT_APP;
  version: typeof BACKUP_FORMAT_VERSION;
  exportedAt: string;
  maps: SavedMapRecord[];
}

export interface SaveMapsResult {
  maps: SavedMapRecord[];
  quotaExceeded: boolean;
}

export type ImportBundleResult =
  | {
      ok: true;
      maps: SavedMapRecord[];
      importedRecords: SavedMapRecord[];
      isBundle: boolean;
      skippedCount: number;
      quotaExceeded: boolean;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Storage adapter interface encapsulating saved-map CRUD and backup/restore.
 * Backed by localStorage today so an optional cloud sync adapter (e.g. Firestore)
 * can be layered in later without rewriting UI components.
 */
export interface StorageAdapter {
  listMaps(): SavedMapRecord[];
  getMap(id: string): SavedMapRecord | null;
  saveMap(record: SavedMapRecord): SaveMapsResult;
  renameMap(id: string, nextTitle: string): SaveMapsResult;
  deleteMap(id: string): SaveMapsResult;
  exportAll(): BackupBundleV1;
  importBundle(rawInput: unknown, existingMaps?: SavedMapRecord[]): ImportBundleResult;
}

const VALID_ENGINES = new Set<EngineName>(['flash-lite', 'gemma-4', 'local']);
const MAX_IMPORT_COORD = 12000;

function sanitizeEngine(raw: unknown): EngineName {
  if (typeof raw === 'string' && VALID_ENGINES.has(raw as EngineName)) {
    return raw as EngineName;
  }
  return 'local';
}

function sanitizePositions(
  raw: unknown,
  validNodeIds: Set<string>
): Record<string, NodePosition> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, NodePosition> = {};
  for (const [id, pt] of Object.entries(raw as Record<string, unknown>)) {
    if (!validNodeIds.has(id)) continue;
    if (!pt || typeof pt !== 'object' || Array.isArray(pt)) continue;
    const x = Number((pt as { x?: unknown }).x);
    const y = Number((pt as { y?: unknown }).y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    result[id] = {
      x: Math.max(-MAX_IMPORT_COORD, Math.min(MAX_IMPORT_COORD, Math.round(x * 100) / 100)),
      y: Math.max(-MAX_IMPORT_COORD, Math.min(MAX_IMPORT_COORD, Math.round(y * 100) / 100)),
    };
  }
  return result;
}

function sanitizeCompletedActionIds(raw: unknown, validNodeIds: Set<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id !== 'string') continue;
    const clean = id.trim();
    if (!clean || !validNodeIds.has(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function sanitizeTimestamp(raw: unknown, fallback: number): number {
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0 && num < 4_102_444_800_000) {
    return Math.round(num);
  }
  return fallback;
}

function makeFreshMapId(): string {
  return `map-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function disambiguateTitle(rawTitle: string, usedTitlesLower: Set<string>): string {
  const base = (rawTitle.replace(/\s+/g, ' ').trim() || 'Restored Map').slice(0, 60);
  if (!usedTitlesLower.has(base.toLowerCase())) {
    usedTitlesLower.add(base.toLowerCase());
    return base;
  }

  const suffix = ' (Imported)';
  const firstCandidate = `${base.slice(0, Math.max(1, 60 - suffix.length)).trimEnd()}${suffix}`;
  if (!usedTitlesLower.has(firstCandidate.toLowerCase())) {
    usedTitlesLower.add(firstCandidate.toLowerCase());
    return firstCandidate;
  }

  for (let n = 2; n <= 99; n++) {
    const numbered = ` (Imported ${n})`;
    const candidate = `${base.slice(0, Math.max(1, 60 - numbered.length)).trimEnd()}${numbered}`;
    if (!usedTitlesLower.has(candidate.toLowerCase())) {
      usedTitlesLower.add(candidate.toLowerCase());
      return candidate;
    }
  }
  return `${base.slice(0, 52)}-${Math.random().toString(36).slice(2, 6)}`;
}

function buildFallbackRawText(graph: SignalGraph): string {
  return graph.nodes
    .map((n) => (n.detail && n.detail.trim() ? n.detail.trim() : n.label))
    .join('\n')
    .slice(0, MAX_RAW_TEXT_LENGTH);
}

/**
 * Validates and normalizes one candidate map record (either a wrapped
 * SavedMapRecord, a single exported JSON map, or a bare SignalGraph).
 */
function normalizeImportedMapCandidate(
  candidate: unknown,
  usedIds: Set<string>,
  usedTitlesLower: Set<string>,
  orderOffset: number
): SavedMapRecord | null {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null;
  }

  const obj = candidate as Record<string, unknown>;
  const graphSource =
    obj.graph && typeof obj.graph === 'object' && !Array.isArray(obj.graph) ? obj.graph : obj;

  const migrated = migrateGraph(graphSource);
  if (!migrated || migrated.nodes.length === 0) {
    return null;
  }

  const validNodeIds = new Set(migrated.nodes.map((n) => n.id));
  const now = Date.now() - orderOffset;

  const requestedId = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
  const id = !requestedId || usedIds.has(requestedId) ? makeFreshMapId() : requestedId;
  usedIds.add(id);

  const rawTitle =
    typeof obj.title === 'string' && obj.title.trim() ? obj.title : migrated.title;
  const title = disambiguateTitle(rawTitle, usedTitlesLower);

  const rawText =
    typeof obj.rawText === 'string' && obj.rawText.trim()
      ? obj.rawText.slice(0, MAX_RAW_TEXT_LENGTH)
      : buildFallbackRawText(migrated);

  const hash = typeof obj.hash === 'string' && obj.hash.trim() ? obj.hash.trim().slice(0, 128) : null;
  const engine = sanitizeEngine(obj.engine);
  const positions = sanitizePositions(obj.positions, validNodeIds);
  const completedActionIds = sanitizeCompletedActionIds(obj.completedActionIds, validNodeIds);
  const createdAt = sanitizeTimestamp(obj.createdAt, now);
  const updatedAt = sanitizeTimestamp(obj.updatedAt, now);

  // Place imported maps at the top with a fresh updatedAt only when importing a single map,
  // while keeping valid relative ordering for multi-map backup bundles.
  return {
    id,
    title,
    rawText,
    hash,
    graph: { ...migrated, title },
    engine,
    positions,
    completedActionIds,
    createdAt,
    updatedAt,
  };
}

function readStoredMaps(): SavedMapRecord[] {
  try {
    const raw = localStorage.getItem(MAPS_SHELF_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seenIds = new Set<string>();
    const results: SavedMapRecord[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.id !== 'string' || !rec.id.trim() || seenIds.has(rec.id)) continue;
      const migrated = migrateGraph(rec.graph);
      if (!migrated || migrated.nodes.length === 0) continue;
      seenIds.add(rec.id);
      const validNodeIds = new Set(migrated.nodes.map((n) => n.id));
      const title =
        typeof rec.title === 'string' && rec.title.trim()
          ? rec.title.trim().slice(0, 60)
          : migrated.title;
      results.push({
        id: rec.id,
        title,
        rawText:
          typeof rec.rawText === 'string'
            ? rec.rawText.slice(0, MAX_RAW_TEXT_LENGTH)
            : buildFallbackRawText(migrated),
        hash: typeof rec.hash === 'string' ? rec.hash : null,
        graph: { ...migrated, title },
        engine: sanitizeEngine(rec.engine),
        positions: sanitizePositions(rec.positions, validNodeIds),
        completedActionIds: sanitizeCompletedActionIds(rec.completedActionIds, validNodeIds),
        createdAt: sanitizeTimestamp(rec.createdAt, Date.now()),
        updatedAt: sanitizeTimestamp(rec.updatedAt, Date.now()),
      });
    }
    return results.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_SAVED_MAPS);
  } catch {
    return [];
  }
}

function writeStoredMaps(maps: SavedMapRecord[]): SaveMapsResult {
  const trimmed = [...maps]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SAVED_MAPS);
  const res = safeSetStorageItem(MAPS_SHELF_KEY, JSON.stringify(trimmed));
  return {
    maps: trimmed,
    quotaExceeded: !res.ok && res.quotaExceeded,
  };
}

/**
 * Reads a user-selected JSON file safely with strict size cap and parse guard.
 */
export async function readBackupFileSafely(
  file: File
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  if (!file) {
    return { ok: false, error: 'No file selected.' };
  }
  if (file.size === 0) {
    return { ok: false, error: 'This file is empty. Choose a Void → Signal JSON file.' };
  }
  if (file.size > MAX_BACKUP_FILE_BYTES) {
    return {
      ok: false,
      error: 'This file is too large (max 2 MB). Choose a Void → Signal JSON export or backup.',
    };
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, error: 'Could not read that file from your device.' };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        error: 'This file does not look like a Void → Signal map or backup.',
      };
    }
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      error: 'This file is not valid JSON. Choose an unmodified Void → Signal export or backup.',
    };
  }
}

/**
 * Triggers a browser download for a full backup bundle:
 * `void-signal-backup-YYYY-MM-DD.json`.
 */
export function downloadBackupBundle(bundle: BackupBundleV1): void {
  const dateKey = getTodayDateKey();
  const blob = new Blob([JSON.stringify(bundle, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `void-signal-backup-${dateKey}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Default localStorage-backed StorageAdapter (100% account-free).
 */
export const localStorageAdapter: StorageAdapter = {
  listMaps(): SavedMapRecord[] {
    return readStoredMaps();
  },

  getMap(id: string): SavedMapRecord | null {
    return readStoredMaps().find((item) => item.id === id) ?? null;
  },

  saveMap(record: SavedMapRecord): SaveMapsResult {
    const current = readStoredMaps().filter((item) => item.id !== record.id);
    return writeStoredMaps([record, ...current]);
  },

  renameMap(id: string, nextTitle: string): SaveMapsResult {
    const clean = nextTitle.trim().slice(0, 60);
    const current = readStoredMaps();
    if (!clean) {
      return { maps: current, quotaExceeded: false };
    }
    const next = current.map((item) =>
      item.id === id
        ? {
            ...item,
            title: clean,
            graph: { ...item.graph, title: clean },
            updatedAt: Date.now(),
          }
        : item
    );
    return writeStoredMaps(next);
  },

  deleteMap(id: string): SaveMapsResult {
    const next = readStoredMaps().filter((item) => item.id !== id);
    return writeStoredMaps(next);
  },

  exportAll(): BackupBundleV1 {
    return {
      app: BACKUP_FORMAT_APP,
      version: BACKUP_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      maps: readStoredMaps(),
    };
  },

  importBundle(rawInput: unknown, existingMaps?: SavedMapRecord[]): ImportBundleResult {
    if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
      return {
        ok: false,
        error: 'This file is not a valid Void → Signal map or backup.',
      };
    }

    const current = existingMaps ?? readStoredMaps();
    const obj = rawInput as Record<string, unknown>;
    const isBundle = Array.isArray(obj.maps);

    if (isBundle) {
      if (obj.app !== undefined && obj.app !== BACKUP_FORMAT_APP && obj.app !== 'Void → Signal (HXD)') {
        return {
          ok: false,
          error: 'This backup file is not from Void → Signal.',
        };
      }
      if (obj.version !== undefined && obj.version !== 1 && obj.version !== 2) {
        return {
          ok: false,
          error: 'Unsupported backup file version.',
        };
      }
    }

    const candidates: unknown[] = isBundle ? (obj.maps as unknown[]) : [rawInput];
    if (candidates.length === 0) {
      return {
        ok: false,
        error: 'This backup file does not contain any saved maps.',
      };
    }

    const usedIds = new Set(current.map((m) => m.id));
    const usedTitlesLower = new Set(current.map((m) => m.title.trim().toLowerCase()));
    const importedRecords: SavedMapRecord[] = [];
    let skippedCount = 0;

    // Limit imported batch to MAX_SAVED_MAPS so a single malformed huge array can't flood storage.
    const limit = Math.min(candidates.length, MAX_SAVED_MAPS);
    skippedCount += Math.max(0, candidates.length - limit);

    for (let i = 0; i < limit; i++) {
      const normalized = normalizeImportedMapCandidate(candidates[i], usedIds, usedTitlesLower, i);
      if (normalized) {
        // Bump updatedAt into the "most recent" window so newly imported maps stay visible at top.
        importedRecords.push({
          ...normalized,
          updatedAt: Date.now() - i,
        });
      } else {
        skippedCount += 1;
      }
    }

    if (importedRecords.length === 0) {
      return {
        ok: false,
        error: 'Could not find any valid Void → Signal maps in that file.',
      };
    }

    const merged = [...importedRecords, ...current];
    const saveResult = writeStoredMaps(merged);
    if (saveResult.quotaExceeded) {
      // Fall back to existing state if storage is completely full? Return quotaExceeded flag
      // so the caller warns gently while still letting the user view the active imported map.
      return {
        ok: true,
        maps: saveResult.maps,
        importedRecords,
        isBundle,
        skippedCount,
        quotaExceeded: true,
      };
    }

    return {
      ok: true,
      maps: saveResult.maps,
      importedRecords,
      isBundle,
      skippedCount,
      quotaExceeded: false,
    };
  },
};
