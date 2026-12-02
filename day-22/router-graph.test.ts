import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph, classify, routeByTopic, State } from "./router-graph.js";

const fixed = () => new Date("2026-12-02T15:02:00Z"); // 20:02 in Lahore
const graph = buildGraph(fixed);

const cases: [string, string, string[]][] = [
  ["What is 12 x 7?", "math", ["classify", "math", "finish"]],
  ["what is 100 / 4", "math", ["classify", "math", "finish"]],
  ["What time is it?", "time", ["classify", "time", "finish"]],
  ["Will it rain tomorrow?", "weather", ["classify", "weather", "finish"]],
  ["Who wrote Hamlet?", "general", ["classify", "general", "finish"]],
];

for (const [question, topic, trail] of cases) {
  test(`routes "${question}" to ${topic}`, async () => {
    const out = await graph.invoke({ question });
    assert.equal(out.topic, topic);
    assert.deepEqual(out.trail, trail);
    assert.ok(out.answer.startsWith(`[${topic}]`));
  });
}

test("math answers are right", async () => {
  assert.match((await graph.invoke({ question: "12 x 7" })).answer, /12 \* 7 = 84/);
  assert.match((await graph.invoke({ question: "9 - 10" })).answer, /9 - 10 = -1/);
  assert.match((await graph.invoke({ question: "5 / 0" })).answer, /Cannot divide by zero/);
});

test("time node uses the injected clock (Asia/Karachi)", async () => {
  const out = await graph.invoke({ question: "what time is it" });
  assert.match(out.answer, /2 December 2026 at 20:02 in Lahore/);
});

test("the routing function is pure: it only reads state", () => {
  assert.equal(routeByTopic({ ...({} as typeof State.State), topic: "time" }), "time");
});

test("classify writes the topic but does not run a branch", async () => {
  const update = await classify({ question: "2 + 2", topic: "general", answer: "", trail: [] } as typeof State.State, {} as never);
  assert.deepEqual(update, { topic: "math", trail: ["classify"] });
});

test("the compiled graph draws one dotted edge per route", async () => {
  const mermaid = (await graph.getGraphAsync()).drawMermaid();
  for (const to of ["math", "time", "weather", "general"]) assert.match(mermaid, new RegExp(`classify -\\.-> ${to};`));
});
