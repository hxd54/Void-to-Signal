import type { EngineName, SignalGraph } from '../../shared/schema';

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

export interface WorkspaceState {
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

const CACHE_KEY = 'void-signal:cache:v1';
const WORKSPACE_KEY = 'void-signal:workspace:v1';
const MAX_CACHE_ENTRIES = 15;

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
    return Array.isArray(parsed) ? (parsed as CachedGraphEntry[]) : [];
  } catch {
    return [];
  }
}

export function getCachedEntry(hash: string): CachedGraphEntry | null {
  const entries = loadCacheMap();
  return entries.find((entry) => entry.hash === hash) ?? null;
}

export function saveCachedEntry(entry: CachedGraphEntry): void {
  try {
    const existing = loadCacheMap().filter((item) => item.hash !== entry.hash);
    const next = [entry, ...existing].slice(0, MAX_CACHE_ENTRIES);
    localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota failures gracefully.
  }
}

export function updateCachedCompletedActions(hash: string, completedActionIds: string[]): void {
  try {
    const entries = loadCacheMap();
    let changed = false;
    const next = entries.map((entry) => {
      if (entry.hash !== hash) return entry;
      changed = true;
      return { ...entry, completedActionIds };
    });
    if (changed) {
      localStorage.setItem(CACHE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota failures gracefully.
  }
}

export function loadWorkspace(): WorkspaceState | null {
  try {
    const raw = localStorage.getItem(WORKSPACE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceState>;
    if (typeof parsed.rawText !== 'string') return null;
    return {
      rawText: parsed.rawText,
      hash: typeof parsed.hash === 'string' ? parsed.hash : null,
      graph: parsed.graph ?? null,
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

export function saveWorkspace(state: WorkspaceState): void {
  try {
    localStorage.setItem(WORKSPACE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota failures gracefully.
  }
}
