import { migrateGraph, type EngineName, type SignalGraph } from '../../shared/schema';

export interface NodePosition {
  x: number;
  y: number;
}

export interface CachedGraphEntry {
  hash: string;
  graph: SignalGraph;
  engine: EngineName;
  completedActionIds: string[];
  createdAt: number;
}

export interface SavedMapRecord {
  id: string;
  title: string;
  rawText: string;
  hash: string | null;
  graph: SignalGraph;
  engine: EngineName;
  positions: Record<string, NodePosition>;
  completedActionIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceState {
  activeMapId: string | null;
  rawText: string;
  hash: string | null;
  graph: SignalGraph | null;
  engine: EngineName;
  positions: Record<string, NodePosition>;
  completedActionIds: string[];
  localOnly: boolean;
  audioEnabled: boolean;
  updatedAt: number;
}

export const CACHE_KEY = 'void-signal:cache:v1';
export const WORKSPACE_KEY = 'void-signal:workspace:v1';
export const MAPS_SHELF_KEY = 'void-signal:maps:v1';
export const MAX_CACHE_ENTRIES = 15;
export const MAX_SAVED_MAPS = 15;

export const STORAGE_QUOTA_WARNING =
  'Browser storage is full — download a Backup (.json) from Saved Maps to keep your maps safe.';

type QuotaListener = (message: string) => void;
const quotaListeners = new Set<QuotaListener>();
let lastQuotaWarnAt = 0;

export function subscribeStorageQuotaWarning(listener: QuotaListener): () => void {
  quotaListeners.add(listener);
  return () => {
    quotaListeners.delete(listener);
  };
}

export function notifyQuotaWarning(): void {
  const now = Date.now();
  if (now - lastQuotaWarnAt < 4000) return;
  lastQuotaWarnAt = now;
  for (const listener of quotaListeners) {
    try {
      listener(STORAGE_QUOTA_WARNING);
    } catch {
      // Ignore listener errors.
    }
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

export function safeSetStorageItem(
  key: string,
  value: string
): { ok: true } | { ok: false; quotaExceeded: boolean } {
  try {
    localStorage.setItem(key, value);
    return { ok: true };
  } catch (err) {
    const quotaExceeded = isQuotaExceededError(err);
    if (quotaExceeded) {
      notifyQuotaWarning();
    }
    return { ok: false, quotaExceeded };
  }
}

export const PRESET_DUMPS: Array<{ id: string; label: string; text: string }> = [
  {
    id: 'daily',
    label: 'Daily Reset',
    text: [
      'Tidy up my bedroom and fold the laundry pile',
      'Make a quick groceries list for dinners this week',
      'Call Mom later this afternoon to catch up',
      'Stuck in a bad sleep schedule — going to bed way too late',
      'Should I book the dentist appointment for Tuesday or Thursday?',
      'Idea: build a calmer morning routine without checking my phone first',
      'Missing my spare house keys — check coat pockets and backpack',
      'Pick up dish soap and fresh fruit on the way home',
      'Reply to the two text messages I forgot about yesterday',
      'How can I make wind-down time feel easier after 10pm?',
    ].join('\n'),
  },
  {
    id: 'weekend',
    label: 'Weekend & Trip',
    text: [
      'Pick a lunch spot everyone actually agrees on',
      'Check bus and train ticket prices before Friday night',
      'Make a light packing checklist for two days away',
      'Ask who is bringing road-trip snacks and water bottles',
      'Idea: plan a sunset photo walk along the waterfront',
      'Budget feels tight for Saturday dinner — look for casual spots',
      'Confirm departure time with friends in the group chat',
      'Should we stay overnight or just do a full day trip?',
      'Charge the camera battery and clear phone storage',
      'Waiting on Alex to confirm whether they can get Saturday off',
    ].join('\n'),
  },
  {
    id: 'goal',
    label: 'Goal & Habit',
    text: [
      'Finish reading my current book before the end of the month',
      'Start a simple 20-minute daily walk after lunch',
      'Track small coffee and takeout expenses for two weeks',
      'Wondering whether to learn cooking or graphic design next',
      'Struggling to stay off my phone after 11pm',
      'Idea: plan a small reward for sticking to habits for 14 days',
      'Set a quiet phone reminder to stretch every afternoon',
      'How do I keep momentum on low-energy rainy days?',
      'Put my charger across the room before getting into bed',
      'Pick one easy homemade recipe to try this Sunday',
    ].join('\n'),
  },
  {
    id: 'study',
    label: 'Study & Life',
    text: [
      'Organize messy class notes into one clean folder',
      'Upcoming assignment deadline is creeping up this Friday',
      'Keep avoiding the hardest chapter — break it into tiny steps',
      'Start a small weekend study group with two classmates',
      'Ask a friend to read through my rough draft before submitting',
      'Idea: try a 15-minute flashcard routine every evening',
      'Which key topics are most likely to show up on the quiz?',
      'Schedule a quiet library block tomorrow morning',
      'Summarize the main takeaways from last week into bullet points',
      'Stuck understanding the second half of Tuesday’s lecture',
    ].join('\n'),
  },
];

export const DEFAULT_BRAIN_DUMP = PRESET_DUMPS[0].text;

export function normalizeText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim().toLowerCase();
}

export async function sha256Hex(input: string): Promise<string> {
  const normalized = normalizeText(input);
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(normalized);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fall through to deterministic non-crypto hash for constrained contexts.
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function loadCacheMap(): CachedGraphEntry[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as CachedGraphEntry[])
      .map((entry) => {
        const migrated = migrateGraph(entry?.graph);
        return migrated ? { ...entry, graph: migrated } : null;
      })
      .filter((item): item is CachedGraphEntry => Boolean(item));
  } catch {
    return [];
  }
}

export function getCachedEntry(hash: string): CachedGraphEntry | null {
  const entries = loadCacheMap();
  return entries.find((entry) => entry.hash === hash) ?? null;
}

export function saveCachedEntry(entry: CachedGraphEntry): void {
  const existing = loadCacheMap().filter((item) => item.hash !== entry.hash);
  const next = [entry, ...existing].slice(0, MAX_CACHE_ENTRIES);
  safeSetStorageItem(CACHE_KEY, JSON.stringify(next));
}

export function updateCachedCompletedActions(hash: string, completedActionIds: string[]): void {
  const entries = loadCacheMap();
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.hash !== hash) return entry;
    changed = true;
    return { ...entry, completedActionIds };
  });
  if (changed) {
    safeSetStorageItem(CACHE_KEY, JSON.stringify(next));
  }
}

export function loadSavedMaps(): SavedMapRecord[] {
  try {
    const raw = localStorage.getItem(MAPS_SHELF_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as SavedMapRecord[])
      .filter((item) => item && typeof item.id === 'string' && item.graph?.nodes?.length > 0)
      .map((item) => {
        const migrated = migrateGraph(item.graph);
        return migrated ? { ...item, graph: migrated } : null;
      })
      .filter((item): item is SavedMapRecord => Boolean(item))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SAVED_MAPS);
  } catch {
    return [];
  }
}

function writeSavedMaps(maps: SavedMapRecord[]): SavedMapRecord[] {
  const trimmed = [...maps]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SAVED_MAPS);
  safeSetStorageItem(MAPS_SHELF_KEY, JSON.stringify(trimmed));
  return trimmed;
}

export function upsertSavedMap(record: SavedMapRecord): SavedMapRecord[] {
  const current = loadSavedMaps().filter((item) => item.id !== record.id);
  return writeSavedMaps([record, ...current]);
}

export function renameSavedMap(id: string, nextTitle: string): SavedMapRecord[] {
  const clean = nextTitle.trim().slice(0, 60);
  if (!clean) return loadSavedMaps();
  const next = loadSavedMaps().map((item) =>
    item.id === id
      ? {
          ...item,
          title: clean,
          graph: { ...item.graph, title: clean },
          updatedAt: Date.now(),
        }
      : item
  );
  return writeSavedMaps(next);
}

export function deleteSavedMap(id: string): SavedMapRecord[] {
  const next = loadSavedMaps().filter((item) => item.id !== id);
  return writeSavedMaps(next);
}

export function loadWorkspace(): WorkspaceState | null {
  try {
    const raw = localStorage.getItem(WORKSPACE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceState>;
    if (typeof parsed.rawText !== 'string') return null;
    return {
      activeMapId: typeof parsed.activeMapId === 'string' ? parsed.activeMapId : null,
      rawText: parsed.rawText,
      hash: typeof parsed.hash === 'string' ? parsed.hash : null,
      graph: parsed.graph ? migrateGraph(parsed.graph) : null,
      engine: parsed.engine ?? 'local',
      positions: parsed.positions ?? {},
      completedActionIds: Array.isArray(parsed.completedActionIds)
        ? parsed.completedActionIds
        : [],
      localOnly: Boolean(parsed.localOnly),
      audioEnabled: Boolean(parsed.audioEnabled),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveWorkspace(state: WorkspaceState): boolean {
  const result = safeSetStorageItem(WORKSPACE_KEY, JSON.stringify(state));
  return result.ok;
}
