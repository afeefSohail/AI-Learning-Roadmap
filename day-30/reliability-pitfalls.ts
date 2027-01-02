// Day 30: what the limits really do. Scripted models, no network. Run: npx tsx day-30/reliability-pitfalls.ts
import { Command, MemorySaver } from "@langchain/langgraph";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { buildApprovalAgent } from "../day-26/approval-agent.js";
import { makeNoteTools, seedNotes } from "../day-26/notes-tools.js";
import { makeSubagentTool } from "../day-29/subagent-tool.js";
import { behaviours, loopModel, slowDelete, sleep, toolCall, withStatus } from "./harness.js";
import { runConfig, runGuarded } from "./limits.js";
import { describeThread } from "./inspect.js";
import { RunTracer } from "./trace.js";

const input = (t = "go") => ({ messages: [new HumanMessage(t)] });
const quiet = { agent: { retryPolicy: { maxAttempts: 3, initialInterval: 5, jitter: false, logWarning: false } } };

console.log("PROBE 1: the recursion limit and how many model calls it allows");
for (const limit of [3, 5, 6, 7, 25]) {
  const m = loopModel();
  const agent = buildApprovalAgent(m.model, makeNoteTools(seedNotes()), new MemorySaver());
  const cfg = runConfig("p1-" + limit, { recursionLimit: limit });
  await agent.invoke(input(), cfg).catch(() => undefined);
  const d = await describeThread(agent, cfg);
  console.log(`  limit ${String(limit).padStart(2)}: model calls ${String(m.calls()).padStart(2)}, saved messages ${String(d.messages).padStart(2)}, next ${JSON.stringify(d.next)}, tool calls nobody answered ${d.unansweredToolCalls}`);
}

console.log("PROBE 2: the saved thread after a stop, with and without the repair, then a new message on the same thread");
for (const repair of [false, true]) {
  const m = behavioursFn();
  const agent = buildApprovalAgent(m.model, makeNoteTools(seedNotes()), new MemorySaver());
  const cfg = runConfig("p2-" + repair, { recursionLimit: 5 });
  if (repair) await runGuarded(agent, input(), cfg); else await agent.invoke(input(), cfg).catch(() => undefined);
  const next = await runGuarded(agent, input("try again"), runConfig("p2-" + repair)).then((r) => (r.status === "ok" ? "ok" : `FAILED: ${r.message.slice(0, 60)}`));
  console.log(`  repair=${repair}: next run on that thread -> ${next}`);
}

console.log("PROBE 3: retries (maxAttempts 3). Provider-style errors");
for (const [label, steps] of [
  ["503, 503, then ok", [withStatus(503), withStatus(503), new AIMessage("hi")]],
  ["503 x3", [withStatus(503)]],
  ["529 (overloaded), then ok", [withStatus(529), new AIMessage("hi")]],
  ["401 (bad key), then ok", [withStatus(401, "invalid x-api-key"), new AIMessage("hi")]],
  ["400 (bad request), then ok", [withStatus(400, "bad request"), new AIMessage("hi")]],
  ["429 (rate limit), then ok", [withStatus(429, "rate limited"), new AIMessage("hi")]],
  ["plain Error, then ok", [new Error("socket hang up"), new AIMessage("hi")]],
] as const) {
  const b = behaviours([...steps]);
  const agent = buildApprovalAgent(b.model, makeNoteTools(seedNotes()), new MemorySaver(), undefined, undefined, quiet);
  const r = await runGuarded(agent, input(), runConfig("p3-" + label));
  console.log(`  ${label.padEnd(28)} -> ${r.status === "ok" ? "ok" : "failed"}, model calls ${b.calls()}`);
}

console.log("PROBE 4: a hanging model call. Node timeout 100 ms, run deadline 150 ms");
for (const [label, policies, runTimeoutMs] of [["node timeout only", { agent: { timeout: 100 } }, 10_000], ["node timeout + 1 retry", { agent: { timeout: 100, retryPolicy: { maxAttempts: 2, initialInterval: 5, jitter: false, logWarning: false } } }, 10_000], ["run deadline only", {}, 150]] as const) {
  const b = behaviours(["hang", new AIMessage("recovered")]);
  const agent = buildApprovalAgent(b.model, makeNoteTools(seedNotes()), new MemorySaver(), undefined, undefined, policies);
  const t0 = Date.now();
  const r = await runGuarded(agent, input(), runConfig("p4-" + label, { runTimeoutMs }));
  console.log(`  ${label.padEnd(24)} -> ${r.status === "ok" ? "ok (recovered)" : r.kind}, after ${Date.now() - t0} ms, model calls ${b.calls()}`);
}

console.log("PROBE 5: a delete that takes 300 ms, tools-node timeout 100 ms. Was the note deleted?");
for (const respectSignal of [false, true]) {
  const deleted: string[] = [];
  const m = behaviours([toolCall("d1", "delete_note", { id: "n1" }), new AIMessage("done")]);
  const agent = buildApprovalAgent(m.model, [slowDelete(300, respectSignal, deleted)], new MemorySaver(), new Set(["delete_note"]), undefined, { tools: { timeout: 100 } });
  const cfg = runConfig("p5-" + respectSignal);
  await runGuarded(agent, input(), cfg);
  const r = await runGuarded(agent, new Command({ resume: { action: "approve" } }), cfg);
  const atTimeout = deleted.length;
  await sleep(450);
  console.log(`  tool watches the signal: ${String(respectSignal).padEnd(5)} -> run says ${r.status === "failed" ? r.kind : "ok"}; deleted at that moment: ${atTimeout}; deleted 450 ms later: ${JSON.stringify(deleted)}`);
}

console.log("PROBE 6: a specialist that loops forever, under a supervisor with limit 6");
{
  const specialist = buildApprovalAgent(loopModel().model, makeNoteTools(seedNotes()));
  const sup = behaviours([toolCall("a1", "ask_notes", { request: "list" }), new AIMessage("The notes agent got stuck.")]);
  const agent = buildApprovalAgent(sup.model, [makeSubagentTool({ name: "ask_notes", description: "n", agent: specialist })], new MemorySaver(), new Set());
  const r = await runGuarded<{ messages: (AIMessage | ToolMessage)[] }>(agent, input(), runConfig("p6", { recursionLimit: 6 }));
  const t = r.status === "ok" ? (r.result.messages.find((m) => ToolMessage.isInstance(m)) as ToolMessage) : undefined;
  console.log(`  supervisor run: ${r.status}; the tool message the supervisor got: [${t?.status}] ${String(t?.content).split("\n")[0]}`);
}

console.log("PROBE 7: a limit stop is a pause, not a verdict: invoke(null) with a bigger limit continues the same loop");
{
  const m = loopModel("list_notes", {}, 6);
  const agent = buildApprovalAgent(m.model, makeNoteTools(seedNotes()), new MemorySaver());
  await runGuarded(agent, input(), runConfig("p7", { recursionLimit: 5 }));
  const first = m.calls();
  const r = await runGuarded<{ messages: { content: unknown }[] }>(agent, null, runConfig("p7", { recursionLimit: 25 }));
  console.log(`  after the stop: ${first} model calls; after continuing: ${m.calls()} model calls, ${r.status === "ok" ? "finished: " + String(r.result.messages.at(-1)?.content) : "failed"}`);
}

console.log("PROBE 8: what the tracer prints for a run with a secret in a tool call");
{
  const { tool } = await import("@langchain/core/tools");
  const z = await import("zod");
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl";
  const api = tool(async ({ authorization }: { authorization: string }) => `ok, sent ${authorization}`, { name: "call_api", description: "x", schema: z.object({ authorization: z.string() }) });
  const tracer = new RunTracer();
  const m = fakeModel().respond(toolCall("c1", "call_api", { authorization: `Bearer ${jwt}` })).respond(new AIMessage({ content: "done", usage_metadata: { input_tokens: 120, output_tokens: 8, total_tokens: 128 } }));
  const agent = buildApprovalAgent(m as never, [api], new MemorySaver(), new Set());
  await agent.invoke(input("a private question"), runConfig("p8", { callbacks: [tracer] }));
  console.log(tracer.format().split("\n").map((l) => "  " + l).join("\n"));
  console.log("  summary:", JSON.stringify(tracer.summary()));
}

// A model for probe 2: asks for a tool until it has seen 10 messages. It refuses a thread with a tool call nobody answered, like a provider does.
function behavioursFn() {
  return loopModelStrict();
}
function loopModelStrict() {
  const model = fakeModel();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (model as any).bindTools = () => ({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    invoke: async (msgs: any[]) => {
      const asked = msgs.flatMap((x) => x.tool_calls ?? []).map((c: { id: string }) => c.id);
      const answered = new Set(msgs.filter((x) => x.getType() === "tool").map((x) => x.tool_call_id));
      if (asked.some((id: string) => !answered.has(id))) throw new Error("400 tool_use ids were found without tool_result blocks");
      return msgs.length > 9 ? new AIMessage("fine") : toolCall("c" + msgs.length, "list_notes");
    },
  });
  return { model: model as never };
}
process.exit(0);
