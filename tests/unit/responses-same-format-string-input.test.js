import { describe, it, expect } from "vitest";
import "../translator/registerAll.js";
import { translateRequest } from "../../open-sse/translator/index.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

describe("same-format Responses request normalization", () => {
  it("normalizes a bare string input to a message-item array", () => {
    const out = translateRequest(
      FORMATS.OPENAI_RESPONSES,
      FORMATS.OPENAI_RESPONSES,
      "gpt-6.3-astra",
      { model: "gpt-6.3-astra", input: "Hi" },
      true
    );
    expect(out.input).toEqual([
      { type: "message", role: "user", content: [{ type: "input_text", text: "Hi" }] },
    ]);
  });

  it("keeps array input unchanged", () => {
    const input = [{ type: "message", role: "user", content: [{ type: "input_text", text: "Hi" }] }];
    const out = translateRequest(
      FORMATS.OPENAI_RESPONSES,
      FORMATS.OPENAI_RESPONSES,
      "gpt-6.3-astra",
      { model: "gpt-6.3-astra", input },
      true
    );
    expect(out.input).toBe(input);
  });

  it("forces stream to true when the client omitted it", () => {
    const out = translateRequest(
      FORMATS.OPENAI_RESPONSES,
      FORMATS.OPENAI_RESPONSES,
      "gpt-6.3-astra",
      { model: "gpt-6.3-astra", input: "Hi" },
      true
    );
    expect(out.stream).toBe(true);
  });
});
