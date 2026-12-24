// Day 28: runs in its own process on purpose. The MCP SDK leaves a 60 s timer behind when auto mode finds no
// acknowledgement, and in a test process that timer would keep the whole run waiting for a minute after the last test.
// Prints one JSON line. Used by mcp-agent.test.ts and by mcp-pitfalls.ts.
import { startHttpServer } from "../day-18/http-server"; // your real Day 18 server: every answer is plain JSON
import { connectMcp } from "./mcp-tools";

const server = await startHttpServer(0);
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
const out: Record<string, unknown> = {};
const t0 = Date.now();
try {
  await connectMcp({ url, token: "token-a", mode: "auto", connectTimeoutMs: 1500 });
  out.auto = "connected";
} catch (e) {
  out.auto = (e as Error).message;
  out.autoMs = Date.now() - t0;
}
const conn = await connectMcp({ url, token: "token-a", mode: "legacy", connectTimeoutMs: 5000 });
out.legacyTools = conn.tools.length;
console.log(JSON.stringify(out));
process.exit(0);
