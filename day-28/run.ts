// Day 28: the approval agent with a real model and your MCP server.
// Needs ANTHROPIC_API_KEY in the repo-root .env. Two ways to point it at a server:
//   MOCK=1 npx tsx day-28/run.ts            starts the Day 20 mock API and the streaming server inside this process (token-a)
//   MCP_TOKEN=... npx tsx day-28/run.ts     uses a server you started (MCP_URL, default http://127.0.0.1:3334/mcp)
// MCP_TOKEN can also be in .env. The token is only sent as a header. It is never printed.
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { ChatAnthropic } from "@langchain/anthropic";
import { MemorySaver } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import { buildApprovalAgent, threadConfig } from "../day-26/approval-agent";
import { textOf } from "../day-26/drive.js";
import { connectMcp, SYSTEM } from "./mcp-tools.js";
import { driveMcp, parseApproval, parseConfirm } from "./elicit.js";

for (const path of [
  fileURLToPath(new URL("../.env", import.meta.url)),
  ".env",
]) {
  try {
    process.loadEnvFile(path);
  } catch {
    /* not there: try the next place */
  }
}
if (!process.env.ANTHROPIC_API_KEY)
  throw new Error("ANTHROPIC_API_KEY is not set");

let url = process.env.MCP_URL ?? "http://127.0.0.1:3334/mcp";
let token = process.env.MCP_TOKEN ?? "";
let listPhotos = async (): Promise<string> =>
  "(photos are on your real API; check them there)";
if (process.env.MOCK) {
  const { startMockApi, state } = await import("../day-20/mock-api.js");
  const { startStreamServer } = await import("./server-stream.js");
  process.env.USERAUTH_BASE_URL = (await startMockApi()).url;
  url = (await startStreamServer(0)).url;
  token = "token-a";
  listPhotos = async () =>
    state.photos
      .filter((p) => p.userId === 1)
      .map((p) => p.id)
      .join(", ");
}
if (!token)
  throw new Error(
    "Set MCP_TOKEN (or MOCK=1). Put it in .env or the command line, never in a file you commit.",
  );

const mode = (process.env.MCP_MODE ?? "auto") as "auto" | "modern" | "legacy";
const conn = await connectMcp({ url, token, mode });
console.log(`server: ${url} (mode ${mode})`);
console.log(`tools: ${conn.tools.map((t) => t.name).join(", ")}`);
console.log(`need approval: ${[...conn.dangerous].join(", ")}`);

const model = new ChatAnthropic({
  model: process.env.MODEL ?? "claude-haiku-5-5",
  maxTokens: 500,
}); // no temperature: this model rejects it
const agent = buildApprovalAgent(
  model,
  conn.tools,
  new MemorySaver(),
  conn.dangerous,
  SYSTEM,
);
const rl = createInterface({ input: process.stdin, output: process.stdout });

const question = process.argv[2] ?? "List my photos, then delete photo 11.";
console.log(`Photos before: ${await listPhotos()}\nQ: ${question}`);

try {
  const out = await driveMcp(
    agent,
    { messages: [new HumanMessage(question)] },
    threadConfig("run-1"),
    {
      approve: async (payload) => {
        const p = payload as {
          calls: { name: string; args: unknown; dangerous: boolean }[];
        };
        console.log("\nQuestion 1, from my agent: the model wants to run");
        for (const c of p.calls)
          console.log(
            `  ${c.dangerous ? "[needs approval]" : "[safe]"} ${c.name}(${JSON.stringify(c.args)})`,
          );
        return parseApproval(
          await rl.question(
            "y = approve, n = reject, e <photoId> = run another photo instead > ",
          ),
        );
      },
      confirm: async (p) => {
        console.log(
          `\nQuestion 2, from the server (${p.tool}, arguments ${JSON.stringify(p.arguments)}):`,
        );
        for (const r of Object.values(p.requests))
          console.log(`  ${r.message}`);
        return parseConfirm(
          await rl.question("y = accept, anything else = decline > "),
        );
      },
    },
  );
  console.log(
    `\nAnswer: ${textOf(out.messages.at(-1)?.content).slice(0, 300)}`,
  );
  console.log(`Photos after: ${await listPhotos()}`);
} finally {
  rl.close();
  await conn.close();
}
process.exit(0); // the SDK can leave a timer behind
