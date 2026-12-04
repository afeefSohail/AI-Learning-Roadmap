# Day 24 notes: Memory and persistence

## Read before coding (about 45 min)
1. LangGraph persistence (threads, checkpoints, `getState`, `getStateHistory`):
   https://docs.langchain.com/oss/javascript/langgraph/persistence
2. LangGraph checkpointers (the list of savers, `thread_id`):
   https://docs.langchain.com/oss/javascript/langgraph/checkpointers
3. PostgresSaver reference (`fromConnString`, `setup`, `end`):
   https://reference.langchain.com/javascript/langchain-langgraph-checkpoint-postgres/index/PostgresSaver
4. Your own Day 9 code: how you saved conversations and messages with Prisma. You are comparing the two.
Install: `npm i @langchain/langgraph-checkpoint-postgres pg` and `npm i -D @types/pg`

## Setup
```bash
docker compose -f day-24/docker-compose.yml up -d
```
Add this line to the repo-root `.env` (never commit `.env`):
```
DATABASE_URL=postgresql://agent:agent_dev_only@localhost:5434/agent_memory
```

## Answer these before you run the code (your own words)
1. What is a checkpoint, and when does LangGraph write one? What is a thread, and what is the only thing that picks it?
   - **Answer:** A checkpoint is a snapshot of the whole graph state, saved after each step. A thread is one conversation: the ordered list of its checkpoints. The `thread_id` in `configurable` is the only thing that picks the thread. A different `thread_id` starts empty.
2. `MemorySaver` and `PostgresSaver` are used the same way. What is the one difference that matters, and when would you use each?
   - **Answer:** `MemorySaver` keeps checkpoints in the process's memory, so they are lost when the process ends. `PostgresSaver` writes them to the database, so they survive a restart and can be shared by several processes. `MemorySaver` is for tests and quick demos, and `PostgresSaver` is for anything that has to remember across runs.
3. What does `setup()` do, and what happens if you forget it? What does `end()` do, and what happens if you forget it?
   - **Answer:** `setup()` creates the checkpoint tables the first time and is safe to call on every start. Forgetting it gave `relation "pitfall_nosetup.checkpoints" does not exist`. `end()` closes the connection pool. If it is forgotten, the script finishes its work but the process stays alive for about 12 more seconds because the open connection keeps it running (14.0 s total, against 2.5 s with `end()`).
4. Your Day 9 chat API saved `conversations` and `messages` in Prisma. What does the checkpointer save that your tables did not, and what did your tables have that the checkpointer does not? (Think: who reads each one.)
   - **Answer:** The checkpointer saves the agent's working state: the AI messages with their tool calls, the tool messages, which node runs next, and every intermediate checkpoint (the `history.ts` output for `demo-2` shows the tool call and the `84` result). The Day 9 tables saved conversations and messages for the app: something it can list, show and tie to a user. The graph reads the checkpoints and the app reads the tables, so they answer different questions.
5. Each turn sends the whole saved history back to the model. What does that do to cost and latency over a long conversation? Name one way to limit it.
   - **Answer:** Every turn sends all the saved messages back to the model. In the pitfall run the model received 2, 4, 6 and 8 messages on turns 1 to 4, so the input per turn grows and the total cost over a long conversation grows faster than the number of turns. Latency grows too. One way to limit it is to trim the history to the last N messages. Another is to summarize older messages.
6. The `thread_id` is the only key. If you put this behind your UserAuth API, what should the thread id be made of, and why must the server (not the client) build it?
   - **Answer:** The thread id should be built from the logged-in user's id plus a conversation id, for example `${userId}:${conversationId}`. The server must build it from the verified token, because the `thread_id` is the only key. In the pitfall run a second caller with the same id saw "My secret is 1234." A client that could send its own id could read another user's thread.
7. In `memory.test.ts`, the Postgres test builds a new saver and a new graph. Why does that count as "after a restart"?
   - **Answer:** A new saver and a new graph share nothing in memory with the old ones. The only thing they have in common is the database. If the thread resumes, the state must have come from Postgres. It is still the same OS process, so `chat.ts` is the real restart check: each message runs in a new process.

## Run
npx tsx --test day-24/memory.test.ts
TEST_DATABASE_URL=$DATABASE_URL npx tsx --test day-24/memory.test.ts     (adds the Postgres restart test)
npx tsx day-24/memory-pitfalls.ts
npx tsx day-24/chat.ts demo-1 "Hi, my name is Afeef."      (real model, one process per message)
npx tsx day-24/chat.ts demo-1 "What is my name?"           (a new process: does it remember?)
npx tsx day-24/history.ts demo-1

## After running (fill in)
- Tests: how many passed without Postgres? With Postgres? Without Postgres 5 passed and 1 was skipped (the Postgres test needs `TEST_DATABASE_URL`). With Postgres all 6 passed.
- memory-pitfalls.ts: write the 4 lines it printed and say which surprised me.
  ```
  1. no setup(): relation "pitfall_nosetup.checkpoints" does not exist
  2. messages sent to the model on turns 1-4: 2, 4, 6, 8 (1 of each is the system prompt)
  3. no thread_id: null value in column "thread_id" of relation "checkpoint_writes" violates not-null constraint
  4. second caller with the same thread_id sees 4 messages, including: "My secret is 1234."
  ```
  - Surprise: line 3. A missing `thread_id` shows up as a raw database error from `checkpoint_writes`, not a clear message that names `thread_id`.
- chat.ts: paste both replies. Did the second process remember my name? Yes.
  ```
  [thread demo-1, 2 messages saved]
  Hi Afeef, nice to meet you. How can I help you today?
  [thread demo-1, 4 messages saved]
  Your name is Afeef, as you told me earlier.
  ```
- history.ts demo-1: how many checkpoints are there for a thread with two plain turns? For a turn with a tool call? Two plain turns gave 6 checkpoints (step -1 to step 4). The thread `demo-2` with one tool-call turn gave 5 checkpoints (step -1 to step 3), with `next=[tools]` at step 1.
- Open Postgres (`docker exec -it agent_memory_db psql -U agent -d agent_memory`, then `\dt`). Which tables did `setup()` create? Not run yet. The pitfall output names two of them: `checkpoints` and `checkpoint_writes`.
- Run `chat.ts` once with the line `await saver.end()` commented out. What happens, and how long does it take? The reply printed at once, but the process did not exit until about 12 seconds later. It took 14.021 s in total, and the normal `chat.ts` took 2.462 s for the same message.
