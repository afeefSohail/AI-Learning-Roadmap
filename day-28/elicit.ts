// Day 28: the second question. The server's own confirmation arrives as a LangGraph interrupt with type "mcp_elicitation".
import { Command } from "@langchain/langgraph";
import { createMCPElicitationResume } from "@langchain/mcp-adapters";
import type { MCPElicitationInterrupt, MCPElicitationResponses } from "@langchain/mcp-adapters";
import type { Decision } from "../day-26/approval-agent.js";

export type Choice = "accept" | "decline" | "cancel";
type Interrupt = { id?: string; value: unknown };
type Paused = { __interrupt__?: Interrupt[] };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pausable = { invoke: (input: any, config: any) => Promise<unknown> };

export const isElicitation = (v: unknown): v is MCPElicitationInterrupt =>
  typeof v === "object" && v !== null && (v as { type?: unknown }).type === "mcp_elicitation";

/**
 * The answer for one question set. "accept" ticks every boolean field and nothing else.
 * A form with any other kind of field is declined, because this client does not know what to put there. Fail closed.
 */
export function responsesFor(payload: MCPElicitationInterrupt, choice: Choice): MCPElicitationResponses {
  const out: MCPElicitationResponses = {};
  for (const [key, req] of Object.entries(payload.requests)) {
    if (choice !== "accept") { out[key] = { action: choice, content: undefined }; continue; }
    const props = "requestedSchema" in req ? req.requestedSchema.properties : undefined;
    const fields = Object.entries(props ?? {});
    const onlyBooleans = req.mode !== "url" && fields.length > 0 && fields.every(([, f]) => (f as { type?: string }).type === "boolean");
    out[key] = onlyBooleans
      ? { action: "accept", content: Object.fromEntries(fields.map(([name]) => [name, true])) }
      : { action: "decline", content: undefined };
  }
  return out;
}

export type Asker = {
  /** The Day 26 question: the model wants to run these tools. */
  approve: (payload: unknown) => Promise<Decision>;
  /** The server's question: for example "Delete photo 11? This cannot be undone." */
  confirm: (payload: MCPElicitationInterrupt) => Promise<Choice>;
};

/** Day 26's drive(), for a graph whose tools can ask a question of their own. */
export async function driveMcp<T = { messages: { content: unknown }[] }>(
  agent: Pausable,
  input: unknown,
  config: unknown,
  ask: Asker,
): Promise<T> {
  let result = (await agent.invoke(input, config)) as Paused;
  while (result.__interrupt__?.length) {
    const pending = result.__interrupt__;
    let resume: unknown;
    if (pending.every((p) => isElicitation(p.value))) {
      // Two tool calls in one step can both ask. Every pending interrupt has to be answered in the same resume.
      resume = {};
      for (const p of pending) {
        const payload = p.value as MCPElicitationInterrupt;
        const choice = await ask.confirm(payload);
        Object.assign(resume as object, createMCPElicitationResume(p as never, responsesFor(payload, choice)));
      }
    } else {
      resume = await ask.approve(pending[0].value);
    }
    result = (await agent.invoke(new Command({ resume }), config)) as Paused;
  }
  return result as T;
}

/** The terminal's answer to the Day 26 question. "y" approves, "e 12" runs photo 12 instead, anything else rejects. */
export function parseApproval(text: string): Decision {
  const t = text.trim().toLowerCase();
  if (t === "y" || t === "yes") return { action: "approve" };
  const edit = t.match(/^e(?:dit)?\s+(\d+)$/);
  if (edit) return { action: "edit", args: { photoId: Number(edit[1]) } };
  return { action: "reject", reason: t === "n" || t === "no" || t === "" ? undefined : t };
}

/** The terminal's answer to the server's question. Only "y" accepts. Anything else declines. */
export const parseConfirm = (text: string): Choice => (["y", "yes"].includes(text.trim().toLowerCase()) ? "accept" : "decline");
