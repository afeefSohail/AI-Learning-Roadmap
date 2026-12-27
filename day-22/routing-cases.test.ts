// Day 22: a golden set for the router. Real questions, and the route(s) each one may take.
// Run it every time the routing rules (or, later, a routing prompt) change.
// A path map only catches a name that does not exist. A model that picks the WRONG node that does exist runs fine.
// Questions that fit two topics are where that goes wrong first, so they accept either of the two routes, and nothing else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph, type Topic } from "./router-graph.js";

const graph = buildGraph(() => new Date("2026-12-02T15:02:00Z"));

type Case = { question: string; allowed: Topic[]; knownMiss?: string };

const cases: Case[] = [
  // one clear topic
  { question: "What is 12 x 7?", allowed: ["math"] },
  { question: "What time is it?", allowed: ["time"] },
  { question: "Will it rain tomorrow?", allowed: ["weather"] },
  { question: "Who wrote Hamlet?", allowed: ["general"] },
  // two topics in one question: either is fine, "general" and the unrelated topics are not
  { question: "What day is it, and will it rain?", allowed: ["time", "weather"] },
  { question: "What's 5 + 5 and what's the weather?", allowed: ["math", "weather"] },
  { question: "How many days are in 3 x 10 weeks?", allowed: ["math", "time"] },
  { question: "What is the time difference between 9 and 5?", allowed: ["time", "math"] },
  // the rules read "12-5" and "5 x 3" as sums, so these go to math. A person means weather.
  { question: "What is the temperature on 12-5?", allowed: ["weather"], knownMiss: "the rules see 12-5 as a subtraction" },
  { question: "Is it going to rain at 5 x 3 pm?", allowed: ["weather"], knownMiss: "the rules see 5 x 3 as a multiplication" },
];

for (const c of cases) {
  // todo: a known miss is run and reported, but it does not fail the suite
  test(`"${c.question}" goes to ${c.allowed.join(" or ")}`, { todo: c.knownMiss ?? false }, async () => {
    const out = await graph.invoke({ question: c.question });
    assert.ok(c.allowed.includes(out.topic), `went to ${out.topic}`);
  });
}
