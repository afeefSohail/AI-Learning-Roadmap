# Day 24: Memory and persistence

**Week 5: LangGraph.js basics**

## What I read before coding
- LangGraph persistence: a thread is a list of checkpoints, and `getState` and `getStateHistory` read them.
- LangGraph checkpointers and `thread_id`: the `thread_id` in the config is the only key that picks a thread.
- PostgresSaver reference: `fromConnString` connects, `setup` creates the tables, `end` closes the pool.
- My own Day 9 chat API (conversations and messages saved with Prisma): the app's own record of a conversation, which I compared with the checkpointer.

## What I built
- `memory-agent.ts`: the Day 23 agent plus `compile({ checkpointer })`. It reuses `State`, `routeAfterAgent` and the tools from `day-23/`.
- `postgres.ts`: `PostgresSaver.fromConnString(...)` and `setup()`.
- `chat.ts`: one message per process, so every run is a restart: `npx tsx day-24/chat.ts <thread-id> "message"`.
- `history.ts`: prints the saved messages and the checkpoint history of a thread. No model call.
- `memory.test.ts`: 6 tests. 5 run on `MemorySaver` with no database, and 1 needs Postgres.
- `memory-pitfalls.ts`: four ways memory surprised me.
- `docker-compose.yml`: a separate Postgres 16 on port 5434 for agent memory.

```bash
docker compose -f day-24/docker-compose.yml up -d
npx tsx --test day-24/memory.test.ts
TEST_DATABASE_URL=$DATABASE_URL npx tsx --test day-24/memory.test.ts
npx tsx day-24/memory-pitfalls.ts
```

## How memory works
```ts
const graph = builder.compile({ checkpointer });
await graph.invoke({ messages: [...] }, { configurable: { thread_id: "demo-1" } });
```
- A **checkpoint** is a snapshot of the whole state, saved after each step.
- A **thread** is one conversation. The `thread_id` in the config is the only thing that selects it.
- Invoke again with the same `thread_id` and the graph loads the latest checkpoint, adds the new message, and carries on. A different `thread_id` starts empty.
- `getState` returns the latest snapshot. `getStateHistory` returns all checkpoints, newest first.

A thread with two plain turns looked like this in `history.ts`:
```
step  4  messages=4  next=[]
step  3  messages=3  next=[agent]
step  2  messages=2  next=[__start__]
step  1  messages=2  next=[]
step  0  messages=1  next=[agent]
step -1  messages=0  next=[__start__]
```
`next` shows what would run from that checkpoint. An empty `next` means the run finished there.

## Tests
| Test | What it shows |
|---|---|
| Same thread | The second turn sees the first (the fake model answers only from the messages it receives) |
| Different thread | Nothing is shared |
| No `thread_id` (on `MemorySaver`) | The call is refused |
| `getState` and `getStateHistory` | Saved messages, checkpoints newest first |
| Tool call in a thread | The tool message is saved too: human, ai, tool, ai |
| Postgres restart | A new saver and a new graph on the same database resume the thread |

Results: 5 tests pass and 1 is skipped without a database. With `TEST_DATABASE_URL` set, all 6 pass.

I broke the code two ways to check the tests. With no checkpointer, 5 of 6 tests failed. With every `thread_id` forced to the same value, the "different thread" test failed.

## Pitfalls (from `memory-pitfalls.ts`)
| What I did | What happened |
|---|---|
| Forgot `setup()` | `relation "...checkpoints" does not exist` |
| 4 turns on one thread | Messages sent to the model: 2, 4, 6, 8. The whole history goes back every turn, so cost and latency grow |
| No `thread_id` (Postgres) | A raw database error: `null value in column "thread_id" ... violates not-null constraint`. `MemorySaver` gives a clearer message that names `thread_id` |
| Two callers with the same `thread_id` | The second caller saw the first caller's messages. The id is the only key |
| Forgot `saver.end()` | The reply printed at once, but the process did not exit for about 12 more seconds: 14.0 s in total, against 2.5 s with `end()`. The open connection pool keeps it alive |

## Design notes
- With UserAuth, build the thread id on the server from the logged-in user, for example `${userId}:${conversationId}`. Never accept a thread id from the client alone.
- A long conversation needs a limit on how much history is sent back (trim or summarize). This agent does not have one yet.
- Day 9 saved `conversations` and `messages` for the app to show. The checkpointer saves the agent's working state, including tool messages. They answer different questions.
- The checkpointer saved what my Day 9 tables did not: the tool-call message, the tool result, the next node, and every intermediate step. `history.ts` for `demo-2` shows the tool call and the `84` result.

## Findings
- The second `chat.ts` process remembered my name. Each message ran in a new process, and the answer was "Your name is Afeef, as you told me earlier."
- Two plain turns left 6 checkpoints. One turn with a tool call left 5, and `next=[tools]` appeared at step 1.
- The surprise in the pitfalls was a missing `thread_id`: Postgres returned a raw not-null error from `checkpoint_writes`, not a message that names `thread_id`.
- A second caller with the same `thread_id` saw the first caller's messages, so the id has to be built on the server.
- The Postgres runs used `localhost:5434`, the port from `docker-compose.yml`.
- `chat.ts` ran against a real model on my machine. The reply wording can differ between runs.


## Errors I hit
- `history.ts` printed `[object Object]` for the AI message that asked for a tool. Claude's message content is a list of blocks (text plus the tool request), not a string, and the viewer converted it with `String(...)`. Fix: the viewer now joins the text blocks and lists the tool calls separately.
- The one skipped test is expected when `TEST_DATABASE_URL` is not set.

## Not verified
- The table list from `\dt` is not recorded yet.
- The delay matches the connection pool's default idle timeout of 10 seconds (found in `pg-pool/index.js`).
- Only `PostgresSaver` was tried. `getStateHistory` was only read, not used to go back to an older checkpoint.
- Nothing here limits or trims the history.
- The reply wording from the real model can differ between runs.