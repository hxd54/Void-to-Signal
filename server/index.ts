import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  SIGNAL_MODEL_JSON_SCHEMA,
  SynthesizeRequestSchema,
  extractJsonObject,
  sanitizeSignalGraph,
  type SignalGraph,
  type SynthesizeResponse,
} from '../shared/schema.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const TIER1_MODEL = 'gemini-3.5-flash-lite';
const TIER2_MODEL = 'gemma-4-26b-a4b-it';
const TRANSCRIBE_PRIMARY_MODEL = 'gemini-transcribe-1';
const TRANSCRIBE_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const TIER1_TIMEOUT_MS = 9000;
const TIER2_TIMEOUT_MS = 12000;
const TRANSCRIBE_TIMEOUT_MS = 15000;
const MODEL_429_COOLDOWN_MS = 60_000;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 6;
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

const SYSTEM_INSTRUCTION = [
  'You are a crisp information architect turning messy brain-dump thoughts into a clear spatial constellation.',
  'Preserve every meaningful fragment from the user input; do not invent unrelated tasks or filler.',
  'CRITICAL: If a line starts with an explicit prefix like [idea], [action], [routine]/[rtn], [question], [blocker], [signal], or priority tags [p1]/[p2]/[p3], honor that kind/priority strictly and STRIP all bracketed prefixes from both node label and detail.',
  'Recognize recurring habit/routine cues (daily, every day, every morning, every week, weekly, weekdays, habit, routine) and assign them kind=routine.',
  'Group thoughts into 1 to 6 cohesive, concrete clusters with short scannable labels (1-3 words). Do not append the kind word redundantly to the cluster label.',
  'Keep node labels clear and faithful (2-10 words) and details concise (max 180 chars).',
  'Assign each cluster a kind from: action, routine, idea, question, blocker, signal.',
  'Use these exact hex colors by kind: action=#ECEAE2, routine=#D4CFC0, question=#B8B4A9, idea=#CFCBC1, blocker=#FF4F17, signal=#8E8B82.',
  'Set isAction=true only for concrete one-off doable tasks (or items tagged [action]). Set priority 1 (P1 urgent/high), 2 (P2 next/medium), or 3 (P3 later/low).',
  'Create logical directed edges (enables, depends on, next, part of, supports, blocks, answers, inspires, triggers, relates) only between node ids that genuinely connect.',
  'Return strictly valid JSON matching the requested schema.',
].join(' ');

const TRANSCRIBE_PROMPT =
  'Transcribe cleanly into concise separate lines, removing filler words and applying spoken self-corrections. Return plain text only.';

const ipBuckets = new Map<string, number[]>();
const transcribeIpBuckets = new Map<string, number[]>();
const modelCooldownUntil = new Map<string, number>();

function checkRateLimit(bucket: Map<string, number[]>, ip: string): boolean {
  const now = Date.now();
  const history = (bucket.get(ip) ?? []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (history.length >= RATE_LIMIT_MAX_REQUESTS) {
    bucket.set(ip, history);
    return true;
  }
  history.push(now);
  bucket.set(ip, history);

  if (bucket.size > 2000) {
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

function isRateLimited(ip: string): boolean {
  return checkRateLimit(ipBuckets, ip);
}

function isTranscribeRateLimited(ip: string): boolean {
  return checkRateLimit(transcribeIpBuckets, ip);
}

function isModelCoolingDown(model: string): boolean {
  const until = modelCooldownUntil.get(model) ?? 0;
  return Date.now() < until;
}

function tripModelCooldown(model: string): void {
  modelCooldownUntil.set(model, Date.now() + MODEL_429_COOLDOWN_MS);
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as Record<string, unknown>;
  const status = Number(record.status ?? record.code ?? record.statusCode);
  if (status === 429) return true;
  const message = String(record.message ?? '');
  return /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(message);
}

async function runWithTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const task = work(controller.signal);
  // Prevent unhandled promise rejections if the timeout wins the race.
  task.catch(() => {});

  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`Request timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function createAiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Module-scope v1beta audio client for dedicated transcription models.
const cachedAudioAiKey = { key: '', client: null as GoogleGenAI | null };
function getAudioAiClient(apiKey: string): GoogleGenAI {
  if (!cachedAudioAiKey.client || cachedAudioAiKey.key !== apiKey) {
    cachedAudioAiKey.key = apiKey;
    cachedAudioAiKey.client = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAudioAiKey.client;
}

function cleanTranscriptText(raw: string): string {
  return raw
    .replace(/^```(?:text|txt)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 6000);
}

async function callTranscribeWaterfall(
  apiKey: string,
  wavBuffer: Buffer
): Promise<{ text: string; engine: string } | { fallback: true; reason: 'quota' | 'error' }> {
  const base64Audio = wavBuffer.toString('base64');
  let sawQuota = false;

  // Primary: gemini-transcribe-1 in SMART transcription mode (Interactions v1beta).
  if (!isModelCoolingDown(TRANSCRIBE_PRIMARY_MODEL)) {
    try {
      const audioAi = getAudioAiClient(apiKey);
      const interaction = await runWithTimeout(
        () =>
          audioAi.interactions.create({
            model: TRANSCRIBE_PRIMARY_MODEL,
            input: [
              {
                type: 'audio',
                mime_type: 'audio/wav',
                data: base64Audio,
              },
              {
                type: 'text',
                text: TRANSCRIBE_PROMPT,
              },
            ],
            store: false,
          }),
        TRANSCRIBE_TIMEOUT_MS
      );

      const cleaned = cleanTranscriptText(interaction.output_text ?? '');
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

  // Fallback: gemini-3.5-flash-lite via generateContent with inline audio/wav.
  if (!isModelCoolingDown(TRANSCRIBE_FALLBACK_MODEL)) {
    try {
      const ai = createAiClient(apiKey);
      const response = await runWithTimeout(
        (abortSignal) =>
          ai.models.generateContent({
            model: TRANSCRIBE_FALLBACK_MODEL,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/wav',
                      data: base64Audio,
                    },
                  },
                  {
                    text: TRANSCRIBE_PROMPT,
                  },
                ],
              },
            ],
            config: {
              abortSignal,
            },
          }),
        TRANSCRIBE_TIMEOUT_MS
      );

      const cleaned = cleanTranscriptText(response.text ?? '');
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

  return { fallback: true, reason: sawQuota ? 'quota' : 'error' };
}

async function callTier1FlashLite(ai: GoogleGenAI, rawText: string): Promise<SignalGraph | null> {
  if (isModelCoolingDown(TIER1_MODEL)) {
    throw new Error('Tier 1 cooling down after 429');
  }

  try {
    // Note: `store: false` in the Interactions API controls paid-tier request logs
    // only and does NOT override free-tier data-use terms. Keep the privacy notice
    // visible in the client input screen.
    const interaction = await runWithTimeout(
      () =>
        ai.interactions.create({
          model: TIER1_MODEL,
          system_instruction: SYSTEM_INSTRUCTION,
          input: `Organize the following raw brain-dump thoughts into a SignalGraph JSON object:\n\n${rawText}`,
          store: false,
          generation_config: {
            thinking_level: 'minimal',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: SIGNAL_MODEL_JSON_SCHEMA as unknown as Record<string, unknown>,
          },
        }),
      TIER1_TIMEOUT_MS
    );

    const text = interaction.output_text ?? '';
    const parsed = extractJsonObject(text);
    return sanitizeSignalGraph(parsed);
  } catch (err) {
    if (isQuotaError(err)) {
      tripModelCooldown(TIER1_MODEL);
    }
    throw err;
  }
}

async function callTier2Gemma4(ai: GoogleGenAI, rawText: string): Promise<SignalGraph | null> {
  if (isModelCoolingDown(TIER2_MODEL)) {
    throw new Error('Tier 2 cooling down after 429');
  }

  const prompt = [
    SYSTEM_INSTRUCTION,
    '',
    'Respond ONLY with a single raw JSON object matching this shape (no extra commentary):',
    '{"title":"string","summary":"string","clusters":[{"id":"c1","label":"string","kind":"action|routine|idea|question|blocker|signal","color":"#ECEAE2"}],"nodes":[{"id":"n1","clusterId":"c1","label":"2-7 words","detail":"faithful summary","isAction":true,"priority":1}],"edges":[{"from":"n1","to":"n2","relation":"enables|depends on|next|part of|supports|blocks|answers|inspires|triggers|relates"}]}',
    '',
    'Raw thoughts:',
    rawText,
  ].join('\n');

  try {
    // Note: `generateContent` config omits `store` (Interactions-only in @google/genai)
    // and omits any tight `maxOutputTokens` cap so Gemma 4 internal thinking tokens
    // never truncate the JSON response.
    const response = await runWithTimeout(
      (abortSignal) =>
        ai.models.generateContent({
          model: TIER2_MODEL,
          contents: prompt,
          config: {
            abortSignal,
            responseMimeType: 'application/json',
          },
        }),
      TIER2_TIMEOUT_MS
    );

    const text = response.text ?? '';
    const parsed = extractJsonObject(text);
    return sanitizeSignalGraph(parsed);
  } catch (err) {
    if (isQuotaError(err)) {
      tripModelCooldown(TIER2_MODEL);
    }
    throw err;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  // Trust exactly 1 proxy hop (Cloud Run / reverse proxy) so req.ip reflects the
  // real client IP without trusting arbitrarily spoofed X-Forwarded-For headers.
  app.set('trust proxy', 1);

  // Mount raw audio/wav parser strictly on /api/transcribe BEFORE global 32kb JSON parser.
  app.post(
    '/api/transcribe',
    express.raw({
      type: ['audio/wav', 'audio/x-wav', 'audio/wave', 'application/octet-stream'],
      limit: '4mb',
    }),
    async (req: Request, res: Response) => {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (isTranscribeRateLimited(clientIp)) {
        res.status(200).json({ fallback: true, reason: 'quota' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) {
        res.status(200).json({ fallback: true, reason: 'no_key' });
        return;
      }

      const wavBuffer = Buffer.isBuffer(req.body) ? req.body : null;
      if (!wavBuffer || wavBuffer.length < 100 || wavBuffer.length > MAX_AUDIO_BYTES) {
        res.status(200).json({ fallback: true, reason: 'error' });
        return;
      }

      try {
        const result = await callTranscribeWaterfall(apiKey, wavBuffer);
        res.status(200).json(result);
      } catch {
        res.status(200).json({ fallback: true, reason: 'error' });
      }
    }
  );

  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, hasKey: Boolean(process.env.GEMINI_API_KEY?.trim()) });
  });

  app.post('/api/synthesize', async (req: Request, res: Response) => {
    const parsedReq = SynthesizeRequestSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        error: parsedReq.error.issues[0]?.message ?? 'Invalid request payload.',
      });
      return;
    }

    const { rawText, mode } = parsedReq.data;

    if (mode === 'local') {
      const payload: SynthesizeResponse = { fallback: true, reason: 'local' };
      res.status(200).json(payload);
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      const payload: SynthesizeResponse = { fallback: true, reason: 'quota' };
      res.status(200).json(payload);
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      const payload: SynthesizeResponse = { fallback: true, reason: 'no_key' };
      res.status(200).json(payload);
      return;
    }

    const ai = createAiClient(apiKey);
    let sawQuotaError = false;

    // Tier 1: gemini-3.5-flash-lite
    try {
      const graph = await callTier1FlashLite(ai, rawText);
      if (graph) {
        const payload: SynthesizeResponse = { graph, engine: 'flash-lite', cached: false };
        res.status(200).json(payload);
        return;
      }
    } catch (err) {
      if (isQuotaError(err) || isModelCoolingDown(TIER1_MODEL)) {
        sawQuotaError = true;
      }
    }

    // Tier 2: gemma-4-26b-a4b-it
    try {
      const graph = await callTier2Gemma4(ai, rawText);
      if (graph) {
        const payload: SynthesizeResponse = { graph, engine: 'gemma-4', cached: false };
        res.status(200).json(payload);
        return;
      }
    } catch (err) {
      if (isQuotaError(err) || isModelCoolingDown(TIER2_MODEL)) {
        sawQuotaError = true;
      }
    }

    // Tier 3 signal: always return HTTP 200 so the UI falls back cleanly without crashing.
    const fallbackPayload: SynthesizeResponse = {
      fallback: true,
      reason: sawQuotaError ? 'quota' : 'error',
    };
    res.status(200).json(fallbackPayload);
  });

  // Handle oversized JSON payloads gracefully.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const status = (err as { status?: number })?.status;
    if (status === 413) {
      res.status(400).json({ error: 'Payload too large. Please keep input under 6,000 characters.' });
      return;
    }
    if (err instanceof SyntaxError && status === 400) {
      res.status(400).json({ error: 'Malformed JSON body.' });
      return;
    }
    next(err);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      root: ROOT_DIR,
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'Not found' });
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Void → Signal server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
