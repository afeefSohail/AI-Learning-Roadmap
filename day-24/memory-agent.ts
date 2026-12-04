// Day 24: the Day 23 agent, now with memory.
// The only new thing is `compile({ checkpointer })`. Everything else is reused from day-23.
//
// A checkpointer saves the graph state after every step, under a thread_id.
// Invoke again with the same thread_id and the graph starts from the saved state.
import { END, START, StateGraph } from "@langchain/langgraph";
import type { BaseCheckpointSaver, GraphNode } from "@langchain/langgraph";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import { SystemMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { State, SYSTEM_PROMPT, routeAfterAgent } from "../day-23/agent-graph.js";

export function buildMemoryAgent(model: BaseChatModel, tools: StructuredToolInterface[], checkpointer: BaseCheckpointSaver) {
  const modelWithTools = model.bindTools!(tools);

  const agent: GraphNode<typeof State> = async (state) => {
    const reply = await modelWithTools.invoke([new SystemMessage(SYSTEM_PROMPT), ...state.messages]);
    return { messages: [reply] };
  };

  return new StateGraph(State)
    .addNode("agent", agent)
    .addNode("tools", new ToolNode(tools))
    .addEdge(START, "agent")
    .addConditionalEdges("agent", routeAfterAgent, { tools: "tools", [END]: END })
    .addEdge("tools", "agent")
    .compile({ checkpointer });
}

// A thread is one conversation. The thread_id is the only thing that picks which one.
export const threadConfig = (threadId: string) => ({ configurable: { thread_id: threadId } });
