// Things that go wrong with conditional edges. Run: npx tsx day-22/routing-pitfalls.ts
import { START, END, StateGraph, StateSchema } from "@langchain/langgraph";
import * as z from "zod";

const S = new StateSchema({ path: z.string().default("") });
const mark = (name: string) => () => ({ path: name });

async function attempt(name: string, run: () => Promise<unknown>) {
  try { console.log(`${name}: ${JSON.stringify(await run())}`); }
  catch (e) { console.log(`${name}: ERROR ${(e as Error).constructor.name}: ${(e as Error).message.split("\n")[0].slice(0, 140)}`); }
}

await attempt("1. router returns a key that is not in the path map", async () =>
  new StateGraph(S).addNode("r", mark("r")).addNode("x", mark("x")).addEdge(START, "r")
    .addConditionalEdges("r", () => "zzz" as never, { a: "x" } as never).addEdge("x", END).compile().invoke({}));

await attempt("2. no path map, router returns a name that is not a node", async () =>
  new StateGraph(S).addNode("r", mark("r")).addNode("x", mark("x")).addEdge(START, "r")
    .addConditionalEdges("r", () => "nope").addEdge("x", END).compile().invoke({}));

await attempt("3. router returns END", async () =>
  new StateGraph(S).addNode("r", mark("r")).addNode("x", mark("x")).addEdge(START, "r")
    .addConditionalEdges("r", () => END).addEdge("x", END).compile().invoke({}));

await attempt("4. static edge AND conditional edge from the same node", async () =>
  new StateGraph(S).addNode("r", mark("r")).addNode("x", mark("x")).addNode("y", mark("y")).addEdge(START, "r")
    .addEdge("r", "x").addConditionalEdges("r", () => "y", { y: "y" }).addEdge("x", END).addEdge("y", END).compile().invoke({}));

const noMap = new StateGraph(S).addNode("r", mark("r")).addNode("x", mark("x")).addNode("y", mark("y")).addEdge(START, "r")
  .addConditionalEdges("r", () => "x").addEdge("x", END).addEdge("y", END).compile();
const edges = (await noMap.getGraphAsync()).drawMermaid().split("\n").filter((l) => l.includes("r -.->"));
console.log("5. diagram edges from r when there is no path map:", edges.map((l) => l.trim()));
