// Look inside a saved thread: npx tsx day-24/history.ts <thread-id>
// Shows the current messages and the checkpoint history (newest first). No model needed.
import { fileURLToPath } from "node:url";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { buildMemoryAgent, threadConfig } from "./memory-agent.js";
import { makePostgresSaver } from "./postgres.js";
import { makeTools } from "../day-23/tools.js";

for (const path of [fileURLToPath(new URL("../.env", import.meta.url)), ".env"]) {
  try { process.loadEnvFile(path); } catch { /* try the next place */ }
}
// A message's content is a string, or a list of blocks (text, tool requests) when the model asks for tools.
function show(m: BaseMessage): string {
  const text = typeof m.content === "string"
    ? m.content
    : m.content.map((b) => ("text" in b && typeof b.text === "string" ? b.text : "")).join("").trim();
  const calls = AIMessage.isInstance(m) ? (m.tool_calls ?? []).map((c) => `${c.name}(${JSON.stringify(c.args)})`) : [];
  return [text, ...calls.map((c) => `-> tool call: ${c}`)].filter(Boolean).join("  ").slice(0, 100);
}

const threadId = process.argv[2];
if (!threadId) throw new Error("Usage: npx tsx day-24/history.ts <thread-id>");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");

const saver = await makePostgresSaver(process.env.DATABASE_URL);
try {
  // The model is never called here, so a fake one is enough to build the graph.
  const agent = buildMemoryAgent(fakeModel() as never, makeTools() as never, saver);
  const snap = await agent.getState(threadConfig(threadId));
  console.log(`messages in thread "${threadId}": ${snap.values.messages?.length ?? 0}   next: [${snap.next.join(", ")}]`);
  for (const m of snap.values.messages ?? []) console.log(`  ${m.getType().padEnd(5)} ${show(m)}`);
  console.log("\ncheckpoints (newest first):");
  for await (const s of agent.getStateHistory(threadConfig(threadId))) {
    console.log(`  step ${String(s.metadata?.step).padStart(2)}  messages=${s.values.messages?.length ?? 0}  next=[${s.next.join(", ")}]`);
  }
} finally {
  await saver.end();
}