// Day 23: the Day 7 agent loop rebuilt as a LangGraph graph, by hand.
//
//   START -> agent -> (tool calls?) -yes-> tools -> agent ...
//                          \-no----> END
//
// "agent" calls the model. "tools" runs whatever tools the model asked for (ToolNode).
// The conditional edge is the Day 7 `if (stop_reason === "tool_use")`.
import { END, START, StateGraph, StateSchema, MessagesValue } from "@langchain/langgraph";
import type { GraphNode } from "@langchain/langgraph";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import { AIMessage, SystemMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { StructuredToolInterface } from "@langchain/core/tools";

export const State = new StateSchema({ messages: MessagesValue });

export const SYSTEM_PROMPT = "You are a helpful assistant. Use tools for math and for the time. Keep answers short.";

// Routing function: look at the newest message. Did the model ask for tools?
export const routeAfterAgent = (state: typeof State.State): "tools" | typeof END => {
  const last = state.messages[state.messages.length - 1];
  return AIMessage.isInstance(last) && (last.tool_calls?.length ?? 0) > 0 ? "tools" : END;
};

export function buildAgent(model: BaseChatModel, tools: StructuredToolInterface[]) {
  // bindTools tells the model which tools exist. Without it the model cannot ask for any.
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
    .addEdge("tools", "agent") // the loop: after tools, always go back to the model
    .compile();
}
