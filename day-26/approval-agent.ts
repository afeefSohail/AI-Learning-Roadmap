// Day 26: the Day 24 agent with an approval gate.
//
//   START -> agent -> no tool calls ------------------------------> END
//                  -> only safe tool calls ----------------------> tools -> agent
//                  -> at least one dangerous tool call -> approval -approve-------> tools -> agent
//                                                                  \-edit/reject--> agent (approval answers the tool calls itself)
//
// "approval" calls interrupt(). The run stops there and the caller gets the question back.
// The caller resumes the SAME thread with new Command({ resume: <decision> }).
// The decision is an object: { action: "approve" } | { action: "reject", reason? } | { action: "edit", args }.
// Anything else counts as a rejection. A gate that fails open is worse than no gate.
import { Command, END, START, StateGraph, interrupt, isGraphBubbleUp } from "@langchain/langgraph";
import type { BaseCheckpointSaver, GraphNode, NodePolicyOptions } from "@langchain/langgraph";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import { AIMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { State } from "../day-23/agent-graph.js";
import { DANGEROUS } from "./notes-tools.js";

export const SYSTEM_PROMPT = "You manage the user's notes. Use the tools. Keep answers short.";

export type Decision =
  | { action: "approve" }
  | { action: "reject"; reason?: string }
  | { action: "edit"; args: Record<string, unknown> };

export const makeRoute = (dangerous: Set<string>) => (s: typeof State.State): "approval" | "tools" | typeof END => {
  const last = s.messages[s.messages.length - 1];
  const calls = AIMessage.isInstance(last) ? (last.tool_calls ?? []) : [];
  if (calls.length === 0) return END;
  return calls.some((c) => dangerous.has(c.name)) ? "approval" : "tools";
};

export function buildApprovalAgent(
  model: BaseChatModel,
  tools: StructuredToolInterface[],
  checkpointer?: BaseCheckpointSaver,
  dangerous: Set<string> = DANGEROUS,
  systemPrompt: string = SYSTEM_PROMPT,
  // Day 30: retry and timeout policies per node. Nothing set means nothing changes: the first failure ends the run, as before.
  policies: { agent?: NodePolicyOptions; tools?: NodePolicyOptions } = {},
) {
  const modelWithTools = model.bindTools!(tools);

  const agent: GraphNode<typeof State> = async (s) => {
    const reply = await modelWithTools.invoke([new SystemMessage(systemPrompt), ...s.messages]);
    return { messages: [reply] };
  };

  // Nothing with a side effect happens before interrupt(): when the run resumes, this node starts again
  // from its first line, so everything above interrupt() runs twice.
  const byName = new Map(tools.map((t) => [t.name, t]));
  const approval = async (s: typeof State.State) => {
    const last = s.messages[s.messages.length - 1] as AIMessage;
    const calls = last.tool_calls ?? [];
    const decision = interrupt({
      question: "Approve these tool calls?",
      calls: calls.map((c) => ({ id: c.id, name: c.name, args: c.args, dangerous: dangerous.has(c.name) })),
    }) as Partial<Decision> | undefined;

    if (decision?.action === "approve") return new Command({ goto: "tools" });

    const gated = calls.filter((c) => dangerous.has(c.name));
    if (decision?.action === "edit" && gated.length === 1 && decision.args && typeof decision.args === "object") {
      // Run the calls here with the edited arguments and keep the model's own message untouched.
      // The result tells the model what really ran. If the AI message were rewritten instead, the model
      // would believe it had asked for the edited arguments, and a real run showed it then blamed itself.
      const newArgs = decision.args as Record<string, unknown>;
      const answers: ToolMessage[] = [];
      for (const c of calls) {
        const isEdited = c.id === gated[0].id;
        const call = { ...c, args: isEdited ? newArgs : c.args, type: "tool_call" as const };
        let result: ToolMessage;
        try {
          result = (await byName.get(c.name)!.invoke(call)) as ToolMessage;
        } catch (e) {
          // A tool can interrupt too (an MCP server asking its own question). That is not an error: let the pause through.
          if (isGraphBubbleUp(e)) throw e;
          result = new ToolMessage({ tool_call_id: c.id!, name: c.name, status: "error", content: `Error: ${(e as Error).message}` });
        }
        if (isEdited) {
          result = new ToolMessage({
            tool_call_id: c.id!,
            name: c.name,
            status: result.status,
            content: `The user edited the arguments before approving. The model asked for ${JSON.stringify(c.args)}; the tool ran with ${JSON.stringify(newArgs)}. Result: ${String(result.content)}`,
          });
        }
        answers.push(result);
      }
      return new Command({ goto: "agent", update: { messages: answers } });
    }

    // Reject, or anything we do not understand. Every tool call needs an answer, or the next model call fails.
    const reason = decision?.action === "reject" && decision.reason ? `: ${decision.reason}` : "";
    const answers = calls.map(
      (c) =>
        new ToolMessage({
          tool_call_id: c.id!,
          name: c.name,
          content: dangerous.has(c.name)
            ? `The user rejected this action${reason}. Do not try it again.`
            : "Not run, because another tool call in the same step was rejected.",
        }),
    );
    return new Command({ goto: "agent", update: { messages: answers } });
  };

  return new StateGraph(State)
    .addNode("agent", agent, policies.agent)
    .addNode("approval", approval, { ends: ["tools", "agent"] })
    .addNode("tools", new ToolNode(tools), policies.tools)
    .addEdge(START, "agent")
    .addConditionalEdges("agent", makeRoute(dangerous), { approval: "approval", tools: "tools", [END]: END })
    .addEdge("tools", "agent")
    .compile({ checkpointer });
}

export const threadConfig = (threadId: string) => ({ configurable: { thread_id: threadId } });
