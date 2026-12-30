// Day 29: the caller's side when the questions can come from two levels down.
//
// Day 26's drive() and Day 28's driveMcp() resume with ONE unkeyed value. With a supervisor that is not safe:
// an unkeyed value is not "the answer to the question I just showed". It goes to the NEXT interrupt that asks,
// including one nobody has shown to a person yet. (probe 2 in team-pitfalls.ts, and a test, show a delete that was never asked about.)
// So every answer here is keyed by the interrupt's id: { [id]: decision } for an approval, createMCPElicitationResume for the server's question.
import { Command } from "@langchain/langgraph";
import { createMCPElicitationResume } from "@langchain/mcp-adapters";
import type { MCPElicitationInterrupt } from "@langchain/mcp-adapters";
import { isElicitation, responsesFor, type Asker } from "../day-28/elicit.js";

type Interrupt = { id?: string; value: unknown };
type Paused = { __interrupt__?: Interrupt[] };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pausable = { invoke: (input: any, config: any) => Promise<unknown> };

export type Asked = { kind: "approval" | "server"; id: string; summary: string };

export async function driveTeam<T extends object = { messages: { content: unknown }[] }>(
  agent: Pausable,
  input: unknown,
  config: unknown,
  ask: Asker,
  maxRounds = 10,
): Promise<T & { asked: Asked[] }> {
  const asked: Asked[] = [];
  let result = (await agent.invoke(input, config)) as Paused;
  for (let round = 0; result.__interrupt__?.length; round++) {
    if (round >= maxRounds) throw new Error(`Still paused after ${maxRounds} rounds. Stopping instead of looping.`);
    let resume: Record<string, unknown> = {};
    for (const p of result.__interrupt__) {
      if (!p.id) throw new Error("An interrupt without an id cannot be answered safely.");
      if (isElicitation(p.value)) {
        const payload = p.value as MCPElicitationInterrupt;
        asked.push({ kind: "server", id: p.id, summary: Object.values(payload.requests).map((r) => r.message).join(" | ") });
        const choice = await ask.confirm(payload);
        resume = { ...resume, ...(createMCPElicitationResume(p as never, responsesFor(payload, choice)) as Record<string, unknown>) };
      } else {
        const calls = (p.value as { calls?: { name: string; args: unknown }[] }).calls ?? [];
        asked.push({ kind: "approval", id: p.id, summary: calls.map((c) => `${c.name}(${JSON.stringify(c.args)})`).join(", ") });
        resume = { ...resume, [p.id]: await ask.approve(p.value) };
      }
    }
    result = (await agent.invoke(new Command({ resume }), config)) as Paused;
  }
  return Object.assign(result as unknown as T, { asked });
}
