import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { MemorySaver } from "@langchain/langgraph";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage } from "@langchain/core/messages";
import { buildApprovalAgent } from "../day-26/approval-agent.js";
import { makeNoteTools, seedNotes, type NotesStore } from "../day-26/notes-tools.js";
import { createServer } from "node:http";
import { buildApp, start, type StreamableAgent } from "./server.js";
import { converse, postStream } from "./client.js";
import { scriptedModel } from "./fake-script.js";
import type { SseEvent } from "./sse.js";

const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));
const listen = async (agent: StreamableAgent) => {
  const server = buildApp(agent).listen(0);
  servers.push(server);
  await new Promise((r) => server.once("listening", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const names = (events: SseEvent[]) => events.map((e) => e.event);

// A real agent with a scripted model: asks to delete n1, then answers.
const realAgent = (store: NotesStore = seedNotes()) => {
  const model = scriptedModel({ name: "delete_note", args: { id: "n1" } }, "Deleted it.");
  return { store, agent: buildApprovalAgent(model as never, makeNoteTools(store) as never, new MemorySaver()) as unknown as StreamableAgent };
};

test("a safe run streams start, steps, tokens and ends with done", async () => {
  const store = seedNotes();
  const model = fakeModel().respondWithTools([{ name: "list_notes", args: {} }]).respond(new AIMessage("You have three notes."));
  const agent = buildApprovalAgent(model as never, makeNoteTools(store) as never, new MemorySaver()) as unknown as StreamableAgent;
  const base = await listen(agent);
  const events: SseEvent[] = [];
  const status = await postStream(`${base}/chat`, { message: "List my notes" }, (e) => events.push(e));
  assert.equal(status, 200);
  assert.equal(names(events)[0], "start");
  assert.equal(names(events).at(-1), "done");
  assert.ok(!names(events).includes("interrupt"));
  const text = events.filter((e) => e.event === "token").map((e) => (e.data as { text: string }).text).join("");
  assert.ok(text.endsWith("You have three notes."), text);
});

test("a dangerous call pauses the stream: interrupt, then paused, and nothing is deleted yet", async () => {
  const { store, agent } = realAgent();
  const base = await listen(agent);
  const events: SseEvent[] = [];
  await postStream(`${base}/chat`, { message: "Delete n1" }, (e) => events.push(e));
  assert.deepEqual(names(events).slice(-2), ["interrupt", "paused"]);
  assert.ok(!names(events).includes("done"));
  const interrupt = events.find((e) => e.event === "interrupt")!.data as { calls: { name: string }[] };
  assert.equal(interrupt.calls[0].name, "delete_note");
  assert.equal(store.size, 3);
});

test("resume streams the rest of the run and ends with done", async () => {
  const { store, agent } = realAgent();
  const base = await listen(agent);
  const seen = await converse(base, "Delete n1", async () => ({ action: "approve" }));
  assert.equal(names(seen).at(-1), "done");
  assert.deepEqual(names(seen).filter((n) => ["interrupt", "paused", "tool_result", "done"].includes(n)), ["interrupt", "paused", "tool_result", "done"]);
  assert.equal((seen.find((e) => e.event === "tool_result")!.data as { text: string }).text, "Deleted note n1.");
  assert.deepEqual([...store.keys()], ["n2", "n3"]);
});

test("rejecting over the stream keeps the note", async () => {
  const { store, agent } = realAgent();
  const base = await listen(agent);
  await converse(base, "Delete n1", async () => ({ action: "reject", reason: "no" }));
  assert.equal(store.size, 3);
});

test("resume on a thread that is not paused is refused with 409 (Day 26 probes 3 and 5 are silent no-ops)", async () => {
  const { agent } = realAgent();
  const base = await listen(agent);
  const res = await fetch(`${base}/resume`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ threadId: "never-started", decision: { action: "approve" } }) });
  assert.equal(res.status, 409);
  assert.equal(((await res.json()) as { error: string }).error, "not_waiting_for_approval");
});

test("a new message on a paused thread is refused with 409", async () => {
  const { agent } = realAgent();
  const base = await listen(agent);
  await postStream(`${base}/chat`, { message: "Delete n1", threadId: "t1" }, () => {});
  const res = await fetch(`${base}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "hello", threadId: "t1" }) });
  assert.equal(res.status, 409);
  assert.equal(((await res.json()) as { error: string }).error, "waiting_for_approval");
});

test("bad bodies get 400: extra field, empty message, bad thread id, bad decision", async () => {
  const { agent } = realAgent();
  const base = await listen(agent);
  const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await post("/chat", { message: "hi", model: "x" })).status, 400);
  assert.equal((await post("/chat", { message: "" })).status, 400);
  assert.equal((await post("/chat", { message: "hi", threadId: "../etc" })).status, 400);
  assert.equal((await post("/resume", { threadId: "t", decision: { action: "approve", extra: 1 } })).status, 400);
  assert.equal((await post("/resume", { threadId: "t", decision: true })).status, 400);
});

test("a second request on a thread that is still running gets 409", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const slow: StreamableAgent = {
    getState: async () => ({ next: [] }),
    stream: async () => (async function* () { await gate; yield ["updates", { agent: {} }]; })(),
  };
  const base = await listen(slow);
  const first = postStream(`${base}/chat`, { message: "one", threadId: "busy" }, () => {});
  await new Promise((r) => setTimeout(r, 100));
  const second = await fetch(`${base}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "two", threadId: "busy" }) });
  assert.equal(second.status, 409);
  assert.equal(((await second.json()) as { error: string }).error, "thread_busy");
  release();
  await first;
});

test("when the client disconnects, the run's abort signal fires", async () => {
  let seenSignal: AbortSignal | undefined;
  const hang: StreamableAgent = {
    getState: async () => ({ next: [] }),
    stream: async (_i, config) => {
      seenSignal = config.signal;
      return (async function* () {
        yield ["updates", { agent: {} }];
        await new Promise((_r, rej) => config.signal.addEventListener("abort", () => rej(new Error("aborted")))); // waits until aborted
      })();
    },
  };
  const base = await listen(hang);
  const ac = new AbortController();
  const res = await fetch(`${base}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "x" }), signal: ac.signal });
  const reader = res.body!.getReader();
  await reader.read(); // first bytes arrived, the run is in flight
  assert.equal(seenSignal?.aborted, false);
  ac.abort(); // the client leaves
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(seenSignal?.aborted, true);
});

test("a run that finishes normally is NOT aborted by the close event that follows", async () => {
  let seenSignal: AbortSignal | undefined;
  const quick: StreamableAgent = {
    getState: async () => ({ next: [] }),
    stream: async (_i, config) => {
      seenSignal = config.signal;
      return (async function* () { yield ["updates", { agent: {} }]; })();
    },
  };
  const base = await listen(quick);
  const events: SseEvent[] = [];
  await postStream(`${base}/chat`, { message: "x" }, (e) => events.push(e));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(names(events).at(-1), "done");
  assert.equal(seenSignal?.aborted, false);
});

test("a failing run ends with an error event and no internal detail", async () => {
  const boom: StreamableAgent = {
    getState: async () => ({ next: [] }),
    stream: async () => (async function* () { throw new Error("secret database password is hunter2"); })(),
  };
  const base = await listen(boom);
  const events: SseEvent[] = [];
  const log = console.error;
  console.error = () => {};
  await postStream(`${base}/chat`, { message: "x" }, (e) => events.push(e));
  console.error = log;
  assert.equal(names(events).at(-1), "error");
  assert.ok(!JSON.stringify(events).includes("hunter2"));
});

test("start() fails when the port is already taken, instead of pretending to listen", async () => {
  const blocker = createServer().listen(0);
  await new Promise((r) => blocker.once("listening", r));
  const port = (blocker.address() as AddressInfo).port;
  const { agent } = realAgent();
  await assert.rejects(start(buildApp(agent), port), /EADDRINUSE/);
  blocker.close();
});

test("start() resolves with a listening server on a free port", async () => {
  const { agent } = realAgent();
  const server = await start(buildApp(agent), 0);
  assert.equal(server.listening, true);
  server.close();
});