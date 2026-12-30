// Day 29: a whole agent wrapped as ONE tool, so a supervisor can call it like any other tool.
//
//   supervisor --ask_notes({request})--> notes agent (its own model, its own tools, its own approval gate)
//              <-- the notes agent's LAST message, as text. Nothing else crosses back.
//
// Rules that matter in here:
//  1. The specialist starts from a fresh message list each call (it is stateless). The supervisor's history is not passed in.
//  2. Errors are not caught around invoke(). A pause inside the specialist is thrown as a GraphInterrupt.
//     A try/catch that swallows it turns a pause into "done" (Day 26's rule, one level further down).
//  3. Two specialists must not run in the same supervisor step. They get the same internal checkpoint namespace, so after
//     a pause the step runs again and a specialist that had already finished is run again too: a third model call and a
//     replaced answer (probe 7). `Exclusive` refuses the second call with an error that tells the supervisor to ask
//     again in its next step.
import { tool } from "@langchain/core/tools";
import { HumanMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import * as z from "zod";
import { textOf } from "../day-26/drive.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Invokable = { invoke: (input: any, config?: RunnableConfig) => Promise<{ messages: { content: unknown }[] }> };

/**
 * One running specialist per thread. Share one instance between every specialist you wrap.
 * A second call that arrives while the first is still running is refused.
 * (Waiting for the first to finish is not enough: after a pause the step runs again, and the specialists share one
 * saved state. A version that waited instead of refusing still gave the photos specialist the notes specialist's answer.)
 */
export class Exclusive {
  private owner = new Map<string, string>(); // thread id -> tool call id
  enter(thread: string, callId: string): boolean {
    const current = this.owner.get(thread);
    if (current && current !== callId) return false;
    this.owner.set(thread, callId);
    return true;
  }
  leave(thread: string, callId: string): void {
    if (this.owner.get(thread) === callId) this.owner.delete(thread);
  }
}

export type SubagentOptions = { name: string; description: string; agent: Invokable; exclusive?: Exclusive };

export function makeSubagentTool({ name, description, agent, exclusive }: SubagentOptions) {
  return tool(
    async ({ request }, config) => {
      const callId = (config as { toolCall?: { id?: string } } | undefined)?.toolCall?.id;
      const thread = (config?.configurable as { thread_id?: string } | undefined)?.thread_id;
      // Fail closed: a guard that cannot tell calls apart would let two specialists through.
      if (exclusive && !(callId && thread)) throw new Error(`${name}: cannot tell this call apart (no tool call id or thread id). Call it from a graph with a thread_id.`);
      const guarded = exclusive && callId && thread;
      if (guarded && !exclusive.enter(thread, callId)) {
        throw new Error(`Not run: another specialist is working in this step. Call ${name} again in your next step, after it has answered.`);
      }
      try {
        const result = await agent.invoke({ messages: [new HumanMessage(request)] }, config);
        return textOf(result.messages[result.messages.length - 1]?.content ?? "");
      } finally {
        // Also when the specialist paused: the resume comes back through here, enters again with the same call id,
        // and a second specialist in that step is refused again.
        if (guarded) exclusive.leave(thread, callId);
      }
    },
    {
      name,
      description,
      schema: z.object({ request: z.string().describe("What to ask this specialist, in plain words. Include every detail it needs: it sees nothing else.") }),
    },
  );
}
