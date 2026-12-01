import { test } from "node:test";
import assert from "node:assert/strict";
import { graph, runByHand } from "./hello-graph.js";

const cases: [string, string][] = [
  ["  I was charged twice,   please refund me ", "billing"],
  ["The app has a crash on login", "bug"],
  ["Do you have a dark theme?", "other"],
];

for (const [input, category] of cases) {
  test(`graph classifies: ${input.trim()}`, async () => {
    const out = await graph.invoke({ message: input });
    assert.equal(out.category, category);
    assert.deepEqual(out.trail, ["clean", "classify", "draft"]);
    assert.equal(out.message, input.trim().replace(/\s+/g, " "));
  });
  test(`graph and hand-written loop agree: ${input.trim()}`, async () => {
    assert.deepEqual(await graph.invoke({ message: input }), runByHand(input));
  });
}

test("reducer appends, plain field overwrites", async () => {
  const out = await graph.invoke({ message: "x", trail: ["start"] });
  assert.deepEqual(out.trail, ["start", "clean", "classify", "draft"]);
});
