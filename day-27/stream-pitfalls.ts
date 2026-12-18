// Day 27: what the stream really does. Every probe prints the REAL result.
// Run: npx tsx day-27/stream-pitfalls.ts
import { END, MemorySaver, START, StateGraph, StateSchema } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import * as z from "zod";
import { scriptedModel } from "./fake-script.js";
import { buildApprovalAgent, threadConfig } from "../day-26/approval-agent.js";
import { makeNoteTools, seedNotes } from "../day-26/notes-tools.js";

const show = async (title: string, fn: () => Promise<unknown>) => {
  try {
    console.log(`${title}\n  -> ${JSON.stringify(await fn())}\n`);
  } catch (e) {
    console.log(`${title}\n  -> ${(e as Error).name}: ${(e as Error).message.split("\n")[0]}\n`);
  }
};
const agent = () =>
  buildApprovalAgent(
    scriptedModel({ name: "delete_note", args: { id: "n1" } }, "Done.") as never,
    makeNoteTools(seedNotes()) as never,
    new MemorySaver(),
  );
const ask = { messages: [new HumanMessage("Delete n1")] };
const collect = async (it: AsyncIterable<unknown>) => {
  const out: unknown[] = [];
  for await (const c of it) out.push(c);
  return out;
};

await show("1. stream a run that pauses: does the loop throw, and what is the last chunk?", async () => {
  const chunks = (await collect(await agent().stream(ask, { ...threadConfig("a"), streamMode: "updates" }))) as Record<string, unknown>[];
  return { threw: false, chunks: chunks.length, lastChunkKeys: Object.keys(chunks.at(-1)!) };
});

await show("2. streamMode 'messages' ONLY: can the client see that the run paused?", async () => {
  const chunks = await collect(await agent().stream(ask, { ...threadConfig("b"), streamMode: "messages" }));
  return { chunks: chunks.length, anyInterruptInThere: JSON.stringify(chunks).includes("__interrupt__") };
});

await show("3. 'updates' vs 'values': how many chunks, and how many characters in total (values repeats the state)", async () => {
  const size = async (mode: "updates" | "values", id: string) => {
    const chunks = await collect(await agent().stream(ask, { ...threadConfig(id), streamMode: mode }));
    return { chunks: chunks.length, chars: JSON.stringify(chunks).length };
  };
  return { updates: await size("updates", "c1"), values: await size("values", "c2") };
});

await show("4. the fake model replies in ONE 'messages' chunk, not word by word (a real model is the way to see tokens)", async () => {
  const a = agent();
  await collect(await a.stream(ask, { ...threadConfig("d"), streamMode: "updates" }));
  const { Command } = await import("@langchain/langgraph");
  const chunks = (await collect(await a.stream(new Command({ resume: { action: "approve" } }), { ...threadConfig("d"), streamMode: "messages" }))) as [any, any][];
  return chunks.map(([m, meta]) => ({ type: m.constructor.name, node: meta.langgraph_node, text: String(m.content) }));
});

// 5 and 6 use a graph with a slow node, to see what cancelling and walking away do.
const S = new StateSchema({ log: z.string().default("") });
const slowGraph = (flag: { finished: boolean }) =>
  new StateGraph(S)
    .addNode("a", (): any => ({ log: "a" }))
    .addNode("slow", async () => {
      await new Promise((r) => setTimeout(r, 800));
      flag.finished = true;
      return { log: "slow done" };
    })
    .addEdge(START, "a").addEdge("a", "slow").addEdge("slow", END)
    .compile({ checkpointer: new MemorySaver() });

await show("5. abort the signal while a node is running: how fast does the stream stop, and does the node's work stop?", async () => {
  const flag = { finished: false };
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 200);
  const t0 = Date.now();
  let outcome = "ended normally";
  try {
    await collect(await slowGraph(flag).stream({}, { configurable: { thread_id: "e" }, streamMode: "updates", signal: ac.signal }));
  } catch (e) {
    outcome = `threw ${(e as Error).name}`;
  }
  const stoppedAfterMs = Date.now() - t0;
  await new Promise((r) => setTimeout(r, 900));
  return { outcome, stoppedAfterMs: stoppedAfterMs < 500 ? "under 500" : stoppedAfterMs, nodeStillFinishedItsWork: flag.finished };
});

await show("6. the consumer stops reading (break out of the loop): does the graph keep running?", async () => {
  const flag = { finished: false };
  for await (const _c of await slowGraph(flag).stream({}, { configurable: { thread_id: "f" }, streamMode: "updates" })) break;
  await new Promise((r) => setTimeout(r, 1000));
  return { nodeStillFinishedItsWork: flag.finished };
});
