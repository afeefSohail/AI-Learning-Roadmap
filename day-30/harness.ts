// Day 30 test and demo helper: models that fail, hang and loop on purpose, and tools that are slow.
import { AIMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { tool } from "@langchain/core/tools";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import * as z from "zod";

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new Error("AbortError: aborted")); });
  });

export const toolCall = (id: string, name: string, args: Record<string, unknown> = {}) =>
  new AIMessage({ content: "", tool_calls: [{ id, name, args }] });

export const withStatus = (status: number, message = "provider error") => Object.assign(new Error(message), { status });

export type Behaviour = AIMessage | Error | "hang";

/** One behaviour per model call. The last one repeats. "hang" waits 5 s, or until the abort signal fires. */
export function behaviours(steps: Behaviour[]) {
  let i = 0;
  const log: string[] = [];
  const model = fakeModel() as unknown as BaseChatModel;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (model as any).bindTools = () => ({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    invoke: async (_messages: any, options?: { signal?: AbortSignal }) => {
      const step = steps[Math.min(i++, steps.length - 1)];
      log.push(step === "hang" ? "hang" : step instanceof Error ? `throw ${step.message}` : "ok");
      if (step === "hang") await sleep(5000, options?.signal);
      if (step instanceof Error) throw step;
      return step as AIMessage;
    },
  });
  return { model, log, calls: () => log.length };
}

/** A model that asks for the same tool again and again. */
export function loopModel(name = "list_notes", args: Record<string, unknown> = {}, finalAfter = Infinity) {
  let n = 0;
  return behavioursFn(() => (++n > finalAfter ? new AIMessage("finished") : toolCall(`call_${n}`, name, args)));
}

/** Like behaviours(), but the reply is computed from the messages it was given. */
export function behavioursFn(fn: (messages: { getType(): string; content?: unknown; tool_calls?: { id?: string }[]; tool_call_id?: string }[]) => AIMessage) {
  const seen: unknown[][] = [];
  const model = fakeModel() as unknown as BaseChatModel;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (model as any).bindTools = () => ({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    invoke: async (messages: any[]) => { seen.push(messages); return fn(messages); },
  });
  return { model, seen, calls: () => seen.length };
}

/** A delete tool that takes `ms`. With respectSignal it stops when the run is cancelled. Without, it finishes anyway. */
export function slowDelete(ms: number, respectSignal: boolean, deleted: string[]) {
  return tool(
    async ({ id }: { id: string }, config) => {
      await sleep(ms, respectSignal ? config?.signal : undefined);
      deleted.push(id);
      return `deleted ${id}`;
    },
    { name: "delete_note", description: "Delete a note", schema: z.object({ id: z.string() }) },
  );
}
