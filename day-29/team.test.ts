import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Command, MemorySaver } from "@langchain/langgraph";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { tool } from "@langchain/core/tools";
import * as z from "zod";
import { deletes, reset } from "../day-20/mock-api.js";
import { buildApprovalAgent, threadConfig } from "../day-26/approval-agent.js";
import { drive } from "../day-26/drive.js";
import { makeNoteTools, seedNotes } from "../day-26/notes-tools.js";
import type { Asker, Choice } from "../day-28/elicit.js";
import { driveTeam } from "./drive-team.js";
import { Exclusive, makeSubagentTool } from "./subagent-tool.js";
import { makeTeam, spyModel, startWorld, type Script, type World } from "./harness.js";

let world: World;
before(async () => { world = await startWorld(); });
after(async () => { await world.stop(); });

/** An Asker that records every question and answers from a script. */
function asker(approve: "approve" | "reject", confirm: Choice) {
  const seen = { approvals: 0, confirms: 0, deletesWhenAsked: [] as number[], notesWhenAsked: [] as number[] };
  let notes: Map<string, string> | undefined;
  const ask: Asker = {
    approve: async () => {
      seen.approvals++;
      seen.deletesWhenAsked.push(deletes().length);
      if (notes) seen.notesWhenAsked.push(notes.size);
      return { action: approve };
    },
    confirm: async () => { seen.confirms++; seen.deletesWhenAsked.push(deletes().length); return confirm; },
  };
  return { ask, seen, watch: (n: Map<string, string>) => { notes = n; } };
}
const go = async (script: Script, ask: Asker, id: string, watch?: (n: Map<string, string>) => void) => {
  reset();
  const team = await makeTeam(world, script);
  watch?.(team.notes);
  try {
    const out = await driveTeam<{ messages: (ToolMessage | AIMessage)[] }>(team.agent, { messages: [new HumanMessage("go")] }, threadConfig(id), ask);
    return { ...team, out };
  } catch (e) { await team.conn.close(); throw e; }
};
const toolMsgs = (out: { messages: unknown[] }) => (out.messages as ToolMessage[]).filter((m) => ToolMessage.isInstance(m));

// ---- the supervisor only sees answers ----
test("two read-only specialists: no questions, the supervisor sees two short answers (the second is asked for in its own step)", async () => {
  const a = asker("reject", "decline");
  const { out, conn, seen } = await go({
    supervisor: [[{ name: "ask_notes", args: { request: "list my notes" } }, { name: "ask_photos", args: { request: "list my photos" } }], [{ name: "ask_photos", args: { request: "list my photos" } }], "You have 3 notes and 2 photos."],
    notes: [[{ name: "list_notes", args: {} }], "You have 3 notes."],
    photos: [[{ name: "userauth_list_photos", args: {} }], "You have 2 photos."],
  }, a.ask, "t-read");
  try {
    assert.equal(out.asked.length, 0);
    assert.deepEqual(toolMsgs(out).map((m) => [m.name, m.status]), [["ask_notes", "success"], ["ask_photos", "error"], ["ask_photos", "success"]]);
    assert.match(String(toolMsgs(out)[1].content), /Not run: another specialist is working in this step. Call ask_photos again/);
    assert.equal(toolMsgs(out)[2].content, "You have 2 photos.");
    assert.equal(deletes().length, 0);
    assert.equal(seen.supervisor.length, 3, "ask both, ask the second again, answer");
  } finally { await conn.close(); }
});

test("the specialist gets only the request, and the supervisor never sees the specialist's own tool calls", async () => {
  const a = asker("reject", "decline");
  const { out, conn, seen } = await go({
    supervisor: [[{ name: "ask_notes", args: { request: "list my notes please" } }], "Done."],
    notes: [[{ name: "list_notes", args: {} }], "You have 3 notes."],
  }, a.ask, "t-iso");
  try {
    assert.equal(seen.notes[0].count, 2, "system prompt + the request, nothing from the supervisor's history");
    assert.equal(seen.notes[0].first, "list my notes please");
    assert.deepEqual(toolMsgs(out).map((m) => m.name), ["ask_notes"], "no list_notes message leaks up");
    assert.ok(!JSON.stringify(out.messages).includes("Buy milk"), "the specialist's raw tool output stays inside the specialist");
  } finally { await conn.close(); }
});

test("a specialist keeps no memory between two requests", async () => {
  reset();
  const team = await makeTeam(world, {
    supervisor: [[{ name: "ask_notes", args: { request: "first" } }], "one", [{ name: "ask_notes", args: { request: "second" } }], "two"],
    notes: [[{ name: "list_notes", args: {} }], "a", [{ name: "list_notes", args: {} }], "b"],
  });
  try {
    await team.agent.invoke({ messages: [new HumanMessage("1")] }, threadConfig("t-stateless"));
    await team.agent.invoke({ messages: [new HumanMessage("2")] }, threadConfig("t-stateless"));
    assert.deepEqual(team.seen.notes.map((s) => s.count), [2, 4, 2, 4]);
    assert.deepEqual(team.seen.notes.map((s) => s.first).filter((_, i) => i % 2 === 0), ["first", "second"]);
  } finally { await team.conn.close(); }
});

// ---- a pause two levels down reaches the person, and nothing runs before the answer ----
test("notes: the question reaches the top, nothing is deleted before the answer, approve deletes", async () => {
  const a = asker("approve", "accept");
  const { out, conn, notes } = await go({
    supervisor: [[{ name: "ask_notes", args: { request: "delete n1" } }], "Deleted."],
    notes: [[{ name: "delete_note", args: { id: "n1" } }], "Deleted n1."],
  }, a.ask, "t-notes", a.watch);
  try {
    assert.equal(a.seen.approvals, 1);
    assert.deepEqual(a.seen.notesWhenAsked, [3], "all three notes were still there when the person was asked");
    assert.deepEqual([...notes.keys()], ["n2", "n3"]);
    assert.equal(out.asked[0].kind, "approval");
    assert.match(out.asked[0].summary, /delete_note\(\{"id":"n1"\}\)/);
  } finally { await conn.close(); }
});

test("notes: reject keeps the note, and the supervisor is told it was rejected", async () => {
  const a = asker("reject", "accept");
  const { out, conn, notes } = await go({
    supervisor: [[{ name: "ask_notes", args: { request: "delete n1" } }], "It was not deleted."],
    notes: [[{ name: "delete_note", args: { id: "n1" } }], "The user rejected the deletion."],
  }, a.ask, "t-notes-no", a.watch);
  try {
    assert.equal(notes.size, 3);
    assert.match(String(toolMsgs(out)[0].content), /rejected/);
  } finally { await conn.close(); }
});

test("photos: two questions in order (approval, then the server's), one delete after the second", async () => {
  const a = asker("approve", "accept");
  const { out, conn } = await go({
    supervisor: [[{ name: "ask_photos", args: { request: "delete photo 11" } }], "Deleted photo 11."],
    photos: [[{ name: "userauth_delete_photo", args: { photoId: 11 } }], "Deleted photo 11."],
  }, a.ask, "t-photo");
  try {
    assert.deepEqual(out.asked.map((q) => q.kind), ["approval", "server"]);
    assert.match(out.asked[1].summary, /Delete photo 11\?/);
    assert.deepEqual(a.seen.deletesWhenAsked, [0, 0], "nothing deleted at either question");
    assert.deepEqual(deletes().map((d) => d.path), ["/user/photos/11"]);
  } finally { await conn.close(); }
});

test("photos: approve at the first question, decline at the server's: nothing is deleted", async () => {
  const a = asker("approve", "decline");
  const { out, conn } = await go({
    supervisor: [[{ name: "ask_photos", args: { request: "delete photo 11" } }], "Not deleted."],
    photos: [[{ name: "userauth_delete_photo", args: { photoId: 11 } }], "The server declined."],
  }, a.ask, "t-photo-decline");
  try {
    assert.deepEqual(out.asked.map((q) => q.kind), ["approval", "server"]);
    assert.equal(deletes().length, 0);
  } finally { await conn.close(); }
});

test("photos: reject at the first question means the server is never asked", async () => {
  const a = asker("reject", "accept");
  const { out, conn } = await go({
    supervisor: [[{ name: "ask_photos", args: { request: "delete photo 11" } }], "Not deleted."],
    photos: [[{ name: "userauth_delete_photo", args: { photoId: 11 } }], "Rejected."],
  }, a.ask, "t-photo-reject");
  try {
    assert.deepEqual(out.asked.map((q) => q.kind), ["approval"]);
    assert.equal(deletes().length, 0);
  } finally { await conn.close(); }
});

test("both specialists asked to delete in one step: the second is told to wait and runs in the next step, every question asked once", async () => {
  const a = asker("approve", "accept");
  const { out, conn, notes } = await go({
    supervisor: [[{ name: "ask_notes", args: { request: "delete n1" } }, { name: "ask_photos", args: { request: "delete photo 11" } }], [{ name: "ask_photos", args: { request: "delete photo 11" } }], "Both deleted."],
    notes: [[{ name: "delete_note", args: { id: "n1" } }], "Deleted n1."],
    photos: [[{ name: "userauth_delete_photo", args: { photoId: 11 } }], "Deleted photo 11."],
  }, a.ask, "t-both", a.watch);
  try {
    assert.equal(out.asked.filter((q) => q.kind === "approval").length, 2);
    assert.equal(out.asked.filter((q) => q.kind === "server").length, 1);
    assert.equal(new Set(out.asked.map((q) => q.id)).size, out.asked.length, "every question has its own id");
    assert.deepEqual([...notes.keys()], ["n2", "n3"]);
    assert.deepEqual(deletes().map((d) => d.path), ["/user/photos/11"], "photo 11 deleted exactly once");
    assert.deepEqual(out.asked.map((q) => q.kind), ["approval", "approval", "server"], "the notes question first, then the photo's two");
    assert.deepEqual(toolMsgs(out).map((m) => m.status), ["success", "error", "success"], "the refusal reached the model once");
  } finally { await conn.close(); }
});

test("both specialists, person rejects the notes question and approves the photo: only the photo goes", async () => {
  reset();
  const team = await makeTeam(world, {
    supervisor: [[{ name: "ask_notes", args: { request: "delete n1" } }, { name: "ask_photos", args: { request: "delete photo 11" } }], [{ name: "ask_photos", args: { request: "delete photo 11" } }], "Done."],
    notes: [[{ name: "delete_note", args: { id: "n1" } }], "Rejected."],
    photos: [[{ name: "userauth_delete_photo", args: { photoId: 11 } }], "Deleted photo 11."],
  });
  try {
    const ask: Asker = {
      approve: async (p) => ({ action: JSON.stringify(p).includes("delete_note") ? "reject" : "approve" }),
      confirm: async () => "accept",
    };
    await driveTeam(team.agent, { messages: [new HumanMessage("go")] }, threadConfig("t-mixed"), ask);
    assert.equal(team.notes.size, 3, "n1 stays");
    assert.deepEqual(deletes().map((d) => d.path), ["/user/photos/11"]);
  } finally { await team.conn.close(); }
});

test("a resume does not call any model again: the pause came from a tool, so only the tool code reruns", async () => {
  const a = asker("approve", "accept");
  const { conn, seen } = await go({
    supervisor: [[{ name: "ask_notes", args: { request: "delete n1" } }], "Deleted."],
    notes: [[{ name: "delete_note", args: { id: "n1" } }], "Deleted n1."],
  }, a.ask, "t-calls");
  try {
    assert.equal(seen.supervisor.length, 2);
    assert.equal(seen.notes.length, 2);
  } finally { await conn.close(); }
});

test("anything but an approve is a rejection, two levels down too (fail closed)", async () => {
  reset();
  const team = await makeTeam(world, {
    supervisor: [[{ name: "ask_notes", args: { request: "delete n1" } }], "Done."],
    notes: [[{ name: "delete_note", args: { id: "n1" } }], "Rejected."],
  });
  try {
    const ask: Asker = { approve: async () => "yes please" as never, confirm: async () => "accept" };
    await driveTeam(team.agent, { messages: [new HumanMessage("go")] }, threadConfig("t-garbage"), ask);
    assert.equal(team.notes.size, 3);
  } finally { await team.conn.close(); }
});

test("a specialist that throws becomes an error tool message, and the supervisor carries on", async () => {
  reset();
  const boom = fakeModel().respond(new Error("model exploded") as never);
  const notes = buildApprovalAgent(boom as never, makeNoteTools(seedNotes()));
  const sup = spyModel([[{ name: "ask_notes", args: { request: "x" } }], "I could not do that."]);
  const agent = buildApprovalAgent(sup.model as never, [makeSubagentTool({ name: "ask_notes", description: "n", agent: notes })], new MemorySaver(), new Set());
  const out = (await agent.invoke({ messages: [new HumanMessage("go")] }, threadConfig("t-throw"))) as { messages: (ToolMessage | AIMessage)[] };
  const msg = toolMsgs(out)[0];
  assert.equal(msg.status, "error");
  assert.match(String(msg.content), /model exploded/);
  assert.equal(String(out.messages.at(-1)!.content), "I could not do that.");
});

// ---- the two traps this day is about ----
test("TRAP 1, pinned: Day 26's unkeyed resume approves a question nobody was shown", async () => {
  const store = seedNotes();
  const mk = (id: string) => buildApprovalAgent(spyModel([[{ name: "delete_note", args: { id } }], "ok"]).model as never, makeNoteTools(store));
  const sup = buildApprovalAgent(
    spyModel([[{ name: "ask_a", args: { request: "x" } }, { name: "ask_b", args: { request: "y" } }], "fin"]).model as never,
    [makeSubagentTool({ name: "ask_a", description: "a", agent: mk("n1") }), makeSubagentTool({ name: "ask_b", description: "b", agent: mk("n2") })],
    new MemorySaver(), new Set(),
  );
  let questions = 0;
  await drive(sup, { messages: [new HumanMessage("go")] }, threadConfig("t-trap1"), async () => { questions++; return { action: "approve" }; });
  assert.equal(questions, 1, "the person was asked once");
  assert.deepEqual([...store.keys()], ["n3"], "but TWO notes are gone");
});

test("TRAP 1, fixed: driveTeam asks about both deletions, and an answer for one cannot approve the other", async () => {
  const store = seedNotes();
  const mk = (id: string) => buildApprovalAgent(spyModel([[{ name: "delete_note", args: { id } }], "ok"]).model as never, makeNoteTools(store));
  const sup = buildApprovalAgent(
    spyModel([[{ name: "ask_a", args: { request: "x" } }, { name: "ask_b", args: { request: "y" } }], "fin"]).model as never,
    [makeSubagentTool({ name: "ask_a", description: "a", agent: mk("n1") }), makeSubagentTool({ name: "ask_b", description: "b", agent: mk("n2") })],
    new MemorySaver(), new Set(),
  );
  const asked: string[] = [];
  const ask: Asker = {
    approve: async (p) => {
      const name = JSON.stringify(p);
      asked.push(name.includes('"n1"') ? "n1" : "n2");
      return { action: name.includes('"n1"') ? "approve" : "reject" };
    },
    confirm: async () => "decline",
  };
  await driveTeam(sup, { messages: [new HumanMessage("go")] }, threadConfig("t-trap1b"), ask);
  assert.deepEqual(asked.sort(), ["n1", "n2"]);
  assert.deepEqual([...store.keys()], ["n2", "n3"], "n1 approved and gone, n2 rejected and kept");
});

test("TRAP 2, pinned: a try/catch around the specialist swallows the pause and reports success", async () => {
  const store = seedNotes();
  const spec = buildApprovalAgent(spyModel([[{ name: "delete_note", args: { id: "n1" } }], "Deleted n1."]).model as never, makeNoteTools(store));
  const bad = tool(
    async ({ request }, config) => {
      try {
        const r = await spec.invoke({ messages: [new HumanMessage(request)] }, config);
        return String(r.messages.at(-1)!.content);
      } catch (e) { return "Error: " + (e as Error).message; }
    },
    { name: "ask_notes", description: "n", schema: z.object({ request: z.string() }) },
  );
  const sup = buildApprovalAgent(spyModel([[{ name: "ask_notes", args: { request: "x" } }], "fin"]).model as never, [bad], new MemorySaver(), new Set());
  const out = (await sup.invoke({ messages: [new HumanMessage("go")] }, threadConfig("t-trap2"))) as { __interrupt__?: unknown[]; messages: ToolMessage[] };
  assert.equal(out.__interrupt__, undefined, "the person is never asked");
  assert.equal(toolMsgs(out)[0].status, "success", "the supervisor is told the call worked");
  assert.equal(store.size, 3, "nothing was deleted: the gate failed closed, but silently");
});

test("resuming a thread that never paused does nothing", async () => {
  reset();
  const team = await makeTeam(world, { supervisor: ["hi"] });
  try {
    const out = (await team.agent.invoke(new Command({ resume: { action: "approve" } }), threadConfig("t-never"))) as { __interrupt__?: unknown[] };
    assert.equal(out.__interrupt__, undefined);
    assert.equal(deletes().length, 0);
    assert.equal(team.seen.supervisor.length, 0);
  } finally { await team.conn.close(); }
});

test("a specialist that fails frees the place: the next step can use the other specialist", async () => {
  reset();
  const team = await makeTeam(world, {
    supervisor: [[{ name: "ask_notes", args: { request: "x" } }], [{ name: "ask_photos", args: { request: "list photos" } }], "Notes failed, photos are fine."],
    photos: [[{ name: "userauth_list_photos", args: {} }], "You have 2 photos."],
  });
  try {
    // the notes model has only the default answer queued, so asking it for a second reply is not needed; make it throw instead
    const boom = fakeModel().respond(new Error("model exploded") as never);
    const { buildTeam } = await import("./team.js");
    const agent = buildTeam({ supervisorModel: spyModel([[{ name: "ask_notes", args: { request: "x" } }], [{ name: "ask_photos", args: { request: "list photos" } }], "ok"]).model as never,
      notesModel: boom as never, photosModel: spyModel([[{ name: "userauth_list_photos", args: {} }], "You have 2 photos."]).model as never,
      notes: team.notes, photoTools: team.conn.tools, photoDangerous: team.conn.dangerous, checkpointer: new MemorySaver() });
    const out = (await agent.invoke({ messages: [new HumanMessage("go")] }, threadConfig("t-free"))) as { messages: ToolMessage[] };
    assert.deepEqual(toolMsgs(out).map((m) => [m.name, m.status]), [["ask_notes", "error"], ["ask_photos", "success"]]);
  } finally { await team.conn.close(); }
});

test("TRAP 3, pinned: two specialists in one step WITHOUT Exclusive: the deletes are right, but finished specialists run again and their answers are replaced", async () => {
  reset();
  const conn = await (await import("../day-28/mcp-tools.js")).connectMcp({ url: world.url, token: "token-a" });
  try {
    const spies: Record<number, ReturnType<typeof spyModel>> = {};
    const mk = (id: number) => {
      spies[id] = spyModel([[{ name: "userauth_delete_photo", args: { photoId: id } }], "Deleted " + id, "AGAIN-1", "AGAIN-2"]);
      return buildApprovalAgent(spies[id].model as never, conn.tools, undefined, conn.dangerous);
    };
    const sup = buildApprovalAgent(
      spyModel([[{ name: "ask_a", args: { request: "photo 11" } }, { name: "ask_b", args: { request: "photo 12" } }], "fin"]).model as never,
      [makeSubagentTool({ name: "ask_a", description: "a", agent: mk(11) }), makeSubagentTool({ name: "ask_b", description: "b", agent: mk(12) })] as never[],
      new MemorySaver(), new Set(),
    ); // no Exclusive: this is the broken way
    const ask: Asker = { approve: async () => ({ action: "approve" }), confirm: async () => "accept" };
    const out = await driveTeam<{ messages: ToolMessage[] }>(sup, { messages: [new HumanMessage("go")] }, threadConfig("t-trap3"), ask);
    assert.deepEqual(deletes().map((d) => d.path).sort(), ["/user/photos/11", "/user/photos/12"], "each photo deleted once: the server's per-photo question still holds");
    assert.deepEqual([spies[11].seen.length, spies[12].seen.length], [3, 3], "each specialist's model ran a THIRD time: that is a rerun of a finished specialist");
    assert.deepEqual(toolMsgs(out).map((m) => m.content), ["AGAIN-1", "AGAIN-1"], "the supervisor got the rerun's text, not the specialists' own answers");
  } finally { await conn.close(); }
});

test("fail closed: a guarded specialist tool called with no thread or tool call id refuses to run", async () => {
  const store = seedNotes();
  const spec = buildApprovalAgent(spyModel([[{ name: "list_notes", args: {} }], "x"]).model as never, makeNoteTools(store));
  const t = makeSubagentTool({ name: "ask_notes", description: "n", agent: spec, exclusive: new Exclusive() });
  await assert.rejects(() => t.invoke({ request: "list" }), /cannot tell this call apart/);
});
