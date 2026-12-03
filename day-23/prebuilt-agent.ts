// Day 23: the same agent from the prebuilt helper. About 5 lines instead of the graph in agent-graph.ts.
// `createReactAgent` (from @langchain/langgraph/prebuilt) is deprecated in LangGraph v1.
// Its replacement is `createAgent` from the "langchain" package.
import { createAgent } from "langchain";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { SYSTEM_PROMPT } from "./agent-graph.js";

export const buildPrebuiltAgent = (model: BaseChatModel, tools: StructuredToolInterface[]) =>
  createAgent({ model, tools, systemPrompt: SYSTEM_PROMPT });
