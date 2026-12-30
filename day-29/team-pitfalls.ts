// Day 29: six things that go wrong (or surprise) when agents call agents. Run: npx tsx day-29/team-pitfalls.ts
// Everything is scripted: no model, no network. Each probe prints what happened.
import { Command, MemorySaver } from "@langchain/langgraph";
import { HumanMessage, ToolMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import * as z from "zod";
import { buildApprovalAgent, threadConfig } from "../day-26/approval-agent.js";
import { drive } from "../day-26/drive.js";
import { makeNoteTools, seedNotes } from "../day-26/notes-tools.js";
import { deletes, reset } from "../day-20/mock-api.js";
import type { Asker } from "../day-28/elicit.js";
import { driveTeam } from "./drive-team.js";
import { Exclusive, makeSubagentTool } from "./subagent-tool.js";
import { connectMcp } from "../day-28/mcp-tools.js";
import { makeTeam, spyModel, startWorld } from "./harness.js";

type Paused = { __interrupt__?: unknown[] };
const del = (id: string) => [{ name: "delete_note", args: { id } }];
const ids = (store: Map<string, string>) => [...store.keys()].join(",");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tmsg = (r: any, name: string) => r.messages.filter((m: ToolMessage) => m.name === name).map((m: ToolMessage) => `${m.status}: ${String(m.content).slice(0, 70).replace(/\s+/g, " ")}`);
const notesSpecialist = (store: Map<string, string>, id: string, saver?: MemorySaver | false) =>
  buildApprovalAgent(spyModel([del(id), "ok"]).model as never, makeNoteTools(store), saver as never);
const supervisorOver = (calls: { name: string; args: Record<string, unknown> }[], tools: never[], gated = new Set<string>()) =>
  buildApprovalAgent(spyModel([calls, "fin"]).model as never, tools, new MemorySaver(), gated);

const toolMsgs = (out: { messages: ToolMessage[] }) => out.messages.filter((m) => ToolMessage.isInstance(m)).map((m) => `${m.name}[${m.status}] "${String(m.content).slice(0, 28)}"`).join("; ");
console.log("PROBE 1: a try/catch around the specialist's invoke()");
{
  const store = seedNotes();
  const spec = notesSpecialist(store, "n1");
  const bad = tool(
    async ({ request }, config) => {
      try { const r = await spec.invoke({ messages: [new HumanMessage(request)] }, config); return String(r.messages.at(-1)!.content); }
      catch (e) { return "Error: " + (e as Error).message; }
    },
    { name: "ask_notes", description: "n", schema: z.object({ request: z.string() }) },
  );
  const r = await supervisorOver([{ name: "ask_notes", args: { request: "x" } }], [bad as never]).invoke({ messages: [new HumanMessage("go")] }, threadConfig("p1"));
  console.log("  person asked:", (r as Paused).__interrupt__ ? "yes" : "NO", "| supervisor's tool message ->", tmsg(r, "ask_notes")[0], "| notes left:", ids(store));
}

console.log("PROBE 2: two specialists pause in one step, the caller resumes with Day 26's single unkeyed value");
{
  const store = seedNotes();
  const sup = supervisorOver(
    [{ name: "ask_a", args: { request: "x" } }, { name: "ask_b", args: { request: "y" } }],
    [makeSubagentTool({ name: "ask_a", description: "a", agent: notesSpecialist(store, "n1") }), makeSubagentTool({ name: "ask_b", description: "b", agent: notesSpecialist(store, "n2") })] as never[],
  );
  let asked = 0;
  await drive(sup, { messages: [new HumanMessage("go")] }, threadConfig("p2"), async () => { asked++; return { action: "approve" }; });
  console.log("  questions the person saw:", asked, "| notes left:", ids(store), "(started n1,n2,n3)");
}

console.log("PROBE 3: the specialist compiled with checkpointer: false");
{
  const store = seedNotes();
  const m = spyModel([del("n1"), del("n1"), "Deleted n1."]);
  const spec = buildApprovalAgent(m.model as never, makeNoteTools(store), false as never);
  const sup = supervisorOver([{ name: "ask_n", args: { request: "x" } }], [makeSubagentTool({ name: "ask_n", description: "n", agent: spec })] as never[]);
  const c = threadConfig("p3");
  let r = await sup.invoke({ messages: [new HumanMessage("go")] }, c);
  const first = (r as Paused).__interrupt__?.length ?? 0;
  r = await sup.invoke(new Command({ resume: { action: "approve" } }), c);
  console.log(`  first run paused: ${first ? "yes" : "no"} | after one approve: paused again: ${(r as Paused).__interrupt__?.length ? "yes" : "no"}, specialist model calls: ${m.seen.length}, notes left: ${ids(store)}`);
}

console.log("PROBE 4: the specialist with its own MemorySaver, and the same request twice");
{
  const store = seedNotes();
  const m = spyModel([[{ name: "list_notes", args: {} }], "a", [{ name: "list_notes", args: {} }], "b"]);
  const spec = buildApprovalAgent(m.model as never, makeNoteTools(store), new MemorySaver());
  const sup = buildApprovalAgent(spyModel([[{ name: "ask_n", args: { request: "1" } }], "x", [{ name: "ask_n", args: { request: "2" } }], "y"]).model as never,
    [makeSubagentTool({ name: "ask_n", description: "n", agent: spec })] as never[], new MemorySaver(), new Set());
  await sup.invoke({ messages: [new HumanMessage("1")] }, threadConfig("p4"));
  await sup.invoke({ messages: [new HumanMessage("2")] }, threadConfig("p4"));
  console.log("  messages the specialist's model was given, per call:", m.seen.map((s) => s.count).join(", "), "(2,4,2,4 = it starts fresh each time)");
}

console.log("PROBE 5: streaming updates, without and with subgraphs: true");
{
  const mk = () => supervisorOver([{ name: "ask_n", args: { request: "x" } }], [makeSubagentTool({ name: "ask_n", description: "n", agent: notesSpecialist(seedNotes(), "n1") })] as never[]);
  const plain: string[] = [];
  for await (const chunk of await mk().stream({ messages: [new HumanMessage("go")] }, { ...threadConfig("p5a"), streamMode: "updates" })) plain.push(Object.keys(chunk).join("+"));
  console.log("  without:", plain.join("  ->  "));
  const deep: string[] = [];
  for await (const chunk of await mk().stream({ messages: [new HumanMessage("go")] }, { ...threadConfig("p5b"), streamMode: "updates", subgraphs: true })) {
    const [ns, data] = chunk as unknown as [string[], Record<string, unknown>];
    deep.push(`[${ns.map((s) => s.split(":")[0]).join("/") || "top"}] ${Object.keys(data).join("+")}`);
  }
  console.log("  with:   ", deep.join("  ->  "));
}

console.log("PROBE 6: the supervisor ALSO gates the two ask_* tools (double gate)");
{
  const world = await startWorld();
  const ask: Asker = { approve: async () => ({ action: "approve" }), confirm: async () => "accept" };
  for (const [label, gate] of [["specialists gate (shipped)", undefined], ["supervisor gates too", new Set(["ask_notes", "ask_photos"])]] as const) {
    reset();
    const team = await makeTeam(world, {
      supervisor: [[{ name: "ask_photos", args: { request: "delete photo 11" } }], "Deleted."],
      photos: [[{ name: "userauth_delete_photo", args: { photoId: 11 } }], "Deleted photo 11."],
    }, "token-a", gate);
    const out = await driveTeam(team.agent, { messages: [new HumanMessage("go")] }, threadConfig("p6-" + label.length), ask);
    console.log(`  ${label}: ${out.asked.length} questions -> ${out.asked.map((q) => q.kind).join(", ")} | deletes: ${deletes().length}`);
    await team.conn.close();
  }
  await world.stop();
}
console.log("PROBE 7: two photo specialists in one step, no Exclusive. Person accepts both server questions");
{
  const world = await startWorld();
  const conn = await connectMcp({ url: world.url, token: "token-a" });
  for (const [label, exclusive] of [["no Exclusive", undefined], ["with Exclusive", new Exclusive()]] as const) {
    reset();
    const spies: Record<number, ReturnType<typeof spyModel>> = {};
    const mk = (id: number) => {
      spies[id] = spyModel([[{ name: "userauth_delete_photo", args: { photoId: id } }], "Deleted " + id, "AGAIN-1", "AGAIN-2"]);
      return buildApprovalAgent(spies[id].model as never, conn.tools, undefined, conn.dangerous);
    };
    const sup = buildApprovalAgent(
      spyModel([[{ name: "ask_a", args: { request: "photo 11" } }, { name: "ask_b", args: { request: "photo 12" } }], ...(exclusive ? [[{ name: "ask_b", args: { request: "photo 12" } }]] : []), "fin"]).model as never,
      [makeSubagentTool({ name: "ask_a", description: "a", agent: mk(11), exclusive }), makeSubagentTool({ name: "ask_b", description: "b", agent: mk(12), exclusive })] as never[],
      new MemorySaver(), new Set(),
    );
    const out = await driveTeam<{ messages: ToolMessage[] }>(sup, { messages: [new HumanMessage("go")] }, threadConfig("p7-" + label.length), { approve: async () => ({ action: "approve" }), confirm: async () => "accept" });
    console.log(`  ${label}: questions ${out.asked.length}, deletes ${deletes().map((d) => d.path.split("/").pop()).join(",")}, model calls 11/12: ${spies[11].seen.length}/${spies[12].seen.length}, supervisor was told: ${toolMsgs(out)}`);
  }
  await conn.close();
  await world.stop();
}
process.exit(0);
