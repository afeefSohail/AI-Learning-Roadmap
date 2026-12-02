// Day 22: a router graph. One node decides, a conditional edge sends the run to a different node.
// No API key needed: the "router" is plain rules, so conditional edges are the only new idea.
import { END, START, StateGraph, StateSchema, ReducedValue } from "@langchain/langgraph";
import type { GraphNode } from "@langchain/langgraph";
import * as z from "zod";

export const Topic = z.enum(["math", "time", "weather", "general"]);
export type Topic = z.infer<typeof Topic>;

export const State = new StateSchema({
  question: z.string(),
  topic: Topic.default("general"),
  answer: z.string().default(""),
  trail: new ReducedValue(z.array(z.string()).default(() => []), {
    reducer: (left: string[], right: string[]) => left.concat(right),
  }),
});

// Node 1: decide the topic. It only writes state. It does NOT choose the next node.
export const classify: GraphNode<typeof State> = (s) => {
  const q = s.question.toLowerCase();
  const topic: Topic = /\d+\s*[-+*/x]\s*\d+/.test(q) ? "math" : /\b(weather|rain|temperature|forecast)\b/.test(q) ? "weather" : /\b(time|date|day)\b/.test(q) ? "time" : "general";
  return { topic, trail: ["classify"] };
};

// The routing function: reads state, returns the NAME of the next node (or a key of the path map).
export const routeByTopic = (s: typeof State.State): Topic => s.topic;

// Three branch nodes.
export const mathNode: GraphNode<typeof State> = (s) => {
  const m = s.question.match(/(-?\d+(?:\.\d+)?)\s*([-+*/x])\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return { answer: "I could not find a calculation.", trail: ["math"] };
  const a = Number(m[1]), b = Number(m[3]);
  const op = m[2] === "x" ? "*" : m[2];
  const value = op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : b === 0 ? NaN : a / b;
  return { answer: Number.isNaN(value) ? "Cannot divide by zero." : `${a} ${op} ${b} = ${value}`, trail: ["math"] };
};

// The clock is injectable so tests do not depend on today's date.
export const makeTimeNode = (now: () => Date = () => new Date()): GraphNode<typeof State> => (_s) => ({
  answer: `It is ${now().toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "full", timeStyle: "short" })} in Lahore.`,
  trail: ["time"],
});

// No weather service is called yet: this branch only proves a 4th route is easy to add.
export const weatherNode: GraphNode<typeof State> = (s) => ({
  answer: `I cannot look up live weather yet. You asked: "${s.question}"`,
  trail: ["weather"],
});

export const generalNode: GraphNode<typeof State> = (s) => ({
  answer: `I do not have a specialist for that yet. You asked: "${s.question}"`,
  trail: ["general"],
});

// Both paths end here.
export const finish: GraphNode<typeof State> = (s) => ({
  answer: `[${s.topic}] ${s.answer}`,
  trail: ["finish"],
});

export function buildGraph(now?: () => Date) {
  return new StateGraph(State)
    .addNode("classify", classify)
    .addNode("math", mathNode)
    .addNode("time", makeTimeNode(now))
    .addNode("weather", weatherNode)
    .addNode("general", generalNode)
    .addNode("finish", finish)
    .addEdge(START, "classify")
    // The new piece: after "classify", call routeByTopic(state) and follow the edge it names.
    // The third argument lists every legal destination, so the diagram can draw them.
    .addConditionalEdges("classify", routeByTopic, {
      math: "math",
      time: "time",
      weather: "weather",
      general: "general",
    })
    .addEdge("math", "finish")
    .addEdge("time", "finish")
    .addEdge("weather", "finish")
    .addEdge("general", "finish")
    .addEdge("finish", END)
    .compile();
}

export const graph = buildGraph();

if (process.argv[1]?.endsWith("router-graph.ts")) {
  for (const q of ["What is 12 x 7?", "What time is it?", "Will it rain tomorrow?", "Who wrote Hamlet?"]) {
    const out = await graph.invoke({ question: q });
    console.log(`${q}\n  -> ${out.answer}\n  trail: ${out.trail.join(" > ")}\n`);
  }
  console.log((await graph.getGraphAsync()).drawMermaid());
}
