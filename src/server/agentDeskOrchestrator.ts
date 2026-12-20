/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * TradeVault Multi-Agent Office Orchestrator.
 *
 * Covers 3 Office Workflows:
 * 1. News & Fundamental Division Drafting (`runSpecialistNewsDraft`)
 *    - Trade News Division: Groq primary -> OpenRouter backup -> hands draft to Boss Gemini for ACC
 *    - Fundamental Gold Division: OpenRouter primary -> Groq backup -> hands draft to Boss Gemini for ACC
 * 2. Conversational AI Desk Chat (`runAgentDeskOrchestration`)
 *    - Smart Routing: quick follow-ups answered directly by Boss (saves quota & feels instant)
 *    - Full Office Teamwork: Macro Division [Groq] + Journal Division [OpenRouter] -> Boss Gemini Audit & Revision
 *    - Natural, human, persona-aware replies (casual / concise / mentor) — zero robotic templates
 * 3. QA / Cleaning Service Diagnostics Analyst (`runAiQaDiagnostics`)
 *    - Reads deterministic APK/Web health probe + error log and identifies exact root cause & fix.
 */

import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export type AgentProviderId = 'gemini' | 'groq' | 'openrouter' | 'system';
export type AgentChatPersona = 'casual' | 'concise' | 'mentor';

export interface AgentWorkflowStep {
  stepNumber: number;
  role:
    | 'BOSS_DISPATCH'
    | 'DIVISI_MAKRO'
    | 'DIVISI_JURNAL'
    | 'BOSS_AUDIT'
    | 'REVISION'
    | 'BOSS_SIGNOFF'
    | 'BOSS_DIRECT';
  divisionName: string;
  provider: AgentProviderId;
  model: string;
  action: string;
  status: 'completed' | 'revised' | 'fallback';
  summary: string;
  latencyMs: number;
}

export interface AgentDeskActionCard {
  directionClarity: 'BUY' | 'SELL' | 'WAIT_MIXED' | 'INFO_ONLY';
  directionLabel: string;
  spikeWarning: string;
  riskReminder: string;
}

export interface AgentDeskChatHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export type AgentDeskRouteType =
  | 'SMALL_TALK'
  | 'OUT_OF_SCOPE'
  | 'LIVE_PRICE_CHECK'
  | 'DIRECT_FOLLOWUP'
  | 'FULL_OFFICE';

export interface AgentExtractedMemoryFact {
  text: string;
  category: 'preference' | 'market' | 'journal' | 'general';
}

export interface AgentDeskResponsePayload {
  success: boolean;
  answer: string;
  routeType?: AgentDeskRouteType;
  actionCard: AgentDeskActionCard;
  workflowTrace: AgentWorkflowStep[];
  revisionTriggered: boolean;
  activeProviders: string[];
  totalLatencyMs: number;
  detectedAgentName?: string;
  newMemoryNotes?: AgentExtractedMemoryFact[];
  error?: string;
}

export interface AgentDeskEnvKeys {
  geminiKeys: string[];
  groqKeys: string[];
  openRouterKeys: string[];
}

const GEMINI_FAST_CHAT_MODELS = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const;
const GEMINI_DEEP_CHAT_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
const GROQ_MODELS = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'] as const;
const OPENROUTER_FREE_MODELS = [
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'openrouter/free',
] as const;

// Short in-memory cooldown when an external provider fails with 401/402/403/404/429
// so subsequent chat turns skip broken/unavailable providers in 0ms.
const providerCooldownUntil = new Map<string, { until: number; reason: string }>();
const PROVIDER_COOLDOWN_MS = 120_000;

function isProviderOnCooldown(provider: string): string | null {
  const entry = providerCooldownUntil.get(provider);
  if (!entry) return null;
  if (Date.now() < entry.until) return entry.reason;
  providerCooldownUntil.delete(provider);
  return null;
}

function markProviderCooldown(provider: string, reason: string): void {
  providerCooldownUntil.set(provider, {
    until: Date.now() + PROVIDER_COOLDOWN_MS,
    reason,
  });
}

export function parseEnvKeyList(raw: string | undefined): string[] {
  if (!raw || typeof raw !== 'string') return [];
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((k) => k.trim())
        .filter((k) => k.length >= 8)
    )
  );
}

export function resolveAgentDeskEnvKeys(): AgentDeskEnvKeys {
  const geminiKeys = Array.from(
    new Set([
      ...parseEnvKeyList(process.env.GEMINI_NEWS_API_KEY),
      ...parseEnvKeyList(process.env.GEMINI_API_KEY),
    ])
  );
  const groqKeys = parseEnvKeyList(process.env.GROQ_API_KEY);
  const openRouterKeys = parseEnvKeyList(process.env.OPENROUTER_API_KEY);
  return { geminiKeys, groqKeys, openRouterKeys };
}

function sanitizeAgentError(err: unknown): string {
  return String((err as { message?: unknown })?.message || err || 'Unknown error')
    .replace(/AIza[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/gsk_[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/sk-or-[a-zA-Z0-9\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-_.]{12,}/gi, 'Bearer [REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function withAbortTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    fn(controller.signal).then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function stripThinkAndFence(rawText: string): string {
  return String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function parseJsonLoose(rawText: string): Record<string, any> | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = stripThinkAndFence(rawText);

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, any>;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const sliced = cleaned.slice(start, end + 1);
        const parsed = JSON.parse(sliced);
        if (parsed && typeof parsed === 'object') return parsed as Record<string, any>;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function extractUsablePlainTextFallback(
  rawText: string,
  defaultIntent: AgentDeskRouteType = 'FULL_OFFICE'
): Record<string, any> | null {
  const cleaned = stripThinkAndFence(rawText);
  if (!cleaned || cleaned.length < 8) return null;
  // Reject malformed broken JSON blobs that weren't parseable
  if (cleaned.startsWith('{') && !cleaned.endsWith('}')) {
    const replyMatch = cleaned.match(/"reply"\s*:\s*"([\s\S]+?)(?:"\s*,|"\s*$)/);
    if (replyMatch?.[1]) {
      const recovered = replyMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').trim();
      if (recovered.length >= 6) {
        return { intent: defaultIntent, reply: recovered };
      }
    }
    return null;
  }
  return { intent: defaultIntent, reply: cleaned };
}

interface ProviderCallResult {
  provider: AgentProviderId;
  model: string;
  text: string;
  json: Record<string, any> | null;
  latencyMs: number;
  skippedErrors?: string[];
}

function getRemainingBudgetMs(deadlineMs: number | undefined, capMs: number): number {
  if (!deadlineMs) return capMs;
  return Math.min(capMs, Math.max(0, deadlineMs - Date.now()));
}

function buildGeminiMultiTurnContents(
  history: AgentDeskChatHistoryItem[] | undefined,
  latestUserPrompt: string
): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  const turns: Array<{ role: 'user' | 'model'; text: string }> = [];
  if (Array.isArray(history) && history.length > 0) {
    for (const item of history.slice(-8)) {
      const text = String(item?.content || '').trim();
      if (!text) continue;
      const role: 'user' | 'model' = item.role === 'assistant' ? 'model' : 'user';
      // Gemini requires multi-turn contents to begin with 'user'
      if (turns.length === 0 && role === 'model') continue;
      const prev = turns[turns.length - 1];
      if (prev && prev.role === role) {
        prev.text = `${prev.text}\n\n${text}`;
      } else {
        turns.push({ role, text });
      }
    }
  }
  const last = turns[turns.length - 1];
  if (last && last.role === 'user') {
    last.text = `${last.text}\n\n---\n${latestUserPrompt}`;
  } else {
    turns.push({ role: 'user', text: latestUserPrompt });
  }
  return turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] }));
}

function buildOpenAiMessages(
  systemInstruction: string,
  history: AgentDeskChatHistoryItem[] | undefined,
  latestUserPrompt: string
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const msgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemInstruction },
  ];
  if (Array.isArray(history) && history.length > 0) {
    for (const item of history.slice(-8)) {
      const text = String(item?.content || '').trim();
      if (!text) continue;
      const role: 'user' | 'assistant' = item.role === 'assistant' ? 'assistant' : 'user';
      const prev = msgs[msgs.length - 1];
      if (prev && prev.role === role) {
        prev.content = `${prev.content}\n\n${text}`;
      } else {
        msgs.push({ role, content: text });
      }
    }
  }
  const last = msgs[msgs.length - 1];
  if (last && last.role === 'user') {
    last.content = `${last.content}\n\n---\n${latestUserPrompt}`;
  } else {
    msgs.push({ role: 'user', content: latestUserPrompt });
  }
  return msgs;
}

async function callGeminiProvider(params: {
  keys: string[];
  models: readonly string[];
  systemInstruction: string;
  userPrompt: string;
  history?: AgentDeskChatHistoryItem[];
  expectJson: boolean;
  allowPlainTextFallback?: boolean;
  defaultIntent?: AgentDeskRouteType;
  timeoutMs: number;
  temperature?: number;
  deadlineMs?: number;
  providerBudgetCapMs?: number;
  maxAttempts?: number;
}): Promise<ProviderCallResult> {
  if (params.keys.length === 0) {
    throw new Error('Gemini API key not configured');
  }
  let lastErr: unknown = new Error('Gemini call failed');
  const deadKeys = new Set<string>();
  const providerDeadlineMs = Math.min(
    params.deadlineMs ?? Date.now() + params.timeoutMs,
    Date.now() + (params.providerBudgetCapMs ?? params.timeoutMs)
  );
  const maxAttempts = params.maxAttempts ?? 4;
  let attemptCount = 0;

  const contents =
    params.history && params.history.length > 0
      ? buildGeminiMultiTurnContents(params.history, params.userPrompt)
      : params.userPrompt;

  for (const model of params.models) {
    const isHydrogen = model === 'gemini-4-hydrogen';
    const isFlashLite = model === 'gemini-3.5-flash-lite';
    const modelCapMs = isFlashLite ? Math.min(params.timeoutMs, 4_600) : Math.min(params.timeoutMs, 6_200);
    let modelUnavailable = false;

    for (const apiKey of params.keys) {
      if (deadKeys.has(apiKey) || modelUnavailable) continue;
      if (attemptCount >= maxAttempts) {
        throw new Error(sanitizeAgentError(lastErr || new Error('Gemini attempt budget reached')));
      }
      const budgetMs = getRemainingBudgetMs(providerDeadlineMs, modelCapMs);
      if (budgetMs < 1500) {
        throw new Error(sanitizeAgentError(lastErr || new Error('Gemini provider budget reached')));
      }
      attemptCount += 1;
      const start = Date.now();
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: { 'User-Agent': 'aistudio-build' },
          retryOptions: { attempts: 1 },
        },
      });

      const config: Record<string, any> = {
        systemInstruction: params.systemInstruction,
        maxOutputTokens: 1400,
      };
      // Strictly follow Gemini 4 Hydrogen rule: do NOT pass deprecated sampling params (temperature/topP/topK)
      if (isHydrogen) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      } else {
        if (typeof params.temperature === 'number') {
          config.temperature = params.temperature;
        }
        if (isFlashLite) {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
        }
      }
      if (params.expectJson) {
        config.responseMimeType = 'application/json';
      }

      try {
        const response = await withAbortTimeout(
          (abortSignal) =>
            ai.models.generateContent({
              model,
              contents,
              config: {
                ...config,
                abortSignal,
              },
            }),
          budgetMs,
          `Gemini(${model})`
        );

        const text = (response?.text || '').trim();
        if (text) {
          const json = params.expectJson
            ? parseJsonLoose(text) ||
              (params.allowPlainTextFallback
                ? extractUsablePlainTextFallback(text, params.defaultIntent)
                : null)
            : null;
          if (!params.expectJson || json) {
            return {
              provider: 'gemini',
              model,
              text,
              json,
              latencyMs: Date.now() - start,
            };
          }
          lastErr = new Error(`Gemini(${model}) returned non-JSON`);
        } else {
          lastErr = new Error(`Gemini(${model}) empty response`);
        }
      } catch (err) {
        lastErr = err;
        const msg = sanitizeAgentError(err);
        if (
          /\b(404|503|NOT_FOUND|UNAVAILABLE)\b|is not found|does not exist|high demand|overloaded|timed out/i.test(
            msg
          )
        ) {
          // Model endpoint invalid, overloaded, or timed out — skip remaining sibling keys for this model immediately
          modelUnavailable = true;
          break;
        }
        if (/\b(401|403|429|API_KEY_INVALID|RESOURCE_EXHAUSTED)\b/i.test(msg)) {
          deadKeys.add(apiKey);
          continue;
        }
      }
    }
  }

  throw new Error(sanitizeAgentError(lastErr));
}

async function callOpenAiCompatibleProvider(params: {
  provider: 'groq' | 'openrouter';
  endpoint: string;
  keys: string[];
  models: readonly string[];
  systemInstruction: string;
  userPrompt: string;
  history?: AgentDeskChatHistoryItem[];
  expectJson: boolean;
  allowPlainTextFallback?: boolean;
  defaultIntent?: AgentDeskRouteType;
  timeoutMs: number;
  temperature?: number;
  deadlineMs?: number;
}): Promise<ProviderCallResult> {
  if (params.keys.length === 0) {
    throw new Error(`${params.provider} API key not configured`);
  }
  let lastErr: unknown = new Error(`${params.provider} call failed`);
  let cooldownCandidateReason: string | null = null;
  const messages = buildOpenAiMessages(params.systemInstruction, params.history, params.userPrompt);

  for (const apiKey of params.keys) {
    let keyFatal = false;
    for (const model of params.models) {
      if (keyFatal) break;
      const budgetMs = getRemainingBudgetMs(params.deadlineMs, params.timeoutMs);
      if (budgetMs < 1500) {
        throw new Error(sanitizeAgentError(lastErr || new Error('Request deadline reached')));
      }
      const start = Date.now();
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        };
        if (params.provider === 'openrouter') {
          headers['HTTP-Referer'] = 'https://tradevault.app';
          headers['X-Title'] = 'TradeVault AI Desk';
        }

        const body: Record<string, unknown> = {
          model,
          messages,
          temperature: params.temperature ?? (params.expectJson ? 0.35 : 0.7),
          max_tokens: 1300,
        };
        if (params.expectJson && params.provider === 'groq') {
          body.response_format = { type: 'json_object' };
        }

        const res = await withAbortTimeout(
          (signal) =>
            fetch(params.endpoint, {
              method: 'POST',
              headers,
              body: JSON.stringify(body),
              signal,
            }),
          budgetMs,
          `${params.provider}(${model})`
        );

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          lastErr = new Error(`HTTP ${res.status}: ${errText.slice(0, 120)}`);
          // Fast circuit-breaker: 401/402/403 are key/account-level failures; 404/429 can succeed on sibling models
          if (res.status === 401 || res.status === 402 || res.status === 403) {
            keyFatal = true;
            markProviderCooldown(params.provider, `HTTP ${res.status}`);
          } else if (res.status === 404 || res.status === 429) {
            cooldownCandidateReason = `HTTP ${res.status}`;
          }
          continue;
        }

        const data = (await res.json()) as any;
        const rawContent = String(data?.choices?.[0]?.message?.content || '').trim();
        if (!rawContent) {
          lastErr = new Error(`${params.provider}(${model}) empty content`);
          continue;
        }

        const json = params.expectJson
          ? parseJsonLoose(rawContent) ||
            (params.allowPlainTextFallback
              ? extractUsablePlainTextFallback(rawContent, params.defaultIntent)
              : null)
          : null;
        if (!params.expectJson || json) {
          return {
            provider: params.provider,
            model,
            text: rawContent,
            json,
            latencyMs: Date.now() - start,
          };
        }
        lastErr = new Error(`${params.provider}(${model}) invalid JSON`);
      } catch (err) {
        lastErr = err;
        // Abort/timeout on first model of provider -> immediately exit provider so we don't burn 2x-3x timeout
        if (/timed out|abort/i.test(String((err as any)?.message || err))) {
          keyFatal = true;
        }
      }
    }
  }

  if (cooldownCandidateReason && !isProviderOnCooldown(params.provider)) {
    markProviderCooldown(params.provider, cooldownCandidateReason);
  }
  throw new Error(sanitizeAgentError(lastErr));
}

async function runWithProviderCascade(params: {
  order: Array<'gemini' | 'groq' | 'openrouter'>;
  keys: AgentDeskEnvKeys;
  preferDeepGemini?: boolean;
  isBoss?: boolean;
  systemInstruction: string;
  userPrompt: string;
  history?: AgentDeskChatHistoryItem[];
  expectJson: boolean;
  allowPlainTextFallback?: boolean;
  defaultIntent?: AgentDeskRouteType;
  timeoutMs: number;
  temperature?: number;
  deadlineMs?: number;
  geminiBudgetCapMs?: number;
  geminiMaxAttempts?: number;
}): Promise<ProviderCallResult> {
  const errors: string[] = [];
  const useDeepGemini = params.preferDeepGemini ?? Boolean(params.isBoss);
  const hasExternalBackup =
    (params.keys.groqKeys.length > 0 && !isProviderOnCooldown('groq')) ||
    (params.keys.openRouterKeys.length > 0 && !isProviderOnCooldown('openrouter'));

  for (const prov of params.order) {
    if (params.deadlineMs && params.deadlineMs - Date.now() < 1500) {
      errors.push(`${prov}: skipped (deadline budget reached)`);
      break;
    }
    if (prov !== 'gemini') {
      const cdReason = isProviderOnCooldown(prov);
      if (cdReason) {
        errors.push(`${prov}: cooldown (${cdReason})`);
        continue;
      }
    }
    try {
      if (prov === 'groq' && params.keys.groqKeys.length > 0) {
        const res = await callOpenAiCompatibleProvider({
          provider: 'groq',
          endpoint: 'https://api.groq.com/openai/v1/chat/completions',
          keys: params.keys.groqKeys,
          models: GROQ_MODELS,
          systemInstruction: params.systemInstruction,
          userPrompt: params.userPrompt,
          history: params.history,
          expectJson: params.expectJson,
          allowPlainTextFallback: params.allowPlainTextFallback,
          defaultIntent: params.defaultIntent,
          timeoutMs: Math.min(params.timeoutMs, 5_000),
          temperature: params.temperature,
          deadlineMs: params.deadlineMs,
        });
        return { ...res, skippedErrors: errors.length > 0 ? errors : undefined };
      }
      if (prov === 'openrouter' && params.keys.openRouterKeys.length > 0) {
        const res = await callOpenAiCompatibleProvider({
          provider: 'openrouter',
          endpoint: 'https://openrouter.ai/api/v1/chat/completions',
          keys: params.keys.openRouterKeys,
          models: OPENROUTER_FREE_MODELS,
          systemInstruction: params.systemInstruction,
          userPrompt: params.userPrompt,
          history: params.history,
          expectJson: params.expectJson,
          allowPlainTextFallback: params.allowPlainTextFallback,
          defaultIntent: params.defaultIntent,
          timeoutMs: Math.min(params.timeoutMs, 5_500),
          temperature: params.temperature,
          deadlineMs: params.deadlineMs,
        });
        return { ...res, skippedErrors: errors.length > 0 ? errors : undefined };
      }
      if (prov === 'gemini' && params.keys.geminiKeys.length > 0) {
        const geminiCap =
          params.geminiBudgetCapMs ?? (hasExternalBackup ? 8_500 : Math.min(params.timeoutMs, 11_500));
        const res = await callGeminiProvider({
          keys: params.keys.geminiKeys,
          models: useDeepGemini ? GEMINI_DEEP_CHAT_MODELS : GEMINI_FAST_CHAT_MODELS,
          systemInstruction: params.systemInstruction,
          userPrompt: params.userPrompt,
          history: params.history,
          expectJson: params.expectJson,
          allowPlainTextFallback: params.allowPlainTextFallback,
          defaultIntent: params.defaultIntent,
          timeoutMs: geminiCap,
          providerBudgetCapMs: geminiCap,
          maxAttempts: params.geminiMaxAttempts ?? (hasExternalBackup ? 2 : 4),
          temperature: params.temperature,
          deadlineMs: params.deadlineMs,
        });
        return { ...res, skippedErrors: errors.length > 0 ? errors : undefined };
      }
    } catch (err) {
      errors.push(`${prov}: ${sanitizeAgentError(err)}`);
    }
  }

  throw new Error(errors.join(' | ') || 'No configured AI provider succeeded');
}

// ============================================================================
// 1. MULTI-AGENT STAFF DRAFTING FOR TRADE NEWS & FUNDAMENTAL GOLD (BOSS GEMINI ACC)
// ============================================================================

export interface SpecialistNewsDraftResult {
  used: boolean;
  provider: 'groq' | 'openrouter' | null;
  model: string | null;
  draftText: string;
  latencyMs: number;
}

/**
 * Offloads initial heavy research synthesis for Trade News (Groq primary -> OpenRouter backup)
 * or Fundamental Gold (OpenRouter primary -> Groq backup) before handing the memo to Boss Gemini
 * for strict verification and ACC sign-off.
 * Returns `{ used: false }` cleanly when neither GROQ_API_KEY nor OPENROUTER_API_KEY is set.
 */
export async function runSpecialistNewsDraft(params: {
  division: 'TRADE_NEWS' | 'FUNDAMENTAL_GOLD';
  dataset: Record<string, unknown>;
  keys?: AgentDeskEnvKeys;
}): Promise<SpecialistNewsDraftResult> {
  const keys = params.keys || resolveAgentDeskEnvKeys();
  const hasExternalStaff = keys.groqKeys.length > 0 || keys.openRouterKeys.length > 0;
  if (!hasExternalStaff) {
    return { used: false, provider: null, model: null, draftText: '', latencyMs: 0 };
  }

  const order: Array<'groq' | 'openrouter'> =
    params.division === 'TRADE_NEWS' ? ['groq', 'openrouter'] : ['openrouter', 'groq'];

  const systemInstruction =
    params.division === 'TRADE_NEWS'
      ? `Kamu adalah Divisi Riset Berita & Spike XAU/USD. Tugasmu menyusun DRAFT MEMO singkat dan tajam untuk diperiksa & di-ACC oleh Boss Gemini.
Fokus: (1) arah dominan XAU/USD (BUY/SELL/MIXED) & probabilitas wajar berdasarkan DXY, US02Y, US10Y, USOIL, FedWatch, dan rilis kalender, (2) deteksi jelas 1-Arah vs 2-Arah Sweep First (Fase 0-5 menit vs Fase 15+ menit), (3) peringatan jebakan pidato Fed / priced-in / whipsaw, (4) tesis singkat lintas aset.
Keluarkan memo ringkas padat (maks 280 kata) berbasis data nyata saja.`
      : `Kamu adalah Divisi Riset Fundamental Emas (XAU/USD). Tugasmu menyusun DRAFT MEMO lintas-aset untuk diperiksa & di-ACC oleh Boss Gemini.
ATURAN: DILARANG menulis kata "BUY" atau "SELL" — gunakan hanya "BULLISH", "BEARISH", atau "NEUTRAL".
Fokus: (A) rezim makro & perubahan terbaru, (B) Real Yield, US10Y, FedWatch & DXY, (C) arus modal lintas pasar (Wall Street, VIX, GLD, CFTC COT, Asia/China, Oil), (D) proyeksi 1D / 1W / 1M + pemicu invalidasi.
Keluarkan memo padat (maks 320 kata) hanya dari angka nyata di dataset.`;

  const userPrompt = `Dataset terverifikasi untuk ${params.division}:\n${JSON.stringify(params.dataset).slice(
    0,
    13_500
  )}\n\nSusun draft memo riset untuk di-review & di-ACC oleh Boss Gemini.`;

  try {
    const res = await runWithProviderCascade({
      order,
      keys,
      isBoss: false,
      systemInstruction,
      userPrompt,
      expectJson: false,
      timeoutMs: 7000,
      temperature: 0.2,
    });
    if (res.provider === 'groq' || res.provider === 'openrouter') {
      return {
        used: true,
        provider: res.provider,
        model: res.model,
        draftText: res.text.slice(0, 2600),
        latencyMs: res.latencyMs,
      };
    }
  } catch {
    // Non-blocking: Boss Gemini still completes the full analysis directly
  }
  return { used: false, provider: null, model: null, draftText: '', latencyMs: 0 };
}

// ============================================================================
// 2. CONVERSATIONAL MULTI-AGENT AI DESK (SMART ROUTING + NATURAL PERSONA)
// ============================================================================

function sanitizeIncomingPayload(raw: unknown): {
  valid: boolean;
  error?: string;
  message: string;
  language: 'id' | 'en';
  persona: AgentChatPersona;
  agentName: string;
  history: AgentDeskChatHistoryItem[];
  contextObj: Record<string, any>;
} {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
  if (!message) {
    return {
      valid: false,
      error: 'Pertanyaan tidak boleh kosong.',
      message: '',
      language: 'id',
      persona: 'casual',
      agentName: 'Head Desk',
      history: [],
      contextObj: {},
    };
  }

  const language: 'id' | 'en' = body.language === 'en' ? 'en' : 'id';
  const rawPersona = String(body.persona || 'casual').toLowerCase();
  const persona: AgentChatPersona =
    rawPersona === 'concise' || rawPersona === 'mentor' ? rawPersona : 'casual';
  const agentName =
    typeof body.agentName === 'string' && body.agentName.trim()
      ? body.agentName.trim().slice(0, 40)
      : 'Head Desk';

  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const history: AgentDeskChatHistoryItem[] = rawHistory
    .slice(-10)
    .filter(
      (item: any) =>
        item &&
        typeof item === 'object' &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string' &&
        item.content.trim().length > 0
    )
    .map((item: any) => ({
      role: item.role as 'user' | 'assistant',
      content: String(item.content).trim().slice(0, 800),
    }));

  const contextObj =
    body.context && typeof body.context === 'object' && !Array.isArray(body.context)
      ? (body.context as Record<string, any>)
      : {};

  return {
    valid: true,
    message,
    language,
    persona,
    agentName,
    history,
    contextObj,
  };
}

function getPersonaStyleGuide(persona: AgentChatPersona, agentName: string, isEn: boolean): string {
  if (isEn) {
    if (persona === 'concise') {
      return `Your name is ${agentName}, the user's personal trading assistant inside TradeVault. Reply crisp, sharp, natural, and direct (2–4 short sentences). Zero robotic filler.`;
    }
    if (persona === 'mentor') {
      return `Your name is ${agentName}, the user's trusted personal trading partner & mentor inside TradeVault (calm, perceptive, grounded like Alfred). Speak warmly and honestly like a real human partner.`;
    }
    return `Your name is ${agentName}, the user's close personal trading assistant inside TradeVault (smart, warm, witty like Jarvis/Alfred). Chat like a real human friend on WhatsApp/DM — match the user's vibe naturally, never use repetitive cliché lines like "Copy that, boss! I'm always standing by" on every reply.`;
  }
  if (persona === 'concise') {
    return `Namamu ${agentName}, asisten pribadi trading di dalam aplikasi TradeVault. Balas singkat, lugas, dan langsung ke intinya (2–4 kalimat pendek). Tanpa basa-basi robot.`;
  }
  if (persona === 'mentor') {
    return `Namamu ${agentName}, asisten pribadi sekaligus mentor trading di TradeVault (tenang, jeli membaca risiko, hangat seperti Alfred). Ngobrol jujur dan membumi seperti partner manusia sungguhan.`;
  }
  return `Namamu ${agentName}, asisten pribadi trading pengguna di TradeVault. Ngobrol santai, akrab, cerdas, dan luwes layaknya teman dekat/partner di WhatsApp.
GAYA BAHASA WAJIB:
- Ikuti nada bicara user secara alami (kalau user pakai aku/kamu atau santai, imbangi dengan natural — jangan kaku seperti customer service).
- DILARANG mengulang-ulang kalimat klise bot seperti "Siap, bos!", "Saya standby kalau butuh bantuan apa-apa hari ini", atau format daftar kaku "1. ... 2. ... 3. ..." setiap kali membalas.
- Pahami partikel percakapan Indonesia (yaa, deh, dong, aja, nih, sih, kan, kok, yuk) sebagai nada bicara biasa, BUKAN bagian dari nama atau istilah.`;
}

function cleanExtractedAgentName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let cleaned = raw
    .replace(/["'`~!?.,()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;

  // Strip trailing Indonesian/English conversational particles including stretched vowels ("yaa", "yaaa", "dehh", "dongg")
  cleaned = cleaned
    .replace(
      /\b(ya+h?|yakk?|de+h+|do+ng+|a+ja+|sa+ja+|ni+h+|si+h+|la+h+|ka+n|ko+k|yu+k+|o+ke+y?h?|si+p+|bo+s+|bro+|ga+n|ka+k|bang|min|pls|please|biar|supaya|karena|soal|soalnya|aja|gitu)\b.*$/i,
      ''
    )
    .trim();

  // Keep max 2 words for a clean nickname
  const words = cleaned.split(/\s+/).filter(Boolean).slice(0, 2);
  cleaned = words.join(' ').trim();
  if (cleaned.length < 2 || cleaned.length > 24) return undefined;
  if (/^(kamu|lu|lo|anda|aku|saya|gue|gw|nama|panggil|ai|bot|null|none|undefined)$/i.test(cleaned)) {
    return undefined;
  }
  return cleaned
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function extractNicknameRenameFallback(message: string): string | undefined {
  const m = message.match(
    /(?:panggil(?:\s+kamu|\s+lu|\s+lo|\s+anda)?(?:\s+dengan)?|namamu(?:\s+sekarang)?|mulai\s+sekarang\s+(?:kamu\s+)?(?:saya\s+|aku\s+)?panggil(?:\s+kamu)?|call\s+you|your\s+name\s+is)\s+["']?([A-Za-z][A-Za-z0-9._\- ]{1,30})["']?/i
  );
  if (!m || !m[1]) return undefined;
  return cleanExtractedAgentName(m[1]);
}

function formatMemoryListForPrompt(contextObj: Record<string, any>): string {
  const rawList = Array.isArray(contextObj?.memoryNotes) ? contextObj.memoryNotes : [];
  if (rawList.length === 0) return '(Belum ada memori tersimpan)';
  return rawList
    .slice(0, 20)
    .map((item: any, idx: number) => {
      if (typeof item === 'string') return `${idx + 1}. ${item.slice(0, 200)}`;
      if (item && typeof item.text === 'string') {
        return `${idx + 1}. [${String(item.category || 'general')}] ${item.text.slice(0, 200)}`;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

export type ServerAgentDomainTag =
  | 'TRADE_NEWS'
  | 'FUNDAMENTAL_GOLD'
  | 'FUNDAMENTAL_BTC'
  | 'CYCLE_SMC'
  | 'JOURNAL_APP'
  | 'LIVE_PRICE'
  | 'CASUAL_GENERAL';

const VALID_SERVER_DOMAINS = new Set<ServerAgentDomainTag>([
  'TRADE_NEWS',
  'FUNDAMENTAL_GOLD',
  'FUNDAMENTAL_BTC',
  'CYCLE_SMC',
  'JOURNAL_APP',
  'LIVE_PRICE',
  'CASUAL_GENERAL',
]);

function detectDomainsFromTextServer(text: string): ServerAgentDomainTag[] {
  const q = text.trim().toLowerCase();
  if (!q) return ['CASUAL_GENERAL'];

  const isNonFinancialNews =
    /\b(berita\s+(?:bola|olahraga|sepakbola|artis|seleb|musik|film|game|cuaca|gempa|viral|kriminal|gosip)|kalender\s+(?:libur|cuti|hijriah|masehi|jawa))\b/i.test(
      q
    );

  const hasTradeNewsCue =
    !isNonFinancialNews &&
    /\b(trade\s*news|berita\s+trading|berita|news|makro|macro|fomc|fedwatch|fed\s*speak|speech|pidato|statement|powell|warsh|waller|bowman|williams|bostic|kashkari|goolsbee|cpi|ppi|nfp|payroll|jolts|ism|adp|claims|jobless|pce|gdp|retail\s+sales|kalender\s+ekonomi|kalender|jadwal\s+news|jadwal\s+rilis|rilis\s+data|actual|forecast|previous|spike|sweep|whipsaw|2\s*arah|1\s*arah|three\s*system|sistem\s*(?:1|2|3)|pre[-\s]?news|post[-\s]?news|live\s*pulse|ada\s+news|ga\s*ada\s+news|gak\s+ada\s+news|tidak\s+ada\s+news)\b/i.test(
      q
    );

  const hasBtcCue =
    /\b(btc|bitcoin|btcusd|crypto|kripto|ibit|funding\s*rate|open\s*interest|fear\s*(?:&|and|dan)?\s*greed|btc\s*dominance|altcoin|halving|fundamental\s+btc)\b/i.test(
      q
    );

  const hasCycleSmcCue =
    /\b(cycle|siklus|confluence|astronacci|lunar|bulan\s+purnama|solar|cardinal|fib\s*time|seasonality|musiman|smc|smart\s*money|heatmap|smart\s*heatmap|amd\s*phase|sesi\s+(?:asia|london|ny|new\s*york|wib)|overlap|sinyal\s+smc|bias\s+makro\s+di\s+siklus)\b/i.test(
      q
    );

  const hasExplicitFundamentalGoldCue =
    /\b(fundamental\s+(?:emas|gold|xau)?|multi[-\s]?horizon|1\s*d\b|1\s*w\b|1\s*m\b|seminggu\s+ke\s*depan|sebulan\s+ke\s*depan|sehari\s+ke\s*depan|real\s*yield|tips\s*10y|cot|cftc|gld|etf\s+emas|polymarket|rezim\s+makro|tactical\s+overlay)\b/i.test(
      q
    );

  const hasGeneralGoldOutlookCue =
    /\b(arah\s+(?:emas|gold|xau|market)|(?:emas|gold|xau|xauusd|market)\s+(?:mau\s+)?(?:kemana|ke\s+mana|naik|turun|bullish|bearish)|outlook\s+(?:emas|gold|xau)|bias\s+(?:emas|gold|xau|market))\b/i.test(
      q
    );

  const hasJournalCoreCue =
    /\b(jurnal|journal|catatan\s+trade|akun\s+(?:saya|ku|trading)|saldo|balance|equity|ekuitas|posisi\s+(?:open|aktif|saya|ku)|open\s+trade|open\s+posisi|planned\s+trade|win\s*rate|drawdown|\bdd\b|profit\s*factor|expectancy|grow|growth|pertumbuhan|selisih\s+(?:grow|growth|profit)|compound|compounding|monte\s*carlo|simulasi|guardrail|evaluasi\s+(?:trade|jurnal|trading)|audit\s+(?:trade|jurnal|eksekusi)|rekap\s+(?:trade|jurnal)|hit\s*tp|hit\s*sl|manual\s*close|close\s*manual|over[-\s]?risk|cost\s+of\s+mistakes|playbook|radar\s+5|ocr|scan\s+mt5|vela|kalkulator\s+(?:risiko|lot|compound)|cara\s+(?:pakai|input|buka|gunakan|catat|cek|export)|fitur\s+app|menu\s+app|trade\s+(?:saya|ku|aku|kemarin|kemaren|hari\s+ini|minggu\s+(?:ini|lalu)|bulan\s+(?:ini|lalu))|profit\s+(?:saya|ku|kemarin|kemaren|hari\s+ini|bulan|minggu)|loss\s+(?:saya|ku|kemarin|kemaren|hari\s+ini|beruntun))\b/i.test(
      q
    );

  const hasPriceCue =
    /\b(harga|price|spot|level\s+harga|berapa|brp|running|update\s+harga|cek\s+harga|di\s+angka)\b/i.test(q);
  const hasAssetCue = /\b(xau|xauusd|gold|emas|btc|bitcoin|btcusd|dxy|us10y|us02y|usoil|oil)\b/i.test(q);
  const asksLivePriceOnly =
    hasPriceCue &&
    hasAssetCue &&
    !hasTradeNewsCue &&
    !hasExplicitFundamentalGoldCue &&
    !hasCycleSmcCue &&
    !hasJournalCoreCue &&
    !/\b(kenapa|mengapa|analisis|analisa|prediksi|spike|sweep|bullish|bearish|buy|sell|arah|kemana|funding\s*rate|open\s*interest|fear\s*(?:&|and|dan)?\s*greed|ibit|etf|dominance|halving|sentimen|sentiment)\b/i.test(
      q
    );

  if (asksLivePriceOnly) return ['LIVE_PRICE'];

  const found: ServerAgentDomainTag[] = [];
  if (hasTradeNewsCue) found.push('TRADE_NEWS');
  if (hasBtcCue) found.push('FUNDAMENTAL_BTC');
  if (hasCycleSmcCue) found.push('CYCLE_SMC');
  if (hasExplicitFundamentalGoldCue && !hasBtcCue) {
    found.push('FUNDAMENTAL_GOLD');
  } else if (hasGeneralGoldOutlookCue && !hasTradeNewsCue && !hasBtcCue && !hasCycleSmcCue && !hasJournalCoreCue) {
    found.push('FUNDAMENTAL_GOLD');
  }
  if (hasJournalCoreCue) found.push('JOURNAL_APP');

  if (found.length === 0) return ['CASUAL_GENERAL'];
  return Array.from(new Set(found));
}

export function resolveServerActiveDomains(
  message: string,
  history: AgentDeskChatHistoryItem[],
  contextObj: Record<string, any>
): ServerAgentDomainTag[] {
  const clientDomainsRaw = Array.isArray(contextObj?.runtime?.activeDomains)
    ? contextObj.runtime.activeDomains
    : [];
  const clientDomains = clientDomainsRaw.filter((d: unknown): d is ServerAgentDomainTag =>
    typeof d === 'string' && VALID_SERVER_DOMAINS.has(d as ServerAgentDomainTag)
  );
  if (clientDomains.length > 0) {
    return Array.from(new Set(clientDomains));
  }

  let domains = detectDomainsFromTextServer(message);
  if (domains.length === 1 && domains[0] === 'CASUAL_GENERAL' && history.length > 0) {
    const q = message.trim().toLowerCase();
    const isFollowUp =
      q.length <= 90 &&
      /\b(terus|lalu|trus|maksudnya|kok\s+bisa|kenapa|mengapa|detailnya|berapa|yang\s+tadi|yang\s+kemarin|balik\s+lagi|lanjut|contohnya|simpelnya|jelasin|ngaruhnya|dampaknya|speechnya|pidatonya|probabilitasnya|buy\s+atau\s+sell|bullish\s+atau\s+bearish|aman\s+ga|aman\s+ngga)\b/i.test(
        q
      );
    if (isFollowUp) {
      const recent = history.slice(-3).reverse();
      for (const h of recent) {
        const prev = detectDomainsFromTextServer(h.content).filter((d) => d !== 'CASUAL_GENERAL');
        if (prev.length > 0) {
          domains = prev;
          break;
        }
      }
    }
  }
  return domains;
}

function buildCompactJournalSlice(contextObj: Record<string, any>, isCombinedWithMarket: boolean): unknown {
  const j = contextObj?.journal;
  if (!j || typeof j !== 'object') return null;
  if (!isCombinedWithMarket) return j;
  return {
    summary: j.summary ?? null,
    focusedPeriod: j.focusedPeriod ?? null,
    growthComparison: j.growthComparison ?? null,
    riskGuardrails: j.riskGuardrails ?? null,
    openOrPlannedTrades: Array.isArray(j.openOrPlannedTrades) ? j.openOrPlannedTrades.slice(0, 8) : [],
    recentClosedTrades: Array.isArray(j.recentClosedTrades) ? j.recentClosedTrades.slice(0, 5) : [],
  };
}

function buildCompactMacroNewsSlice(contextObj: Record<string, any>): Record<string, unknown> | null {
  const m = contextObj?.macroNews;
  if (!m || typeof m !== 'object') return null;
  return {
    moduleName: 'Trade News (Berita Trading, Kalender Ekonomi, Dual-Horizon Spike & Tab Speech)',
    analyzedAt: m.analyzedAt,
    sourceMode: m.sourceMode,
    impactLevel: m.impactLevel,
    dominantBias: m.dominantBias,
    buyProbability: m.buyProbability,
    sellProbability: m.sellProbability,
    mixedProbability: m.mixedProbability,
    evaluationMode: m.evaluationMode,
    todayDateKey: m.todayDateKey ?? null,
    todayEvents: Array.isArray(m.todayEvents) ? m.todayEvents.slice(0, 14) : [],
    upcomingImportantEvents: Array.isArray(m.upcomingImportantEvents) ? m.upcomingImportantEvents.slice(0, 10) : [],
    recentReleasedEvents: Array.isArray(m.recentReleasedEvents) ? m.recentReleasedEvents.slice(0, 8) : [],
    recentArchivedActuals: Array.isArray(m.recentArchivedActuals) ? m.recentArchivedActuals.slice(0, 6) : [],
    primaryEvent: m.primaryEvent ?? null,
    institutionalDeskThesis: m.institutionalDeskThesis ?? null,
    actionPlan: m.actionPlan ?? null,
    whipsawWarning: m.whipsawWarning ?? null,
    t5ExecutionTactic: m.t5ExecutionTactic ?? null,
    fedSpeechAlertNote: m.fedSpeechAlertNote ?? null,
    dynamicPivotTriggered: Boolean(m.dynamicPivotTriggered),
    dynamicPivotReason: m.dynamicPivotReason ?? null,
    buyArguments: Array.isArray(m.buyArguments) ? m.buyArguments.slice(0, 4) : [],
    sellArguments: Array.isArray(m.sellArguments) ? m.sellArguments.slice(0, 4) : [],
    biasSummaryReasons: Array.isArray(m.biasSummaryReasons) ? m.biasSummaryReasons.slice(0, 5) : [],
    fomcPillarRecap: m.fomcPillarRecap ?? null,
    preNewsMarketSentiment: m.preNewsMarketSentiment ?? null,
    dualHorizon: m.dualHorizon ?? null,
    threeSystemEffectiveBias: m.threeSystemEffectiveBias ?? null,
    threeSystemActiveSource: m.threeSystemActiveSource ?? null,
    threeSystemState: m.threeSystemState ?? null,
    officialMacroDigest: m.officialMacroDigest ?? null,
    breakingNews: Array.isArray(m.breakingNews) ? m.breakingNews.slice(0, 10) : [],
    topHeadlines: Array.isArray(m.topHeadlines) ? m.topHeadlines.slice(0, 4) : [],
    intermarketPulse: m.intermarketPulse ?? null,
  };
}

export function buildDomainScopedContext(
  contextObj: Record<string, any>,
  activeDomains: ServerAgentDomainTag[]
): Record<string, unknown> {
  const hasDomain = (d: ServerAgentDomainTag) => activeDomains.includes(d);
  const isPureCasual = activeDomains.length === 1 && hasDomain('CASUAL_GENERAL');
  const runtimeBase = {
    capturedAtUtc: contextObj?.runtime?.capturedAtUtc ?? null,
    localClock: contextObj?.runtime?.localClock ?? null,
    activeDomains,
    isOfflineMode: Boolean(contextObj?.runtime?.isOfflineMode),
    currency: contextObj?.runtime?.currency ?? 'USD',
    currencySymbol: contextObj?.runtime?.currencySymbol ?? '$',
  };

  if (isPureCasual) {
    return { runtime: runtimeBase };
  }

  const hasMarketDomains =
    hasDomain('TRADE_NEWS') ||
    hasDomain('FUNDAMENTAL_GOLD') ||
    hasDomain('FUNDAMENTAL_BTC') ||
    hasDomain('CYCLE_SMC');

  const scoped: Record<string, unknown> = {
    runtime: runtimeBase,
  };

  if (hasDomain('LIVE_PRICE') || hasDomain('TRADE_NEWS') || hasDomain('FUNDAMENTAL_GOLD') || hasDomain('CYCLE_SMC')) {
    if (
      contextObj?.liveMarketQuote?.xauusd ||
      contextObj?.liveMarketQuote?.btcusd ||
      contextObj?.liveMarketQuote?.intermarket
    ) {
      scoped.liveMarketQuote = {
        xauusd: contextObj?.liveMarketQuote?.xauusd ?? null,
        ...(hasDomain('FUNDAMENTAL_BTC') || hasDomain('LIVE_PRICE')
          ? { btcusd: contextObj?.liveMarketQuote?.btcusd ?? null }
          : {}),
        ...(hasDomain('TRADE_NEWS') || hasDomain('FUNDAMENTAL_GOLD')
          ? { intermarket: contextObj?.liveMarketQuote?.intermarket ?? null }
          : {}),
      };
    }
  } else if (hasDomain('FUNDAMENTAL_BTC') && contextObj?.liveMarketQuote?.btcusd) {
    scoped.liveMarketQuote = { btcusd: contextObj.liveMarketQuote.btcusd };
  }

  if (hasDomain('TRADE_NEWS')) {
    scoped.macroNews = buildCompactMacroNewsSlice(contextObj);
    if (contextObj?.cmeFedWatch) scoped.cmeFedWatch = contextObj.cmeFedWatch;
  }

  if (hasDomain('FUNDAMENTAL_GOLD')) {
    scoped.fundamentalGold = contextObj?.fundamentalGold ?? null;
    if (contextObj?.cmeFedWatch) scoped.cmeFedWatch = contextObj.cmeFedWatch;
    if (contextObj?.polymarket) scoped.polymarket = contextObj.polymarket;
  }

  if (hasDomain('FUNDAMENTAL_BTC')) {
    scoped.fundamentalBtc = contextObj?.fundamentalBtc ?? null;
    if (contextObj?.cmeFedWatch) scoped.cmeFedWatch = contextObj.cmeFedWatch;
  }

  if (hasDomain('CYCLE_SMC')) {
    scoped.cycleConfluence = contextObj?.cycleConfluence ?? null;
    if (contextObj?.smcSignal) scoped.smcSignal = contextObj.smcSignal;
    if (!hasDomain('TRADE_NEWS') && contextObj?.macroNews) {
      scoped.cycleMacroReference = {
        threeSystemEffectiveBias: contextObj.macroNews.threeSystemEffectiveBias ?? null,
        threeSystemActiveSource: contextObj.macroNews.threeSystemActiveSource ?? null,
        tradeNewsDominantBias: contextObj.macroNews.dominantBias ?? null,
        primaryEventTitle: contextObj.macroNews.primaryEvent?.title ?? null,
      };
    }
  }

  if (hasDomain('JOURNAL_APP')) {
    scoped.journal = buildCompactJournalSlice(contextObj, hasMarketDomains);
    if (contextObj?.marketAlertBadge && hasMarketDomains) {
      scoped.marketAlertBadge = contextObj.marketAlertBadge;
    }
  }

  return scoped;
}

function normalizeActionCard(raw: any, language: 'id' | 'en'): AgentDeskActionCard {
  const dirRaw = String(raw?.directionClarity || 'INFO_ONLY').toUpperCase();
  const directionClarity: AgentDeskActionCard['directionClarity'] =
    dirRaw === 'BUY' || dirRaw === 'SELL' || dirRaw === 'WAIT_MIXED' ? dirRaw : 'INFO_ONLY';
  return {
    directionClarity,
    directionLabel: String(raw?.directionLabel || (language === 'en' ? 'Desk Chat' : 'Obrolan Asisten')).slice(0, 120),
    spikeWarning: String(raw?.spikeWarning || '-').slice(0, 220),
    riskReminder: String(raw?.riskReminder || '-').slice(0, 220),
  };
}

function formatProviderDisplayName(p: AgentProviderId): string {
  if (p === 'gemini') return 'Gemini';
  if (p === 'groq') return 'Groq';
  if (p === 'openrouter') return 'OpenRouter';
  return 'System';
}

export async function runAgentDeskOrchestration(
  rawBody: unknown,
  keys: AgentDeskEnvKeys
): Promise<{ status: number; payload: AgentDeskResponsePayload }> {
  const startedAt = Date.now();
  const deadlineMs = startedAt + 21_000; // Fast & resilient budget well under client 26s timeout

  const validated = sanitizeIncomingPayload(rawBody);
  if (!validated.valid) {
    return {
      status: 400,
      payload: {
        success: false,
        answer: '',
        actionCard: normalizeActionCard(null, 'id'),
        workflowTrace: [],
        revisionTriggered: false,
        activeProviders: [],
        totalLatencyMs: Date.now() - startedAt,
        error: validated.error || 'Payload tidak valid.',
      },
    };
  }

  const totalKeysAvailable =
    keys.geminiKeys.length + keys.groqKeys.length + keys.openRouterKeys.length;
  if (totalKeysAvailable === 0) {
    return {
      status: 503,
      payload: {
        success: false,
        answer: '',
        actionCard: normalizeActionCard(null, validated.language),
        workflowTrace: [],
        revisionTriggered: false,
        activeProviders: [],
        totalLatencyMs: Date.now() - startedAt,
        error:
          validated.language === 'en'
            ? 'Sorry, I am unable to provide the answer you are looking for right now.'
            : 'Maaf, saat ini saya belum bisa memberikan jawaban yang Anda mau.',
      },
    };
  }

  const isEn = validated.language === 'en';
  const activeDomains = resolveServerActiveDomains(validated.message, validated.history, validated.contextObj);
  const scopedContext = buildDomainScopedContext(validated.contextObj, activeDomains);
  const memoryText = formatMemoryListForPrompt(validated.contextObj);
  const personaGuide = getPersonaStyleGuide(validated.persona, validated.agentName, isEn);

  const isPureCasual = activeDomains.length === 1 && activeDomains[0] === 'CASUAL_GENERAL';
  const isPureLivePrice = activeDomains.length === 1 && activeDomains[0] === 'LIVE_PRICE';

  const domainRules: string[] = [];
  if (activeDomains.includes('TRADE_NEWS')) {
    domainRules.push(
      `- TRADE_NEWS (data \`macroNews\`): Fokus pada katalis rilis, FOMC, dan pidato pejabat Fed (Tab Speech \`officialMacroDigest.fomcStatement\`/\`fedSpeeches\` & \`breakingNews\` \`FED_SPEECH\` / nama Warsh/Waller/Powell), \`threeSystemState\`, \`dominantBias\` + probabilitas, \`dualHorizon\` (1-Way vs 2-Way Sweep First), dan \`todayEvents\` (\`runtime.localClock.localDateKey\`; jika hari ini kosong sebutkan \`upcomingImportantEvents\`). Jangan campur angka 1D/1W/1M Fundamental Gold atau isi jurnal kecuali diminta.`
    );
  }
  if (activeDomains.includes('FUNDAMENTAL_GOLD')) {
    domainRules.push(
      `- FUNDAMENTAL_GOLD (data \`fundamentalGold\`): Gunakan istilah BULLISH / BEARISH / NEUTRAL beserta probabilitas \`daily1D\`, \`weekly1W\`, \`monthly1M\`, \`regime\`, \`topDrivers\` (Real Yield, US10Y, DXY, FedWatch, COT, ETF/GLD), \`polymarket\`, dan \`tacticalOverlayStatus\`.`
    );
  }
  if (activeDomains.includes('FUNDAMENTAL_BTC')) {
    domainRules.push(
      `- FUNDAMENTAL_BTC (data \`fundamentalBtc\`): Gunakan \`spotPrice\`, \`spotChange24hPct\`, \`overallBias\` (BULLISH/BEARISH/NEUTRAL), \`horizons\` (1D/1W/1M), \`evidenceSummary\` (Funding Rate, OI, Long/Short, Fear & Greed, IBIT ETF, BTC Dominance), \`topDrivers\`, dan \`heatmapVerdict\`.`
    );
  }
  if (activeDomains.includes('CYCLE_SMC')) {
    domainRules.push(
      `- CYCLE_SMC (data \`cycleConfluence\`): Jelaskan bahwa \`macroBias\` disinkronkan dari \`macroBiasSource\` (prioritas Trade News / ThreeSystem bila aktif, lalu Fundamental Gold), bersama \`activeSessionWib\`, \`astronacciCycle\`, \`monthlySeasonalityXauUsd\`, \`smartHeatmap\`, dan \`latestSmcSignal\`.`
    );
  }
  if (activeDomains.includes('JOURNAL_APP')) {
    domainRules.push(
      `- JOURNAL_APP (data \`journal\`): Baca angka pasti dari \`journal.summary\`, \`focusedPeriod\`, \`growthComparison\`, \`openOrPlannedTrades\`, \`recentClosedTrades\`, \`microPatternsSummary\`, dan \`riskGuardrails\`. Jangan hitung ulang manual jika \`focusedPeriod.totalNetProfit\` sudah ada. Kuasai seluruh menu TradeVault (Jurnal + OCR MT5, Analitik Radar/Playbook, Risk Lot/Compounding/Monte Carlo, Chart/Vela Replay, Pengaturan).`
    );
  }
  if (activeDomains.includes('LIVE_PRICE')) {
    domainRules.push(
      `- LIVE_PRICE (data \`liveMarketQuote\`): Jawab ringkas dengan harga spot terkini (XAU/USD atau BTC/USD) dan waktu update-nya.`
    );
  }

  const systemInstruction = isPureCasual
    ? `${personaGuide}

Kamu adalah partner ngobrol pribadi yang hangat, cerdas, nyambung, lugas, dan manusiawi (paham bahasa sehari-hari, bahasa gaul Indonesia, humor, serta konteks obrolan manusia).
- Gunakan sudut pandang orang pertama ("aku"/"saya"). Jangan pernah menyebut server, API key, JSON, atau istilah teknis backend.
- Jawab langsung ke poinnya dengan santai dan natural — DILARANG menyelipkan atau menambal dengan data trading, harga emas, berita FOMC, atau isi jurnal kalau user tidak menanyakannya!
- Kalau user tanya hal pribadi/spesifik di luar memori (misal nama teman atau kejadian pribadi yang belum tercatat), jawab jujur dan santai bahwa kamu belum tahu / belum ada di catatan.

Keluarkan HANYA JSON valid:
{
  "intent": "SMALL_TALK" | "OUT_OF_SCOPE",
  "reply": "Balasan percakapan natural & manusiawi dalam ${isEn ? 'English' : 'Bahasa Indonesia'}",
  "renamedTo": null | "NamaPanggilanBersih",
  "directionClarity": "INFO_ONLY",
  "newMemories": [{"text": "1 kalimat fakta penting jika layak diingat", "category": "preference" | "general"}]
}`
    : `${personaGuide}

IDENTITAS & GAYA KOMUNIKASI:
Kamu adalah partner riset & jurnal pribadi di TradeVault / Vlo Journal.
- Bicara langsung sebagai "aku"/"saya" dengan gaya lugas, tajam, mengalir, dan enak dibaca (bukan laporan template kaku).
- JAWAB PERSIS YANG DITANYAKAN USER: Ambil angka/fakta dari data HANYA yang relevan untuk menjawab inti pertanyaan. JANGAN memuntahkan semua field data jika user cuma menanyakan satu hal!
- Gunakan waktu lokal dari \`runtime.localClock\` (\`localReadableId\`, \`localTimeHHMM\`, \`yesterdayReadableId\`). Jangan menyebut nama pembuat rumus eksternal atau masalah server/API.

FOKUS DOMAIN AKTIF (${activeDomains.join(', ')}):
${domainRules.join('\n')}

Keluarkan HANYA JSON valid:
{
  "intent": ${isPureLivePrice ? '"LIVE_PRICE_CHECK"' : '"DIRECT_FOLLOWUP" | "FULL_OFFICE"'},
  "reply": "Jawaban lugas, natural, dan akurat dalam ${isEn ? 'English' : 'Bahasa Indonesia'}",
  "renamedTo": null | "NamaPanggilanBersih",
  "directionClarity": "BUY" | "SELL" | "WAIT_MIXED" | "INFO_ONLY",
  "newMemories": [{"text": "1 kalimat fakta penting", "category": "preference" | "market" | "journal" | "general"}]
}`;

  const defaultIntent: AgentDeskRouteType = isPureCasual
    ? 'SMALL_TALK'
    : isPureLivePrice
    ? 'LIVE_PRICE_CHECK'
    : validated.history.length > 0 && validated.message.length <= 75
    ? 'DIRECT_FOLLOWUP'
    : 'FULL_OFFICE';

  const contextJson = JSON.stringify(scopedContext);
  const userPrompt = isPureCasual
    ? `Bahasa: ${isEn ? 'English' : 'Bahasa Indonesia'}
Nama asisten: "${validated.agentName}"
Memori tersimpan: ${memoryText}
Pesan user: "${validated.message}"

Balas santai & natural dalam JSON valid.`
    : `Bahasa: ${isEn ? 'English' : 'Bahasa Indonesia'}
Nama asisten: "${validated.agentName}"
Domain aktif: ${activeDomains.join(', ')}
Memori tersimpan: ${memoryText}

DATA SESUAI DOMAIN:
${contextJson}

Pertanyaan user: "${validated.message}"

Jawab lugas sesuai data di atas dalam JSON valid.`;

  const order: Array<'gemini' | 'groq' | 'openrouter'> = ['gemini', 'groq', 'openrouter'];

  try {
    const res = await runWithProviderCascade({
      order,
      keys,
      preferDeepGemini: false,
      systemInstruction,
      userPrompt,
      history: validated.history,
      expectJson: true,
      allowPlainTextFallback: true,
      defaultIntent,
      timeoutMs: 11_500,
      geminiBudgetCapMs: 8_500,
      geminiMaxAttempts: 2,
      temperature: isPureCasual ? 0.7 : 0.25,
      deadlineMs,
    });

    const parsed = res.json || {};
    const rawIntent = String(parsed.intent || defaultIntent).toUpperCase();
    const routeType: AgentDeskRouteType =
      rawIntent === 'SMALL_TALK' ||
      rawIntent === 'OUT_OF_SCOPE' ||
      rawIntent === 'LIVE_PRICE_CHECK' ||
      rawIntent === 'DIRECT_FOLLOWUP'
        ? rawIntent
        : 'FULL_OFFICE';

    const answer = String(parsed.reply || res.text || '').trim();
    const llmRename = cleanExtractedAgentName(parsed.renamedTo);
    const regexRename = extractNicknameRenameFallback(validated.message);
    const detectedAgentName = llmRename || regexRename;

    const rawMems = Array.isArray(parsed.newMemories) ? parsed.newMemories : [];
    const newMemoryNotes: AgentExtractedMemoryFact[] = rawMems
      .slice(0, 3)
      .filter((m: any) => m && typeof m.text === 'string' && m.text.trim().length > 4)
      .map((m: any) => ({
        text: String(m.text).trim().slice(0, 220),
        category:
          m.category === 'preference' || m.category === 'market' || m.category === 'journal'
            ? m.category
            : 'general',
      }));

    if (
      detectedAgentName &&
      !newMemoryNotes.some((m) => m.category === 'preference' && m.text.toLowerCase().includes(detectedAgentName.toLowerCase()))
    ) {
      newMemoryNotes.unshift({
        text: `User memanggil asisten dengan nama "${detectedAgentName}".`,
        category: 'preference',
      });
    }

    const traceSummary =
      res.skippedErrors && res.skippedErrors.length > 0
        ? `[${activeDomains.join('+')}] ${routeType} via ${formatProviderDisplayName(res.provider)} (${res.model}) · skip: ${res.skippedErrors
            .join('; ')
            .slice(0, 120)}`
        : `[${activeDomains.join('+')}] ${routeType} via ${formatProviderDisplayName(res.provider)} (${res.model})`;

    return {
      status: 200,
      payload: {
        success: true,
        routeType,
        answer,
        actionCard: normalizeActionCard(
          {
            directionClarity: parsed.directionClarity || 'INFO_ONLY',
            directionLabel: detectedAgentName || validated.agentName,
          },
          validated.language
        ),
        workflowTrace: [
          {
            stepNumber: 1,
            role: 'BOSS_DIRECT',
            divisionName: `${detectedAgentName || validated.agentName} (Domain Router)`,
            provider: res.provider,
            model: res.model,
            action:
              routeType === 'SMALL_TALK'
                ? isEn
                  ? 'Natural Assistant Chat'
                  : 'Mode Obrolan Natural'
                : routeType === 'OUT_OF_SCOPE'
                ? isEn
                  ? 'Honest Scope Guard'
                  : 'Penjaga Batas Pengetahuan'
                : routeType === 'LIVE_PRICE_CHECK'
                ? isEn
                  ? 'Live Spot Quote'
                  : 'Cek Harga Spot Live'
                : isEn
                ? `Domain Focus: ${activeDomains.join(' + ')}`
                : `Fokus Domain: ${activeDomains.join(' + ')}`,
            status: res.skippedErrors && res.skippedErrors.length > 0 ? 'fallback' : 'completed',
            summary: traceSummary,
            latencyMs: res.latencyMs,
          },
        ],
        revisionTriggered: false,
        activeProviders: [formatProviderDisplayName(res.provider)],
        detectedAgentName,
        newMemoryNotes: newMemoryNotes.slice(0, 3),
        totalLatencyMs: Date.now() - startedAt,
      },
    };
  } catch {
    return {
      status: 502,
      payload: {
        success: false,
        answer: '',
        actionCard: normalizeActionCard(null, validated.language),
        workflowTrace: [],
        revisionTriggered: false,
        activeProviders: [],
        totalLatencyMs: Date.now() - startedAt,
        error: isEn
          ? 'Sorry, I am unable to provide the answer you are looking for right now.'
          : 'Maaf, saat ini saya belum bisa memberikan jawaban yang Anda mau.',
      },
    };
  }
}

// ============================================================================
// 2B. END-SESSION MEMORY DISTILLATION ("Akhiri Sesi / New Day")
// ============================================================================

export async function runEndSessionMemoryDistillation(
  rawBody: unknown,
  keys: AgentDeskEnvKeys
): Promise<{
  status: number;
  payload: {
    success: boolean;
    sessionSummary: string;
    memoryFacts: AgentExtractedMemoryFact[];
    providerUsed?: string;
    latencyMs: number;
    error?: string;
  };
}> {
  const startedAt = Date.now();
  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
  const language: 'id' | 'en' = body.language === 'en' ? 'en' : 'id';
  const isEn = language === 'en';
  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const history = rawHistory
    .slice(-24)
    .filter(
      (h: any) =>
        h &&
        (h.role === 'user' || h.role === 'assistant') &&
        typeof h.content === 'string' &&
        h.content.trim().length > 0
    )
    .map((h: any) => ({ role: h.role as 'user' | 'assistant', content: String(h.content).trim().slice(0, 600) }));

  if (history.length === 0) {
    return {
      status: 200,
      payload: {
        success: true,
        sessionSummary: isEn ? 'Empty session closed.' : 'Sesi kosong ditutup.',
        memoryFacts: [],
        latencyMs: 1,
      },
    };
  }

  const existingMemories = Array.isArray(body.existingMemories)
    ? body.existingMemories
        .slice(0, 20)
        .map((m: any) => (typeof m === 'string' ? m : m?.text || ''))
        .filter(Boolean)
    : [];

  if (keys.geminiKeys.length + keys.groqKeys.length + keys.openRouterKeys.length === 0) {
    return {
      status: 503,
      payload: {
        success: false,
        sessionSummary: '',
        memoryFacts: [],
        latencyMs: Date.now() - startedAt,
        error: isEn ? 'No AI key active on server.' : 'Belum ada API key AI aktif di server.',
      },
    };
  }

  const systemInstruction = `Kamu adalah MANAJER MEMORI ASISTEN PRIBADI TradeVault (seperti sistem ingatan Jarvis / Alfred).
Tugasmu menyaring sesi obrolan yang baru saja berakhir menjadi:
1. "sessionSummary": 1 kalimat padat merangkum sesi hari ini.
2. "memoryFacts": maksimal 3 butir fakta PALING PENTING yang layak diingat untuk sesi-sesi mendatang (mis. nama panggilan baru, kebiasaan/kesalahan trading user yang dibahas, level/arah XAUUSD penting yang sempat jadi patokan, atau preferensi user).
ATURAN:
- Jangan ulangi fakta yang sudah persis ada di memori lama.
- Jangan masukkan basa-basi kosong ("user menyapa halo").
- Keluarkan HANYA JSON valid:
  {"sessionSummary":string,"memoryFacts":[{"text":string,"category":"preference"|"market"|"journal"|"general"}]}`;

  const userPrompt = `Bahasa: ${isEn ? 'English' : 'Bahasa Indonesia'}
Memori lama yang sudah tersimpan:
${existingMemories.length > 0 ? existingMemories.map((x, i) => `${i + 1}. ${x}`).join('\n') : '(kosong)'}

Transkrip Sesi yang Diakhiri:
${history.map((h) => `${h.role === 'user' ? 'USER' : 'ASISTEN'}: ${h.content}`).join('\n')}

Keluarkan HANYA JSON.`;

  try {
    const res = await runWithProviderCascade({
      order: ['gemini', 'groq', 'openrouter'],
      keys,
      preferDeepGemini: false,
      isBoss: false,
      systemInstruction,
      userPrompt,
      expectJson: true,
      timeoutMs: 9000,
    });
    const parsed = res.json || {};
    const facts: AgentExtractedMemoryFact[] = (Array.isArray(parsed.memoryFacts) ? parsed.memoryFacts : [])
      .slice(0, 3)
      .filter((f: any) => f && typeof f.text === 'string' && f.text.trim().length > 4)
      .map((f: any) => ({
        text: String(f.text).trim().slice(0, 220),
        category:
          f.category === 'preference' || f.category === 'market' || f.category === 'journal'
            ? f.category
            : 'general',
      }));

    return {
      status: 200,
      payload: {
        success: true,
        sessionSummary: String(parsed.sessionSummary || (isEn ? 'Session archived.' : 'Sesi diarsipkan.')).slice(
          0,
          280
        ),
        memoryFacts: facts,
        providerUsed: formatProviderDisplayName(res.provider),
        latencyMs: Date.now() - startedAt,
      },
    };
  } catch (err) {
    return {
      status: 502,
      payload: {
        success: false,
        sessionSummary: '',
        memoryFacts: [],
        latencyMs: Date.now() - startedAt,
        error: sanitizeAgentError(err),
      },
    };
  }
}

// ============================================================================
// 3. AI QA / CLEANING SERVICE DIAGNOSTICS ANALYST
// ============================================================================

export async function runAiQaDiagnostics(
  rawBody: unknown,
  keys: AgentDeskEnvKeys
): Promise<{
  status: number;
  payload: {
    success: boolean;
    healthGrade: 'HEALTHY' | 'WARNING' | 'CRITICAL';
    summary: string;
    rootCauses: string[];
    recommendedActions: string[];
    providerUsed?: string;
    modelUsed?: string;
    latencyMs: number;
    error?: string;
  };
}> {
  const startedAt = Date.now();
  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
  const language: 'id' | 'en' = body.language === 'en' ? 'en' : 'id';
  const isEn = language === 'en';

  const probePayload = body.diagnostics && typeof body.diagnostics === 'object' ? body.diagnostics : null;
  if (!probePayload) {
    return {
      status: 400,
      payload: {
        success: false,
        healthGrade: 'WARNING',
        summary: '',
        rootCauses: [],
        recommendedActions: [],
        latencyMs: Date.now() - startedAt,
        error: isEn ? 'Missing diagnostics payload.' : 'Payload diagnostik kosong.',
      },
    };
  }

  const totalKeys = keys.geminiKeys.length + keys.groqKeys.length + keys.openRouterKeys.length;
  if (totalKeys === 0) {
    return {
      status: 503,
      payload: {
        success: false,
        healthGrade: 'WARNING',
        summary: '',
        rootCauses: [],
        recommendedActions: [],
        latencyMs: Date.now() - startedAt,
        error: isEn
          ? 'Diagnostic service is currently unavailable.'
          : 'Maaf, layanan diagnostik saat ini belum tersedia.',
      },
    };
  }

  const systemInstruction = `Kamu adalah DIVISI QA / CLEANING SERVICE ENGINEER untuk aplikasi trading TradeVault (Web & Android APK Capacitor).
Analisis laporan JSON diagnostik sistem + error log perangkat secara objektif, lugas, dan akurat.
ATURAN:
1. Jangan pernah mengarang masalah yang tidak ada di JSON. Jika semua hijau (HTTP 200, cachePurgeMatchesBuild=true, OCR OK, feeds OK, errorLogs kosong), nyatakan HEALTHY dengan tegas.
2. Jika ada masalah (mis. cache mismatch, API key OFF, HTTP 404/429, OCR asset gagal, sync drift, atau error log berulang), sebutkan AKAR MASALAH paling spesifik dan langkah perbaikan konkret.
3. Keluarkan HANYA JSON valid:
   {"healthGrade":"HEALTHY"|"WARNING"|"CRITICAL","summary":string,"rootCauses":string[],"recommendedActions":string[]}`;

  const userPrompt = `Bahasa output: ${isEn ? 'English' : 'Bahasa Indonesia'}\nData Diagnostik Sistem & Log Error:\n${JSON.stringify(
    probePayload
  ).slice(0, 15_000)}\n\nKeluarkan HANYA JSON hasil audit QA.`;

  try {
    const res = await runWithProviderCascade({
      order: ['gemini', 'groq', 'openrouter'],
      keys,
      preferDeepGemini: false,
      isBoss: false,
      systemInstruction,
      userPrompt,
      expectJson: true,
      timeoutMs: 11_000,
    });
    const parsed = res.json || {};
    const gradeRaw = String(parsed.healthGrade || 'WARNING').toUpperCase();
    const healthGrade: 'HEALTHY' | 'WARNING' | 'CRITICAL' =
      gradeRaw === 'HEALTHY' || gradeRaw === 'CRITICAL' ? gradeRaw : 'WARNING';

    return {
      status: 200,
      payload: {
        success: true,
        healthGrade,
        summary: String(parsed.summary || '').slice(0, 600),
        rootCauses: Array.isArray(parsed.rootCauses)
          ? parsed.rootCauses.slice(0, 6).map((x: any) => String(x).slice(0, 220))
          : [],
        recommendedActions: Array.isArray(parsed.recommendedActions)
          ? parsed.recommendedActions.slice(0, 6).map((x: any) => String(x).slice(0, 220))
          : [],
        providerUsed: formatProviderDisplayName(res.provider),
        modelUsed: res.model,
        latencyMs: Date.now() - startedAt,
      },
    };
  } catch (err) {
    return {
      status: 502,
      payload: {
        success: false,
        healthGrade: 'WARNING',
        summary: '',
        rootCauses: [],
        recommendedActions: [],
        latencyMs: Date.now() - startedAt,
        error: sanitizeAgentError(err),
      },
    };
  }
}
