import { test } from "node:test";
import assert from "node:assert/strict";
import { Command, MemorySaver } from "@langchain/langgraph";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { buildApprovalAgent, makeRoute, threadConfig } from "./approval-agent.js";
import { DANGEROUS, makeNoteTools, seedNotes } from "./notes-tools.js";

type Paused = { __interrupt__?: { value: { calls: { name: string; args: Record<string, unknown>; dangerous: boolean }[] } }[] };

// One scripted conversation: the model asks to delete n1, then answers.
const setup = (saver = new MemorySaver()) => {
  const store = seedNotes();
  const model = fakeModel()
    .respondWithTools([{ name: "delete_note", args: { id: "n1" } }])
    .respond(new AIMessage("Done."));
  const agent = buildApprovalAgent(model as never, makeNoteTools(store) as never, saver);
  return { store, model, agent, saver };
};
const ask = (agent: ReturnType<typeof setup>["agent"], thread = "t1") =>
  agent.invoke({ messages: [new HumanMessage("Delete note n1")] }, threadConfig(thread)) as Promise<Paused>;
const resume = (agent: ReturnType<typeof setup>["agent"], value: unknown, thread = "t1") =>
  agent.invoke(new Command({ resume: value }), threadConfig(thread));

test("a safe tool runs with no pause", async () => {
  const store = seedNotes();
  const model = fakeModel().respondWithTools([{ name: "list_notes", args: {} }]).respond(new AIMessage("Three notes."));
  const agent = buildApprovalAgent(model as never, makeNoteTools(store) as never, new MemorySaver());
  const out = (await agent.invoke({ messages: [new HumanMessage("List")] }, threadConfig("t1"))) as Paused & { messages: unknown[] };
  assert.equal(out.__interrupt__, undefined);
  assert.equal((out.messages.at(-1) as AIMessage).content, "Three notes.");
});

test("a dangerous tool pauses BEFORE it runs", async () => {
  const { store, agent, model } = setup();
  const out = await ask(agent);
  assert.equal(out.__interrupt__?.length, 1);
  const call = out.__interrupt__?.[0].value.calls[0];
  assert.deepEqual({ name: call?.name, args: call?.args, dangerous: call?.dangerous }, { name: "delete_note", args: { id: "n1" }, dangerous: true });
  assert.deepEqual([...store.keys()], ["n1", "n2", "n3"]); // nothing deleted yet
  assert.equal(model.callCount, 1);
  assert.deepEqual((await agent.getState(threadConfig("t1"))).next, ["approval"]);
});

test("approve: the note is deleted and the model answers", async () => {
  const { store, agent, model } = setup();
  await ask(agent);
  const out = await resume(agent, { action: "approve" });
  assert.deepEqual([...store.keys()], ["n2", "n3"]);
  assert.equal(out.messages.at(-1)?.content, "Done.");
  assert.equal(model.callCount, 2);
});

test("reject: the note stays and the model is told", async () => {
  const { store, agent } = setup();
  await ask(agent);
  const out = await resume(agent, { action: "reject", reason: "keep it" });
  assert.deepEqual([...store.keys()], ["n1", "n2", "n3"]);
  const toolMsg = out.messages.find((m: unknown) => ToolMessage.isInstance(m)) as ToolMessage;
  assert.match(String(toolMsg.content), /rejected this action: keep it/);
  assert.equal(out.messages.at(-1)?.content, "Done.");
});

test("edit: the edited arguments run, not the original ones", async () => {
  const { store, agent } = setup();
  await ask(agent);
  await resume(agent, { action: "edit", args: { id: "n3" } });
  assert.deepEqual([...store.keys()], ["n1", "n2"]);
});

test("edit: the model is told what was changed, and its own message is not rewritten", async () => {
  const { store, agent } = setup();
  await ask(agent);
  const out = await resume(agent, { action: "edit", args: { id: "n3" } });
  assert.deepEqual([...store.keys()], ["n1", "n2"]);
  const aiWithCall = out.messages.find((m: unknown) => AIMessage.isInstance(m) && (m.tool_calls?.length ?? 0) > 0) as AIMessage;
  assert.deepEqual(aiWithCall.tool_calls?.[0].args, { id: "n1" }); // still what the model asked for
  const toolMsg = out.messages.find((m: unknown) => ToolMessage.isInstance(m)) as ToolMessage;
  assert.match(String(toolMsg.content), /edited the arguments.*"id":"n1".*"id":"n3".*Deleted note n3/);
});

test("edit with a bad tool argument: the error goes back to the model, nothing crashes", async () => {
  const { store, agent } = setup();
  await ask(agent);
  const out = await resume(agent, { action: "edit", args: { wrong: 1 } });
  assert.equal(store.size, 3);
  const toolMsg = out.messages.find((m: unknown) => ToolMessage.isInstance(m)) as ToolMessage;
  assert.equal(toolMsg.status, "error");
});

test("fails closed: anything that is not an explicit approve or edit is a rejection", async () => {
  for (const bad of [true, "yes", "approve", {}, { action: "APPROVE" }, { action: "edit" }]) {
    const { store, agent } = setup();
    await ask(agent);
    await resume(agent, bad);
    assert.deepEqual([...store.keys()], ["n1", "n2", "n3"], `resume value ${JSON.stringify(bad)} must not delete`);
  }
});

test("resuming with null is refused and the run stays paused", async () => {
  const { store, agent } = setup();
  await ask(agent);
  await assert.rejects(resume(agent, null), /empty Command input/i);
  assert.deepEqual([...store.keys()], ["n1", "n2", "n3"]);
  assert.deepEqual((await agent.getState(threadConfig("t1"))).next, ["approval"]);
});

test("mixed step: a rejection answers every tool call in the message", async () => {
  const store = seedNotes();
  const model = fakeModel()
    .respondWithTools([
      { name: "list_notes", args: {} },
      { name: "delete_note", args: { id: "n1" } },
    ])
    .respond(new AIMessage("Ok."));
  const agent = buildApprovalAgent(model as never, makeNoteTools(store) as never, new MemorySaver());
  await agent.invoke({ messages: [new HumanMessage("List then delete n1")] }, threadConfig("t1"));
  const out = await resume(agent, { action: "reject" });
  const toolMsgs = out.messages.filter((m: unknown) => ToolMessage.isInstance(m)) as ToolMessage[];
  assert.equal(toolMsgs.length, 2);
  assert.match(String(toolMsgs.find((m) => m.name === "list_notes")?.content), /Not run/);
  assert.equal(store.size, 3);
});

test("two threads pause independently", async () => {
  const { agent } = setup();
  const second = fakeModel(); // not used: only the first agent is resumed
  void second;
  await ask(agent, "a");
  assert.deepEqual((await agent.getState(threadConfig("a"))).next, ["approval"]);
  assert.deepEqual((await agent.getState(threadConfig("b"))).next, []); // thread b never started
});

test("a paused run survives a new graph object (same saver, same thread_id)", async () => {
  const saver = new MemorySaver();
  const first = setup(saver);
  await ask(first.agent);
  // Pretend the process restarted: new model, new agent, new store, same saver.
  const store2 = seedNotes();
  const model2 = fakeModel().respond(new AIMessage("Done after restart."));
  const agent2 = buildApprovalAgent(model2 as never, makeNoteTools(store2) as never, saver);
  const out = await resume(agent2, { action: "approve" });
  assert.deepEqual([...store2.keys()], ["n2", "n3"]); // the saved tool call ran against the NEW store
  assert.equal(out.messages.at(-1)?.content, "Done after restart.");
});

test("without a checkpointer the pause cannot work", async () => {
  const store = seedNotes();
  const model = fakeModel().respondWithTools([{ name: "delete_note", args: { id: "n1" } }]).respond(new AIMessage("x"));
  const agent = buildApprovalAgent(model as never, makeNoteTools(store) as never);
  await assert.rejects(agent.invoke({ messages: [new HumanMessage("Delete n1")] }, threadConfig("t1")), /checkpointer/i);
  assert.equal(store.size, 3);
});

test("the router sends only dangerous calls to approval", () => {
  const route = makeRoute(DANGEROUS);
  const msg = (name?: string) => ({
    messages: [new AIMessage({ content: "", tool_calls: name ? [{ id: "1", name, args: {} }] : [] })],
  });
  assert.equal(route(msg() as never), "__end__");
  assert.equal(route(msg("list_notes") as never), "tools");
  assert.equal(route(msg("delete_note") as never), "approval");
});