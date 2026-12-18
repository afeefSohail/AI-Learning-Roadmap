// Day 27: turn LangGraph stream chunks into the small, stable events the client sees.
// The client should not depend on LangGraph's chunk shapes, so only these events cross the wire:
//   step {node, toolCalls?}   a node finished
//   token {text, node}        a piece of model text
//   tool_result {name, text}  a tool finished
//   interrupt {id, ...payload} the run is waiting for a person
import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { textOf } from "../day-26/drive.js";

export type OutEvent = { event: "step" | "token" | "tool_result" | "interrupt"; data: Record<string, unknown> };

// With streamMode: ["updates", "messages"], every chunk is a [mode, payload] pair.
export function toEvents(chunk: unknown): OutEvent[] {
  const [mode, payload] = chunk as [string, any];
  const out: OutEvent[] = [];

  if (mode === "updates") {
    for (const [node, update] of Object.entries(payload as Record<string, any>)) {
      if (node === "__interrupt__") {
        // A paused run shows up as one more update, not as an error.
        for (const i of update as { id?: string; value: Record<string, unknown> }[]) out.push({ event: "interrupt", data: { id: i.id, ...i.value } });
        continue;
      }
      const last = update?.messages?.at?.(-1);
      const toolCalls = AIMessage.isInstance(last) ? last.tool_calls?.map((c) => c.name) : undefined;
      out.push({ event: "step", data: toolCalls?.length ? { node, toolCalls } : { node } });
    }
  } else if (mode === "messages") {
    const [message, metadata] = payload as [unknown, { langgraph_node?: string }];
    if (ToolMessage.isInstance(message)) {
      out.push({ event: "tool_result", data: { name: message.name, text: textOf(message.content) } });
    } else if (AIMessage.isInstance(message)) {
      const text = textOf(message.content);
      if (text) out.push({ event: "token", data: { text, node: metadata?.langgraph_node } });
    }
  }
  return out;
}
