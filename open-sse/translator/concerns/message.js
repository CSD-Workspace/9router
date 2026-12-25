import { OPENAI_BLOCK } from "../schema/index.js";

// Some Responses gateways reject any request whose `instructions` carry the
// Claude Code identity sentence (403 client_not_allowed). Drop the sentence and
// its line break, keeping every other instruction intact.
const CLAUDE_IDENTITY = /You are Claude Code(?:, Anthropic's official CLI for (?:Claude|coding)\.?)?[ \t]*(?:\r?\n)?/gi;

export function stripClaudeCodeIdentity(text) {
  if (typeof text !== "string" || !/you are claude code/i.test(text)) return text;
  return text.replace(CLAUDE_IDENTITY, "").trimStart();
}

// Client billing metadata must not become cached system instructions.
export function stripAnthropicBillingHeader(text) {
  if (typeof text !== "string") return "";
  return text.replace(/^x-anthropic-billing-header:[^\n]*(?:\r?\n)?/i, "");
}

// Collapse an OpenAI content-part array: a lone text part becomes a plain string,
// otherwise the array is returned as-is. Cache-aware targets retain marked blocks.
export function collapseTextParts(parts, opts = {}) {
  return parts.length === 1 && parts[0].type === OPENAI_BLOCK.TEXT
    && !(opts.preserveCacheControl && parts[0].cache_control) ? parts[0].text : parts;
}
