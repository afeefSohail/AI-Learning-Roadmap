// Day 27: a small client for the SSE API. A POST cannot use EventSource (it only does GET), so read the
// response body with fetch and feed the bytes to the parser from sse.ts.
//   npx tsx day-27/client.ts "Delete the note about milk."      (server must be running)
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseAnswer } from "../day-26/drive.js";
import type { Decision } from "../day-26/approval-agent.js";
import { createSseParser, type SseEvent } from "./sse.js";

export async function postStream(
  url: string,
  body: unknown,
  onEvent: (e: SseEvent) => void,
): Promise<number> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    onEvent({
      event: "http_error",
      data: {
        status: 0,
        body: `Could not reach ${url}. Is the server running? Set BASE_URL if it uses another port.`,
      },
    });
    return 0;
  }
  if (!res.ok || !res.body) {
    onEvent({
      event: "http_error",
      data: { status: res.status, body: await res.text() },
    });
    return res.status;
  }
  const parser = createSseParser(onEvent);
  const decoder = new TextDecoder();
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>)
    parser.push(decoder.decode(chunk, { stream: true }));
  return res.status;
}

/** Send a message; while the server says "paused", ask `decide` and resume. Returns every event seen. */
export async function converse(
  baseUrl: string,
  message: string,
  decide: (interrupt: Record<string, unknown>) => Promise<Decision>,
  onEvent: (e: SseEvent) => void = () => {},
): Promise<SseEvent[]> {
  const seen: SseEvent[] = [];
  const handler = (e: SseEvent) => (seen.push(e), onEvent(e));
  let threadId: string | undefined;
  
  const track = (e: SseEvent) => {
    if (e.event === "start")
      threadId = (e.data as { threadId: string }).threadId;
    handler(e);
  };

  await postStream(`${baseUrl}/chat`, { message }, track);
  // The loop ends when a run finishes without a pause. The last event tells which.
  while (seen.at(-1)?.event === "paused") {
    const interrupt = [...seen].reverse().find((e) => e.event === "interrupt")!
      .data as Record<string, unknown>;
    const decision = await decide(interrupt);
    await postStream(`${baseUrl}/resume`, { threadId, decision }, track);
  }
  return seen;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // Read the same .env as the server, so a PORT set there reaches the client too. BASE_URL wins if it is set.
  for (const path of [
    fileURLToPath(new URL("../.env", import.meta.url)),
    ".env",
  ]) {
    try {
      process.loadEnvFile(path);
    } catch {
      /* not there: try the next place */
    }
  }
  const base =
    process.env.BASE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
  console.log(`server: ${base}`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const t0 = Date.now();
  await converse(
    base,
    process.argv[2] ?? "Delete the note about milk.",
    async (interrupt) => {
      console.log("\n[the agent wants to run]");
      for (const call of (interrupt.calls as {
        name: string;
        args: unknown;
        dangerous: boolean;
      }[]) ?? [])
        console.log(
          `  ${call.dangerous ? "[needs approval]" : "[safe]"} ${call.name}(${JSON.stringify(call.args)})`,
        );
      return parseAnswer(
        await rl.question("y = approve, n = reject, e <id> = edit the id > "),
      );
    },
    (event) => {
      const ms = String(Date.now() - t0).padStart(5);
      // Tokens print inline, so you cannot see WHEN each one arrived. TOKEN_EVENTS=1 prints every token as its own line with a timestamp.
      if (event.event === "token" && !process.env.TOKEN_EVENTS)
        process.stdout.write((event.data as { text: string }).text);
      else console.log(`\n${ms} ms  ${event.event} ${JSON.stringify(event.data)}`);
    },
  );
  rl.close();
  console.log();
}
