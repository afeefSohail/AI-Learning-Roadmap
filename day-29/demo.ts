// Day 29 demo, no model and no network: "delete note n1 and photo 11" through a supervisor and two specialists.
// Run: npx tsx day-29/demo.ts
import { HumanMessage, ToolMessage } from "@langchain/core/messages";
import { deletes, reset } from "../day-20/mock-api.js";
import { threadConfig } from "../day-26/approval-agent.js";
import { textOf } from "../day-26/drive.js";
import { driveTeam } from "./drive-team.js";
import { makeTeam, startWorld } from "./harness.js";

const world = await startWorld();
reset();
const team = await makeTeam(world, {
  // Step 1 asks for both. The second is refused (one specialist per step), so step 2 asks for it again.
  supervisor: [[{ name: "ask_notes", args: { request: "Delete note n1" } }, { name: "ask_photos", args: { request: "Delete photo 11" } }], [{ name: "ask_photos", args: { request: "Delete photo 11" } }], "Note n1 and photo 11 are deleted."],
  notes: [[{ name: "delete_note", args: { id: "n1" } }], "Deleted n1."],
  photos: [[{ name: "userauth_delete_photo", args: { photoId: 11 } }], "Deleted photo 11."],
});
console.log(`notes before: ${[...team.notes.keys()].join(", ")}`);
let n = 0;
const out = await driveTeam<{ messages: { content: unknown }[] }>(team.agent, { messages: [new HumanMessage("Delete note n1 and photo 11.")] }, threadConfig("demo"), {
  approve: async (p) => {
    const calls = (p as { calls: { name: string; args: unknown }[] }).calls;
    console.log(`question ${++n} (approval): ${calls.map((c) => `${c.name}(${JSON.stringify(c.args)})`).join(", ")}  [notes now: ${[...team.notes.keys()].join(", ")}; photo deletes so far: ${deletes().length}] -> approve`);
    return { action: "approve" };
  },
  confirm: async (p) => {
    console.log(`question ${++n} (server): ${Object.values(p.requests).map((r) => r.message.split("\n")[0]).join(" | ")}  [photo deletes so far: ${deletes().length}] -> accept`);
    return "accept";
  },
});
console.log(`\nwhat the supervisor saw from its specialists:`);
for (const m of out.messages) if (ToolMessage.isInstance(m)) console.log(`  ${m.name}: ${textOf(m.content)}`);
console.log(`answer: ${textOf(out.messages.at(-1)!.content)}`);
console.log(`notes after: ${[...team.notes.keys()].join(", ")} | photo deletes: ${JSON.stringify(deletes().map((d) => d.path))}`);
await team.conn.close();
await world.stop();
process.exit(0);
