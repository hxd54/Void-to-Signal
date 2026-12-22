// server/index.ts
import "dotenv/config";
import express from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

// shared/schema.ts
import { z } from "zod";
var SIGNAL_KINDS = ["action", "routine", "idea", "question", "blocker", "signal"];
var KIND_COLOR_MAP = {
  action: "#5EA88A",
  routine: "#7C9CBF",
  question: "#A792B8",
  idea: "#D9A45B",
  blocker: "#D96B6B",
  signal: "#9D9A91"
};
var KIND_LABEL_MAP = {
  action: "Action",
  routine: "Routine",
  question: "Question",
  idea: "Idea",
  blocker: "Blocker",
  signal: "Note"
};
var ROUTINE_CADENCES = ["daily", "weekdays", "weekly", "custom"];
var ROUTINE_TIME_WINDOWS = ["morning", "afternoon", "evening", "anytime"];
var MAX_RAW_TEXT_LENGTH = 6e3;
var MAX_CLUSTERS = 6;
var MAX_NODES = 36;
var MAX_EDGES = 96;
var SynthesizeRequestSchema = z.object({
  rawText: z.string().transform((v) => v.trim()).pipe(
    z.string().min(1, "Please enter at least one thought to organize.").max(
      MAX_RAW_TEXT_LENGTH,
      `Input must be ${MAX_RAW_TEXT_LENGTH.toLocaleString()} characters or fewer.`
    )
  ),
  mode: z.enum(["ai", "local"]).optional().default("ai")
});
var ClusterSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(SIGNAL_KINDS),
  color: z.string().min(1)
});
var EFFORT_OPTIONS = ["5m", "15m", "30m", "1h+"];
var ChecklistItemSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  done: z.boolean()
});
var RoutineConfigSchema = z.object({
  cadence: z.enum(ROUTINE_CADENCES),
  days: z.array(z.number().int().min(0).max(6)).optional(),
  timeWindow: z.enum(ROUTINE_TIME_WINDOWS),
  history: z.array(z.string()),
  lastDoneDate: z.string().optional()
});
var SignalNodeSchema = z.object({
  id: z.string().min(1),
  clusterId: z.string().min(1),
  label: z.string().min(1),
  detail: z.string(),
  notes: z.string().optional(),
  isAction: z.boolean(),
  /** Priority: 1 = P1 Urgent (#FF4F17), 2 = P2 Next, 3 = P3 Later */
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  rank: z.number().int().optional(),
  effort: z.enum(EFFORT_OPTIONS).optional(),
  checklist: z.array(ChecklistItemSchema).optional(),
  routine: RoutineConfigSchema.optional()
});
var SignalEdgeSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  relation: z.string().min(1),
  bidirectional: z.boolean().optional()
});
var SignalGraphSchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  clusters: z.array(ClusterSchema).min(1).max(MAX_CLUSTERS),
  nodes: z.array(SignalNodeSchema).min(1).max(MAX_NODES),
  edges: z.array(SignalEdgeSchema)
});
var SIGNAL_MODEL_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    clusters: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          label: { type: "string" },
          kind: {
            type: "string",
            enum: ["action", "routine", "idea", "question", "blocker", "signal"]
          },
          color: { type: "string" }
        },
        required: ["id", "label", "kind", "color"]
      }
    },
    nodes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          clusterId: { type: "string" },
          label: { type: "string" },
          detail: { type: "string" },
          isAction: { type: "boolean" },
          priority: { type: "integer" }
        },
        required: ["id", "clusterId", "label", "detail", "isAction", "priority"]
      }
    },
    edges: {
      type: "array",
      items: {
        type: "object",
        properties: {
          from: { type: "string" },
          to: { type: "string" },
          relation: { type: "string" }
        },
        required: ["from", "to", "relation"]
      }
    }
  },
  required: ["title", "summary", "clusters", "nodes", "edges"]
};
function createDefaultRoutineConfig(overrides) {
  return {
    cadence: overrides?.cadence ?? "daily",
    days: overrides?.days,
    timeWindow: overrides?.timeWindow ?? "morning",
    history: overrides?.history ? [...overrides.history] : [],
    ...overrides?.lastDoneDate ? { lastDoneDate: overrides.lastDoneDate } : {}
  };
}
function truncate(str, maxLen) {
  const clean = str.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}\u2026`;
}
function clampPriority(value) {
  const num = Number(value);
  if (num <= 1) return 1;
  if (num >= 3) return 3;
  return 2;
}
function sanitizeKind(kind) {
  if (typeof kind === "string") {
    const lower = kind.toLowerCase();
    if (SIGNAL_KINDS.includes(lower)) {
      return lower;
    }
  }
  return "signal";
}
function sanitizeColor(color, kind) {
  if (typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color.trim())) {
    return color.trim();
  }
  return KIND_COLOR_MAP[kind];
}
function sanitizeChecklist(raw) {
  if (!Array.isArray(raw)) return void 0;
  const items = [];
  const seen = /* @__PURE__ */ new Set();
  for (let i = 0; i < raw.length && items.length < 40; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const text = typeof item.text === "string" ? truncate(item.text, 120) : "";
    if (!text) continue;
    const baseId = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `sub-${i + 1}`;
    const id = seen.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seen.add(id);
    items.push({ id, text, done: Boolean(item.done) });
  }
  return items.length > 0 ? items : void 0;
}
function sanitizeRoutine(raw) {
  if (!raw || typeof raw !== "object") return void 0;
  const r = raw;
  const cadence = typeof r.cadence === "string" && ROUTINE_CADENCES.includes(r.cadence) ? r.cadence : "daily";
  const timeWindow = typeof r.timeWindow === "string" && ROUTINE_TIME_WINDOWS.includes(r.timeWindow) ? r.timeWindow : "anytime";
  const days = Array.isArray(r.days) ? Array.from(
    new Set(
      r.days.map((d) => Number(d)).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    )
  ).sort((a, b) => a - b) : void 0;
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const history = Array.isArray(r.history) ? Array.from(
    new Set(r.history.filter((d) => typeof d === "string" && dateRe.test(d)))
  ).sort() : [];
  const lastDoneDate = typeof r.lastDoneDate === "string" && dateRe.test(r.lastDoneDate) ? r.lastDoneDate : history.length > 0 ? history[history.length - 1] : void 0;
  return {
    cadence,
    ...days && days.length > 0 ? { days } : {},
    timeWindow,
    history,
    ...lastDoneDate ? { lastDoneDate } : {}
  };
}
function dedupeAndValidateEdges(rawEdges, validNodeIds) {
  const seenTriple = /* @__PURE__ */ new Set();
  const seenIds = /* @__PURE__ */ new Set();
  const edges = [];
  for (let i = 0; i < rawEdges.length && edges.length < MAX_EDGES; i++) {
    const e = rawEdges[i];
    if (!e || typeof e !== "object") continue;
    const from = typeof e.from === "string" ? e.from.trim() : "";
    const to = typeof e.to === "string" ? e.to.trim() : "";
    if (!from || !to || from === to) continue;
    if (!validNodeIds.has(from) || !validNodeIds.has(to)) continue;
    const relRaw = typeof e.relation === "string" && e.relation.trim() ? e.relation : "relates";
    const relation = truncate(relRaw, 24);
    const tripleKey = `${from}->${to}::${relation.toLowerCase()}`;
    if (seenTriple.has(tripleKey)) continue;
    seenTriple.add(tripleKey);
    const baseId = typeof e.id === "string" && e.id.trim() ? e.id.trim() : `e-${from}-${to}-${i + 1}`;
    const id = seenIds.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seenIds.add(id);
    edges.push({
      id,
      from,
      to,
      relation,
      ...e.bidirectional ? { bidirectional: true } : {}
    });
  }
  return edges;
}
function sanitizeSignalGraph(raw) {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw;
  const rawClusters = Array.isArray(obj.clusters) ? obj.clusters : [];
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
  const seenClusterIds = /* @__PURE__ */ new Set();
  const clusters = [];
  for (let i = 0; i < rawClusters.length && clusters.length < MAX_CLUSTERS; i++) {
    const c = rawClusters[i];
    if (!c || typeof c !== "object") continue;
    const baseId = typeof c.id === "string" && c.id.trim() ? c.id.trim() : `cluster-${i + 1}`;
    const id = seenClusterIds.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seenClusterIds.add(id);
    const kind = sanitizeKind(c.kind);
    const labelRaw = typeof c.label === "string" && c.label.trim() ? c.label : KIND_LABEL_MAP[kind];
    clusters.push({
      id,
      label: truncate(labelRaw, 32),
      kind,
      color: sanitizeColor(c.color, kind)
    });
  }
  if (clusters.length === 0) return null;
  const fallbackClusterId = clusters[0].id;
  const clusterKindById = new Map(clusters.map((c) => [c.id, c.kind]));
  const seenNodeIds = /* @__PURE__ */ new Set();
  const nodes = [];
  for (let i = 0; i < rawNodes.length && nodes.length < MAX_NODES; i++) {
    const n = rawNodes[i];
    if (!n || typeof n !== "object") continue;
    const baseId = typeof n.id === "string" && n.id.trim() ? n.id.trim() : `node-${i + 1}`;
    const id = seenNodeIds.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seenNodeIds.add(id);
    const rawClusterId = typeof n.clusterId === "string" ? n.clusterId.trim() : "";
    const clusterId = seenClusterIds.has(rawClusterId) ? rawClusterId : fallbackClusterId;
    const nodeKind = clusterKindById.get(clusterId) ?? "signal";
    const labelRaw = typeof n.label === "string" && n.label.trim() ? n.label : typeof n.detail === "string" && n.detail.trim() ? n.detail.split(/\s+/).slice(0, 6).join(" ") : `Thought ${i + 1}`;
    const detailRaw = typeof n.detail === "string" && n.detail.trim() ? n.detail : labelRaw;
    const notesRaw = typeof n.notes === "string" && n.notes.trim() ? n.notes.slice(0, 2e3) : void 0;
    const effortRaw = typeof n.effort === "string" && EFFORT_OPTIONS.includes(n.effort) ? n.effort : void 0;
    const checklist = sanitizeChecklist(n.checklist);
    const routine = sanitizeRoutine(n.routine) ?? (nodeKind === "routine" ? createDefaultRoutineConfig() : void 0);
    const rank = typeof n.rank === "number" && Number.isFinite(n.rank) ? Math.round(n.rank) : void 0;
    nodes.push({
      id,
      clusterId,
      label: truncate(labelRaw, 80),
      detail: truncate(detailRaw, 220),
      ...notesRaw ? { notes: notesRaw } : {},
      isAction: Boolean(n.isAction) || nodeKind === "action",
      priority: clampPriority(n.priority),
      ...rank !== void 0 ? { rank } : {},
      ...effortRaw ? { effort: effortRaw } : {},
      ...checklist ? { checklist } : {},
      ...routine ? { routine } : {}
    });
  }
  if (nodes.length === 0) return null;
  const validClusterIdsWithNodes = new Set(nodes.map((n) => n.clusterId));
  const activeClusters = clusters.filter((c) => validClusterIdsWithNodes.has(c.id));
  const edges = dedupeAndValidateEdges(rawEdges, seenNodeIds);
  const titleRaw = typeof obj.title === "string" && obj.title.trim() ? obj.title : "Signal Constellation";
  const summaryRaw = typeof obj.summary === "string" && obj.summary.trim() ? obj.summary : `${nodes.length} fragments structured into ${activeClusters.length} signal clusters.`;
  const candidate = {
    title: truncate(titleRaw, 60),
    summary: truncate(summaryRaw, 180),
    clusters: activeClusters.length > 0 ? activeClusters : clusters,
    nodes,
    edges
  };
  const parsed = SignalGraphSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}
function extractJsonObject(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const withoutFences = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(withoutFences);
  } catch {
    const start = withoutFences.indexOf("{");
    const end = withoutFences.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) return null;
    try {
      return JSON.parse(withoutFences.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

// server/index.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var ROOT_DIR = path.resolve(__dirname, "..");
var PORT = Number(process.env.PORT) || 3e3;
var IS_PROD = process.env.NODE_ENV === "production";
var TIER1_MODEL = "gemini-3.5-flash-lite";
var TIER2_MODEL = "gemma-4-26b-a4b-it";
var TRANSCRIBE_PRIMARY_MODEL = "gemini-transcribe-1";
var TRANSCRIBE_FALLBACK_MODEL = "gemini-3.5-flash-lite";
var TIER1_TIMEOUT_MS = 9e3;
var TIER2_TIMEOUT_MS = 12e3;
var TRANSCRIBE_TIMEOUT_MS = 15e3;
var MODEL_429_COOLDOWN_MS = 6e4;
var RATE_LIMIT_WINDOW_MS = 6e4;
var RATE_LIMIT_MAX_REQUESTS = 6;
var MAX_AUDIO_BYTES = 4 * 1024 * 1024;
var SYSTEM_INSTRUCTION = [
  "You are a crisp information architect turning messy brain-dump thoughts into a clear spatial constellation.",
  "Preserve every meaningful fragment from the user input; do not invent unrelated tasks or filler.",
  "CRITICAL: If a line starts with an explicit prefix like [idea], [action], [routine]/[rtn], [question], [blocker], [signal], or priority tags [p1]/[p2]/[p3], honor that kind/priority strictly and STRIP all bracketed prefixes from both node label and detail.",
  "Recognize recurring habit/routine cues (daily, every day, every morning, every week, weekly, weekdays, habit, routine) and assign them kind=routine.",
  "Group thoughts into 1 to 6 cohesive, concrete clusters with short scannable labels (1-3 words). Do not append the kind word redundantly to the cluster label.",
  "Keep node labels clear and faithful (2-10 words) and details concise (max 180 chars).",
  "Assign each cluster a kind from: action, routine, idea, question, blocker, signal.",
  "Use these exact hex colors by kind: action=#ECEAE2, routine=#D4CFC0, question=#B8B4A9, idea=#CFCBC1, blocker=#FF4F17, signal=#8E8B82.",
  "Set isAction=true only for concrete one-off doable tasks (or items tagged [action]). Set priority 1 (P1 urgent/high), 2 (P2 next/medium), or 3 (P3 later/low).",
  "Create logical directed edges (enables, depends on, next, part of, supports, blocks, answers, inspires, triggers, relates) only between node ids that genuinely connect.",
  "Return strictly valid JSON matching the requested schema."
].join(" ");
var TRANSCRIBE_PROMPT = "Transcribe cleanly into concise separate lines, removing filler words and applying spoken self-corrections. Return plain text only.";
var ipBuckets = /* @__PURE__ */ new Map();
var transcribeIpBuckets = /* @__PURE__ */ new Map();
var modelCooldownUntil = /* @__PURE__ */ new Map();
function checkRateLimit(bucket, ip) {
  const now = Date.now();
  const history = (bucket.get(ip) ?? []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (history.length >= RATE_LIMIT_MAX_REQUESTS) {
    bucket.set(ip, history);
    return true;
  }
  history.push(now);
  bucket.set(ip, history);
  if (bucket.size > 2e3) {
    for (const [key, timestamps] of bucket.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) {
        bucket.delete(key);
      } else {
        bucket.set(key, fresh);
      }
    }
  }
  return false;
}
function isRateLimited(ip) {
  return checkRateLimit(ipBuckets, ip);
}
function isTranscribeRateLimited(ip) {
  return checkRateLimit(transcribeIpBuckets, ip);
}
function isModelCoolingDown(model) {
  const until = modelCooldownUntil.get(model) ?? 0;
  return Date.now() < until;
}
function tripModelCooldown(model) {
  modelCooldownUntil.set(model, Date.now() + MODEL_429_COOLDOWN_MS);
}
function isQuotaError(err) {
  if (!err || typeof err !== "object") return false;
  const record = err;
  const status = Number(record.status ?? record.code ?? record.statusCode);
  if (status === 429) return true;
  const message = String(record.message ?? "");
  return /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(message);
}
async function runWithTimeout(work, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const task = work(controller.signal);
  task.catch(() => {
  });
  try {
    return await Promise.race([
      task,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`Request timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function createAiClient(apiKey) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
var cachedAudioAiKey = { key: "", client: null };
function getAudioAiClient(apiKey) {
  if (!cachedAudioAiKey.client || cachedAudioAiKey.key !== apiKey) {
    cachedAudioAiKey.key = apiKey;
    cachedAudioAiKey.client = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
  }
  return cachedAudioAiKey.client;
}
function cleanTranscriptText(raw) {
  return raw.replace(/^```(?:text|txt)?\s*/i, "").replace(/\s*```$/i, "").split(/\r?\n/).map((line) => line.replace(/^\s*[-*•]\s*/, "").trim()).filter(Boolean).join("\n").slice(0, 6e3);
}
async function callTranscribeWaterfall(apiKey, wavBuffer) {
  const base64Audio = wavBuffer.toString("base64");
  let sawQuota = false;
  if (!isModelCoolingDown(TRANSCRIBE_PRIMARY_MODEL)) {
    try {
      const audioAi = getAudioAiClient(apiKey);
      const interaction = await runWithTimeout(
        () => audioAi.interactions.create({
          model: TRANSCRIBE_PRIMARY_MODEL,
          input: [
            {
              type: "audio",
              mime_type: "audio/wav",
              data: base64Audio
            },
            {
              type: "text",
              text: TRANSCRIBE_PROMPT
            }
          ],
          store: false
        }),
        TRANSCRIBE_TIMEOUT_MS
      );
      const cleaned = cleanTranscriptText(interaction.output_text ?? "");
      if (cleaned) {
        return { text: cleaned, engine: TRANSCRIBE_PRIMARY_MODEL };
      }
    } catch (err) {
      if (isQuotaError(err)) {
        tripModelCooldown(TRANSCRIBE_PRIMARY_MODEL);
        sawQuota = true;
      }
    }
  } else {
    sawQuota = true;
  }
  if (!isModelCoolingDown(TRANSCRIBE_FALLBACK_MODEL)) {
    try {
      const ai = createAiClient(apiKey);
      const response = await runWithTimeout(
        (abortSignal) => ai.models.generateContent({
          model: TRANSCRIBE_FALLBACK_MODEL,
          contents: [
            {
              role: "user",
              parts: [
                {
                  inlineData: {
                    mimeType: "audio/wav",
                    data: base64Audio
                  }
                },
                {
                  text: TRANSCRIBE_PROMPT
                }
              ]
            }
          ],
          config: {
            abortSignal
          }
        }),
        TRANSCRIBE_TIMEOUT_MS
      );
      const cleaned = cleanTranscriptText(response.text ?? "");
      if (cleaned) {
        return { text: cleaned, engine: TRANSCRIBE_FALLBACK_MODEL };
      }
    } catch (err) {
      if (isQuotaError(err)) {
        tripModelCooldown(TRANSCRIBE_FALLBACK_MODEL);
        sawQuota = true;
      }
    }
  } else {
    sawQuota = true;
  }
  return { fallback: true, reason: sawQuota ? "quota" : "error" };
}
async function callTier1FlashLite(ai, rawText) {
  if (isModelCoolingDown(TIER1_MODEL)) {
    throw new Error("Tier 1 cooling down after 429");
  }
  try {
    const interaction = await runWithTimeout(
      () => ai.interactions.create({
        model: TIER1_MODEL,
        system_instruction: SYSTEM_INSTRUCTION,
        input: `Organize the following raw brain-dump thoughts into a SignalGraph JSON object:

${rawText}`,
        store: false,
        generation_config: {
          thinking_level: "minimal"
        },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: SIGNAL_MODEL_JSON_SCHEMA
        }
      }),
      TIER1_TIMEOUT_MS
    );
    const text = interaction.output_text ?? "";
    const parsed = extractJsonObject(text);
    return sanitizeSignalGraph(parsed);
  } catch (err) {
    if (isQuotaError(err)) {
      tripModelCooldown(TIER1_MODEL);
    }
    throw err;
  }
}
async function callTier2Gemma4(ai, rawText) {
  if (isModelCoolingDown(TIER2_MODEL)) {
    throw new Error("Tier 2 cooling down after 429");
  }
  const prompt = [
    SYSTEM_INSTRUCTION,
    "",
    "Respond ONLY with a single raw JSON object matching this shape (no extra commentary):",
    '{"title":"string","summary":"string","clusters":[{"id":"c1","label":"string","kind":"action|routine|idea|question|blocker|signal","color":"#ECEAE2"}],"nodes":[{"id":"n1","clusterId":"c1","label":"2-7 words","detail":"faithful summary","isAction":true,"priority":1}],"edges":[{"from":"n1","to":"n2","relation":"enables|depends on|next|part of|supports|blocks|answers|inspires|triggers|relates"}]}',
    "",
    "Raw thoughts:",
    rawText
  ].join("\n");
  try {
    const response = await runWithTimeout(
      (abortSignal) => ai.models.generateContent({
        model: TIER2_MODEL,
        contents: prompt,
        config: {
          abortSignal,
          responseMimeType: "application/json"
        }
      }),
      TIER2_TIMEOUT_MS
    );
    const text = response.text ?? "";
    const parsed = extractJsonObject(text);
    return sanitizeSignalGraph(parsed);
  } catch (err) {
    if (isQuotaError(err)) {
      tripModelCooldown(TIER2_MODEL);
    }
    throw err;
  }
}
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.post(
    "/api/transcribe",
    express.raw({
      type: ["audio/wav", "audio/x-wav", "audio/wave", "application/octet-stream"],
      limit: "4mb"
    }),
    async (req, res) => {
      const clientIp = req.ip || req.socket.remoteAddress || "unknown";
      if (isTranscribeRateLimited(clientIp)) {
        res.status(200).json({ fallback: true, reason: "quota" });
        return;
      }
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) {
        res.status(200).json({ fallback: true, reason: "no_key" });
        return;
      }
      const wavBuffer = Buffer.isBuffer(req.body) ? req.body : null;
      if (!wavBuffer || wavBuffer.length < 100 || wavBuffer.length > MAX_AUDIO_BYTES) {
        res.status(200).json({ fallback: true, reason: "error" });
        return;
      }
      try {
        const result = await callTranscribeWaterfall(apiKey, wavBuffer);
        res.status(200).json(result);
      } catch {
        res.status(200).json({ fallback: true, reason: "error" });
      }
    }
  );
  app.use(express.json({ limit: "32kb" }));
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, hasKey: Boolean(process.env.GEMINI_API_KEY?.trim()) });
  });
  app.post("/api/synthesize", async (req, res) => {
    const parsedReq = SynthesizeRequestSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        error: parsedReq.error.issues[0]?.message ?? "Invalid request payload."
      });
      return;
    }
    const { rawText, mode } = parsedReq.data;
    if (mode === "local") {
      const payload = { fallback: true, reason: "local" };
      res.status(200).json(payload);
      return;
    }
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    if (isRateLimited(clientIp)) {
      const payload = { fallback: true, reason: "quota" };
      res.status(200).json(payload);
      return;
    }
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      const payload = { fallback: true, reason: "no_key" };
      res.status(200).json(payload);
      return;
    }
    const ai = createAiClient(apiKey);
    let sawQuotaError = false;
    try {
      const graph = await callTier1FlashLite(ai, rawText);
      if (graph) {
        const payload = { graph, engine: "flash-lite", cached: false };
        res.status(200).json(payload);
        return;
      }
    } catch (err) {
      if (isQuotaError(err) || isModelCoolingDown(TIER1_MODEL)) {
        sawQuotaError = true;
      }
    }
    try {
      const graph = await callTier2Gemma4(ai, rawText);
      if (graph) {
        const payload = { graph, engine: "gemma-4", cached: false };
        res.status(200).json(payload);
        return;
      }
    } catch (err) {
      if (isQuotaError(err) || isModelCoolingDown(TIER2_MODEL)) {
        sawQuotaError = true;
      }
    }
    const fallbackPayload = {
      fallback: true,
      reason: sawQuotaError ? "quota" : "error"
    };
    res.status(200).json(fallbackPayload);
  });
  app.use((err, _req, res, next) => {
    const status = err?.status;
    if (status === 413) {
      res.status(400).json({ error: "Payload too large. Please keep input under 6,000 characters." });
      return;
    }
    if (err instanceof SyntaxError && status === 400) {
      res.status(400).json({ error: "Malformed JSON body." });
      return;
    }
    next(err);
  });
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      root: ROOT_DIR,
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (req, res) => {
        if (req.path.startsWith("/api/")) {
          res.status(404).json({ error: "Not found" });
          return;
        }
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Void \u2192 Signal server listening on http://0.0.0.0:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
