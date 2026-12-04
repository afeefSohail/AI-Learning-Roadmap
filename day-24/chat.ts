// One message per process, so every run is a "restart".
//   npx tsx day-24/chat.ts <thread-id> "your message"
// Needs ANTHROPIC_API_KEY and DATABASE_URL in the repo-root .env.
import { fileURLToPath } from "node:url";
import { ChatAnthropic } from "@langchain/anthropic";
import { HumanMessage } from "@langchain/core/messages";
import { buildMemoryAgent, threadConfig } from "./memory-agent.js";
import { makePostgresSaver } from "./postgres.js";
import { makeTools } from "../day-23/tools.js";

for (const path of [fileURLToPath(new URL("../.env", import.meta.url)), ".env"]) {
  try { process.loadEnvFile(path); } catch { /* try the next place */ }
}
const [threadId, ...rest] = process.argv.slice(2);
const text = rest.join(" ");
if (!threadId || !text) throw new Error('Usage: npx tsx day-24/chat.ts <thread-id> "message"');
if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");

const saver = await makePostgresSaver(process.env.DATABASE_URL);
try {
  const model = new ChatAnthropic({ model: process.env.MODEL ?? "claude-haiku-5-5", maxTokens: 500 });
  const agent = buildMemoryAgent(model, makeTools(), saver);
  const out = await agent.invoke({ messages: [new HumanMessage(text)] }, threadConfig(threadId));
  console.log(`[thread ${threadId}, ${out.messages.length} messages saved]`);
  console.log(String(out.messages.at(-1)?.content));
} finally {
  await saver.end(); // without this the open connection keeps the process alive
}
