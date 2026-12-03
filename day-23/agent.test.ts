import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { buildAgent, routeAfterAgent } from "./agent-graph.js";
import { buildPrebuiltAgent } from "./prebuilt-agent.js";
import { calculator, makeTimeTool, makeTools } from "./tools.js";

const fixedNow = () => new Date("2026-12-03T12:00:00Z"); // 17:00 in Lahore
const tools = makeTools(fixedNow);

const builders = { "hand-built": buildAgent, prebuilt: buildPrebuiltAgent } as const;
const kinds = (msgs: { type?: string; getType?: () => string }[]) => msgs.map((m) => m.getType?.() ?? m.type);

for (const [name, build] of Object.entries(builders)) {
  test(`${name}: tool call, then final answer`, async () => {
    const model = fakeModel()
      .respondWithTools([{ name: "calculator", args: { a: 12, operation: "*", b: 7 } }])
      .respond(new AIMessage("12 x 7 is 84."));
    const out = await build(model as never, tools as never).invoke({ messages: [new HumanMessage("What is 12 x 7?")] });
    assert.deepEqual(kinds(out.messages as never), ["human", "ai", "tool", "ai"]);
    const toolMsg = out.messages[2] as ToolMessage;
    assert.equal(toolMsg.content, "84");
    assert.equal(out.messages.at(-1)?.content, "12 x 7 is 84.");
    assert.equal(model.callCount, 2);
  });

  test(`${name}: no tool needed means one model call`, async () => {
    const model = fakeModel().respond(new AIMessage("Hello!"));
    const out = await build(model as never, tools as never).invoke({ messages: [new HumanMessage("Hi")] });
    assert.deepEqual(kinds(out.messages as never), ["human", "ai"]);
    assert.equal(model.callCount, 1);
  });

  test(`${name}: two tool calls in one turn both run`, async () => {
    const model = fakeModel()
      .respondWithTools([
        { name: "calculator", args: { a: 2, operation: "+", b: 3 } },
        { name: "current_time", args: { timeZone: "Asia/Karachi" } },
      ])
      .respond(new AIMessage("done"));
    const out = await build(model as never, tools as never).invoke({ messages: [new HumanMessage("two things")] });
    assert.deepEqual(kinds(out.messages as never), ["human", "ai", "tool", "tool", "ai"]);
    assert.equal(out.messages[2].content, "5");
    assert.match(String(out.messages[3].content), /3 December 2026 at 17:00/);
  });

  test(`${name}: a failing tool does not crash the run`, async () => {
    const model = fakeModel()
      .respondWithTools([{ name: "calculator", args: { a: 1, operation: "/", b: 0 } }])
      .respond(new AIMessage("I cannot divide by zero."));
    const out = await build(model as never, tools as never).invoke({ messages: [new HumanMessage("1/0")] });
    assert.equal(out.messages[2].content, "Error: division by zero");
    assert.equal(out.messages.at(-1)?.content, "I cannot divide by zero.");
  });
}

test("hand-built: the loop stops at the recursion limit (the Day 7 MAX_STEPS)", async () => {
  // the fake model answers from a queue, so queue 20 tool calls: it never says "done"
  const looping = fakeModel();
  for (let i = 0; i < 20; i++) looping.respond(new AIMessage({ content: "", tool_calls: [{ id: `c${i}`, name: "calculator", args: { a: 1, operation: "+", b: 1 } }] }));
  await assert.rejects(
    buildAgent(looping as never, tools as never).invoke({ messages: [new HumanMessage("loop")] }, { recursionLimit: 6 }),
    (e: Error) => e.name === "GraphRecursionError",
  );
  assert.ok(looping.callCount <= 4, `model was called ${looping.callCount} times`);
});

test("routing function: tool calls go to tools, plain answers go to END", () => {
  const withCall = new AIMessage({ content: "", tool_calls: [{ id: "1", name: "calculator", args: {} }] });
  assert.equal(routeAfterAgent({ messages: [new HumanMessage("x"), withCall] } as never), "tools");
  assert.equal(routeAfterAgent({ messages: [new HumanMessage("x"), new AIMessage("hi")] } as never), "__end__");
});

test("tools work on their own, without any model", async () => {
  assert.equal(await calculator.invoke({ a: 9, operation: "-", b: 10 }), "-1");
  const time = makeTimeTool(fixedNow);
  assert.equal(await time.invoke({ timeZone: "Europe/London" }), "Thursday, 3 December 2026 at 12:00");
  assert.match(String(await time.invoke({ timeZone: "Nowhere/City" })), /unknown time zone/);
});

test("hand-built: the model is told about both tools (bindTools)", async () => {
  // The fake model would answer even without bindTools, so spy on the call.
  // A real model that was never given the tools cannot ask for them.
  const model = fakeModel().respond(new AIMessage("hi"));
  const bound: string[] = [];
  const original = model.bindTools.bind(model);
  model.bindTools = ((t: { name: string }[]) => { bound.push(...t.map((x) => x.name)); return original(t as never); }) as never;
  await buildAgent(model as never, tools as never).invoke({ messages: [new HumanMessage("hi")] });
  assert.deepEqual(bound.sort(), ["calculator", "current_time"]);
});
