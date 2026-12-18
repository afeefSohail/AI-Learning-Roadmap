// Day 27 test helper: a scripted model that asks for one tool call, then answers with fixed text.
// The tool-call message is built by hand with empty content. fakeModel().respondWithTools() fills the
// content with a copy of the messages it was sent (the system prompt plus the question), which then shows
// up as a bogus "token" in the stream.
import { fakeModel } from "@langchain/core/testing";
import { AIMessage } from "@langchain/core/messages";

export const scriptedModel = (tool: { name: string; args: Record<string, unknown> }, finalText: string) =>
  fakeModel()
    .respond(new AIMessage({ content: "", tool_calls: [{ id: "call_1", name: tool.name, args: tool.args }] }))
    .respond(new AIMessage(finalText));
