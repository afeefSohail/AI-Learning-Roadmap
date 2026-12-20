// Day 26: the caller's side of an interrupt. Invoke, and while the run is paused, ask a person and resume.
// This is a loop, not an if: after a rejection the model may try again and pause a second time.
import { Command } from "@langchain/langgraph";
import type { Decision } from "./approval-agent.js";

// `any` on purpose: a compiled graph's invoke() has a very specific input type, and this helper
// only needs "something with invoke".
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pausable = { invoke: (input: any, config: any) => Promise<unknown> };
type Paused = { __interrupt__?: { value: unknown }[] };

export async function drive<T = { messages: { content: unknown }[] }>(
  agent: Pausable,
  input: unknown,
  config: unknown,
  decide: (payload: unknown) => Promise<Decision>,
): Promise<T> {
  let result = (await agent.invoke(input, config)) as Paused;
  while (result.__interrupt__?.length) {
    const decision = await decide(result.__interrupt__[0].value);
    result = (await agent.invoke(new Command({ resume: decision }), config)) as Paused;
  }
  return result as T;
}

// "y" approves, "n" rejects, "e n3" edits the id. Anything else rejects (fail closed).
export function parseAnswer(text: string): Decision {
  const t = text.trim().toLowerCase();
  if (t === "y" || t === "yes") return { action: "approve" };
  const edit = t.match(/^e(?:dit)?\s+(\S+)$/);
  if (edit) return { action: "edit", args: { id: edit[1] } };
  return { action: "reject", reason: t === "n" || t === "no" || t === "" ? undefined : t };
}

// Claude's reply content is a string OR a list of blocks ([{ type: "text", text }, ...]).
// String(list) prints "[object Object]", so join the text blocks instead.
export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content);
  return content
    .filter((block): block is { type: "text"; text: string } => (block as { type?: string })?.type === "text")
    .map((block) => block.text)
    .join("\n");
}