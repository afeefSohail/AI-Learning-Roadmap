# Day 30: Reliability, and Milestone 2

**Week 6: LangGraph advanced**

Retries, timeouts and a step limit around the Day 26 agent, a tracer that keeps secrets out, and a repair for a thread that stopped halfway. Below that is Milestone 2: what weeks 5 and 6 added up to.

## What I read before coding
- My own Day 26 approval agent and the Day 29 supervisor, the code these guards wrap

## Files
| File | What it is |
|---|---|
| `limits.ts` | `runConfig()`, `NODE_POLICIES`, `runGuarded()`, `repairDanglingToolCalls()`, `classifyFailure()` |
| `trace.ts` | `RunTracer`: a local, redacting trace of nodes, model calls, tool calls and pauses |
| `inspect.ts` | `describeThread()` and `checkpointTable()` |
| `harness.ts` | test helper: a model that fails, hangs or loops, and a slow delete tool |
| `demo.ts` | no API key: a looping model, stopped, repaired, traced and continued |
| `reliability-pitfalls.ts` | 8 probes that print what really happens |
| `reliability.test.ts` | 28 tests |
| `run.ts` | the Day 26 notes agent with a real model and these guards |
| `check-all.sh` | runs every day's tests, one line per day |

One change to an earlier day: `day-26/approval-agent.ts` takes a last optional argument, `policies`, that it passes to `addNode` for the `agent` and `tools` nodes. Without it nothing changes.

## Run it
From the repo root. No new package.
```bash
npx tsx day-30/demo.ts
npx tsx --test day-30/*.test.ts
npx tsx day-30/reliability-pitfalls.ts
bash day-30/check-all.sh
```
With a real model (needs `ANTHROPIC_API_KEY` in `.env`). With the limit at 3 the run is stopped, and the repair answers the open tool call:
```bash
RECURSION_LIMIT=3 TRACE=1 npx tsx day-30/run.ts "List my notes, then delete note n1."
TRACE=1 npx tsx day-30/run.ts "List my notes, then delete note n1."
```

## What each limit is for
| Guard | Stops | Does not do |
|---|---|---|
| `recursionLimit` (default 25) | a model that keeps asking for tools: about limit/2 model calls | cap cost: every `invoke()` starts a new count |
| node `timeout` | one model call or tool step that hangs | cancel a tool that ignores the abort signal. That tool keeps running |
| run deadline (`AbortSignal.timeout`) | the whole run | undo anything that already happened |
| `retryPolicy` on the agent node | a model call that fails for a reason that goes away (503, 529, a dropped connection) | retry a 400 or 401. It is never put on the tools node, because a retry would run the tool again |

After any failure, `runGuarded()` answers every tool call that has no answer, so the next model call on that thread is not rejected. It does not run anything. After a step limit it says "Not run". After a timeout it says the call may or may not have completed.

## Results
Sandbox run (@langchain/langgraph 1.7.5 from my package-lock, scripted models, no network):
- Tests: 28 passed. Days 26 to 29 still pass: 40 + 16 + 20, so 76, and 104 with Day 30. `tsc --noEmit` on the files of days 26, 28, 29 and 30: no errors.
- I broke the code twelve ways and the tests caught eleven. The one that survived is the rethrow of a pause in `runGuarded()`: a top-level `invoke()` returns a pause instead of throwing it, so no test reaches that line.

| Break | Tests that failed |
|---|---|
| the repair does nothing | 4 |
| a recursion error is not recognised | 3 |
| the tools node gets a retry policy | 1 |
| no run deadline | 2 |
| the `authorization` key is not redacted | 1 |
| JWTs in text are not redacted | 1 |
| the tracer records message text | 1 |
| a pause is counted as an error | 1 |
| the repair text says "did not run" after a timeout | 1 |
| `buildApprovalAgent` ignores the policies | 4 |
| the tracer loses nesting | 1 |
| the repair marks the step as run by `agent` instead of `tools` | 2 |

Sandbox output:

`npx tsx day-30/demo.ts`:
```text
1. A model that keeps asking for list_notes, with a recursion limit of 5:
   stopped: recursion-limit. Recursion limit of 5 reached without hitting a stop condition. You can increase the limit by setting the "recursionLimit" config key.
   tool calls answered by the repair: 1

2. Where the thread is now:
   {
     "next": [
       "agent"
     ],
     "waitingForAnswer": 0,
     "messages": 7,
     "unansweredToolCalls": 0,
     "tail": [
       "ai[asks list_notes]",
       "tool: n1: Buy milk n2: Call the bank n3: Read the interr",
       "ai[asks list_notes]",
       "tool: Not run: the run hit its step limit before this to"
     ]
   }

3. The saved checkpoints, oldest first:
   step -1  input  next=["__start__"]  messages=0
   step  0  loop   next=["agent"]  messages=1
   step  1  loop   next=["tools"]  messages=2
   step  2  loop   next=["agent"]  messages=3
   step  3  loop   next=["tools"]  messages=4
   step  4  loop   next=["agent"]  messages=5
   step  5  loop   next=["tools"]  messages=6
   step  6  update next=["agent"]  messages=7

4. The same run as the tracer saw it:
   node  agent  6ms
     tool  list_notes({})  1ms  → n1: Buy milk n2: Call the bank n3: Read the interrupts page
   node  tools  3ms
   node  agent  2ms
     tool  list_notes({})  1ms  → n1: Buy milk n2: Call the bank n3: Read the interrupts page
   node  tools  1ms
   node  agent  2ms
   summary: {"llmCalls":0,"tools":{"list_notes":2},"nodes":{"agent":{"runs":3,"ms":10},"tools":{"runs":2,"ms":4}},"pauses":0,"errors":[],"tokens":{"input":0,"output":0}}

5. Continue the same thread with a higher limit:
   finished: "finished"
```

`npx tsx --test day-30/*.test.ts`:
```text
✔ recursion limit: a looping model stops after about limit/2 model calls, with a typed failure
✔ recursion limit: the thread is saved, and a stop between 'model asked' and 'tool ran' is repaired
✔ repair makes the thread usable again: the next model call sees an answer for every tool call it made
✔ without the repair the same thread is rejected (this is what the repair is for)
✔ repair never runs a tool: a dangerous call waiting for approval is answered 'not run', the note stays
✔ repair does nothing when nothing is dangling, and nothing without a checkpointer
✔ a stopped run can be continued with a higher limit: invoke(null)
✔ retry: 503 twice then ok succeeds on the third attempt
✔ retry: three failures end the run, after exactly maxAttempts calls
✔ retry: a 401 is not retried
✔ no policy, no retry: the first failure ends the run (nothing changed for Day 26's callers)
✔ retry does not re-ask the person: a pause is not a failure and is not retried
✔ node timeout: a hanging model call fails the run with node-timeout
✔ node timeout plus retry: the second attempt can succeed
✔ run deadline: the whole run is cut off by its AbortSignal
✔ the caller can cancel too: an outside signal ends the run as 'aborted'
✔ TRAP, pinned: a node timeout does not stop a tool that ignores the signal. The delete still happens
✔ a tool that watches the signal is stopped by the node timeout: nothing is deleted
✔ a specialist that loops: its recursion error reaches the supervisor as an error tool message, and the supervisor carries on
✔ tracer: records nodes, model calls, tool calls and token counts, and never the message text
✔ tracer: a pause is recorded as a pause, not as an error
✔ tracer: failures show up with their names, and the run still raises
✔ tracer: a specialist's runs are nested under the supervisor's tool call
✔ redaction: secrets in keys and in text are removed
✔ redaction: a tool that is called with a token and returns one leaves neither in the trace
✔ inspect: a paused thread shows what it waits for, and the checkpoint table runs oldest to newest
✔ classifyFailure and runConfig
✔ repairDanglingToolCalls on a thread that does not exist or has no checkpointer returns 0
ℹ tests 28
ℹ pass 28
ℹ fail 0
```

`npx tsx day-30/reliability-pitfalls.ts`:
```text
PROBE 1: the recursion limit and how many model calls it allows
  limit  3: model calls  2, saved messages  4, next ["tools"], tool calls nobody answered 1
  limit  5: model calls  3, saved messages  6, next ["tools"], tool calls nobody answered 1
  limit  6: model calls  3, saved messages  7, next ["agent"], tool calls nobody answered 0
  limit  7: model calls  4, saved messages  8, next ["tools"], tool calls nobody answered 1
  limit 25: model calls 13, saved messages 26, next ["tools"], tool calls nobody answered 1
PROBE 2: the saved thread after a stop, with and without the repair, then a new message on the same thread
  repair=false: next run on that thread -> FAILED: 400 tool_use ids were found without tool_result blocks
  repair=true: next run on that thread -> ok
PROBE 3: retries (maxAttempts 3). Provider-style errors
  503, 503, then ok            -> ok, model calls 3
  503 x3                       -> failed, model calls 3
  529 (overloaded), then ok    -> ok, model calls 2
  401 (bad key), then ok       -> failed, model calls 1
  400 (bad request), then ok   -> failed, model calls 1
  429 (rate limit), then ok    -> ok, model calls 2
  plain Error, then ok         -> ok, model calls 2
PROBE 4: a hanging model call. Node timeout 100 ms, run deadline 150 ms
  node timeout only        -> node-timeout, after 103 ms, model calls 1
  node timeout + 1 retry   -> ok (recovered), after 110 ms, model calls 2
  run deadline only        -> run-timeout, after 151 ms, model calls 1
PROBE 5: a delete that takes 300 ms, tools-node timeout 100 ms. Was the note deleted?
  tool watches the signal: false -> run says node-timeout; deleted at that moment: 0; deleted 450 ms later: ["n1"]
  tool watches the signal: true  -> run says node-timeout; deleted at that moment: 0; deleted 450 ms later: []
PROBE 6: a specialist that loops forever, under a supervisor with limit 6
  supervisor run: ok; the tool message the supervisor got: [error] Error: Recursion limit of 6 reached without hitting a stop condition. You can increase the limit by setting the "recursionLimit" config key.
PROBE 7: a limit stop is a pause, not a verdict: invoke(null) with a bigger limit continues the same loop
  after the stop: 3 model calls; after continuing: 7 model calls, finished: finished
PROBE 8: what the tracer prints for a run with a secret in a tool call
    llm   model (2 messages in)  0ms  asked for 1 tool call
  node  agent  2ms
    tool  call_api({"authorization":"[redacted]"})  1ms  → ok, sent Bearer [redacted]
  node  tools  2ms
    llm   model (4 messages in)  0ms  tokens 120→8  answered
  node  agent  1ms
  summary: {"llmCalls":2,"tools":{"call_api":1},"nodes":{"agent":{"runs":2,"ms":3},"tools":{"runs":1,"ms":2}},"pauses":0,"errors":[],"tokens":{"input":120,"output":8}}
```

My Mac, from the repo root.

`npx tsx day-30/demo.ts`:
```text
1. A model that keeps asking for list_notes, with a recursion limit of 5:
   stopped: recursion-limit. Recursion limit of 5 reached without hitting a stop condition. You can increase the limit by setting the "recursionLimit" config key.
   tool calls answered by the repair: 1

2. Where the thread is now:
   {
     "next": [
       "agent"
     ],
     "waitingForAnswer": 0,
     "messages": 7,
     "unansweredToolCalls": 0,
     "tail": [
       "ai[asks list_notes]",
       "tool: n1: Buy milk n2: Call the bank n3: Read the interr",
       "ai[asks list_notes]",
       "tool: Not run: the run hit its step limit before this to"
     ]
   }

3. The saved checkpoints, oldest first:
   step -1  input  next=["__start__"]  messages=0
   step  0  loop   next=["agent"]  messages=1
   step  1  loop   next=["tools"]  messages=2
   step  2  loop   next=["agent"]  messages=3
   step  3  loop   next=["tools"]  messages=4
   step  4  loop   next=["agent"]  messages=5
   step  5  loop   next=["tools"]  messages=6
   step  6  update next=["agent"]  messages=7

4. The same run as the tracer saw it:
   node  agent  37ms
     tool  list_notes({})  5ms  → n1: Buy milk n2: Call the bank n3: Read the interrupts page
   node  tools  16ms
   node  agent  4ms
     tool  list_notes({})  1ms  → n1: Buy milk n2: Call the bank n3: Read the interrupts page
   node  tools  8ms
   node  agent  5ms
   summary: {"llmCalls":0,"tools":{"list_notes":2},"nodes":{"agent":{"runs":3,"ms":46},"tools":{"runs":2,"ms":24}},"pauses":0,"errors":[],"tokens":{"input":0,"output":0}}

5. Continue the same thread with a higher limit:
   finished: "finished"
```

`npx tsx --test day-30/*.test.ts`: 28 passed, 0 failed. The `Retrying task` lines are LangGraph's own log of the scripted failures.
```text
✔ recursion limit: a looping model stops after about limit/2 model calls, with a typed failure (62.0975ms)
✔ recursion limit: the thread is saved, and a stop between 'model asked' and 'tool ran' is repaired (5.00275ms)
✔ repair makes the thread usable again: the next model call sees an answer for every tool call it made (6.436959ms)
✔ without the repair the same thread is rejected (this is what the repair is for) (4.8385ms)
✔ repair never runs a tool: a dangerous call waiting for approval is answered 'not run', the note stays (2.072541ms)
✔ repair does nothing when nothing is dangling, and nothing without a checkpointer (6.052458ms)
✔ a stopped run can be continued with a higher limit: invoke(null) (3.978458ms)
Retrying task "agent" after 5.00ms (attempt 1) after Error: Error: provider error
Retrying task "agent" after 10.00ms (attempt 2) after Error: Error: provider error
✔ retry: 503 twice then ok succeeds on the third attempt (18.068708ms)
Retrying task "agent" after 5.00ms (attempt 1) after Error: Error: provider error
Retrying task "agent" after 10.00ms (attempt 2) after Error: Error: provider error
✔ retry: three failures end the run, after exactly maxAttempts calls (19.742667ms)
✔ retry: a 401 is not retried (3.465ms)
✔ no policy, no retry: the first failure ends the run (nothing changed for Day 26's callers) (3.005875ms)
✔ retry does not re-ask the person: a pause is not a failure and is not retried (8.235709ms)
✔ node timeout: a hanging model call fails the run with node-timeout (84.605083ms)
Retrying task "agent" after 5.00ms (attempt 1) after NodeTimeoutError: NodeTimeoutError: Node"agent" exceeded its run timeout of 80ms (elapsed: 84ms).
✔ node timeout plus retry: the second attempt can succeed (107.366042ms)
✔ run deadline: the whole run is cut off by its AbortSignal (127.933584ms)
✔ the caller can cancel too: an outside signal ends the run as 'aborted' (63.513417ms)
✔ TRAP, pinned: a node timeout does not stop a tool that ignores the signal. The delete stillhappens (550.66325ms)
✔ a tool that watches the signal is stopped by the node timeout: nothing is deleted (544.228625ms)
✔ a specialist that loops: its recursion error reaches the supervisor as an error tool message, and the supervisor carries on (9.742375ms)
✔ tracer: records nodes, model calls, tool calls and token counts, and never the message text(11.537833ms)
✔ tracer: a pause is recorded as a pause, not as an error (2.460041ms)
✔ tracer: failures show up with their names, and the run still raises (1.243542ms)
✔ tracer: a specialist's runs are nested under the supervisor's tool call (7.229292ms)
✔ redaction: secrets in keys and in text are removed (0.26475ms)
✔ redaction: a tool that is called with a token and returns one leaves neither in the trace (11.5565ms)
✔ inspect: a paused thread shows what it waits for, and the checkpoint table runs oldest to newest (8.507042ms)
✔ classifyFailure and runConfig (0.144208ms)
✔ repairDanglingToolCalls on a thread that does not exist or has no checkpointer returns 0 (0.317792ms)
ℹ tests 28
ℹ suites 0
ℹ pass 28
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 6301.453459
```

`npx tsx day-30/reliability-pitfalls.ts`:
```text
PROBE 1: the recursion limit and how many model calls it allows
  limit  3: model calls  2, saved messages  4, next ["tools"], tool calls nobody answered 1
  limit  5: model calls  3, saved messages  6, next ["tools"], tool calls nobody answered 1
  limit  6: model calls  3, saved messages  7, next ["agent"], tool calls nobody answered 0
  limit  7: model calls  4, saved messages  8, next ["tools"], tool calls nobody answered 1
  limit 25: model calls 13, saved messages 26, next ["tools"], tool calls nobody answered 1
PROBE 2: the saved thread after a stop, with and without the repair, then a new message on the same thread
  repair=false: next run on that thread -> FAILED: 400 tool_use ids were found without tool_result blocks
  repair=true: next run on that thread -> ok
PROBE 3: retries (maxAttempts 3). Provider-style errors
  503, 503, then ok            -> ok, model calls 3
  503 x3                       -> failed, model calls 3
  529 (overloaded), then ok    -> ok, model calls 2
  401 (bad key), then ok       -> failed, model calls 1
  400 (bad request), then ok   -> failed, model calls 1
  429 (rate limit), then ok    -> ok, model calls 2
  plain Error, then ok         -> ok, model calls 2
PROBE 4: a hanging model call. Node timeout 100 ms, run deadline 150 ms
  node timeout only        -> node-timeout, after 104 ms, model calls 1
  node timeout + 1 retry   -> ok (recovered), after 111 ms, model calls 2
  run deadline only        -> run-timeout, after 151 ms, model calls 1
PROBE 5: a delete that takes 300 ms, tools-node timeout 100 ms. Was the note deleted?
  tool watches the signal: false -> run says node-timeout; deleted at that moment: 0; deleted450 ms later: ["n1"]
  tool watches the signal: true  -> run says node-timeout; deleted at that moment: 0; deleted450 ms later: []
PROBE 6: a specialist that loops forever, under a supervisor with limit 6
  supervisor run: ok; the tool message the supervisor got: [error] Error: Recursion limit of 6 reached without hitting a stop condition. You can increase the limit by setting the "recursionLimit" config key.
PROBE 7: a limit stop is a pause, not a verdict: invoke(null) with a bigger limit continues the same loop
  after the stop: 3 model calls; after continuing: 7 model calls, finished: finished
PROBE 8: what the tracer prints for a run with a secret in a tool call
    llm   model (2 messages in)  1ms  asked for 1 tool call
  node  agent  3ms
    tool  call_api({"authorization":"[redacted]"})  2ms  → ok, sent Bearer [redacted]
  node  tools  3ms
    llm   model (4 messages in)  0ms  tokens 120→8  answered
  node  agent  0ms
  summary: {"llmCalls":2,"tools":{"call_api":1},"nodes":{"agent":{"runs":2,"ms":3},"tools":{"runs":1,"ms":3}},"pauses":0,"errors":[],"tokens":{"input":120,"output":8}}
```

`bash day-30/check-all.sh`: 14 groups, 216 tests, no failures.
```text
day-15: 18 passed, 0 failed
day-17: 15 passed, 0 failed
day-18: 14 passed, 0 failed
day-19: 11 passed, 0 failed
day-20: 12 passed, 0 failed
day-21: 7 passed, 0 failed
day-22: 18 passed, 0 failed
day-23: 12 passed, 0 failed
day-24: 5 passed, 0 failed
day-26: 18 passed, 0 failed
day-27: 22 passed, 0 failed
day-28: 16 passed, 0 failed
day-29: 20 passed, 0 failed
day-30: 28 passed, 0 failed
groups ok: 14, groups with failures: 0
```

Real model (the default model of `run.ts`, `claude-haiku-5-5`), the Day 26 notes agent with the guards. The answers I typed are in the prompts.

Normal run, reject (`n`), with the trace:
```bash
TRACE=1 npx tsx day-30/run.ts "List my notes, then delete note n1."
```
```text
Notes before: n1, n2, n3
Q: List my notes, then delete note n1.

Question: it wants to run delete_note({"id":"n1"})
y = approve, n = reject > n

Answer: Your notes are:
- n1: Buy milk
- n2: Call the bank
- n3: Read the interrupts page

The deletion of n1 was rejected, so it's still there. I haven't retried. Let me know if you want me to try again.
Notes after: n1, n2, n3

Trace:
  llm   model (2 messages in)  1401ms  tokens 544→120  asked for 1 tool call
node  agent  1406ms
  tool  list_notes({})  0ms  → n1: Buy milk n2: Call the bank n3: Read the interrupts page
node  tools  3ms
  llm   model (4 messages in)  734ms  tokens 698→49  asked for 1 tool call
node  agent  735ms
pause approval  1ms  paused: waiting for an answer
node  approval  3ms
  llm   model (6 messages in)  1211ms  tokens 767→153  answered
node  agent  1214ms
{"llmCalls":3,"tools":{"list_notes":1},"nodes":{"agent":{"runs":3,"ms":3355},"tools":{"runs":1,"ms":3},"approval":{"runs":1,"ms":3}},"pauses":1,"errors":[],"tokens":{"input":2009,"output":322}}

Checkpoints:
step -1  input  next=["__start__"]  messages=0
step  0  loop   next=["agent"]  messages=1
step  1  loop   next=["tools"]  messages=2
step  2  loop   next=["agent"]  messages=3
step  3  loop   next=["approval"]  messages=4
step  4  loop   next=["agent"]  messages=5
step  5  loop   next=[]  messages=6
```
Recursion limit 3:
```bash
RECURSION_LIMIT=3 TRACE=1 npx tsx day-30/run.ts "List my notes, then delete note n1."
```
```text
Notes before: n1, n2, n3
Q: List my notes, then delete note n1.


Stopped: recursion-limit. Recursion limit of 3 reached without hitting a stop condition. You can increase the limit by setting the "recursionLimit" config key.
Tool calls answered by the repair: 1
{
  "next": [
    "agent"
  ],
  "waitingForAnswer": 0,
  "messages": 5,
  "unansweredToolCalls": 0,
  "tail": [
    "ai[asks list_notes]",
    "tool: n1: Buy milk n2: Call the bank n3: Read the interr",
    "ai[asks delete_note]",
    "tool: Not run: the run hit its step limit before this to"
  ]
}
Notes after: n1, n2, n3

Trace:
  llm   model (2 messages in)  1993ms  tokens 544→206  asked for 1 tool call
node  agent  1998ms
  tool  list_notes({})  2ms  → n1: Buy milk n2: Call the bank n3: Read the interrupts page
node  tools  8ms
  llm   model (4 messages in)  743ms  tokens 784→49  asked for 1 tool call
node  agent  746ms
{"llmCalls":2,"tools":{"list_notes":1},"nodes":{"agent":{"runs":2,"ms":2744},"tools":{"runs":1,"ms":8}},"pauses":0,"errors":[],"tokens":{"input":1328,"output":255}}

Checkpoints:
step -1  input  next=["__start__"]  messages=0
step  0  loop   next=["agent"]  messages=1
step  1  loop   next=["tools"]  messages=2
step  2  loop   next=["agent"]  messages=3
step  3  loop   next=["approval"]  messages=4
step  4  update next=["agent"]  messages=5
```
Run deadline of 1 ms:
```bash
RUN_TIMEOUT_MS=1 npx tsx day-30/run.ts "List my notes."
```
```text
Notes before: n1, n2, n3
Q: List my notes.


Stopped: run-timeout. The operation was aborted due to timeout
Tool calls answered by the repair: 0
{
  "next": [
    "agent"
  ],
  "waitingForAnswer": 0,
  "messages": 1,
  "unansweredToolCalls": 0,
  "tail": [
    "human: List my notes."
  ]
}
Notes after: n1, n2, n3
```

## What surprised me
The step limit is not a count of model calls. With limit 25 the model was called 13 times, and the run stopped with a tool call that nobody had answered (probe 1). That thread is rejected on the next message until the open tool call gets an answer (probe 2), so the repair is not a nicety.

A timeout does not stop a delete. The run said `node-timeout`, and the note was still deleted 450 ms later, because the tool never looked at the abort signal (probe 5).

A step limit is not a verdict. `invoke(null)` with a higher limit continued the same loop (probe 7).

With the real model the limit-3 stop landed while a delete was waiting at the approval node. The repair answered that call with "Not run" and the note stayed, so the case I had only scripted happened by itself. The tracer also showed real token counts (2009 in and 322 out for one run), which the scripted demo could not.

# Milestone 2: weeks 5 and 6 (days 21 to 30)

From a hand-written loop to an agent that stops and asks before it deletes, talks to my own MCP server, and can be run by a supervisor.

```text
SwiftUI app (later)
      |  SSE                                                  Day 27: streaming agent API
Express /chat ----------------------------------------------- Day 26: approval gate (interrupt, approve / edit / reject)
      |                                                        Day 30: limits, retries, timeouts, tracer
LangGraph agent  ---- supervisor + specialists ---------------- Day 29: ask_notes, ask_photos
      |
@langchain/mcp-adapters ------------------------------------- Day 28: MCP tools, server questions
      |
UserAuth MCP server (Days 16 to 20) --> UserAuth API / Postgres
```

| Day | Topic | What I built | Test command |
|---|---|---|---|
| 21 | Why graphs? | a 3-node graph and the same thing as a plain loop | `npx tsx --test day-21/*.test.ts` |
| 22 | Routing | a router graph with conditional edges and a diagram | `npx tsx --test day-22/*.test.ts` |
| 23 | Tool-calling agent | my Day 7 loop as a graph, and the same agent with `createAgent` | `npx tsx --test day-23/*.test.ts` |
| 24 | Memory and persistence | the agent with a checkpointer: `MemorySaver`, and Postgres on port 5434 | `npx tsx --test day-24/*.test.ts` (Postgres for one test) |
| 25 | Python reading day | the Day 22 router graph in Python | `cd day-25 && python -m pytest -q` |
| 26 | Human in the loop | an approval node that asks before a dangerous tool, with approve, edit and reject | `npx tsx --test day-26/*.test.ts` |
| 27 | Streaming | the agent streamed over SSE, with the pause as an event | `npx tsx --test day-27/*.test.ts` |
| 28 | Agent and my MCP server | the UserAuth MCP tools in the agent, the gate by the server's annotations, and the server's own question | `npx tsx --test day-28/*.test.ts` |
| 29 | Multi-agent | a supervisor with a notes specialist and a photos specialist, questions answered by id | `npx tsx --test day-29/*.test.ts` |
| 30 | Reliability | limits, retries, timeouts, a repair, a redacting tracer | `npx tsx --test day-30/*.test.ts` |

## Rules I would not forget
1. A gate fails closed. Anything but an explicit approve is a rejection.
2. Nothing with a side effect runs before `interrupt()`. The node starts again from its first line on resume.
3. Never catch an error around code that can pause without letting the pause through.
4. Resume with a value keyed by the question's id when more than one agent can ask.
5. The agent that owns the dangerous tool asks. A second gate above it only adds questions.
6. One specialist per supervisor step. Two in one step share saved state.
7. A timeout stops waiting. It does not stop a tool that ignores the signal. A tool that deletes must look at the signal.
8. Do not retry a tool that has a side effect. Retry the model call.
9. After a failure, answer the tool calls that have no answer before the thread is used again.
10. A trace holds names, counts and times. Not message text, and never a token.

## Known limits
- The tests use scripted models and the Day 20 mock API. Real-model runs are only the ones I did by hand.
- The Day 27 server does not use `runConfig()` yet.
- Not covered: OAuth for the MCP server, the Postgres checkpointer under failures, handoffs and the router pattern from the multi-agent docs, LangSmith.

## Not verified
- A real 503, 529, 429 or 401 from the provider, and the SDK's retries together with the graph's. The real runs only hit the step limit and the run deadline.
- LangSmith, `setNodeDefaults`, `errorHandler`, idle timeouts.
- Replay from an old checkpoint.
