// Day 21: a 3-node LangGraph.js graph, and the same pipeline written by hand.
// No API key needed: the nodes are plain functions, so the graph machinery is the only new thing.
import { END, START, StateGraph, StateSchema, ReducedValue } from "@langchain/langgraph";
import type { GraphNode } from "@langchain/langgraph";
import * as z from "zod";

// 1. State: the shared object every node reads and returns updates for.
//    A plain field is OVERWRITTEN by an update. A ReducedValue is MERGED with a reducer.
export const State = new StateSchema({
  message: z.string(),
  category: z.enum(["billing", "bug", "other"]).default("other"),
  reply: z.string().default(""),
  trail: new ReducedValue(z.array(z.string()).default(() => []), {
    reducer: (left: string[], right: string[]) => left.concat(right),
  }),
});

// 2. Nodes: each takes the whole state and returns only the fields it changes.
export const clean: GraphNode<typeof State> = (state) => ({
  message: state.message.trim().replace(/\s+/g, " "),
  trail: ["clean"],
});

export const classify: GraphNode<typeof State> = (state) => {
  const message = state.message.toLowerCase();
  const category = /refund|charge|invoice|payment/.test(message) ? "billing" : /crash|error|broken|bug/.test(message) ? "bug" : "other";
  return { category, trail: ["classify"] };
};

export const draft: GraphNode<typeof State> = (state) => ({
  reply: `[${state.category}] Thanks for writing in. We received: "${state.message}"`,
  trail: ["draft"],
});

// 3. Edges: the wiring. START and END are the entry and exit markers.
export const graph = new StateGraph(State)
  .addNode("clean", clean)
  .addNode("classify", classify)
  .addNode("draft", draft)
  .addEdge(START, "clean")
  .addEdge("clean", "classify")
  .addEdge("classify", "draft")
  .addEdge("draft", END)
  .compile();

// 4. The same pipeline by hand. This is what we wrote on Day 7, minus the model.
//    You must write the state merge yourself.
// This TypeScript function (runByHand) is a manual dependency-free implementation of a state machine
// showing the exact mechanics that LangGraph automates under the hood.
type PlainState = { message: string; category: string; reply: string; trail: string[] };
export function runByHand(message: string): PlainState {
  let state: PlainState = { message, category: "other", reply: "", trail: [] };
  const steps = [clean, classify, draft] as const;
  for (const step of steps) {
    const updatedNodeState = (step as unknown as (s: PlainState) => Partial<PlainState>)(state);
    // Standard state channel (last write wins)
    const { trail, ...rest } = updatedNodeState;
    state = { ...state, ...rest, trail: trail ? state.trail.concat(trail) : state.trail };
  }
  return state;
}

// Run it directly: npx tsx day-21/hello-graph.ts
if (process.argv[1]?.endsWith("hello-graph.ts")) {
  const input = "  I was charged twice,   please refund me  ";
  const viaGraph = await graph.invoke({ message: input });
  const byHand = runByHand(input);
  console.log("graph :", viaGraph);
  console.log("by hand:", byHand);
  console.log("same result:", JSON.stringify(viaGraph) === JSON.stringify(byHand));
  console.log("\n" + (await graph.getGraphAsync()).drawMermaid());
}
