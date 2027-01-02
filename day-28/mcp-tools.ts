// Day 28: load the tools of an MCP server with @langchain/mcp-adapters 2.x and decide which of them need a person.
import { MCPAdapter } from "@langchain/mcp-adapters";
import type { StructuredToolInterface } from "@langchain/core/tools";

export const SYSTEM =
  "You manage the user's photos on the UserAuth service. Use the tools. Keep answers short.";

export type McpMode = "auto" | "modern" | "legacy";

export type McpConnection = {
  adapter: MCPAdapter;
  tools: StructuredToolInterface[];
  /** The names the agent sees, prefixed with the server name: "userauth_delete_photo", not "delete_photo". */
  dangerous: Set<string>;
  close: () => Promise<void>;
};

/** What the server said about a tool (readOnlyHint, destructiveHint, ...). The adapter puts it in tool.metadata.annotations. */
export const annotationsOf = (
  tool: StructuredToolInterface,
): Record<string, unknown> =>
  (tool as { metadata?: { annotations?: Record<string, unknown> } }).metadata
    ?.annotations ?? {};

/**
 * Which tools wait for a person. Fail closed: a tool is safe only when the server says readOnlyHint: true.
 * A tool with no annotations at all is treated as dangerous, because a server may simply not have set them.
 * Reading the tool objects returns the prefixed names, so nothing here can fall out of step with the adapter.
 */
export function dangerousNames(tools: StructuredToolInterface[]): Set<string> {
  return new Set(
    tools
      .filter((t) => annotationsOf(t).readOnlyHint !== true)
      .map((t) => t.name),
  );
}

/**
 * A hand-written approval rule that names no real tool never matches, and a tool nobody gates runs without approval.
 * This is the 1.x to 2.x trap: "delete_photo" was the name in 1.x and "userauth_delete_photo" is the name in 2.x.
 * Call it at start-up with every name a rule uses. It throws and lists the names that do exist.
 */
export function assertRulesMatch(
  rules: Iterable<string>,
  tools: StructuredToolInterface[],
): void {
  const have = new Set(tools.map((t) => t.name));
  const unknown = [...rules].filter((r) => !have.has(r));
  if (unknown.length) {
    throw new Error(
      `Approval rule(s) match no tool: ${unknown.join(", ")}. The tools are named: ${[...have].join(", ")}`,
    );
  }
}

export type ConnectOptions = {
  url: string;
  /** Sent as "Authorization: Bearer <token>". Never logged. */
  token: string;
  /** The adapter's name for the server. It becomes the tool-name prefix. */
  server?: string;
  mode?: McpMode;
  /** The adapter waits 60 s by default when the server never answers its subscription request. This fails sooner. */
  connectTimeoutMs?: number;
};

export async function connectMcp(opts: ConnectOptions): Promise<McpConnection> {
  const server = opts.server ?? "userauth";
  const adapter = new MCPAdapter({
    servers: {
      [server]: {
        url: opts.url,
        headers: { Authorization: `Bearer ${opts.token}` },
        mode: opts.mode ?? "auto",
      },
    },
  });
  const timeoutMs = opts.connectTimeoutMs ?? 10_000;
  let timer: NodeJS.Timeout | undefined;
  const listing = adapter.listTools();
  listing.catch(() => {}); // if the timeout wins, a later failure of this promise must not crash the process
  try {
    const tools = await Promise.race([
      listing,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `No answer from the MCP server in ${timeoutMs} ms (mode ${opts.mode ?? "auto"}). ` +
                  `A server that answers every request as plain JSON never acknowledges the subscription that auto and modern need. ` +
                  `Use mode "legacy", or run a server that streams.`,
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
    return {
      adapter,
      tools,
      dangerous: dangerousNames(tools),
      close: () => adapter.close(),
    };
  } catch (err) {
    // Not awaited: close() waits for the connection attempt that never finished, which takes the adapter's full 60 s.
    void adapter.close().catch(() => {});
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
