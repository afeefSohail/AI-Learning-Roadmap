// Day 28: your Day 18 MCP server, started so that a modern client can talk to it.
// The only difference from day-18/http-server.ts is that createMcpHandler runs WITHOUT { responseMode: "json" },
// so the server can answer the adapter's subscriptions/listen request with a stream.
// What this variant does not have: the Day 17 wrapper that turns an API 401 into an HTTP 401.
// A bad token comes back as a tool error ("Authentication required.") instead.
// day-18/ is not changed. The tools are the same createServer from day-18.
import { createServer as createHttpServer, type Server } from "node:http";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { localhostHostValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { createServer } from "../day-18/create-server.js";

export function startStreamServer(port = 0): Promise<{ server: Server; url: string }> {
  const handle = toNodeHandler(createMcpHandler(createServer));
  const validateHost = localhostHostValidation();
  const server = createHttpServer(async (req, res) => {
    if (!validateHost(req, res)) return;
    if (req.url !== "/mcp") return void res.writeHead(404).end();
    await handle(req, res);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () =>
      resolve({ server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp` }),
    );
  });
}

// Run directly: PORT=3334 USERAUTH_BASE_URL=http://localhost:3000 npx tsx day-28/server-stream.ts
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const { url } = await startStreamServer(Number(process.env.PORT ?? 3334));
    console.error(`userauth MCP server (streaming) on ${url} (API: ${process.env.USERAUTH_BASE_URL ?? "http://localhost:3000"})`);
  } catch (err) {
    console.error(`Could not start: ${(err as Error).message}. Try another port: PORT=3335 npx tsx day-28/server-stream.ts`);
    process.exit(1);
  }
}
