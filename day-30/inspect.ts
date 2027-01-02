// Day 30: look at a thread after a run, a pause or a failure. Needs a checkpointer.
import type { BaseMessage } from "@langchain/core/messages";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Inspectable = { getState: (c: any) => Promise<any>; getStateHistory: (c: any) => AsyncIterable<any> };

const short = (m: BaseMessage) => {
  const calls = (m as { tool_calls?: { name: string }[] }).tool_calls ?? [];
  const text = typeof m.content === "string" ? m.content : "";
  return `${m.getType()}${calls.length ? `[asks ${calls.map((c) => c.name).join(",")}]` : ""}${text ? `: ${text.slice(0, 50).replace(/\s+/g, " ")}` : ""}`;
};

/** Where the thread is: what runs next, what is waiting, and the last few messages. */
export async function describeThread(agent: Inspectable, config: unknown) {
  const s = await agent.getState(config);
  const messages: BaseMessage[] = s.values?.messages ?? [];
  const asked = new Set<string>();
  const answered = new Set<string>();
  for (const m of messages) {
    for (const c of (m as { tool_calls?: { id?: string }[] }).tool_calls ?? []) if (c.id) asked.add(c.id);
    if (m.getType() === "tool") answered.add((m as unknown as { tool_call_id: string }).tool_call_id);
  }
  return {
    next: s.next as string[],
    waitingForAnswer: (s.tasks ?? []).flatMap((t: { interrupts?: unknown[] }) => t.interrupts ?? []).length,
    messages: messages.length,
    unansweredToolCalls: [...asked].filter((id) => !answered.has(id)).length,
    tail: messages.slice(-4).map(short),
  };
}

/** Every saved checkpoint, oldest first: the step, what was next, how many messages. */
export async function checkpointTable(agent: Inspectable, config: unknown): Promise<string[]> {
  const rows: string[] = [];
  for await (const s of agent.getStateHistory(config)) {
    rows.push(`step ${String(s.metadata?.step ?? "?").padStart(2)}  ${String(s.metadata?.source ?? "").padEnd(6)} next=${JSON.stringify(s.next)}  messages=${s.values?.messages?.length ?? 0}`);
  }
  return rows.reverse();
}
