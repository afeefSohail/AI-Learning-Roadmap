// Day 27 demo, no API key: start the SSE server in this process with a scripted fake model,
// run the client against it, and print every event with a timestamp. Approves the deletion.
// Run: npx tsx day-27/demo.ts
import type { AddressInfo } from "node:net";
import { MemorySaver } from "@langchain/langgraph";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage } from "@langchain/core/messages";
import { buildApprovalAgent } from "../day-26/approval-agent.js";
import { makeNoteTools, seedNotes } from "../day-26/notes-tools.js";
import { converse } from "./client.js";
import { scriptedModel } from "./fake-script.js";
import { buildApp, type StreamableAgent } from "./server.js";

const store = seedNotes();
const model = scriptedModel({ name: "delete_note", args: { id: "n1" } }, "Deleted the milk note.");
const agent = buildApprovalAgent(model as never, makeNoteTools(store) as never, new MemorySaver()) as unknown as StreamableAgent;
const server = buildApp(agent).listen(0);
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const t0 = Date.now();
console.log("notes before:", [...store.keys()].join(","));
await converse(
  base,
  "Delete the note about milk.",
  async (i) => {
    console.log(`        (the client decides: approve ${JSON.stringify((i.calls as { name: string; args: unknown }[])[0])})`);
    return { action: "approve" };
  },
  (e) => console.log(`${String(Date.now() - t0).padStart(5)} ms  ${e.event.padEnd(11)} ${JSON.stringify(e.data)}`.replace(/"threadId":"[^"]+"/, '"threadId":"…"')),
);
console.log("notes after: ", [...store.keys()].join(","));
server.close();
