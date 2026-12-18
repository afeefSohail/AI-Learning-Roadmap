import { test } from "node:test";
import assert from "node:assert/strict";
import { MemorySaver } from "@langchain/langgraph";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { buildApprovalAgent, threadConfig, type Decision } from "./approval-agent.js";
import { drive, parseAnswer, textOf } from "./drive.js";
import { makeNoteTools, seedNotes } from "./notes-tools.js";

test("parseAnswer: y, n, edit, and fail closed", () => {
  assert.deepEqual(parseAnswer("y"), { action: "approve" });
  assert.deepEqual(parseAnswer(" YES "), { action: "approve" });
  assert.deepEqual(parseAnswer("n"), { action: "reject", reason: undefined });
  assert.deepEqual(parseAnswer("e n3"), { action: "edit", args: { id: "n3" } });
  assert.deepEqual(parseAnswer("maybe"), { action: "reject", reason: "maybe" });
  assert.deepEqual(parseAnswer(""), { action: "reject", reason: undefined });
});

test("drive: reject, the model tries again, pause again, approve", async () => {
  const store = seedNotes();
  const model = fakeModel()
    .respondWithTools([{ name: "delete_note", args: { id: "n1" } }])
    .respondWithTools([{ name: "delete_note", args: { id: "n2" } }])
    .respond(new AIMessage("Deleted n2."));
  const agent = buildApprovalAgent(model as never, makeNoteTools(store) as never, new MemorySaver());
  const answers: Decision[] = [{ action: "reject", reason: "not that one" }, { action: "approve" }];
  const asked: unknown[] = [];
  const out = await drive(agent, { messages: [new HumanMessage("Delete a note")] }, threadConfig("t1"), async (payload) => {
    asked.push(payload);
    return answers.shift()!;
  });
  assert.equal(asked.length, 2);
  assert.deepEqual([...store.keys()], ["n1", "n3"]); // n1 was rejected, n2 approved
  assert.equal(out.messages.at(-1)?.content, "Deleted n2.");
});

test("drive: a run that never pauses never asks", async () => {
  const model = fakeModel().respond(new AIMessage("Hello."));
  const agent = buildApprovalAgent(model as never, makeNoteTools(seedNotes()) as never, new MemorySaver());
  let asked = 0;
  await drive(agent, { messages: [new HumanMessage("Hi")] }, threadConfig("t1"), async () => (asked++, { action: "approve" }));
  assert.equal(asked, 0);
});

test("textOf: a string, a block list, and a block list with a tool_use block", () => {
  assert.equal(textOf("plain"), "plain");
  assert.equal(textOf([{ type: "text", text: "one" }, { type: "text", text: "two" }]), "one\ntwo");
  assert.equal(textOf([{ type: "text", text: "ok" }, { type: "tool_use", id: "1", name: "x", input: {} }]), "ok");
  assert.equal(textOf([]), "");
});