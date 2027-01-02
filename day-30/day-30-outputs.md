# Day 30 outputs, with the commands

All commands run from the repo root (`AI-Learning-Roadmap`). Everything below was run on my Mac on 2027-01-02. The sandbox runs gave the same results.

## 1. No API key needed: demo, tests, probes, all days
```text
afeefsohail@afeefs-MacBook-Pro AI-Learning-Roadmap % npx tsx day-30/demo.ts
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
afeefsohail@afeefs-MacBook-Pro AI-Learning-Roadmap % npx tsx --test day-30/*.test.ts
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
afeefsohail@afeefs-MacBook-Pro AI-Learning-Roadmap % npx tsx day-30/reliability-pitfalls.ts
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
afeefsohail@afeefs-MacBook-Pro AI-Learning-Roadmap % bash day-30/check-all.sh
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

What to look for:
- demo: limit 5 stops with `recursion-limit`, the repair answers 1 tool call, the thread is back at `next ["agent"]`, the checkpoint table has an `update` row, and `invoke(null)` finishes. `llmCalls` is 0 because the scripted model does not fire chat-model callbacks.
- tests: 28 passed.
- probes: limit 3 gives 2 model calls, and a 401 or 400 is not retried. The tool that ignores the signal still deletes `n1` after the timeout.
- check-all: 14 groups pass. Day 24 shows 5 because the Postgres test needs `TEST_DATABASE_URL`.

## 2. Real model (`claude-haiku-5-5`)
Needs `ANTHROPIC_API_KEY` in `.env`. The first command asks a question, and I answered `n`.
```text
afeefsohail@afeefs-MacBook-Pro AI-Learning-Roadmap % TRACE=1 npx tsx day-30/run.ts "List my notes, then delete note n1."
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
afeefsohail@afeefs-MacBook-Pro AI-Learning-Roadmap % RECURSION_LIMIT=3 TRACE=1 npx tsx day-30/run.ts "List my notes, then delete note n1."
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
afeefsohail@afeefs-MacBook-Pro AI-Learning-Roadmap % RUN_TIMEOUT_MS=1 npx tsx day-30/run.ts "List my notes."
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

What to look for:
- run 1: 3 model calls with real token counts, and a pause at `approval`. Rejected, so the note stays.
- run 2: the limit stopped the run with a `delete_note` call waiting at `approval`. The repair answered it "Not run", and the note stays.
- run 3: the 1 ms run deadline gives `run-timeout`.

## 3. A bad key (first attempt, expired key)
The 401 is not retried: one model call, about 0.5 s.
```text
afeefsohail@afeefs-MacBook-Pro AI-Learning-Roadmap % TRACE=1 npx tsx day-30/run.ts "List my notes, then delete note n1."
Notes before: n1, n2, n3
Q: List my notes, then delete note n1.


Stopped: error. 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},...}
Tool calls answered by the repair: 0
{
  "next": ["agent"],
  "waitingForAnswer": 0,
  "messages": 1,
  "unansweredToolCalls": 0,
  "tail": ["human: List my notes, then delete note n1."]
}
Notes after: n1, n2, n3

Trace:
  error model (2 messages in)  693ms  AuthenticationError: 401 ...
error agent  695ms  AuthenticationError: 401 ...
{"llmCalls":0,"tools":{},"nodes":{},"pauses":0,"errors":["model : AuthenticationError: 401 ...","agent: AuthenticationError: 401 ..."],"tokens":{"input":0,"output":0}}
```
