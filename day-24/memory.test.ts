import { test } from "node:test";
import assert from "node:assert/strict";
import { MemorySaver } from "@langchain/langgraph";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { buildMemoryAgent, threadConfig } from "./memory-agent.js";
import { makePostgresSaver } from "./postgres.js";
import { makeTools } from "../day-23/tools.js";

const tools = makeTools(() => new Date("2026-12-03T12:00:00Z"));

// A fake model that "remembers" only what is in the messages it receives.
// If the graph did not load the saved history, it would say it does not know.
const replyFromHistory = (messages: BaseMessage[]) => {
  const said = messages.map((m) => String(m.content)).join(" ");
  const name = said.match(/my name is (\w+)/i)?.[1];
  const asked = String(messages.at(-1)?.content).toLowerCase().includes("what is my name");
  return new AIMessage(asked ? (name ? `Your name is ${name}.` : "I do not know your name.") : "Nice to meet you.");
};
const chatty = () => {
  const m = fakeModel();
  for (let i = 0; i < 10; i++) m.respond(replyFromHistory);
  return m;
};

const say = (agent: ReturnType<typeof buildMemoryAgent>, thread: string, text: string) =>
  agent.invoke({ messages: [new HumanMessage(text)] }, threadConfig(thread));

test("same thread: the second turn sees the first", async () => {
  const agent = buildMemoryAgent(chatty() as never, tools as never, new MemorySaver());
  await say(agent, "t1", "Hi, my name is Afeef.");
  const out = await say(agent, "t1", "What is my name?");
  assert.equal(out.messages.at(-1)?.content, "Your name is Afeef.");
  assert.equal(out.messages.length, 4); // human, ai, human, ai
});

test("different thread: nothing is shared", async () => {
  const agent = buildMemoryAgent(chatty() as never, tools as never, new MemorySaver());
  await say(agent, "t1", "Hi, my name is Afeef.");
  const out = await say(agent, "t2", "What is my name?");
  assert.equal(out.messages.at(-1)?.content, "I do not know your name.");
  assert.equal(out.messages.length, 2);
});

test("calling without a thread_id is refused", async () => {
  const agent = buildMemoryAgent(chatty() as never, tools as never, new MemorySaver());
  await assert.rejects(agent.invoke({ messages: [new HumanMessage("hi")] }), /thread_id/);
});

test("getState returns the saved messages; getStateHistory lists checkpoints newest first", async () => {
  const agent = buildMemoryAgent(chatty() as never, tools as never, new MemorySaver());
  await say(agent, "t1", "Hi, my name is Afeef.");
  const snap = await agent.getState(threadConfig("t1"));
  assert.equal(snap.values.messages.length, 2);
  assert.deepEqual(snap.next, []); // finished: nothing left to run
  const steps: number[] = [];
  for await (const s of agent.getStateHistory(threadConfig("t1"))) steps.push(s.metadata?.step as number);
  assert.ok(steps.length >= 3, `expected at least 3 checkpoints, got ${steps.length}`);
  assert.deepEqual(steps, [...steps].sort((a, b) => b - a));
});

test("a thread with a tool call keeps the tool messages too", async () => {
  const model = fakeModel()
    .respondWithTools([{ name: "calculator", args: { a: 2, operation: "+", b: 3 } }])
    .respond(new AIMessage("5"));
  const agent = buildMemoryAgent(model as never, tools as never, new MemorySaver());
  await say(agent, "t1", "2+3?");
  const snap = await agent.getState(threadConfig("t1"));
  assert.deepEqual(snap.values.messages.map((m: BaseMessage) => m.getType()), ["human", "ai", "tool", "ai"]);
});

// The restart test needs a real Postgres. Run it with:
//   TEST_DATABASE_URL=postgresql://agent:agent_dev_only@localhost:5434/agent_memory npx tsx --test day-24/memory.test.ts
const url = process.env.TEST_DATABASE_URL;
test("postgres: a new process (new saver, new graph) resumes the thread", { skip: url ? false : "set TEST_DATABASE_URL to run" }, async () => {
  const thread = `test-${Date.now()}`;

  const saverA = await makePostgresSaver(url!);
  const agentA = buildMemoryAgent(chatty() as never, tools as never, saverA);
  await say(agentA, thread, "Hi, my name is Afeef.");
  await saverA.end(); // "the process exits"

  const saverB = await makePostgresSaver(url!); // "the process starts again"
  const agentB = buildMemoryAgent(chatty() as never, tools as never, saverB);
  const out = await say(agentB, thread, "What is my name?");
  await saverB.end();

  assert.equal(out.messages.at(-1)?.content, "Your name is Afeef.");
});
