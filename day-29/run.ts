// Day 29: the supervisor and two specialists with a real model.
// Needs ANTHROPIC_API_KEY in the repo-root .env. Two ways to point the photos specialist at a server:
//   MOCK=1 npx tsx day-29/run.ts            starts the Day 20 mock API and the streaming server inside this process (token-a)
//   MCP_TOKEN=... npx tsx day-29/run.ts     uses a server you started (MCP_URL, default http://127.0.0.1:3334/mcp)
// The notes are an in-memory list (n1 Buy milk, n2 Call the bank, n3 Read the interrupts page), so notes are always safe to try.
// MCP_TOKEN can also be in .env. The token is only sent as a header. It is never printed.
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { ChatAnthropic } from "@langchain/anthropic";
import { MemorySaver } from "@langchain/langgraph";
import { HumanMessage, ToolMessage } from "@langchain/core/messages";
import { threadConfig } from "../day-26/approval-agent.js";
import { textOf } from "../day-26/drive.js";
import { seedNotes } from "../day-26/notes-tools.js";
import { connectMcp } from "../day-28/mcp-tools.js";
import { parseApproval, parseConfirm } from "../day-28/elicit.js";
import { driveTeam } from "./drive-team.js";
import { buildTeam } from "./team.js";

for (const path of [fileURLToPath(new URL("../.env", import.meta.url)), ".env"]) {
  try { process.loadEnvFile(path); } catch { /* not there: try the next place */ }
}
if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");

let url = process.env.MCP_URL ?? "http://127.0.0.1:3334/mcp";
let token = process.env.MCP_TOKEN ?? "";
let listPhotos = async (): Promise<string> => "(photos are on your real API; check them there)";
if (process.env.MOCK) {
  const { startMockApi, state } = await import("../day-20/mock-api.js");
  const { startStreamServer } = await import("../day-28/server-stream.js");
  process.env.USERAUTH_BASE_URL = (await startMockApi()).url;
  url = (await startStreamServer(0)).url;
  token = "token-a";
  listPhotos = async () => state.photos.filter((p) => p.userId === 1).map((p) => p.id).join(", ");
}
if (!token) throw new Error("Set MCP_TOKEN (or MOCK=1). Put it in .env or the command line, never in a file you commit.");

const conn = await connectMcp({ url, token, mode: (process.env.MCP_MODE ?? "auto") as "auto" | "modern" | "legacy" });
const mk = () => new ChatAnthropic({ model: process.env.MODEL ?? "claude-haiku-5-5", maxTokens: 500 }); // no temperature: this model rejects it
const notes = seedNotes();
const agent = buildTeam({ supervisorModel: mk(), notesModel: mk(), photosModel: mk(), notes, photoTools: conn.tools, photoDangerous: conn.dangerous, checkpointer: new MemorySaver() });
const rl = createInterface({ input: process.stdin, output: process.stdout });

const question = process.argv[2] ?? "List my notes and my photos. Then delete note n1 and photo 11.";
console.log(`Notes before: ${[...notes.keys()].join(", ")}\nPhotos before: ${await listPhotos()}\nQ: ${question}`);

try {
  const out = await driveTeam<{ messages: { content: unknown }[] }>(agent, { messages: [new HumanMessage(question)] }, threadConfig("run-1"), {
    approve: async (payload) => {
      const p = payload as { calls: { name: string; args: unknown; dangerous: boolean }[] };
      console.log("\nQuestion, from a specialist: it wants to run");
      for (const c of p.calls) console.log(`  ${c.dangerous ? "[needs approval]" : "[safe]"} ${c.name}(${JSON.stringify(c.args)})`);
      return parseApproval(await rl.question("y = approve, n = reject, e <photoId> = run another photo instead > "));
    },
    confirm: async (p) => {
      console.log(`\nQuestion, from the server (${p.tool}, arguments ${JSON.stringify(p.arguments)}):`);
      for (const r of Object.values(p.requests)) console.log(`  ${r.message}`);
      return parseConfirm(await rl.question("y = accept, anything else = decline > "));
    },
  });
  console.log("\nWhat the specialists told the supervisor:");
  for (const m of out.messages) if (ToolMessage.isInstance(m)) console.log(`  ${m.name}: ${textOf(m.content).slice(0, 200)}`);
  console.log(`\nAnswer: ${textOf(out.messages.at(-1)?.content).slice(0, 300)}`);
  console.log(`Questions asked: ${out.asked.map((q) => q.kind).join(", ") || "none"}`);
  console.log(`Notes after: ${[...notes.keys()].join(", ")}\nPhotos after: ${await listPhotos()}`);
} finally {
  rl.close();
  await conn.close();
}
process.exit(0); // the SDK can leave a timer behind
