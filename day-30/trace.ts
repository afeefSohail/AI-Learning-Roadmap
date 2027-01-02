// Day 30: a local tracer. It records what a run did, with secrets removed, and needs no account and no network.
//
//   const tracer = new RunTracer();
//   await agent.invoke(input, runConfig("t1", { callbacks: [tracer] }));
//   console.log(tracer.format());   // an indented timeline
//   tracer.summary();               // counts, time per node, tokens, failures
//
// It never records message text. It records: node names, tool names, tool arguments and results (redacted and cut short),
// message counts, token counts, durations and error names. A pause (interrupt) is recorded as a pause, not as an error.
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";

const SECRET_KEY = /^(authorization|proxy-authorization|cookie|set-cookie|password|passwd|secret|token|access_?token|refresh_?token|id_?token|api[-_]?key|x-api-key|client_?secret)$/i;
const SECRET_TEXT: [RegExp, string][] = [
  [/Bearer\s+[\w.~+/=-]+/gi, "Bearer [redacted]"],
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[redacted jwt]"],
  [/sk-ant-[\w-]+/g, "[redacted key]"],
  [/\bsk-[A-Za-z0-9]{20,}/g, "[redacted key]"],
];

export function redactText(text: string): string {
  return SECRET_TEXT.reduce((t, [re, to]) => t.replace(re, to), text);
}

export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactText(value);
  if (value === null || typeof value !== "object") return value;
  if (depth > 6) return "[too deep]";
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? "[redacted]" : redact(v, depth + 1)]));
}

/** Tool input arrives as a string. If it is JSON, redact by key as well as by pattern. */
export function redactInput(input: string): string {
  try { return JSON.stringify(redact(JSON.parse(input))); } catch { return redactText(input); }
}

const clip = (s: string, n = 120) => (s.length > n ? s.slice(0, n) + "…" : s);

export type TraceEvent = {
  at: number; // ms since the tracer was created
  depth: number;
  kind: "node" | "llm" | "tool" | "pause" | "error";
  name: string;
  ms?: number;
  detail?: string;
  tokens?: { input: number; output: number };
};

export class RunTracer extends BaseCallbackHandler {
  name = "run-tracer";
  awaitHandlers = true; // finish recording before invoke() resolves, so the summary is complete when the run returns
  events: TraceEvent[] = [];
  private t0 = Date.now();
  // childLevel: how deep the runs started under this one are drawn. Untracked runs (the graph itself, inner runnables) pass it through.
  private started = new Map<string, { at: number; depth: number; childLevel: number; name: string; kind: TraceEvent["kind"] | "internal" }>();
  constructor(private maxEvents = 2000) { super(); }

  private levelOf(parentRunId?: string) {
    return (parentRunId ? this.started.get(parentRunId)?.childLevel : undefined) ?? 0;
  }
  private push(e: TraceEvent) { if (this.events.length < this.maxEvents) this.events.push(e); }
  private begin(runId: string, parentRunId: string | undefined, kind: TraceEvent["kind"], name: string) {
    const depth = this.levelOf(parentRunId);
    this.started.set(runId, { at: Date.now(), depth, childLevel: depth + 1, name, kind });
  }
  private end(runId: string, detail?: string, tokens?: TraceEvent["tokens"], kindOverride?: TraceEvent["kind"]) {
    const s = this.started.get(runId);
    if (!s) return;
    this.push({ at: s.at - this.t0, depth: s.depth, kind: kindOverride ?? (s.kind as TraceEvent["kind"]), name: s.name, ms: Date.now() - s.at, detail, tokens });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleChainStart(chain: any, _inputs: any, runId: string, parentRunId?: string, _tags?: string[], metadata?: any, _runType?: string, runName?: string) {
    const node = metadata?.langgraph_node as string | undefined;
    // Only the graph's own nodes: a node's inner runnables carry the same metadata but a different name.
    if (node && node !== "__start__" && (runName ?? chain?.id?.at(-1)) === node) this.begin(runId, parentRunId, "node", node);
    else this.started.set(runId, { at: Date.now(), depth: 0, childLevel: this.levelOf(parentRunId), name: "", kind: "internal" });
  }
  handleChainEnd(_o: unknown, runId: string) { if (this.started.get(runId)?.kind === "node") this.end(runId); }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleChainError(err: any, runId: string) {
    if (this.started.get(runId)?.kind !== "node") return;
    const name = err?.name ?? "Error";
    if (name === "GraphInterrupt") this.end(runId, "paused: waiting for an answer", undefined, "pause");
    else this.end(runId, `${name}: ${clip(redactText(String(err?.message ?? "")).split("\n")[0], 100)}`, undefined, "error");
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleChatModelStart(_llm: any, messages: any[][], runId: string, parentRunId?: string) {
    this.begin(runId, parentRunId, "llm", "model");
    this.started.get(runId)!.name = `model (${messages[0]?.length ?? 0} messages in)`;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleLLMEnd(output: any, runId: string) {
    const u = output?.generations?.[0]?.[0]?.message?.usage_metadata;
    const calls = output?.generations?.[0]?.[0]?.message?.tool_calls?.length ?? 0;
    this.end(runId, calls ? `asked for ${calls} tool call${calls === 1 ? "" : "s"}` : "answered", u ? { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0 } : undefined);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleLLMError(err: any, runId: string) { this.end(runId, `${err?.name ?? "Error"}: ${clip(redactText(String(err?.message ?? "")), 100)}`, undefined, "error"); }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleToolStart(tool: any, input: string, runId: string, parentRunId?: string, _t?: string[], _m?: any, runName?: string) {
    this.begin(runId, parentRunId, "tool", runName ?? tool?.id?.at(-1) ?? "tool");
    this.started.get(runId)!.name = `${this.started.get(runId)!.name}(${clip(redactInput(input), 80)})`;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleToolEnd(output: any, runId: string) { this.end(runId, "→ " + clip(redactText(String(output?.content ?? output ?? "")).replace(/\s+/g, " "), 80)); }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleToolError(err: any, runId: string) {
    const name = err?.name ?? "Error";
    this.end(runId, name === "GraphInterrupt" ? "paused: waiting for an answer" : `${name}: ${clip(redactText(String(err?.message ?? "")).split("\n")[0], 100)}`, undefined, name === "GraphInterrupt" ? "pause" : "error");
  }

  /** An indented timeline, in the order the runs finished. */
  format(): string {
    return this.events
      .map((e) => `${"  ".repeat(e.depth)}${e.kind.padEnd(5)} ${e.name}${e.ms !== undefined ? `  ${e.ms}ms` : ""}${e.tokens ? `  tokens ${e.tokens.input}→${e.tokens.output}` : ""}${e.detail ? `  ${e.detail}` : ""}`)
      .join("\n");
  }
  /** One JSON object per line, for a file. Already redacted. */
  jsonl(): string { return this.events.map((e) => JSON.stringify(e)).join("\n"); }

  summary() {
    const nodes: Record<string, { runs: number; ms: number }> = {};
    const tools: Record<string, number> = {};
    let llmCalls = 0, pauses = 0, input = 0, output = 0;
    const errors: string[] = [];
    for (const e of this.events) {
      if (e.kind === "node") { const n = (nodes[e.name] ??= { runs: 0, ms: 0 }); n.runs++; n.ms += e.ms ?? 0; }
      if (e.kind === "llm") { llmCalls++; input += e.tokens?.input ?? 0; output += e.tokens?.output ?? 0; }
      if (e.kind === "tool") { const t = e.name.split("(")[0]; tools[t] = (tools[t] ?? 0) + 1; }
      if (e.kind === "pause") pauses++;
      if (e.kind === "error") errors.push(`${e.name.split("(")[0]}: ${e.detail ?? ""}`);
    }
    return { llmCalls, tools, nodes, pauses, errors, tokens: { input, output } };
  }
}
