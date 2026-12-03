// What happens when a tool throws, or the model sends arguments that do not match the schema?
// Run: npx tsx day-23/tool-errors.ts   (fake model, no API key)
import { fakeModel } from "@langchain/core/testing";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import * as z from "zod";
import { buildAgent } from "./agent-graph.js";
import { buildPrebuiltAgent } from "./prebuilt-agent.js";
import { calculator } from "./tools.js";

const boom = tool(() => { throw new Error("kaboom"); }, { name: "boom", description: "Always throws.", schema: z.object({}) });

const builders = { "hand-built": buildAgent, prebuilt: buildPrebuiltAgent };
const calls = {
  "tool throws": { name: "boom", args: {} },
  "wrong argument name": { name: "calculator", args: { a: 1, op: "+", b: 2 } },
};

for (const [agentName, build] of Object.entries(builders)) {
  for (const [label, call] of Object.entries(calls)) {
    const model = fakeModel().respondWithTools([call]).respond(new AIMessage("ok"));
    try {
      const out = await build(model as never, [boom, calculator] as never).invoke({ messages: [new HumanMessage("x")] });
      const toolMsg = out.messages.find((m) => ToolMessage.isInstance(m)) as ToolMessage;
      console.log(`${agentName} / ${label}: run finished. status=${toolMsg.status}. ${JSON.stringify(String(toolMsg.content).slice(0, 100))}`);
    } catch (e) {
      console.log(`${agentName} / ${label}: RUN CRASHED: ${(e as Error).message.slice(0, 100)}`);
    }
  }
}
