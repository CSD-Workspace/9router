import { describe, it, expect } from "vitest";
import "../translator/registerAll.js";
import { translateRequest } from "../../open-sse/translator/index.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

const IDENTITY = "You are Claude Code, Anthropic's official CLI for Claude.";

describe("Claude Code identity never reaches Responses instructions", () => {
  // Some Responses gateways answer 403 client_not_allowed when `instructions`
  // carry this sentence, regardless of headers.
  it("drops the identity line on the claude → responses path", () => {
    const out = translateRequest(FORMATS.CLAUDE, FORMATS.OPENAI_RESPONSES, "gpt-6.3-astra", {
      stream: true,
      system: [
        { type: "text", text: IDENTITY },
        { type: "text", text: "Keep answers short." },
      ],
      messages: [{ role: "user", content: "hi" }],
    }, true);

    expect(out.instructions).not.toContain("You are Claude Code");
    expect(out.instructions).toContain("Keep answers short.");
  });

  it("drops the identity line on the same-format responses path", () => {
    const out = translateRequest(FORMATS.OPENAI_RESPONSES, FORMATS.OPENAI_RESPONSES, "gpt-6.3-astra", {
      model: "gpt-6.3-astra",
      input: "hi",
      instructions: `${IDENTITY}\nFollow the repo rules.`,
    }, true);

    expect(out.instructions).not.toContain("You are Claude Code");
    expect(out.instructions).toContain("Follow the repo rules.");
  });

  it("leaves unrelated instructions untouched", () => {
    const out = translateRequest(FORMATS.OPENAI_RESPONSES, FORMATS.OPENAI_RESPONSES, "gpt-6.3-astra", {
      model: "gpt-6.3-astra",
      input: "hi",
      instructions: "You are a helpful assistant.",
    }, true);

    expect(out.instructions).toBe("You are a helpful assistant.");
  });
});
