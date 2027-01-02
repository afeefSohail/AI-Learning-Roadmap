// Day 30: the limits around one agent run, in one place.
//
//   runConfig()               recursion limit + a run deadline + callbacks, for every invoke()
//   NODE_POLICIES             retry and timeout per node, passed to buildApprovalAgent(...)
//   runGuarded()              runs the agent, turns the known failures into a typed answer, repairs the thread
//   repairDanglingToolCalls() answers tool calls that nobody answered, so the thread can be used again
//
// What each guard is for:
//   recursionLimit  the model loops. Stops the run after N steps (about N/2 model calls). Not a cost cap.
//   node timeout    one model call or one tool step hangs. Cancels THAT attempt. It does not undo what the attempt did.
//   run deadline    the whole run is too slow. An AbortSignal; every node and every tool that looks at the signal stops.
//   retryPolicy     a model call fails for a reason that goes away (503, 529, a dropped connection). Never on a tool that has side effects.
import { GraphRecursionError, isGraphBubbleUp, isNodeTimeoutError } from "@langchain/langgraph";
import type { NodePolicyOptions } from "@langchain/langgraph";
import { AIMessage, ToolMessage } from "@langchain/core/messages";
import type { BaseCallbackHandler } from "@langchain/core/callbacks/base";

export const DEFAULT_LIMITS = { recursionLimit: 25, runTimeoutMs: 120_000 };

/** Pass as the last argument of buildApprovalAgent(). The tools node gets a timeout and NO retry: a retry runs the tool again. */
export const NODE_POLICIES: { agent: NodePolicyOptions; tools: NodePolicyOptions } = {
  agent: { timeout: 60_000, retryPolicy: { maxAttempts: 3, initialInterval: 500, backoffFactor: 2, maxInterval: 8_000, jitter: true } },
  tools: { timeout: 30_000 },
};

export type RunOptions = { recursionLimit?: number; runTimeoutMs?: number; signal?: AbortSignal; callbacks?: BaseCallbackHandler[] };

export function runConfig(threadId: string, opts: RunOptions = {}) {
  const recursionLimit = opts.recursionLimit ?? DEFAULT_LIMITS.recursionLimit;
  const deadline = AbortSignal.timeout(opts.runTimeoutMs ?? DEFAULT_LIMITS.runTimeoutMs);
  return {
    configurable: { thread_id: threadId },
    recursionLimit,
    signal: opts.signal ? AbortSignal.any([deadline, opts.signal]) : deadline,
    ...(opts.callbacks ? { callbacks: opts.callbacks } : {}),
  };
}

export type FailureKind = "recursion-limit" | "node-timeout" | "run-timeout" | "aborted" | "error";

export function classifyFailure(e: unknown): FailureKind {
  const name = (e as { name?: string } | null)?.name;
  if (e instanceof GraphRecursionError) return "recursion-limit";
  if (isNodeTimeoutError(e)) return "node-timeout";
  if (name === "TimeoutError") return "run-timeout"; // what AbortSignal.timeout() rejects with
  if (name === "AbortError" || /^AbortError|^Cancel/.test(String((e as Error | null)?.message ?? ""))) return "aborted";
  return "error";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Agent = { invoke: (input: any, config?: any) => Promise<any>; getState: (config: any) => Promise<any>; updateState: (config: any, values: any, asNode?: string) => Promise<any> };

/**
 * After a failure the saved thread can end with an AI message whose tool calls have no answer. The next model call on that
 * thread is rejected by the provider ("tool_use without tool_result"). This answers each one, as the tools node would have.
 * It never runs a tool, so a dangerous call that was waiting for approval is NOT executed: it is answered "not run".
 */
export async function repairDanglingToolCalls(agent: Agent, config: unknown, kind: FailureKind): Promise<number> {
  let state;
  try { state = await agent.getState(config); } catch { return 0; } // no checkpointer: nothing was saved
  const messages: unknown[] = state?.values?.messages ?? [];
  const last = messages[messages.length - 1];
  if (!AIMessage.isInstance(last)) return 0;
  const answered = new Set(messages.filter((m) => ToolMessage.isInstance(m)).map((m) => (m as ToolMessage).tool_call_id));
  const open = (last.tool_calls ?? []).filter((c) => c.id && !answered.has(c.id));
  if (open.length === 0) return 0;
  const why =
    kind === "recursion-limit"
      ? "Not run: the run hit its step limit before this tool call ran."
      : `The run stopped (${kind}) while this tool call was waiting or running. It may or may not have completed. Check before trying it again.`;
  const answers = open.map((c) => new ToolMessage({ tool_call_id: c.id!, name: c.name, status: "error", content: why }));
  await agent.updateState(config, { messages: answers }, "tools");
  return answers.length;
}

export type Guarded<T> = { status: "ok"; result: T } | { status: "failed"; kind: FailureKind; message: string; repaired: number };

export async function runGuarded<T = { messages: { content: unknown }[] }>(agent: Agent, input: unknown, config: unknown): Promise<Guarded<T>> {
  try {
    return { status: "ok", result: (await agent.invoke(input, config)) as T };
  } catch (e) {
    if (isGraphBubbleUp(e)) throw e; // a pause is not a failure
    const kind = classifyFailure(e);
    const repaired = await repairDanglingToolCalls(agent, config, kind);
    return { status: "failed", kind, message: (e as Error).message.split("\n")[0], repaired };
  }
}
