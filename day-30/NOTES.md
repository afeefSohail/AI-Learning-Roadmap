# Day 30 NOTES

Reliability, then Milestone 2. Limits and retries around the Day 26 agent, a local tracer, and a README that gathers weeks 5 and 6.

## Pre-coding questions (I answered these after running the probes, so the answers cite them)
1. What does `recursionLimit` count, and what is left on the thread when it is hit?
2. A model call fails with a 503. Should it retry? What about a 401? What about a tool that deletes something?
3. A node timeout fires while a tool is in the middle of a request. Is the request cancelled?
4. What is the difference between a node timeout and a deadline for the whole run?
5. What do I want in a trace, and what must never be in one?
6. After a run fails, can I keep using the same thread? What could go wrong?

My answers:
1. It counts steps of the graph, not model calls. One trip through the agent node and the tools node is two steps, so the limit allows about limit/2 model calls (probe 1: limits 3, 5, 6, 7 and 25 gave 2, 3, 3, 4 and 13 model calls). The thread is saved with every step. A stop leaves whatever was last: with limits 3, 5, 7 and 25 the last message is a tool call that nobody answered, with limit 6 it is a tool answer.
2. A 503 should be retried, and so should a 529, a 429 and a plain `Error`. A 401 and a 400 should not, because asking again gives the same answer (probe 3). A tool that deletes should never be retried: a retry reruns the whole node, so the side effect would happen at least once, possibly twice. So only the agent node gets a retry policy, and the tools node gets a timeout and no retry.
3. No. The timeout ends the attempt for LangGraph, and the run reports `node-timeout`, but a tool that ignores the abort signal keeps going. In probe 5 the note was still deleted 450 ms later. A tool that watches the signal stops and nothing is deleted.
4. A node timeout limits one attempt of one node, for example a single model call. With one retry the second attempt can succeed (probe 4: `ok (recovered)`). The run deadline is an `AbortSignal` on the whole run, so it cuts off the whole run (`run-timeout` after about 150 ms). Neither undoes what already happened.
5. In a trace: the names of nodes, models and tools, durations, token counts, how they are nested, pauses and failures. Never the message text, and never a token or another secret. Arguments and results are redacted and cut short (probe 8: `{"authorization":"[redacted]"}`).
6. Yes, but only after a repair. A thread that stopped between "the model asked for a tool" and "the tool ran" is rejected on the next message with "tool_use ids were found without tool_result blocks" (probe 2). `runGuarded()` answers every unanswered tool call with a message that says "Not run" (or "may or may not have completed" after a timeout) and never runs the tool. A stop because of the step limit is not final: `invoke(null)` with a higher limit continues the same loop (probe 7).

## Design (what I built and why)
- `limits.ts`: `runConfig()` (recursion limit 25, a 120 s run deadline as an `AbortSignal`, optional callbacks), `NODE_POLICIES` (the agent node: 60 s timeout and up to 3 attempts with backoff; the tools node: 30 s timeout and no retry), `classifyFailure()`, `runGuarded()` and `repairDanglingToolCalls()`.
- `runGuarded()` runs the agent and turns the known failures into one typed answer (`recursion-limit`, `node-timeout`, `run-timeout`, `aborted`, `error`). It then repairs the thread, so I can keep using it. It rethrows a pause, because a pause is not a failure.
- The repair answers every tool call that has no answer with a `ToolMessage`. After a step limit the text says "Not run". After a timeout it says "may or may not have completed. Check before trying it again". It never runs a tool.
- `trace.ts`: `RunTracer`, a callback handler. It records node, model and tool runs with durations, token counts, nesting depth and failures. A pause is recorded as a pause. It never records message text, and tool arguments and results are redacted and cut short.
- `inspect.ts`: `describeThread()` (what runs next, what is waiting, unanswered tool calls, the last messages) and `checkpointTable()`.
- `harness.ts`: a model that fails, hangs or loops on purpose, and a slow delete tool.
- One change to Day 26: `buildApprovalAgent` takes a last optional argument `policies` ({ agent, tools }) that goes to `addNode`. With nothing passed, nothing changes, and the 40 tests of days 26 and 27 still pass.

## What the probes showed (`reliability-pitfalls.ts`, @langchain/langgraph 1.7.5)
| # | Probe | Result |
|---|---|---|
| 1 | recursion limit 3, 5, 6, 7, 25 | model calls 2, 3, 3, 4, 13: about limit/2, rounded up. The saved thread keeps every step. With limits 3, 5, 7 and 25 the last message is a tool call nobody answered |
| 2 | a new message on a thread that stopped with an unanswered tool call | rejected by a provider-style check ("tool_use ids were found without tool_result blocks") without the repair, fine with it |
| 3 | retries, maxAttempts 3 | 503, 529, 429 and a plain `Error` are retried. 400 and 401 are not. Three 503s in a row fail after 3 calls |
| 4 | a model call that hangs | node timeout alone: `node-timeout` after about 100 ms. With one retry the second attempt recovers. Run deadline alone: `run-timeout` after about 150 ms |
| 5 | a 300 ms delete under a 100 ms tools timeout | the run reports `node-timeout`. If the tool ignores the abort signal, the note is deleted anyway 200 ms later. If it watches the signal, it is not |
| 6 | a specialist that loops under a supervisor | the specialist's recursion error becomes an error tool message ("Recursion limit of 6 reached ...") and the supervisor carries on |
| 7 | continue after a limit stop with `invoke(null)` and a higher limit | the loop simply continues: 3 model calls became 7. A limit stop is a pause, not a verdict |
| 8 | the tracer on a run whose tool argument and result contain a bearer token | the timeline shows `{"authorization":"[redacted]"}` and `Bearer [redacted]` |

Also found while building:
- A timeout cancels the attempt for LangGraph. It does not undo what the attempt already did, and it only stops a tool that looks at the signal.
- Retrying the tools node would run a tool a second time. ToolNode already turns a tool's exception into an error message, so a retry would rarely even trigger. The tools node therefore gets a timeout and no retry.
- The retry policy skips an interrupt: a pause is not retried, and the question is not asked twice.
- The docs: a retry reruns the whole node, so side effects are at-least-once. Failed-attempt writes are discarded. `interrupt()` bypasses retries and error handlers. Node timeouts need `@langchain/langgraph` 1.4.0 or later (I have 1.7.5).
- The Anthropic SDK retries by itself (the default is 2 retries, with a 10 minute timeout). In `run.ts` I set `maxRetries: 0` on the model, so only the graph retries and the trace shows each attempt. If both are on, 3 graph attempts can become 9 requests.
- Each `invoke()` gets a fresh step counter. The limit is not a budget for a conversation, and it is not a cost cap.
- A `recursionLimit` passed to the supervisor also reaches the specialist's `invoke`, because the config is passed along.

## Verified with a real model
The default model of `run.ts` (`claude-haiku-5-5`), the Day 26 notes agent with the guards, three runs:

| Run | Command | Result |
|---|---|---|
| 1 | `TRACE=1`, I answered `n` at the question | the model listed the notes, asked to delete n1, I rejected it. The note stayed. Three model calls, one pause, no errors |
| 2 | `RECURSION_LIMIT=3 TRACE=1` | stopped with `recursion-limit`. The repair answered 1 tool call without running it. The note stayed |
| 3 | `RUN_TIMEOUT_MS=1` | stopped with `run-timeout` ("The operation was aborted due to timeout"), nothing to repair, the note stayed |

- The step limit stopped the run while a delete was waiting at the approval node (run 2, checkpoint step 3: `next=["approval"]`). The thread ends with the model's `delete_note` call followed by a tool message "Not run: the run hit its step limit before this to...". The question was never shown to me, and the note stayed. The repair handled a dangerous call and did not run it.
- The tracer shows real token counts, which the scripted demo could not (it shows 0 and 0). In run 1 the three model calls took 544→120, 698→49 and 767→153 tokens, 2009 in and 322 out in total, and the summary adds up to that. The model calls took 1401, 734 and 1211 ms.
- In run 1 the pause is a line of its own ("pause approval ... paused: waiting for an answer"), not an error.
- The same question gave a different number of output tokens on the first call in runs 1 and 2 (120 and 206), so a trace from one run says little about the next.
- In run 3 the deadline fired before anything useful ran: the saved thread holds only my question.

## Not verified
- Retries, node timeouts and the tools-node timeout with a real model. The three real runs hit the step limit and the run deadline only. No real 503, 529, 429 or 401 happened, so the retry rules are tested only with scripted errors.
- `TRACE_FILE`, `MODEL_RETRIES` and `run.ts` with the real MCP tools. I did not try them.
- A real 503 or 529 from the provider. I can only script errors.
- Whether retries on 429 are a good idea. The default retries them.
- The SDK's own retries together with the graph's (the 9-request case is arithmetic, not a measurement).
- LangSmith. I did not turn it on. If `LANGSMITH_TRACING` or `LANGCHAIN_TRACING_V2` is set in my `.env`, runs are sent to LangSmith, message text included.
- `setNodeDefaults`, `errorHandler` and the idle timeout and heartbeat: I read about them and did not build them.
- Replaying from an old checkpoint. I list the checkpoints, I do not replay. A replay would run the later tools again.
- The Day 27 SSE server and the Day 28 and 29 drivers do not use `runConfig()` yet.
- A failure while the Postgres checkpointer is writing.
- Parallel tool calls under a node timeout.
- `runGuarded()`'s rethrow of a pause is never exercised: a top-level `invoke()` returns the pause instead of throwing it. It only matters when the agent is called from inside another graph.

## Questions I still have
- A node timeout does not stop a tool that ignores the abort signal (probe 5). Which of my own tools look at the signal: `delete_note`, and the MCP `delete_photo` when it is called through the adapter?
