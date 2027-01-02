import { test } from "node:test";
import assert from "node:assert/strict";
import { Command, MemorySaver } from "@langchain/langgraph";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { buildApprovalAgent, threadConfig } from "../day-26/approval-agent.js";
import { makeNoteTools, seedNotes } from "../day-26/notes-tools.js";
import { makeSubagentTool } from "../day-29/subagent-tool.js";
import { behaviours, behavioursFn, loopModel, slowDelete, sleep, toolCall, withStatus } from "./harness.js";
import { classifyFailure, DEFAULT_LIMITS, NODE_POLICIES, repairDanglingToolCalls, runConfig, runGuarded } from "./limits.js";
import { checkpointTable, describeThread } from "./inspect.js";
import { redact, redactInput, redactText, RunTracer } from "./trace.js";

const fast = { agent: { retryPolicy: { maxAttempts: 3, initialInterval: 5, jitter: false } } };
const input = (t = "go") => ({ messages: [new HumanMessage(t)] });
type Msgs = { messages: (AIMessage | ToolMessage)[] };

// ---- recursion limit ----
test("recursion limit: a looping model stops after about limit/2 model calls, with a typed failure", async () => {
  for (const [limit, calls] of [[5, 3], [6, 3], [7, 4], [25, 13]] as const) {
    const m = loopModel();
    const agent = buildApprovalAgent(m.model, makeNoteTools(seedNotes()), new MemorySaver());
    const r = await runGuarded(agent, input(), runConfig("t-loop-" + limit, { recursionLimit: limit }));
    assert.equal(r.status, "failed");
    assert.equal(r.status === "failed" && r.kind, "recursion-limit");
    assert.equal(m.calls(), calls, `limit ${limit}`);
  }
});

test("recursion limit: the thread is saved, and a stop between 'model asked' and 'tool ran' is repaired", async () => {
  const m = loopModel();
  const agent = buildApprovalAgent(m.model, makeNoteTools(seedNotes()), new MemorySaver());
  const cfg = runConfig("t-repair", { recursionLimit: 5 });
  const r = await runGuarded(agent, input(), cfg);
  assert.equal(r.status === "failed" && r.repaired, 1, "one unanswered list_notes call was answered");
  const d = await describeThread(agent, cfg);
  assert.equal(d.unansweredToolCalls, 0);
  assert.deepEqual(d.next, ["agent"]);
  assert.match(d.tail.at(-1)!, /Not run: the run hit its step limit/);
});

test("repair makes the thread usable again: the next model call sees an answer for every tool call it made", async () => {
  const m = behavioursFn((msgs) => {
    const asked = msgs.flatMap((x) => x.tool_calls ?? []).map((c) => c.id);
    const answered = new Set(msgs.filter((x) => x.getType() === "tool").map((x) => x.tool_call_id));
    const missing = asked.filter((id) => !answered.has(id));
    // like a real provider: a tool call without an answer is an error
    if (missing.length) throw new Error(`400 tool_use ids were found without tool_result blocks: ${missing.join(",")}`);
    return msgs.length > 9 ? new AIMessage("fine") : toolCall("c" + msgs.length, "list_notes");
  });
  const agent = buildApprovalAgent(m.model, makeNoteTools(seedNotes()), new MemorySaver());
  const first = await runGuarded(agent, input(), runConfig("t-usable", { recursionLimit: 5 }));
  assert.equal(first.status, "failed");
  const again = await runGuarded(agent, input("try again"), runConfig("t-usable", { recursionLimit: 25 }));
  assert.equal(again.status, "ok", "the second run is not rejected for a dangling tool call");
});

test("without the repair the same thread is rejected (this is what the repair is for)", async () => {
  const m = behavioursFn((msgs) => {
    const asked = msgs.flatMap((x) => x.tool_calls ?? []).map((c) => c.id);
    const answered = new Set(msgs.filter((x) => x.getType() === "tool").map((x) => x.tool_call_id));
    if (asked.some((id) => !answered.has(id))) throw new Error("400 tool_use without tool_result");
    return msgs.length > 9 ? new AIMessage("fine") : toolCall("c" + msgs.length, "list_notes");
  });
  const agent = buildApprovalAgent(m.model, makeNoteTools(seedNotes()), new MemorySaver());
  const cfg = runConfig("t-unrepaired", { recursionLimit: 5 });
  await assert.rejects(() => agent.invoke(input(), cfg), /Recursion limit/); // plain invoke: no repair
  await assert.rejects(() => agent.invoke(input("again"), runConfig("t-unrepaired")), /tool_use without tool_result/);
});

test("repair never runs a tool: a dangerous call waiting for approval is answered 'not run', the note stays", async () => {
  const notes = seedNotes();
  const m = loopModel("delete_note", { id: "n1" });
  const agent = buildApprovalAgent(m.model, makeNoteTools(notes), new MemorySaver());
  const cfg = runConfig("t-danger", { recursionLimit: 1 });
  const r = await runGuarded(agent, input(), cfg);
  assert.equal(r.status === "failed" && r.repaired, 1);
  assert.equal(notes.size, 3);
  assert.match((await describeThread(agent, cfg)).tail.at(-1)!, /Not run/);
});

test("repair does nothing when nothing is dangling, and nothing without a checkpointer", async () => {
  const withSaver = buildApprovalAgent(loopModel().model, makeNoteTools(seedNotes()), new MemorySaver());
  const r6 = await runGuarded(withSaver, input(), runConfig("t-norepair", { recursionLimit: 6 }));
  assert.equal(r6.status === "failed" && r6.repaired, 0, "limit 6 stops after the tools node, so every call has an answer");
  const noSaver = buildApprovalAgent(loopModel().model, makeNoteTools(seedNotes()));
  const r5 = await runGuarded(noSaver, input(), runConfig("t-nosaver", { recursionLimit: 5 }));
  assert.equal(r5.status === "failed" && r5.repaired, 0);
});

test("a stopped run can be continued with a higher limit: invoke(null)", async () => {
  const m = loopModel("list_notes", {}, 2);
  const agent = buildApprovalAgent(m.model, makeNoteTools(seedNotes()), new MemorySaver());
  const r = await runGuarded(agent, input(), runConfig("t-continue", { recursionLimit: 3 }));
  assert.equal(r.status, "failed");
  const out = (await agent.invoke(null, runConfig("t-continue", { recursionLimit: 25 }))) as Msgs;
  assert.equal(String(out.messages.at(-1)!.content), "finished");
});

// ---- retries ----
test("retry: 503 twice then ok succeeds on the third attempt", async () => {
  const b = behaviours([withStatus(503), withStatus(503), new AIMessage("hi")]);
  const agent = buildApprovalAgent(b.model, makeNoteTools(seedNotes()), new MemorySaver(), undefined, undefined, fast);
  const r = await runGuarded<Msgs>(agent, input(), runConfig("t-503"));
  assert.equal(r.status, "ok");
  assert.equal(b.calls(), 3);
});

test("retry: three failures end the run, after exactly maxAttempts calls", async () => {
  const b = behaviours([withStatus(503)]);
  const agent = buildApprovalAgent(b.model, makeNoteTools(seedNotes()), new MemorySaver(), undefined, undefined, fast);
  const r = await runGuarded(agent, input(), runConfig("t-503x3"));
  assert.equal(r.status === "failed" && r.kind, "error");
  assert.equal(b.calls(), 3);
});

test("retry: a 401 is not retried", async () => {
  const b = behaviours([withStatus(401, "invalid x-api-key"), new AIMessage("hi")]);
  const agent = buildApprovalAgent(b.model, makeNoteTools(seedNotes()), new MemorySaver(), undefined, undefined, fast);
  const r = await runGuarded(agent, input(), runConfig("t-401"));
  assert.equal(r.status, "failed");
  assert.equal(b.calls(), 1);
});

test("no policy, no retry: the first failure ends the run (nothing changed for Day 26's callers)", async () => {
  const b = behaviours([withStatus(503), new AIMessage("hi")]);
  const agent = buildApprovalAgent(b.model, makeNoteTools(seedNotes()), new MemorySaver());
  const r = await runGuarded(agent, input(), runConfig("t-nopolicy"));
  assert.equal(r.status, "failed");
  assert.equal(b.calls(), 1);
});

test("retry does not re-ask the person: a pause is not a failure and is not retried", async () => {
  const notes = seedNotes();
  const m = behaviours([toolCall("d1", "delete_note", { id: "n1" }), new AIMessage("deleted")]);
  const agent = buildApprovalAgent(m.model, makeNoteTools(notes), new MemorySaver(), undefined, undefined, { ...fast, tools: { timeout: 5000 } });
  const cfg = runConfig("t-pause");
  const r = await runGuarded<{ __interrupt__?: unknown[] }>(agent, input(), cfg);
  assert.equal(r.status === "ok" && r.result.__interrupt__?.length, 1);
  assert.equal(m.calls(), 1);
  assert.equal(notes.size, 3);
  const done = await runGuarded<Msgs>(agent, new Command({ resume: { action: "approve" } }), cfg);
  assert.equal(done.status, "ok");
  assert.equal(notes.size, 2);
});

// ---- timeouts ----
test("node timeout: a hanging model call fails the run with node-timeout", async () => {
  const b = behaviours(["hang", new AIMessage("late")]);
  const agent = buildApprovalAgent(b.model, makeNoteTools(seedNotes()), new MemorySaver(), undefined, undefined, { agent: { timeout: 80 } });
  const t0 = Date.now();
  const r = await runGuarded(agent, input(), runConfig("t-nt"));
  assert.equal(r.status === "failed" && r.kind, "node-timeout");
  assert.ok(Date.now() - t0 < 1500, "did not wait for the 5 s hang");
});

test("node timeout plus retry: the second attempt can succeed", async () => {
  const b = behaviours(["hang", new AIMessage("recovered")]);
  const agent = buildApprovalAgent(b.model, makeNoteTools(seedNotes()), new MemorySaver(), undefined, undefined, { agent: { timeout: 80, retryPolicy: { maxAttempts: 2, initialInterval: 5, jitter: false } } });
  const r = await runGuarded<Msgs>(agent, input(), runConfig("t-nt-retry"));
  assert.equal(r.status === "ok" && String(r.result.messages.at(-1)!.content), "recovered");
});

test("run deadline: the whole run is cut off by its AbortSignal", async () => {
  const b = behaviours(["hang"]);
  const agent = buildApprovalAgent(b.model, makeNoteTools(seedNotes()), new MemorySaver());
  const t0 = Date.now();
  const r = await runGuarded(agent, input(), runConfig("t-deadline", { runTimeoutMs: 120 }));
  assert.equal(r.status === "failed" && r.kind, "run-timeout");
  assert.ok(Date.now() - t0 < 1500);
});

test("the caller can cancel too: an outside signal ends the run as 'aborted'", async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(new Error("AbortError: user pressed stop")), 60);
  const agent = buildApprovalAgent(behaviours(["hang"]).model, makeNoteTools(seedNotes()), new MemorySaver());
  const r = await runGuarded(agent, input(), runConfig("t-abort", { signal: ac.signal }));
  assert.equal(r.status, "failed");
  assert.ok(r.status === "failed" && ["aborted", "error"].includes(r.kind));
});

test("TRAP, pinned: a node timeout does not stop a tool that ignores the signal. The delete still happens", async () => {
  const deleted: string[] = [];
  const m = behaviours([toolCall("d1", "delete_note", { id: "n1" }), new AIMessage("done")]);
  const agent = buildApprovalAgent(m.model, [slowDelete(250, false, deleted)], new MemorySaver(), new Set(["delete_note"]), undefined, { tools: { timeout: 80 } });
  const cfg = runConfig("t-zombie");
  await runGuarded(agent, input(), cfg);
  const r = await runGuarded(agent, new Command({ resume: { action: "approve" } }), cfg);
  assert.equal(r.status === "failed" && r.kind, "node-timeout", "the run was told the tool timed out");
  assert.deepEqual(deleted, [], "not yet");
  await sleep(400);
  assert.deepEqual(deleted, ["n1"], "and then it happened anyway");
  assert.equal(r.status === "failed" && r.repaired, 1);
  const last = ((await agent.getState(cfg)).values.messages as ToolMessage[]).at(-1)!;
  assert.match(String(last.content), /may or may not have completed/);
});

test("a tool that watches the signal is stopped by the node timeout: nothing is deleted", async () => {
  const deleted: string[] = [];
  const m = behaviours([toolCall("d1", "delete_note", { id: "n1" }), new AIMessage("done")]);
  const agent = buildApprovalAgent(m.model, [slowDelete(250, true, deleted)], new MemorySaver(), new Set(["delete_note"]), undefined, { tools: { timeout: 80 } });
  const cfg = runConfig("t-nozombie");
  await runGuarded(agent, input(), cfg);
  await runGuarded(agent, new Command({ resume: { action: "approve" } }), cfg);
  await sleep(400);
  assert.deepEqual(deleted, []);
});

// ---- limits inside a specialist ----
test("a specialist that loops: its recursion error reaches the supervisor as an error tool message, and the supervisor carries on", async () => {
  const specialist = buildApprovalAgent(loopModel().model, makeNoteTools(seedNotes()));
  const sup = behaviours([toolCall("a1", "ask_notes", { request: "list" }), new AIMessage("The notes agent got stuck.")]);
  const agent = buildApprovalAgent(sup.model, [makeSubagentTool({ name: "ask_notes", description: "n", agent: specialist })], new MemorySaver(), new Set());
  const r = await runGuarded<Msgs>(agent, input(), runConfig("t-spec-loop", { recursionLimit: 6 }));
  assert.equal(r.status, "ok");
  const msg = (r.status === "ok" ? r.result.messages : []).find((m) => ToolMessage.isInstance(m)) as ToolMessage;
  assert.equal(msg.status, "error");
  assert.match(String(msg.content), /Recursion limit of 6/);
});

// ---- tracer ----
test("tracer: records nodes, model calls, tool calls and token counts, and never the message text", async () => {
  const tracer = new RunTracer();
  const reply = new AIMessage({ content: "ok", usage_metadata: { input_tokens: 11, output_tokens: 3, total_tokens: 14 } });
  // a real fakeModel here (not behaviours()): behaviours() skips the callbacks a real chat model fires
  const m = fakeModel().respond(toolCall("c1", "list_notes")).respond(reply);
  const agent = buildApprovalAgent(m as never, makeNoteTools(seedNotes()), new MemorySaver());
  await agent.invoke(input("my-private-question-text"), runConfig("t-trace", { callbacks: [tracer] }));
  const s = tracer.summary();
  assert.deepEqual(Object.keys(s.nodes).sort(), ["agent", "tools"]);
  assert.equal(s.nodes.agent.runs, 2);
  assert.deepEqual(s.tools, { list_notes: 1 });
  assert.equal(s.llmCalls, 2);
  assert.deepEqual(s.tokens, { input: 11, output: 3 });
  assert.ok(!tracer.format().includes("my-private-question-text"));
  assert.ok(!tracer.jsonl().includes("Buy milk") || tracer.jsonl().includes("→"), "tool results are clipped, not the whole thing");
});

test("tracer: a pause is recorded as a pause, not as an error", async () => {
  const tracer = new RunTracer();
  const agent = buildApprovalAgent(behaviours([toolCall("d1", "delete_note", { id: "n1" }), new AIMessage("x")]).model, makeNoteTools(seedNotes()), new MemorySaver());
  await agent.invoke(input(), runConfig("t-trace-pause", { callbacks: [tracer] }));
  const s = tracer.summary();
  assert.equal(s.pauses, 1);
  assert.deepEqual(s.errors, []);
});

test("tracer: failures show up with their names, and the run still raises", async () => {
  const tracer = new RunTracer();
  const agent = buildApprovalAgent(behaviours([withStatus(503, "overloaded")]).model, makeNoteTools(seedNotes()), new MemorySaver());
  await assert.rejects(() => agent.invoke(input(), runConfig("t-trace-err", { callbacks: [tracer] })), /overloaded/);
  assert.match(tracer.summary().errors.join("\n"), /agent: Error: overloaded/);
});

test("tracer: a specialist's runs are nested under the supervisor's tool call", async () => {
  const tracer = new RunTracer();
  const specialist = buildApprovalAgent(behaviours([toolCall("s1", "list_notes"), new AIMessage("3 notes")]).model, makeNoteTools(seedNotes()));
  const agent = buildApprovalAgent(behaviours([toolCall("a1", "ask_notes", { request: "list" }), new AIMessage("ok")]).model, [makeSubagentTool({ name: "ask_notes", description: "n", agent: specialist })], new MemorySaver(), new Set());
  await agent.invoke(input(), runConfig("t-trace-nest", { callbacks: [tracer] }));
  const depthOf = (name: string) => tracer.events.filter((e) => e.name.startsWith(name)).map((e) => e.depth);
  assert.ok(Math.min(...depthOf("ask_notes")) < Math.min(...depthOf("list_notes")), "the specialist's own tool call is deeper than the supervisor's call to it");
  assert.deepEqual(Object.keys(tracer.summary().tools).sort(), ["ask_notes", "list_notes"]);
});

// ---- redaction ----
test("redaction: secrets in keys and in text are removed", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl";
  assert.equal(redactText(`Authorization: Bearer ${jwt}`), "Authorization: Bearer [redacted]");
  assert.equal(redactText(`token is ${jwt} ok`), "token is [redacted jwt] ok");
  assert.equal(redactText("key sk-ant-api03-abcDEF_123-xyz here"), "key [redacted key] here");
  assert.deepEqual(redact({ Authorization: "Bearer abc", nested: { password: "p", note: "hello", list: [{ accessToken: "t" }] } }), { Authorization: "[redacted]", nested: { password: "[redacted]", note: "hello", list: [{ accessToken: "[redacted]" }] } });
  const out = redactInput(JSON.stringify({ photoId: 11, headers: { authorization: `Bearer ${jwt}` } }));
  assert.equal(out, '{"photoId":11,"headers":{"authorization":"[redacted]"}}');
  assert.equal(redactInput(`not json, Bearer ${jwt}`), "not json, Bearer [redacted]");
});

test("redaction: a tool that is called with a token and returns one leaves neither in the trace", async () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl";
  const { tool } = await import("@langchain/core/tools");
  const z = await import("zod");
  const leaky = tool(async ({ authorization }: { authorization: string }) => `sent ${authorization} and got Bearer ${jwt}`, { name: "call_api", description: "x", schema: z.object({ authorization: z.string() }) });
  const tracer = new RunTracer();
  const agent = buildApprovalAgent(behaviours([toolCall("c1", "call_api", { authorization: `Bearer ${jwt}` }), new AIMessage("ok")]).model, [leaky], new MemorySaver(), new Set());
  await agent.invoke(input(), runConfig("t-leak", { callbacks: [tracer] }));
  for (const text of [tracer.format(), tracer.jsonl()]) {
    assert.ok(!text.includes("eyJ"), "no jwt");
    assert.ok(!/Bearer [^\[]/.test(text), "no bearer value");
  }
  assert.match(tracer.format(), /call_api/);
});

// ---- inspecting ----
test("inspect: a paused thread shows what it waits for, and the checkpoint table runs oldest to newest", async () => {
  const agent = buildApprovalAgent(behaviours([toolCall("d1", "delete_note", { id: "n1" }), new AIMessage("x")]).model, makeNoteTools(seedNotes()), new MemorySaver());
  const cfg = runConfig("t-inspect");
  await agent.invoke(input(), cfg);
  const d = await describeThread(agent, cfg);
  assert.deepEqual([d.next, d.waitingForAnswer, d.unansweredToolCalls], [["approval"], 1, 1]);
  const rows = await checkpointTable(agent, cfg);
  assert.match(rows[0], /step -1/);
  assert.match(rows.at(-1)!, /next=\["approval"\]/);
});

// ---- the helpers themselves ----
test("classifyFailure and runConfig", async () => {
  assert.equal(classifyFailure(new Error("boom")), "error");
  assert.equal(classifyFailure(Object.assign(new Error("x"), { name: "TimeoutError" })), "run-timeout");
  assert.equal(classifyFailure(Object.assign(new Error("x"), { name: "AbortError" })), "aborted");
  const c = runConfig("t");
  assert.equal(c.recursionLimit, DEFAULT_LIMITS.recursionLimit);
  assert.equal(c.configurable.thread_id, "t");
  assert.ok(c.signal instanceof AbortSignal && !c.signal.aborted);
  assert.equal(NODE_POLICIES.tools.retryPolicy, undefined, "the tools node is never retried: a retry would run the tool again");
});

test("repairDanglingToolCalls on a thread that does not exist or has no checkpointer returns 0", async () => {
  const agent = buildApprovalAgent(behaviours([new AIMessage("hi")]).model, makeNoteTools(seedNotes()));
  assert.equal(await repairDanglingToolCalls(agent, threadConfig("nothing"), "error"), 0);
});
