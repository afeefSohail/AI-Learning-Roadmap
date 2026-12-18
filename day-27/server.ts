// Day 27: the approval agent behind an SSE endpoint.
//
//   POST /chat    { message, threadId? }       streams a run until it finishes or pauses for approval
//   POST /resume  { threadId, decision }       streams the rest of a paused run
//
// Events: start, step, token, tool_result, interrupt, then ONE of: done | paused | error.
// Run: npx tsx day-27/server.ts   (needs ANTHROPIC_API_KEY in the repo-root .env)
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import * as z from "zod";
import { Command } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import { threadConfig } from "../day-26/approval-agent.js";
import { toEvents } from "./events.js";
import { formatEvent } from "./sse.js";

// Only what the server needs from a compiled graph. Tests pass in a stub for the cases a real graph cannot make.
export type StreamableAgent = {
  stream: (input: any, config: any) => Promise<AsyncIterable<unknown>>;
  getState: (config: any) => Promise<{ next: string[] }>;
};

const ThreadId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const ChatBody = z.object({ message: z.string().min(1).max(2000), threadId: ThreadId.optional() }).strict();
const ResumeBody = z
  .object({
    threadId: ThreadId,
    decision: z.discriminatedUnion("action", [
      z.object({ action: z.literal("approve") }).strict(),
      z.object({ action: z.literal("reject"), reason: z.string().max(200).optional() }).strict(),
      z.object({ action: z.literal("edit"), args: z.record(z.string(), z.unknown()) }).strict(),
    ]),
  })
  .strict();

// Express 5 passes a listen error (for example EADDRINUSE) to the listen callback instead of throwing.
// A callback that ignores its argument prints "listening" for a server that never started. Check it.
export function start(app: express.Express, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, (err?: Error) => (err ? reject(err) : resolve(server)));
  });
}

export function buildApp(agent: StreamableAgent) {
  const app = express();
  app.use(express.json({ limit: "50kb" }));

  // One run per thread at a time. Two runs on one thread would write the same checkpoints.
  const busy = new Set<string>();

  const send = (res: Response, event: string, data: unknown) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(formatEvent(event, data));
  };

  async function streamRun(res: Response, threadId: string, input: unknown) {
    const abort = new AbortController();
    // "close" also fires after a normal finish, so only abort when the response did not finish (as on Day 8).
    res.on("close", () => {
      if (res.writableFinished) return;
      console.log(`client disconnected, aborting the run on thread ${threadId}`);
      abort.abort();
    });
    busy.add(threadId);
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    send(res, "start", { threadId });
    try {
      let paused = false;
      const config = { ...threadConfig(threadId), streamMode: ["updates", "messages"], signal: abort.signal };
      for await (const chunk of await agent.stream(input, config)) {
        for (const e of toEvents(chunk)) {
          if (e.event === "interrupt") paused = true;
          send(res, e.event, e.data);
        }
      }
      send(res, paused ? "paused" : "done", { threadId });
    } catch (err) {
      if (abort.signal.aborted) return; // the client left, nobody to tell
      console.error("run failed:", err); // detail stays in the server log
      send(res, "error", { message: "The run failed." });
    } finally {
      busy.delete(threadId);
      res.end();
    }
  }

  const invalid = (res: Response, error: z.ZodError) =>
    res.status(400).json({ error: "invalid_request", issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });

  app.post("/chat", async (req: Request, res: Response) => {
    const parsed = ChatBody.safeParse(req.body);
    if (!parsed.success) return void invalid(res, parsed.error);
    const threadId = parsed.data.threadId ?? randomUUID();
    if (busy.has(threadId)) return void res.status(409).json({ error: "thread_busy" });
    const state = await agent.getState(threadConfig(threadId));
    if (state.next.length > 0) return void res.status(409).json({ error: "waiting_for_approval", message: "Send the decision to /resume." });
    await streamRun(res, threadId, { messages: [new HumanMessage(parsed.data.message)] });
  });

  app.post("/resume", async (req: Request, res: Response) => {
    const parsed = ResumeBody.safeParse(req.body);
    if (!parsed.success) return void invalid(res, parsed.error);
    const { threadId, decision } = parsed.data;
    if (busy.has(threadId)) return void res.status(409).json({ error: "thread_busy" });
    // Day 26, probes 3 and 5: resuming a thread that is not paused is a silent no-op. Say so here instead.
    const state = await agent.getState(threadConfig(threadId));
    if (!state.next.includes("approval")) return void res.status(409).json({ error: "not_waiting_for_approval" });
    await streamRun(res, threadId, new Command({ resume: decision }));
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const status = (err as { status?: number })?.status;
    if (typeof status === "number" && status >= 400 && status < 500) return void res.status(status).json({ error: "bad_request" });
    console.error(err);
    res.status(500).json({ error: "internal_error" });
  });

  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [{ ChatAnthropic }, { MemorySaver }, { buildApprovalAgent }, { makeNoteTools, seedNotes }] = await Promise.all([
    import("@langchain/anthropic"),
    import("@langchain/langgraph"),
    import("../day-26/approval-agent.js"),
    import("../day-26/notes-tools.js"),
  ]);
  for (const path of [fileURLToPath(new URL("../.env", import.meta.url)), ".env"]) {
    try { process.loadEnvFile(path); } catch { /* not there: try the next place */ }
  }
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  const model = new ChatAnthropic({ model: process.env.MODEL ?? "claude-haiku-5-5", maxTokens: 500 }); // no temperature: this model rejects it
  const agent = buildApprovalAgent(model, makeNoteTools(seedNotes()), new MemorySaver());
  const port = Number(process.env.PORT ?? 3000);
  try {
    await start(buildApp(agent as unknown as StreamableAgent), port);
    console.log(`agent SSE API on http://localhost:${port}`);
  } catch (err) {
    console.error(`Could not start on port ${port}: ${(err as Error).message}\nSomething else may be using it. Try another port: PORT=3100 npx tsx day-27/server.ts`);
    process.exit(1);
  }
}