// Day 26 demo, no API key needed: a scripted fake model asks to delete a note, three times.
// Run: npx tsx day-26/demo.ts
import { Command, MemorySaver } from "@langchain/langgraph";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { buildApprovalAgent, threadConfig, type Decision } from "./approval-agent";
import { makeNoteTools, seedNotes } from "./notes-tools";

async function scenario(title: string, decision: Decision) {
  const store = seedNotes();
  const model = fakeModel()
    .respondWithTools([{ name: "delete_note", args: { id: "n1" } }])
    .respond(new AIMessage("Done."));
  const agent = buildApprovalAgent(model as never, makeNoteTools(store) as never, new MemorySaver());
  const cfg = threadConfig("demo");

  console.log(`\n=== ${title} ===`);
  const paused = (await agent.invoke({ messages: [new HumanMessage("Delete note n1")] }, cfg)) as { __interrupt__?: { value: unknown }[] };
  console.log("paused with:", JSON.stringify(paused.__interrupt__?.[0]?.value));
  console.log("notes while paused:", [...store.keys()].join(","));
  console.log("graph says next =", (await agent.getState(cfg)).next);

  const out = await agent.invoke(new Command({ resume: decision }), cfg);
  console.log("resumed with:", JSON.stringify(decision));
  console.log("notes after:", [...store.keys()].join(","));
  console.log("last message:", String(out.messages.at(-1)?.content));
}

await scenario("approve", { action: "approve" });
await scenario("reject", { action: "reject", reason: "keep it" });
await scenario("edit (delete n3 instead of n1)", { action: "edit", args: { id: "n3" } });
