# Day 27: streaming the approval agent over SSE

I put the Day 26 approval agent behind an Express server that streams over Server-Sent Events. Tokens and steps stream to the client as they happen. When the agent wants to delete a note, the stream ends with a `paused` event, and the client sends the decision to a second endpoint that streams the rest of the run.

## What I read before coding
- LangGraph streaming: https://docs.langchain.com/oss/javascript/langgraph/streaming.md
- Interrupts, the streaming part: https://docs.langchain.com/oss/javascript/langgraph/interrupts.md
- My own Day 8 notes for the SSE format and the disconnect rule

## Files
| File | What it is |
|---|---|
| `sse.ts` | `formatEvent()` for the server and `createSseParser()` for the client (buffers partial events) |
| `events.ts` | `toEvents()`: LangGraph `[mode, payload]` chunks become `step`, `token`, `tool_result` and `interrupt` events |
| `server.ts` | Express: `POST /chat` and `POST /resume`, 409 and 400 rules, abort on disconnect |
| `client.ts` | `postStream()`, `converse()` (asks, resumes, loops) and a terminal client |
| `fake-script.ts` | test helper: a scripted model that asks for one tool call, then answers |
| `demo.ts` | no API key: server and client in one process, with timestamps |
| `stream-pitfalls.ts` | 6 probes that print what the stream really does |
| `sse.test.ts` | 9 tests: wire format, the parser, the event mapping |
| `server.test.ts` | 13 tests over real HTTP |

## Run it
From the repo root. The day 26 and day 23 folders must be there.
```bash
npx tsx day-27/demo.ts
npx tsx --test day-27/*.test.ts
npx tsx day-27/stream-pitfalls.ts
```
With a real model, in two terminals (needs `ANTHROPIC_API_KEY` in the repo-root `.env`):
```bash
PORT=3100 npx tsx day-27/server.ts
PORT=3100 npx tsx day-27/client.ts "Delete the note about milk."
```
`TOKEN_EVENTS=1` makes the client print each `token` event with its timing. Without it the answer prints inline. `PORT=3100` changes the port for both.

Or with curl, which prints the raw events:
```bash
curl -N -X POST http://localhost:3100/chat -H 'Content-Type: application/json' -d '{"message":"Delete the note about milk."}'
curl -N -X POST http://localhost:3100/resume -H 'Content-Type: application/json' -d '{"threadId":"<id from the start event>","decision":{"action":"approve"}}'
```

## The events
| Event | Data | Meaning |
|---|---|---|
| `start` | `{ threadId }` | the run began |
| `step` | `{ node, toolCalls? }` | a node finished |
| `token` | `{ text, node }` | a piece of model text |
| `tool_result` | `{ name, text }` | a tool finished |
| `interrupt` | `{ id, question, calls }` | the run is waiting for a person |
| `done` | `{ threadId }` | the run finished |
| `paused` | `{ threadId }` | the stream ended because of an interrupt. Send the decision to `/resume` |
| `error` | `{ message }` | the run failed. No internal detail |

## Results
Sandbox run (Node, @langchain/langgraph 1.7.5, Express 5, `MemorySaver`):
- `demo.ts`: `start`, `step`, `interrupt`, `paused`, then after the decision `start`, `step`, `tool_result`, `step`, `token`, `step`, `done`. Notes before: `n1,n2,n3`. After approve: `n2,n3`.
- Tests: 22 passed. `tsc --noEmit` on the Day 23, 26 and 27 files: no errors.
- I broke the code eleven ways and the tests caught each one:

| Break | Tests that failed |
|---|---|
| the pause is not recognised as an interrupt | 3 |
| abort even after a normal finish | 1 |
| never abort on disconnect | 1 |
| no "thread busy" check on `/chat` | 1 |
| `/resume` without the paused check | 1 |
| `/chat` allowed on a paused thread | 1 |
| error event leaks the exception text | 1 |
| `/chat` body not strict | 1 |
| a paused run reported as `done` | 2 |
| parser splits on a single newline | 9 |
| parser ignores CRLF | 1 |

My Mac: the demo, the 22 tests, the probes and the real-model server and client all ran.

`npx tsx day-27/demo.ts` (notes before `n1,n2,n3`, after approve `n2,n3`):
```text
   56 ms  start       {"threadId":"…"}
   56 ms  step        {"node":"agent","toolCalls":["delete_note"]}
   56 ms  interrupt   {"id":"82adca73…","question":"Approve these tool calls?","calls":[{"id":"call_1","name":"delete_note","args":{"id":"n1"},"dangerous":true}]}
   56 ms  paused      {"threadId":"…"}
        (the client decides: approve {"id":"call_1","name":"delete_note","args":{"id":"n1"},"dangerous":true})
   64 ms  start       {"threadId":"…"}
   64 ms  step        {"node":"approval"}
   64 ms  tool_result {"name":"delete_note","text":"Deleted note n1."}
   64 ms  step        {"node":"tools"}
   64 ms  token       {"text":"Deleted the milk note.","node":"agent"}
   64 ms  step        {"node":"agent"}
   64 ms  done        {"threadId":"…"}
```

`npx tsx --test day-27/*.test.ts`: 22 passed, 0 failed.
```text
✔ a safe run streams start, steps, tokens and ends with done (51.545417ms)
✔ a dangerous call pauses the stream: interrupt, then paused, and nothing is deleted yet (6.454833ms)
✔ resume streams the rest of the run and ends with done (13.916583ms)
✔ rejecting over the stream keeps the note (8.967458ms)
✔ resume on a thread that is not paused is refused with 409 (Day 26 probes 3 and 5 are silent no-ops) (2.643041ms)
✔ a new message on a paused thread is refused with 409 (5.411042ms)
✔ bad bodies get 400: extra field, empty message, bad thread id, bad decision (4.619ms)
✔ a second request on a thread that is still running gets 409 (103.280334ms)
client disconnected, aborting the run on thread 59ad86ac-29a1-4861-b4c6-a981befb8c33
✔ when the client disconnects, the run's abort signal fires (207.141375ms)
✔ a run that finishes normally is NOT aborted by the close event that follows (158.003792ms)
✔ a failing run ends with an error event and no internal detail (3.563125ms)
✔ start() fails when the port is already taken, instead of pretending to listen (2.034583ms)
✔ start() resolves with a listening server on a free port (1.131917ms)
✔ formatEvent: one event, data on a single line even when the text has newlines (1.026875ms)
✔ parser: two events in one chunk (1.102792ms)
✔ parser: the same result however the bytes are cut (0.999166ms)
✔ parser: an event is not emitted until its blank line arrives (0.075792ms)
✔ parser: CRLF line endings, comment lines and multi-line data (0.095792ms)
✔ toEvents: a node update becomes a step, with tool call names for the agent (0.359041ms)
✔ toEvents: a pause is an interrupt event, not an error (0.073792ms)
✔ toEvents: model text becomes a token (string or block list), empty text and tool-call chunks do not (0.182417ms)
✔ toEvents: a tool message becomes a tool_result (0.111833ms)
ℹ tests 22
ℹ pass 22
ℹ fail 0
```

`npx tsx day-27/stream-pitfalls.ts`:
```text
1. stream a run that pauses: does the loop throw, and what is the last chunk?
  -> {"threw":false,"chunks":2,"lastChunkKeys":["__interrupt__"]}
2. streamMode 'messages' ONLY: can the client see that the run paused?
  -> {"chunks":1,"anyInterruptInThere":false}
3. 'updates' vs 'values': how many chunks, and how many characters in total (values repeats the state)
  -> {"updates":{"chunks":2,"chars":506},"values":{"chunks":3,"chars":917}}
4. the fake model replies in ONE 'messages' chunk, not word by word (a real model is the way to see tokens)
  -> [{"type":"ToolMessage","node":"tools","text":"Deleted note n1."},{"type":"AIMessage","node":"agent","text":"Done."}]
5. abort the signal while a node is running: how fast does the stream stop, and does the node's work stop?
  -> {"outcome":"threw AbortError","stoppedAfterMs":"under 500","nodeStillFinishedItsWork":true}
6. the consumer stops reading (break out of the loop): does the graph keep running?
  -> {"nodeStillFinishedItsWork":true}
```

Real model (`claude-haiku-5-5`), server in terminal 1 and client in terminal 2, on "Delete the note about milk.":
```bash
PORT=3100 npx tsx day-27/server.ts
TOKEN_EVENTS=1 PORT=3100 npx tsx day-27/client.ts "Delete the note about milk."
```
Reject (`n`), with per-token timing. The ten `token` events came between 12202 ms and 12422 ms:
```text
  347 ms  start {"threadId":"deaefd1f-6ab3-4084-981f-aaccacc03834"}
 1246 ms  step {"node":"agent","toolCalls":["list_notes"]}
 1247 ms  tool_result {"name":"list_notes","text":"n1: Buy milk\nn2: Call the bank"}
 1247 ms  step {"node":"tools"}
 1948 ms  step {"node":"agent","toolCalls":["delete_note"]}
 1948 ms  interrupt {"id":"e9c316ef…","question":"Approve these tool calls?","calls":[{"id":"toolu_011SBMHdEmXNs3vxuCobAx8B","name":"delete_note","args":{"id":"n1"},"dangerous":true}]}
 1948 ms  paused {"threadId":"deaefd1f-6ab3-4084-981f-aaccacc03834"}
[the agent wants to run]
  [needs approval] delete_note({"id":"n1"})
y = approve, n = reject, e <id> = edit the id > n
10849 ms  start {"threadId":"deaefd1f-6ab3-4084-981f-aaccacc03834"}
10850 ms  tool_result {"name":"delete_note","text":"The user rejected this action. Do not try it again."}
10850 ms  step {"node":"approval"}
12202 ms  token {"text":"I couldn't del","node":"agent"}
12254 ms  token {"text":"ete the mil","node":"agent"}
12255 ms  token {"text":"k note. The deletion was","node":"agent"}
12263 ms  token {"text":" rejected, so \"","node":"agent"}
12282 ms  token {"text":"Buy milk\" (n","node":"agent"}
12305 ms  token {"text":"1) is still there. I won","node":"agent"}
12421 ms  token {"text":"'t retry.","node":"agent"}
12421 ms  token {"text":" Let me know if","node":"agent"}
12421 ms  token {"text":" you want me to try","node":"agent"}
12422 ms  token {"text":" again.","node":"agent"}
12434 ms  step {"node":"agent"}
12434 ms  done {"threadId":"deaefd1f-6ab3-4084-981f-aaccacc03834"}
```
Approve (`y`), same command:
```text
   93 ms  start {"threadId":"7918ab18-79db-4a6a-89e5-bd60c4de221d"}
 1051 ms  step {"node":"agent","toolCalls":["list_notes"]}
 1052 ms  tool_result {"name":"list_notes","text":"n1: Buy milk\nn2: Call the bank"}
 1052 ms  step {"node":"tools"}
 1788 ms  step {"node":"agent","toolCalls":["delete_note"]}
 1789 ms  interrupt {"id":"7fcb9fee…","question":"Approve these tool calls?","calls":[{"id":"toolu_01Ex6D6AWbupFqUZvYLu65xG","name":"delete_note","args":{"id":"n1"},"dangerous":true}]}
 1789 ms  paused {"threadId":"7918ab18-79db-4a6a-89e5-bd60c4de221d"}
[the agent wants to run]
  [needs approval] delete_note({"id":"n1"})
y = approve, n = reject, e <id> = edit the id > y
 5425 ms  start {"threadId":"7918ab18-79db-4a6a-89e5-bd60c4de221d"}
 5426 ms  step {"node":"approval"}
 5426 ms  tool_result {"name":"delete_note","text":"Deleted note n1."}
 5426 ms  step {"node":"tools"}
 6246 ms  token {"text":"I deleted the \"Bu","node":"agent"}
 6247 ms  token {"text":"y milk\" note (n1","node":"agent"}
 6247 ms  token {"text":").","node":"agent"}
 6250 ms  step {"node":"agent"}
 6250 ms  done {"threadId":"7918ab18-79db-4a6a-89e5-bd60c4de221d"}
```
Edit (`e n3`), run without `TOKEN_EVENTS`, so the answer prints inline:
```text
  418 ms  start {"threadId":"01c52343-0c6f-40d1-95ea-b6911b076bcb"}
 2887 ms  step {"node":"agent","toolCalls":["list_notes"]}
 2887 ms  tool_result {"name":"list_notes","text":"n1: Buy milk\nn2: Call the bank\nn3: Read the interrupts page"}
 2887 ms  step {"node":"tools"}
 3880 ms  step {"node":"agent","toolCalls":["delete_note"]}
 3881 ms  interrupt {"id":"4d88949c…","question":"Approve these tool calls?","calls":[{"id":"toolu_01DCYbzKJa8aBzzgThztCuKW","name":"delete_note","args":{"id":"n1"},"dangerous":true}]}
 3881 ms  paused {"threadId":"01c52343-0c6f-40d1-95ea-b6911b076bcb"}
[the agent wants to run]
  [needs approval] delete_note({"id":"n1"})
y = approve, n = reject, e <id> = edit the id > e n3
13235 ms  start {"threadId":"01c52343-0c6f-40d1-95ea-b6911b076bcb"}
13240 ms  tool_result {"name":"delete_note","text":"The user edited the arguments before approving. The model asked for {\"id\":\"n1\"}; the tool ran with {\"id\":\"n3\"}. Result: Deleted note n3."}
13240 ms  step {"node":"approval"}
14908 ms  step {"node":"agent","toolCalls":["list_notes"]}
14909 ms  tool_result {"name":"list_notes","text":"n1: Buy milk\nn2: Call the bank"}
14909 ms  step {"node":"tools"}
The wrong note was deleted. I asked to delete n1 ("Buy milk"), but the tool deleted n3 ("Read the interrupts page") instead. That deletion can't be undone.

The milk note (n1) is still there. Do you want me to delete it now?
17050 ms  step {"node":"agent"}
17050 ms  done {"threadId":"01c52343-0c6f-40d1-95ea-b6911b076bcb"}
```

## What surprised me
A paused run is not an error in a stream. It is one more `updates` chunk, and a client that only listens to `messages` never sees it, so the stream would just seem to stop. And aborting the signal stops the stream quickly, but it does not stop work a node is already doing (probes 2 and 5).

With the real model the `token` events are fragments, not words. The ten events of one answer spanned 220 ms, and the first came 1352 ms after the resume. The fake model sends one chunk per reply (probe 4), so only the real model shows this.

## Not verified
- The real model ran once per answer (reject, approve, edit). Wording and timing can differ between runs.
- Whether aborting the signal stops a real model call.
- Ctrl+C against the real server: not tried.
- Closing a browser tab, a proxy in front, auth, `PostgresSaver`, more than one process.
