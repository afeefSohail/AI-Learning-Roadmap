// What does .compile() actually check? Run: npx tsx day-21/compile-checks.ts
import { START, END, StateGraph, StateSchema } from "@langchain/langgraph";
import * as z from "zod";

const S = new StateSchema({ value: z.string().default("") });
const step = () => ({ value: "x" });

function attempt(name: string, build: () => unknown) {
  try { build(); console.log(`${name}: compiled OK`); }
  catch (e) { console.log(`${name}: ERROR: ${(e as Error).message.split("\n")[0]}`); }
}

attempt("node with no edges", () =>
  new StateGraph(S).addNode("one", step).addNode("orphan", step).addEdge(START, "one").addEdge("one", END).compile());
attempt("edge to a missing node", () =>
  new StateGraph(S).addNode("one", step).addEdge(START, "one").addEdge("one", "nope" as never).compile());
attempt("no edge from START", () =>
  new StateGraph(S).addNode("one", step).addEdge("one", END).compile());
attempt("node named like a state key", () =>
  new StateGraph(S).addNode("value", step).addEdge(START, "value").addEdge("value", END).compile());

const uncompiled = new StateGraph(S).addNode("one", step).addEdge(START, "one").addEdge("one", END);
console.log("invoke on the uncompiled builder:", typeof (uncompiled as unknown as { invoke?: unknown }).invoke);
