// Day 26: the approval agent with a real model and a real question in the terminal.
// Needs ANTHROPIC_API_KEY in the repo-root .env (same as earlier days).
// npx tsx day-26/run.ts "Delete the note about milk"
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { ChatAnthropic } from "@langchain/anthropic";
import { MemorySaver } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import { buildApprovalAgent, threadConfig } from "./approval-agent.js";
import { drive, parseAnswer, textOf } from "./drive.js";
import { makeNoteTools, seedNotes } from "./notes-tools.js";

for (const path of [fileURLToPath(new URL("../.env", import.meta.url)), ".env"]) {
  try { process.loadEnvFile(path); } catch { /* not there: try the next place */ }
}
if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");

const store = seedNotes();
const model = new ChatAnthropic({ model: process.env.MODEL ?? "claude-haiku-5-5", maxTokens: 500 }); // no temperature: this model rejects it
const agent = buildApprovalAgent(model, makeNoteTools(store), new MemorySaver());
const rl = createInterface({ input: process.stdin, output: process.stdout });

const question = process.argv[2] ?? "Delete the note about milk.";
console.log(`Notes before: ${[...store.keys()].join(", ")}\nQ: ${question}`);

const out = await drive(agent, { messages: [new HumanMessage(question)] }, threadConfig("run-1"), async (payload) => {
  const p = payload as { calls: { name: string; args: unknown; dangerous: boolean }[] };
  console.log("\nThe agent wants to run:");
  for (const c of p.calls) console.log(`  ${c.dangerous ? "[needs approval]" : "[safe]"} ${c.name}(${JSON.stringify(c.args)})`);
  return parseAnswer(await rl.question("y = approve, n = reject, e <id> = edit the id > "));
});
rl.close();

console.log(`\nAnswer: ${textOf(out.messages.at(-1)?.content).slice(0, 300)}`);
console.log(`Notes after: ${[...store.keys()].join(", ")}`);