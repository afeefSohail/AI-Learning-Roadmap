// Day 30 demo, no model and no network: a model that loops, stopped by the recursion limit, repaired, and traced.
// Run: npx tsx day-30/demo.ts
import { MemorySaver } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import { buildApprovalAgent } from "../day-26/approval-agent.js";
import { makeNoteTools, seedNotes } from "../day-26/notes-tools.js";
import { loopModel } from "./harness.js";
import { checkpointTable, describeThread } from "./inspect.js";
import { runConfig, runGuarded } from "./limits.js";
import { RunTracer } from "./trace.js";

const agent = buildApprovalAgent(loopModel("list_notes", {}, 4).model, makeNoteTools(seedNotes()), new MemorySaver());
const tracer = new RunTracer();
const cfg = runConfig("demo", { recursionLimit: 5, callbacks: [tracer] });

console.log("1. A model that keeps asking for list_notes, with a recursion limit of 5:");
const r = await runGuarded(agent, { messages: [new HumanMessage("List my notes.")] }, cfg);
if (r.status === "failed") console.log(`   stopped: ${r.kind}. ${r.message}\n   tool calls answered by the repair: ${r.repaired}`);

console.log("\n2. Where the thread is now:");
console.log("  ", JSON.stringify(await describeThread(agent, cfg), null, 2).replace(/\n/g, "\n   "));

console.log("\n3. The saved checkpoints, oldest first:");
for (const row of await checkpointTable(agent, cfg)) console.log("  ", row);

console.log("\n4. The same run as the tracer saw it:");
console.log(tracer.format().split("\n").map((l) => "   " + l).join("\n"));
console.log("   summary:", JSON.stringify(tracer.summary()));

console.log("\n5. Continue the same thread with a higher limit:");
const again = await runGuarded<{ messages: { content: unknown }[] }>(agent, null, runConfig("demo", { recursionLimit: 25 }));
console.log("  ", again.status === "ok" ? `finished: "${String(again.result.messages.at(-1)?.content)}"` : `failed: ${again.kind}`);
process.exit(0);
