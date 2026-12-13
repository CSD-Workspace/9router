import { saveRequestUsage, appendRequestLog, saveRequestDetail } from "@/lib/usageDb.js";
import { COLORS } from "../../utils/stream.js";
import { canonicalizeUsage, estimateInputTokens, estimateOutputTokens, hasValidUsage } from "../../utils/usageTracking.js";

const OPTIONAL_PARAMS = [
  "temperature", "top_p", "top_k",
  "max_tokens", "max_completion_tokens",
  "thinking", "reasoning", "enable_thinking",
  "presence_penalty", "frequency_penalty",
  "seed", "stop", "tools", "tool_choice",
  "response_format", "prediction", "store", "metadata",
  "n", "logprobs", "top_logprobs", "logit_bias",
  "user", "parallel_tool_calls"
];

export function extractRequestConfig(body, stream) {
  const config = { messages: body.messages || [], model: body.model, stream };
  for (const param of OPTIONAL_PARAMS) {
    if (body[param] !== undefined) config[param] = body[param];
  }
  return config;
}

export function extractUsageFromResponse(responseBody) {
  if (!responseBody || typeof responseBody !== "object") return null;

  const rawUsage = responseBody.usage || responseBody.response?.usage;

  // Claude format
  // Note: OpenAI Responses usage ({input_tokens, input_tokens_details:{cached_tokens}})
  // also matches this branch. Its prompt is cache-INCLUSIVE and its cache rides in
  // input_tokens_details, so emit it as cached_tokens — the convention
  // canonicalizeUsage() passes through without folding. Reading it here keeps
  // cache accounting correct for /v1/responses and codex traffic.
  if (rawUsage?.input_tokens !== undefined) {
    return {
      prompt_tokens: rawUsage.input_tokens || 0,
      completion_tokens: rawUsage.output_tokens || 0,
      cached_tokens: rawUsage.cached_tokens ?? rawUsage.input_tokens_details?.cached_tokens,
      cache_read_input_tokens: rawUsage.cache_read_input_tokens,
      cache_creation_input_tokens: rawUsage.cache_creation_input_tokens,
      cache_creation_1h_input_tokens: rawUsage.cache_creation?.ephemeral_1h_input_tokens
    };
  }

  // OpenAI format
  if (rawUsage?.prompt_tokens !== undefined) {
    return {
      prompt_tokens: rawUsage.prompt_tokens || 0,
      completion_tokens: rawUsage.completion_tokens || 0,
      cached_tokens: rawUsage.cached_tokens ?? rawUsage.prompt_tokens_details?.cached_tokens,
      reasoning_tokens: rawUsage.completion_tokens_details?.reasoning_tokens
    };
  }

  // Gemini format. Antigravity / gemini-cli wrap the payload in { response: {...} }.
  const usageMetadata = responseBody.usageMetadata || responseBody.response?.usageMetadata || (rawUsage?.promptTokenCount !== undefined || rawUsage?.candidatesTokenCount !== undefined ? rawUsage : null);
  if (usageMetadata) {
    return {
      prompt_tokens: usageMetadata.promptTokenCount || 0,
      completion_tokens: usageMetadata.candidatesTokenCount || 0,
      cached_tokens: usageMetadata.cachedContentTokenCount || 0,
      reasoning_tokens: usageMetadata.thoughtsTokenCount || 0
    };
  }

  // Ollama format: prompt_eval_count/eval_count at top level (not nested under usage).
  // prompt_eval_cached_count is a cache-read subset of prompt_eval_count (cache-INCLUSIVE).
  if (responseBody.done === true &&
      (responseBody.prompt_eval_count !== undefined || responseBody.eval_count !== undefined)) {
    const prompt = responseBody.prompt_eval_count || 0;
    const completion = responseBody.eval_count || 0;
    const cached = responseBody.prompt_eval_cached_count || 0;
    return {
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: prompt + completion,
      cached_tokens: cached
    };
  }

  return null;
}

/**
 * Measure total output character length across OpenAI, Responses, Claude, and Gemini response shapes.
 * Used as a guard + input for token estimation when upstream omits usage or returns 0/0 despite returning data.
 */
export function measureResponseOutputLength(responseBody) {
  if (!responseBody || typeof responseBody !== "object") return 0;
  let len = 0;

  // OpenAI Chat Completions
  if (Array.isArray(responseBody.choices)) {
    for (const choice of responseBody.choices) {
      const msg = choice?.message || choice?.delta;
      if (!msg) continue;
      if (typeof msg.content === "string") len += msg.content.length;
      else if (Array.isArray(msg.content)) {
        for (const part of msg.content) {
          if (typeof part?.text === "string") len += part.text.length;
        }
      }
      if (typeof msg.reasoning_content === "string") len += msg.reasoning_content.length;
      if (typeof msg.reasoning === "string") len += msg.reasoning.length;
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          if (typeof tc?.function?.name === "string") len += tc.function.name.length;
          if (typeof tc?.function?.arguments === "string") len += tc.function.arguments.length;
        }
      }
    }
  }

  // OpenAI Responses API
  if (Array.isArray(responseBody.output)) {
    for (const item of responseBody.output) {
      if (!item || typeof item !== "object") continue;
      if (Array.isArray(item.content)) {
        for (const c of item.content) {
          if (typeof c?.text === "string") len += c.text.length;
        }
      }
      if (Array.isArray(item.summary)) {
        for (const s of item.summary) {
          if (typeof s?.text === "string") len += s.text.length;
        }
      }
      if (typeof item.arguments === "string") len += item.arguments.length;
      if (typeof item.input === "string") len += item.input.length;
    }
  }

  // Claude Messages API
  if (Array.isArray(responseBody.content)) {
    for (const block of responseBody.content) {
      if (!block || typeof block !== "object") continue;
      if (typeof block.text === "string") len += block.text.length;
      if (typeof block.thinking === "string") len += block.thinking.length;
      if (block.type === "tool_use") {
        if (typeof block.name === "string") len += block.name.length;
        if (block.input !== undefined) {
          try { len += JSON.stringify(block.input).length; } catch {}
        }
      }
    }
  } else if (typeof responseBody.content === "string") {
    len += responseBody.content.length;
  }

  // Gemini / Antigravity
  const candidates = responseBody.candidates || responseBody.response?.candidates;
  if (Array.isArray(candidates)) {
    for (const cand of candidates) {
      const parts = cand?.content?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (typeof part?.text === "string") len += part.text.length;
        if (part?.functionCall) {
          if (typeof part.functionCall.name === "string") len += part.functionCall.name.length;
          if (part.functionCall.args !== undefined) {
            try { len += JSON.stringify(part.functionCall.args).length; } catch {}
          }
        }
      }
    }
  }

  return len;
}

/**
 * Fall back to character-based token estimation when upstream omits usage or reports 0/0
 * even though the response carries actual output content.
 */
export function resolveUsageWithFallback(usage, requestBody, responseBody) {
  if (hasValidUsage(usage)) return usage;
  const outputLength = measureResponseOutputLength(responseBody);
  if (outputLength <= 0) return usage;
  const promptTokens = estimateInputTokens(requestBody);
  const completionTokens = estimateOutputTokens(outputLength);
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
    estimated: true,
  };
}

export function buildRequestDetail(base, overrides = {}) {
  return {
    provider: base.provider || "unknown",
    model: base.model || "unknown",
    connectionId: base.connectionId || undefined,
    // Name of the proxy pool that carried this request, so the log can show
    // which egress was used (null when the request went out directly).
    proxyName: base.proxyName || null,
    timestamp: new Date().toISOString(),
    startedAt: base.startedAt || new Date().toISOString(),
    endedAt: base.endedAt || new Date().toISOString(),
    durationMs: base.durationMs ?? null,
    requestedModel: base.requestedModel || null,
    latency: base.latency || { ttft: 0, total: 0 },
    tokens: base.tokens || { prompt_tokens: 0, completion_tokens: 0 },
    // clientRawRequest: full original request from the client (endpoint, headers, body)
    clientRawRequest: base.clientRawRequest || null,
    // request: processed/translated request body sent to provider
    request: base.request,
    providerRequest: base.providerRequest || null,
    providerResponse: base.providerResponse || null,
    response: base.response || {},
    pxpipe: base.pxpipe || undefined,
    status: base.status || "success",
    ...overrides
  };
}

// Build the "done" summary: duration, ttft, in/out tokens with cache breakdown
export function formatDoneLine({ usage, latency }) {
  const u = canonicalizeUsage(usage) || usage || {};
  const inTok = u.prompt_tokens ?? u.input_tokens ?? 0;
  const outTok = u.completion_tokens ?? u.output_tokens ?? 0;
  const cacheRead = u.cached_tokens ?? u.cache_read_input_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
  const cacheCreate = u.cache_creation_input_tokens ?? 0;
  let inStr = `IN ${inTok}`;
  if (cacheRead || cacheCreate) {
    const parts = [];
    if (cacheRead) parts.push(`↻${cacheRead}`);
    if (cacheCreate) parts.push(`+${cacheCreate}`);
    inStr += ` (CACHE ${parts.join(" ")})`;
  }
  const ttftStr = latency?.ttft ? ` · TTFT ${latency.ttft}ms` : "";
  return `DONE ${latency?.total ?? 0}ms${ttftStr} · ${inStr} · OUT ${outTok}`;
}

export function saveUsageStats({ provider, model, tokens, connectionId, apiKey, endpoint, label = "USAGE", silent = false }) {
  if (!tokens || typeof tokens !== "object") return;

  const inTokens = tokens.input_tokens ?? tokens.prompt_tokens ?? 0;
  const outTokens = tokens.output_tokens ?? tokens.completion_tokens ?? 0;

  if (inTokens === 0 && outTokens === 0) return;

  if (!silent) {
    const time = new Date().toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const accountSuffix = connectionId ? ` | account=${connectionId.slice(0, 8)}...` : "";
    console.log(`${COLORS.green}[${time}] 📊 [${label}] ${provider.toUpperCase()} | in=${inTokens} | out=${outTokens}${accountSuffix}${COLORS.reset}`);
  }

  // Canonicalize to one storage convention (prompt_tokens cache-inclusive) so
  // cached/cache-creation tokens survive to cost calc + stats. See canonicalizeUsage.
  const normalized = canonicalizeUsage(tokens) || {
    prompt_tokens: tokens.prompt_tokens ?? tokens.input_tokens ?? 0,
    completion_tokens: tokens.completion_tokens ?? tokens.output_tokens ?? 0
  };

  saveRequestUsage({
    provider: provider || "unknown",
    model: model || "unknown",
    tokens: normalized,
    timestamp: new Date().toISOString(),
    connectionId: connectionId || undefined,
    apiKey: apiKey || undefined,
    endpoint: endpoint || null
  }).catch(() => {});
}
