// Four ways memory surprises you. Run: npx tsx day-24/memory-pitfalls.ts
// Needs DATABASE_URL in the repo-root .env. It uses its own throwaway schemas and drops them at the end.
import { fileURLToPath } from "node:url";
import pg from "pg";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { buildMemoryAgent, threadConfig } from "./memory-agent.js";
import { makeTools } from "../day-23/tools.js";

for (const path of [fileURLToPath(new URL("../.env", import.meta.url)), ".env"]) {
  try { process.loadEnvFile(path); } catch { /* try the next place */ }
}
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

const schemas = ["pitfall_nosetup", "pitfall_main"];
const pool = new pg.Pool({ connectionString: url });
const drop = () => pool.query(schemas.map((s) => `drop schema if exists ${s} cascade;`).join(" "));
await drop();

const tools = makeTools() as never;
const say = (a: ReturnType<typeof buildMemoryAgent>, thread: string, text: string) =>
  a.invoke({ messages: [new HumanMessage(text)] }, threadConfig(thread));

try {
  // 1. Forgot saver.setup(): the tables do not exist yet.
  {
    const saver = PostgresSaver.fromConnString(url, { schema: "pitfall_nosetup" });
    const agent = buildMemoryAgent(fakeModel().respond(new AIMessage("hi")) as never, tools, saver);
    try { await say(agent, "t", "x"); console.log("1. no setup(): it worked?"); }
    catch (e) { console.log("1. no setup():", (e as Error).message.split("\n")[0]); }
    await saver.end();
  }

  const saver = PostgresSaver.fromConnString(url, { schema: "pitfall_main" });
  await saver.setup();

  // 2. Every turn sends the WHOLE history to the model.
  {
    const model = fakeModel();
    for (let i = 0; i < 4; i++) model.respond(new AIMessage(`answer ${i}`));
    const agent = buildMemoryAgent(model as never, tools, saver);
    for (let i = 0; i < 4; i++) await say(agent, "grow", `question ${i}`);
    console.log("2. messages sent to the model on turns 1-4:", model.calls.map((c) => c.messages.length).join(", "), "(1 of each is the system prompt)");
  }

  // 3. No thread_id.
  {
    const agent = buildMemoryAgent(fakeModel().respond(new AIMessage("hi")) as never, tools, saver);
    try { await agent.invoke({ messages: [new HumanMessage("x")] }); console.log("3. no thread_id: it worked?"); }
    catch (e) { console.log("3. no thread_id:", (e as Error).message.split("\n")[0].slice(0, 110)); }
  }

  // 4. The thread_id is the only key: whoever knows it reads the thread.
  {
    const model = fakeModel().respond(new AIMessage("Noted.")).respond(new AIMessage("(second user)"));
    const agent = buildMemoryAgent(model as never, tools, saver);
    await say(agent, "shared-id", "My secret is 1234.");
    const second = await say(agent, "shared-id", "Who am I?"); // a different "user", same thread_id
    console.log("4. second caller with the same thread_id sees", second.messages.length, "messages, including:", JSON.stringify(String(second.messages[0].content)));
  }

  await saver.end();
} finally {
  await drop();
  await pool.end();
}
