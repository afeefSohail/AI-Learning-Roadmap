import { test } from "node:test";
import assert from "node:assert/strict";
import { AIMessage, AIMessageChunk, ToolMessage } from "@langchain/core/messages";
import { createSseParser, formatEvent, type SseEvent } from "./sse.js";
import { toEvents } from "./events.js";

const parseAll = (chunks: string[]) => {
  const out: SseEvent[] = [];
  const p = createSseParser((e) => out.push(e));
  for (const c of chunks) p.push(c);
  return { out, pending: p.pending() };
};

test("formatEvent: one event, data on a single line even when the text has newlines", () => {
  assert.equal(formatEvent("token", { text: "a\nb" }), 'event: token\ndata: {"text":"a\\nb"}\n\n');
});

test("parser: two events in one chunk", () => {
  const { out } = parseAll([formatEvent("a", { n: 1 }) + formatEvent("b", { n: 2 })]);
  assert.deepEqual(out, [{ event: "a", data: { n: 1 } }, { event: "b", data: { n: 2 } }]);
});

test("parser: the same result however the bytes are cut", () => {
  const wire = formatEvent("start", { threadId: "t1" }) + formatEvent("token", { text: "héllo wörld" }) + formatEvent("done", {});
  const whole = parseAll([wire]).out;
  assert.equal(whole.length, 3);
  for (let cut = 1; cut < wire.length; cut++) {
    assert.deepEqual(parseAll([wire.slice(0, cut), wire.slice(cut)]).out, whole, `cut at ${cut}`);
  }
});

test("parser: an event is not emitted until its blank line arrives", () => {
  const { out, pending } = parseAll(['event: token\ndata: {"text":"hi"}\n']);
  assert.equal(out.length, 0);
  assert.equal(pending, 'event: token\ndata: {"text":"hi"}\n');
});

test("parser: CRLF line endings, comment lines and multi-line data", () => {
  const { out } = parseAll([": keep-alive\r\n\r\nevent: x\r\ndata: line1\r\ndata: line2\r\n\r\n"]);
  assert.deepEqual(out, [{ event: "x", data: "line1\nline2" }]);
});

test("toEvents: a node update becomes a step, with tool call names for the agent", () => {
  const ai = new AIMessage({ content: "", tool_calls: [{ id: "1", name: "delete_note", args: { id: "n1" } }] });
  assert.deepEqual(toEvents(["updates", { agent: { messages: [ai] } }]), [{ event: "step", data: { node: "agent", toolCalls: ["delete_note"] } }]);
  assert.deepEqual(toEvents(["updates", { tools: { messages: [new ToolMessage({ content: "x", tool_call_id: "1" })] } }]), [{ event: "step", data: { node: "tools" } }]);
  assert.deepEqual(toEvents(["updates", { approval: {} }]), [{ event: "step", data: { node: "approval" } }]);
});

test("toEvents: a pause is an interrupt event, not an error", () => {
  const payload = { question: "Approve?", calls: [{ id: "1", name: "delete_note", args: {}, dangerous: true }] };
  assert.deepEqual(toEvents(["updates", { __interrupt__: [{ id: "abc", value: payload }] }]), [{ event: "interrupt", data: { id: "abc", ...payload } }]);
});

test("toEvents: model text becomes a token (string or block list), empty text and tool-call chunks do not", () => {
  const meta = { langgraph_node: "agent" };
  assert.deepEqual(toEvents(["messages", [new AIMessageChunk({ content: "Hel" }), meta]]), [{ event: "token", data: { text: "Hel", node: "agent" } }]);
  assert.deepEqual(toEvents(["messages", [new AIMessageChunk({ content: [{ type: "text", text: "lo" }] }), meta]]), [{ event: "token", data: { text: "lo", node: "agent" } }]);
  assert.deepEqual(toEvents(["messages", [new AIMessageChunk({ content: "" }), meta]]), []);
});

test("toEvents: a tool message becomes a tool_result", () => {
  const m = new ToolMessage({ content: "Deleted note n1.", tool_call_id: "1", name: "delete_note" });
  assert.deepEqual(toEvents(["messages", [m, { langgraph_node: "tools" }]]), [{ event: "tool_result", data: { name: "delete_note", text: "Deleted note n1." } }]);
});
