import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  handleChatCore: vi.fn(),
  getProviderCredentials: vi.fn(),
  getSettings: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  getProviderNodes: async () => [],
  getModelAliases: async () => ({}),
  getComboByName: async () => null,
  getCombos: async () => [],
  getProviderConnections: async () => [],
  getProviderConnectionById: async () => null,
  getCustomModels: async () => [],
}));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async () => null }));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn(), appendRequestLog: vi.fn(), saveRequestDetail: vi.fn() }));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.getProviderCredentials,
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: false })),
  clearAccountError: vi.fn(),
  extractApiKey: () => "client-key",
  isValidApiKey: async () => true,
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({
  checkAndRefreshToken: async (_p, c) => c,
  updateProviderCredentials: vi.fn(),
}));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.handleChatCore }));
vi.mock("@/sse/services/keyAccess.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getKeyAccessContext: async () => ({ restricted: false }),
    enforceKeyAccess: async () => null,
  };
});

const { handleChat } = await import("../../src/sse/handlers/chat.js");

describe("linked preset replaces client headers in chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSettings.mockResolvedValue({
      requireApiKey: false,
      providerOverrides: { openai: { headers: { "X-Provider": "cfg" } } },
      customHeaderPresets: [{
        id: "preset-1",
        enabled: true,
        headers: [
          { key: "User-Agent", value: "preset-ua/1.0" },
          { key: "Anthropic-Beta", value: "preset-beta-1" },
          { key: "X-Preset", value: "yes" },
        ],
      }],
      providerPresetLinks: { openai: "preset-1" },
    });
    mocks.getProviderCredentials.mockResolvedValue({ connectionId: "conn", connectionName: "openai" });
    mocks.handleChatCore.mockResolvedValue({ success: true, response: new Response("ok") });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends preset headers to chatCore instead of client headers", async () => {
    const req = new Request("http://localhost/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "client-secret/9.9",
        "X-Client": "leak",
        "Anthropic-Beta": "client-beta",
        "x-9r-custom-headers": JSON.stringify({ "X-Explicit": "leak" }),
      },
      body: JSON.stringify({ model: "openai/gpt-4o", messages: [{ role: "user", content: "hi" }] }),
    });

    const res = await handleChat(req);
    expect(res.status).toBe(200);
    expect(mocks.handleChatCore).toHaveBeenCalledTimes(1);
    const call = mocks.handleChatCore.mock.calls[0][0];
    expect(call.userAgent).toBe("preset-ua/1.0");
    expect(call.providerOverrides.linkedPreset).toBe(true);
    expect(call.providerOverrides.headers["X-Preset"]).toBe("yes");
    expect(call.providerOverrides.headers["User-Agent"]).toBe("preset-ua/1.0");
    expect(call.providerOverrides.headers["X-Provider"]).toBe("cfg");
    expect(call.providerOverrides.headers["X-Client"]).toBeUndefined();
    expect(call.providerOverrides.headers["X-Explicit"]).toBeUndefined();
    const raw = call.clientRawRequest.headers;
    expect(raw["user-agent"]).toBe("preset-ua/1.0");
    expect(raw["x-preset"]).toBe("yes");
    expect(raw["x-client"]).toBeUndefined();
    expect(raw["anthropic-beta"]).toBe("preset-beta-1");
    expect(raw["x-9r-custom-headers"]).toBeUndefined();
  });

  it("keeps client headers when no preset is linked", async () => {
    mocks.getSettings.mockResolvedValue({
      requireApiKey: false,
      providerOverrides: {},
      customHeaderPresets: [],
      providerPresetLinks: {},
    });
    const req = new Request("http://localhost/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "client-ua/1.0",
        "X-Client": "keep",
      },
      body: JSON.stringify({ model: "openai/gpt-4o", messages: [{ role: "user", content: "hi" }] }),
    });
    await handleChat(req);
    const call = mocks.handleChatCore.mock.calls[0][0];
    expect(call.userAgent).toBe("client-ua/1.0");
    expect(call.providerOverrides.linkedPreset).toBe(false);
    expect(call.clientRawRequest.headers["x-client"]).toBe("keep");
  });
});
