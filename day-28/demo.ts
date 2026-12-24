// Day 28: no API key. Your Day 18 server tools, the Day 20 mock API, a scripted model and a person who always says yes.
// npx tsx day-28/demo.ts
import { HumanMessage } from "@langchain/core/messages";
import { deletes, reset, state } from "../day-20/mock-api.js";
import { threadConfig } from "../day-26/approval-agent.js";
import { driveMcp } from "./elicit.js";
import { makeAgent, startWorld } from "./harness.js";

const world = await startWorld();
reset();
const { conn, agent } = await makeAgent(world, [{ name: "userauth_delete_photo", args: { photoId: 11 } }]);
console.log(`tools:          ${conn.tools.map((t) => t.name).join(", ")}`);
console.log(`need approval:  ${[...conn.dangerous].join(", ")}`);
console.log(`photos before:  ${state.photos.filter((p) => p.userId === 1).map((p) => p.id).join(", ")}`);

await driveMcp(agent, { messages: [new HumanMessage("Delete photo 11.")] }, threadConfig("demo"), {
  approve: async (payload) => {
    const p = payload as { calls: { name: string; args: unknown }[] };
    console.log(`\nquestion 1 (my agent):   run ${p.calls.map((c) => `${c.name}(${JSON.stringify(c.args)})`).join(", ")}?  deletes so far: ${deletes().length}`);
    console.log("  answer: approve");
    return { action: "approve" };
  },
  confirm: async (p) => {
    console.log(`\nquestion 2 (the server): ${Object.values(p.requests).map((r) => r.message.split("\n")[0]).join(" | ")}  deletes so far: ${deletes().length}`);
    console.log("  answer: accept");
    return "accept";
  },
});
console.log(`\nphotos after:   ${state.photos.filter((p) => p.userId === 1).map((p) => p.id).join(", ")}  (DELETE calls: ${deletes().length})`);
await conn.close();
await world.stop();
process.exit(0);
