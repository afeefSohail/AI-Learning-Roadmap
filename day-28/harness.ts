// Day 28 test and demo helper: your real Day 18 server tools, over HTTP, in front of the Day 20 mock API.
// Nothing here needs a model or a network. `photos` in the mock API are 11 and 12 for token-a, and 21 for token-b.
import type { Server } from "node:http";
import { MemorySaver } from "@langchain/langgraph";
import { AIMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { startMockApi } from "../day-20/mock-api";
import { startStreamServer } from "./server-stream";
import { connectMcp, SYSTEM, type McpConnection, type McpMode } from "./mcp-tools";
import { buildApprovalAgent } from "../day-26/approval-agent";

export type World = { api: Server; mcp: Server; url: string; stop: () => Promise<void> };

export async function startWorld(): Promise<World> {
  const api = await startMockApi();
  process.env.USERAUTH_BASE_URL = api.url;
  const { server, url } = await startStreamServer(0);
  return {
    api: api.server,
    mcp: server,
    url,
    stop: async () => {
      server.closeAllConnections();
      api.server.closeAllConnections();
      await Promise.all([new Promise((r) => server.close(r)), new Promise((r) => api.server.close(r))]);
    },
  };
}

export type Call = { name: string; args: Record<string, unknown> };

/** A model that asks for the given tool calls in ONE step (so they run together), then answers with fixed text. */
export const scripted = (calls: Call[], finalText = "Done.") =>
  fakeModel()
    .respond(new AIMessage({ content: "", tool_calls: calls.map((c, i) => ({ id: `call_${i + 1}`, name: c.name, args: c.args })) }))
    .respond(new AIMessage(finalText));

export async function makeAgent(world: World, calls: Call[], opts: { mode?: McpMode; token?: string; dangerous?: (c: McpConnection) => Set<string> } = {}) {
  const conn = await connectMcp({ url: world.url, token: opts.token ?? "token-a", mode: opts.mode ?? "auto" });
  const dangerous = opts.dangerous ? opts.dangerous(conn) : conn.dangerous;
  const agent = buildApprovalAgent(scripted(calls), conn.tools, new MemorySaver(), dangerous, SYSTEM);
  return { conn, agent };
}
