# Day 27 NOTES

Streaming. The Day 26 approval agent behind a Server-Sent Events (SSE) API: tokens and steps stream to the client, a pause for approval arrives as an event, and a second request resumes the run.

## Pre-coding questions (I answered these after running the probes, so the answers cite them)
1. Which stream mode sends only what changed in each step, and which sends the whole state every time?
2. In `messages` mode, what does each chunk contain?
3. The run pauses for approval while I am streaming it. Does the stream throw? How does the client find out?
4. `EventSource` only does GET. How does a client read a streamed POST?
5. The user closes the tab in the middle of a run. What should the server do, and how does it find out?

My answers:
1. `updates` sends only what changed in each step, and `values` sends the whole state every time (probe 3: 917 characters against 506 on a tiny run).
2. In `messages` mode each chunk is a piece of a model message (a token) plus metadata that says which node produced it. `events.ts` turns it into a `token` event with `text` and `node`.
3. The stream does not throw. It ends normally, and the last chunk is `{ __interrupt__: [...] }` in `updates` mode (probe 1). The client finds out from that chunk, so `updates` has to be one of the stream modes. With `messages` only, the pause is invisible (probe 2).
4. With `fetch`. The client reads `response.body` as a stream of bytes and feeds them to a parser that keeps a buffer, because a network chunk can end in the middle of an event.
5. The server should abort the run and stop streaming. It finds out from the `close` event on `res`. It aborts only if `!res.writableFinished`, because `close` also fires after a normal finish, and the abort signal goes into the graph's stream config.

## Design (what I built and why)
- Two endpoints. `POST /chat { message, threadId? }` starts a run. `POST /resume { threadId, decision }` continues a paused one. Both answer with an event stream. The server creates the `threadId` and sends it in the first event, `start`.
- The client sees five event kinds, not LangGraph's chunk shapes: `step`, `token`, `tool_result`, `interrupt`, and the last event, which is one of `done`, `paused` or `error`. `events.ts` is the only file that knows LangGraph's chunk shapes.
- I stream `["updates", "messages"]` together. `updates` gives the steps and the pause. `messages` gives the tokens.
- A pause ends the stream normally. The last event is `paused`, not `done`, so the client knows to ask a person and call `/resume`.
- The server refuses what Day 26 let through silently: `/resume` on a thread that is not paused is a 409 (Day 26 probes 3 and 5), and `/chat` on a paused thread is a 409.
- One run per thread at a time. A second request on a running thread is a 409 `thread_busy`.
- The abort rule is the Day 8 rule: on `res` close, abort only if `!res.writableFinished`, because `close` also fires after a normal finish. The abort signal goes into the graph's stream config.
- Errors go back as a generic `error` event. The detail stays in the server log.
- The client reads the POST response with `fetch` and feeds the bytes to a parser. The parser keeps a buffer, because a network chunk can end in the middle of an event (a test cuts a stream at every byte position).

## What the probes showed (`stream-pitfalls.ts`, @langchain/langgraph 1.7.5, MemorySaver)
| # | Probe | Result |
|---|---|---|
| 1 | stream a run that pauses | the loop does not throw. The last chunk is `{ __interrupt__: [...] }` |
| 2 | `streamMode: "messages"` only | the pause is invisible. No interrupt in the chunks, so a client using only `messages` cannot tell the run is waiting |
| 3 | `updates` vs `values` | `values` sends the full state every step: 3 chunks and 917 characters against 2 chunks and 506 for `updates` on a tiny run. It grows with the history |
| 4 | the fake model | one `messages` chunk per reply, not word by word. Per-word tokens need a real model |
| 5 | abort the signal while a node runs | the stream throws `AbortError` in well under 500 ms, but the node's own work still ran to the end |
| 6 | stop reading (`break` out of the loop) | the graph keeps running. Only the signal stops the stream |

Real model (`claude-haiku-5-5`): `token` events arrive as fragments, not words. The ten events of one answer spanned 220 ms, and the first came 1352 ms after the resume.

Also found while building:
- Express 5 passes a listen error to the listen callback. My first `server.ts` printed "listening" on a taken port and exited. `start()` now fails with a message. Day 8's server has the same pattern.
- Events from `messages` and `updates` are not ordered relative to each other. `tool_result` came after `step approval` in the approve run and before it in the edit run.
- After an edit, the model described the result as the tool deleting the wrong note and did not say I had edited it, even though the tool result said so.
- A paused run is an `updates` chunk with the key `__interrupt__`, not an error.
- `fakeModel().respondWithTools(...)` puts a copy of the messages it was sent into the tool-call message's content (the system prompt and the question). In a stream it showed up as a bogus `token`. I build the tool-call message by hand in `fake-script.ts` instead.

## Verified with a real model
- Real model (`claude-haiku-5-5`): the server and client ran for reject, approve and edit. Each run streamed `start`, `step`, `tool_result`, `interrupt` and `paused`, then after the decision the rest of the run to `done`.

## Not verified
- The note store and the threads live in the server's memory, so an approved deletion stays until the server restarts.
- Ctrl+C against the real server: not tried.
- Closing a browser tab. The disconnect test aborts a `fetch`, and Day 8 tested Ctrl+C in curl.
- Whether aborting the signal stops a real model call (the model receives the signal through the config, I did not check).
- A tool that is already running when the client leaves keeps running (probe 5). `delete_note` is instant, so I did not see the effect.
- Behind a proxy or load balancer: no buffering checks, no keep-alive comments.
- No `PostgresSaver`, no auth, one process only: the "busy" set lives in memory.

## Questions I still have
- The model never wrote text before a tool call in these runs. Is `tool_call` text ever streamed as a `token` event?
