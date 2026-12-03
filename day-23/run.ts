// Run both agents against a real model. Needs ANTHROPIC_API_KEY in the repo-root .env (same as earlier days).
// npx tsx day-23/run.ts
import { fileURLToPath } from "node:url";
import { ChatAnthropic } from "@langchain/anthropic";
import { HumanMessage } from "@langchain/core/messages";
import { buildAgent } from "./agent-graph.js";
import { buildPrebuiltAgent } from "./prebuilt-agent.js";
import { makeTools } from "./tools.js";

// .env lives in the repo root, one folder above day-23/. Load it from there so the script works
// from any folder. Variables already set in the shell win over the file.
for (const path of [fileURLToPath(new URL("../.env", import.meta.url)),  ".env"]) {
  try {
    process.loadEnvFile(path);
  } catch {
    /* not there: try the next place */
  }
}


if (!process.env.ANTHROPIC_API_KEY)
  throw new Error("ANTHROPIC_API_KEY is not set");

const model = new ChatAnthropic({
  model: process.env.MODEL ?? "claude-haiku-5-5",
//  temperature: 0, // no temperature: this model rejects it;
  maxTokens: 500,
});

const tools = makeTools();

const questions = [
  "What is 1234 * 5678?",
  "What time is it in London, and what is 12 divided by 5?",
  "Say hello in Urdu.",
];

const agents = {
  "hand-built": buildAgent(model, tools),
  prebuilt: buildPrebuiltAgent(model, tools),
};

for (const question of questions) {
  console.log(`\nQ: ${question}`);
  for (const [name, agent] of Object.entries(agents)) {
    const out = await agent.invoke(
      { messages: [new HumanMessage(question)] },
      { recursionLimit: 10 },
    );
    const trace = out.messages.map((message) => {
      const calls =
        "tool_calls" in message && Array.isArray(message.tool_calls)
          ? message.tool_calls.map((c) => c.name)
          : [];
      return calls.length ? `ai[${calls.join(",")}]` : message.type;
    });
    const last = out.messages.at(-1);
    console.log(
      `  ${name.padEnd(10)} ${trace.join(" > ")}\n             ${String(last?.content).slice(0, 160)}`,
    );
  }
}
