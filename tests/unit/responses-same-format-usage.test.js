import { describe, it, expect } from "vitest";
import { createSSETransformStreamWithLogger } from "../../open-sse/utils/stream.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

describe("Responses same-format stream usage", () => {
  it("extracts usage from response.completed", async () => {
    const raw = [
      'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1","status":"in_progress","output":[]}}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hi"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","status":"completed","usage":{"input_tokens":7,"output_tokens":13,"total_tokens":20}}}\n\n',
    ].join("");
    let seen = null;
    const ts = createSSETransformStreamWithLogger(
      FORMATS.OPENAI_RESPONSES,
      FORMATS.OPENAI_RESPONSES,
      "openai-compatible-responses-test",
      null, null, "m", "c1", { input: "Hi" },
      (content, usage) => { seen = { content, usage }; },
      null
    );
    const res = new Response(new Response(raw).body.pipeThrough(ts));
    const out = await res.text();
    expect(out).toContain("response.completed");
    expect(seen.usage).toMatchObject({ prompt_tokens: 7, completion_tokens: 13 });
  });
});
