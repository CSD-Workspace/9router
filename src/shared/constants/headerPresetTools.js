/**
 * Registry of CLI/Extension clients that a Custom Headers Preset can simulate.
 * Add a new tool here — UI select, version check and header sync pick it up automatically.
 *
 * source: { type: "npm", package } | { type: "github", repo }  — official release source (built-in presets only)
 * versionHeaders(version): headers whose value MUST follow the simulated upstream version.
 * defaultHeaders(version): initial header set when the preset is created.
 */

const CLAUDE_BETA =
  "claude-code-20250219,oauth-2025-04-20,interleaved-thinking-2025-05-14,context-management-2025-06-27,prompt-caching-scope-2026-01-05,advanced-tool-use-2025-11-20,effort-2025-11-24,structured-outputs-2025-12-15,fast-mode-2026-02-01,redact-thinking-2026-02-12,token-efficient-tools-2026-03-28";

const claudeStainlessHeaders = {
  "X-Stainless-Lang": "js",
  "X-Stainless-Package-Version": "0.80.0",
  "X-Stainless-Runtime": "node",
  "X-Stainless-Runtime-Version": "v24.14.0",
  "X-Stainless-Retry-Count": "0",
  "X-Stainless-Timeout": "600",
  "X-Stainless-Helper-Method": "stream",
  "X-Stainless-Os": "Windows",
  "X-Stainless-Arch": "x64",
};

export const CLIENT_TOOLS = {
  "claude-code": {
    label: "Claude Code",
    source: { type: "npm", package: "@anthropic-ai/claude-code" },
    defaultVersion: "2.1.337",
    versionHeaders: (v) => ({
      "User-Agent": `claude-cli/${v} (external, sdk-cli)`,
    }),
    defaultHeaders: (v) => ({
      "User-Agent": `claude-cli/${v} (external, sdk-cli)`,
      Accept: "application/json",
      "Accept-Encoding": "gzip, deflate, br, zstd",
      "X-App": "cli",
      "Anthropic-Version": "2023-06-01",
      "Anthropic-Beta": CLAUDE_BETA,
      "Anthropic-Dangerous-Direct-Browser-Access": "true",
      ...claudeStainlessHeaders,
    }),
  },
  opencode: {
    label: "OpenCode",
    source: { type: "npm", package: "opencode-ai" },
    defaultVersion: "1.19.6",
    versionHeaders: (v) => ({
      "User-Agent": `opencode/${v}`,
    }),
    defaultHeaders: (v) => ({
      "User-Agent": `opencode/${v}`,
      Accept: "text/event-stream, application/json",
      "Accept-Encoding": "gzip, deflate, br",
    }),
  },
  codex: {
    label: "Codex CLI",
    source: { type: "npm", package: "@openai/codex" },
    defaultVersion: "0.180.0",
    versionHeaders: (v) => ({
      "User-Agent": `codex_cli_rs/${v}`,
      version: v,
    }),
    defaultHeaders: (v) => ({
      "User-Agent": `codex_cli_rs/${v}`,
      originator: "codex_cli_rs",
      version: v,
      "OpenAI-Beta": "responses=experimental",
      Accept: "text/event-stream",
    }),
  },
  cline: {
    label: "Cline",
    source: { type: "github", repo: "cline/cline" },
    defaultVersion: "4.1.30",
    versionHeaders: (v) => ({
      "User-Agent": `Cline/${v} (external, cline)`,
      "X-CLIENT-VERSION": v,
      "X-CORE-VERSION": v,
    }),
    defaultHeaders: (v) => ({
      "User-Agent": `Cline/${v} (external, cline)`,
      "X-App": "cline",
      "HTTP-Referer": "https://cline.bot",
      "X-Title": "Cline",
      "X-CLIENT-TYPE": "cline",
      "X-CLIENT-VERSION": v,
      "X-CORE-VERSION": v,
      "X-IS-MULTIROOT": "false",
      "X-PLATFORM": "win32",
      "X-PLATFORM-VERSION": "win32",
    }),
  },
  "roo-code": {
    label: "Roo Code",
    source: { type: "github", repo: "RooCodeInc/Roo-Code" },
    defaultVersion: "3.54.0",
    versionHeaders: (v) => ({
      "User-Agent": `Roo-Code/${v} (external, roo)`,
    }),
    defaultHeaders: (v) => ({
      "User-Agent": `Roo-Code/${v} (external, roo)`,
      "X-App": "roo-code",
      "HTTP-Referer": "https://roocode.com",
      "X-Title": "Roo Code",
    }),
  },
};

const FALLBACK_TOOL = {
  label: "Unknown",
  defaultVersion: "1.0.0",
  versionHeaders: null,
  defaultHeaders: () => ({}),
};

export function getTool(toolId) {
  return CLIENT_TOOLS[toolId] || FALLBACK_TOOL;
}

export function headersToRows(headers) {
  return Object.entries(headers || {})
    .filter(([key]) => key)
    .map(([key, value]) => ({ key, value: String(value) }));
}

export function rowsToHeaders(rows) {
  const out = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row && typeof row.key === "string" && row.key.trim()) {
      out[row.key.trim()] = row.value == null ? "" : String(row.value);
    }
  }
  return out;
}

/**
 * The default preset list, seeded into settings on first read.
 */
export const DEFAULT_HEADER_PRESETS = [
  {
    id: "claude-code",
    name: "Claude Code CLI",
    description: "Spoof Claude Code CLI",
    tool: "claude-code",
    enabled: true,
  },
  {
    id: "opencode",
    name: "OpenCode",
    description: "Spoof OpenCode client",
    tool: "opencode",
    enabled: true,
  },
  {
    id: "codex",
    name: "Codex CLI",
    description: "Spoof Codex CLI client",
    tool: "codex",
    enabled: true,
  },
  {
    id: "cline",
    name: "Cline",
    description: "Spoof Cline VS Code extension",
    tool: "cline",
    enabled: true,
  },
  {
    id: "roo-code",
    name: "Roo Code",
    description: "Spoof Roo Code extension",
    tool: "roo-code",
    enabled: true,
  },
].map((preset) => {
  const tool = getTool(preset.tool);
  return {
    ...preset,
    builtin: true,
    upstreamVersion: tool.defaultVersion,
    headers: headersToRows(tool.defaultHeaders(tool.defaultVersion)),
  };
});
