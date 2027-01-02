// Day 30: the Day 26 notes agent with a real model and the Day 30 guards. Needs ANTHROPIC_API_KEY in the repo-root .env.
//   npx tsx day-30/run.ts "List my notes, then delete note n1."
// Environment (all optional):
//   RECURSION_LIMIT=6      stop after this many steps (default 25). Try 3 to see the stop and the repair.
//   RUN_TIMEOUT_MS=60000   deadline for each run (default 120000)
//   MODEL_RETRIES=0        the SDK's own retries inside the model. The graph retries on top of that (default 0)
//   TRACE=1                print the timeline and the summary at the end
//   TRACE_FILE=trace.jsonl write the redacted trace to a file (add it to .gitignore if you keep it)
import { createInterface } from "node:readline/promises";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ChatAnthropic } from "@langchain/anthropic";
import { Command, MemorySaver } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import { buildApprovalAgent } from "../day-26/approval-agent.js";
import { textOf } from "../day-26/drive.js";
import { makeNoteTools, seedNotes } from "../day-26/notes-tools.js";
import { parseApproval } from "../day-28/elicit.js";
import { checkpointTable, describeThread } from "./inspect.js";
import { NODE_POLICIES, runConfig, runGuarded } from "./limits.js";
import { RunTracer } from "./trace.js";

for (const path of [fileURLToPath(new URL("../.env", import.meta.url)), ".env"]) {
  try { process.loadEnvFile(path); } catch { /* not there: try the next place */ }
}
if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");

const notes = seedNotes();
const model = new ChatAnthropic({ model: process.env.MODEL ?? "claude-haiku-5-5", maxTokens: 400, maxRetries: Number(process.env.MODEL_RETRIES ?? 0) }); // no temperature: this model rejects it
const agent = buildApprovalAgent(model, makeNoteTools(notes), new MemorySaver(), undefined, undefined, NODE_POLICIES);
const tracer = new RunTracer();
const cfg = () => runConfig("run-1", { recursionLimit: Number(process.env.RECURSION_LIMIT ?? 25), runTimeoutMs: Number(process.env.RUN_TIMEOUT_MS ?? 120_000), callbacks: [tracer] });
const rl = createInterface({ input: process.stdin, output: process.stdout });

const question = process.argv[2] ?? "List my notes, then delete note n1.";
console.log(`Notes before: ${[...notes.keys()].join(", ")}\nQ: ${question}\n`);
try {
  let r = await runGuarded<{ messages: { content: unknown }[]; __interrupt__?: { value: { calls: { name: string; args: unknown }[] } }[] }>(agent, { messages: [new HumanMessage(question)] }, cfg());
  while (r.status === "ok" && r.result.__interrupt__?.length) {
    for (const c of r.result.__interrupt__[0].value.calls) console.log(`Question: it wants to run ${c.name}(${JSON.stringify(c.args)})`);
    const decision = parseApproval(await rl.question("y = approve, n = reject > "));
    r = await runGuarded(agent, new Command({ resume: decision }), cfg());
  }
  if (r.status === "ok") console.log(`\nAnswer: ${textOf(r.result.messages.at(-1)?.content).slice(0, 300)}`);
  else console.log(`\nStopped: ${r.kind}. ${r.message}\nTool calls answered by the repair: ${r.repaired}\n${JSON.stringify(await describeThread(agent, cfg()), null, 2)}`);
  console.log(`Notes after: ${[...notes.keys()].join(", ")}`);
} finally {
  rl.close();
  if (process.env.TRACE || process.env.TRACE_FILE) {
    console.log(`\nTrace:\n${tracer.format()}\n${JSON.stringify(tracer.summary())}`);
    console.log("\nCheckpoints:\n" + (await checkpointTable(agent, cfg())).join("\n"));
  }
  if (process.env.TRACE_FILE) writeFileSync(process.env.TRACE_FILE, tracer.jsonl() + "\n");
}
process.exit(0);
