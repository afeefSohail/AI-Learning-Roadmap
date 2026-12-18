# Day 26 NOTES

Human-in-the-loop. The Day 24 agent gets an approval gate: a dangerous tool (`delete_note`) cannot run until a person approves, rejects or edits it.

## Pre-coding questions (answer BEFORE reading the code, then compare)
1. `interrupt()` stops a run. What does the caller get back, and what must the caller do to continue?
2. Why does `interrupt()` need a checkpointer and a `thread_id`?
3. When a node resumes after an interrupt, where does it start: after the `interrupt()` line, or at the top of the node?
4. A node has a `try { interrupt(...) } catch {}`. Predict what happens.
5. A human rejects a tool call. What must the graph still do for that tool call before the model is called again?

My answers:
1. The call does not throw. `invoke` returns normally, and the result carries `__interrupt__`, a list with the payload I passed to `interrupt()` (the question and the calls). To continue, the caller invokes the same thread again with `new Command({ resume: <decision> })`.
2. The pause saves the state of the run, and the checkpointer is where it is saved. The `thread_id` is how the resume finds that saved run again. Without a checkpointer the pause cannot work (one test covers it).
3. At the top of the node. The node starts again from its first line, and this time `interrupt()` returns the resume value. Anything above `interrupt()` runs twice (probe 2: the counter was 1 after the pause and 2 after the resume).
4. The pause is an exception, so the empty `catch` swallows it. The run does not pause and the gate is bypassed. Probe 1 confirmed it: the run finished with `out: "caught the pause"` and `next: []`.
5. It must still answer every tool call in that AI message with a `ToolMessage`: "rejected" for the dangerous one and "not run" for the safe ones. A tool call without an answer makes the next model call fail.

## Design (what I built and why)
- The gate is its own node, `approval`, between `agent` and `tools`. A conditional edge sends a step there only when the model asked for a dangerous tool. Safe tools go straight to `tools`.
- `approval` has no side effects. On resume the node starts again from its first line, so anything above `interrupt()` runs twice (probe 2).
- The resume value is an object: `{ action: "approve" }`, `{ action: "reject", reason? }` or `{ action: "edit", args }`. Anything else counts as a rejection. A gate that fails open is worse than no gate.
- A rejection answers every tool call in that AI message with a `ToolMessage`. The dangerous one says it was rejected. The safe ones say they were not run. A tool call without an answer makes the next model call fail.
- An edit runs the calls inside `approval` with the edited arguments and leaves the model's own message untouched. The tool result tells the model what happened: it asked for one set of arguments and the tool ran with another. It only works when exactly one call is gated.
- My first version of the edit rewrote the model's message with the edited arguments. I changed it after a real-model run (see below).
- `drive()` is a loop. After a rejection the model can try again and pause a second time.

## What the probes showed (`interrupt-pitfalls.ts`, @langchain/langgraph 1.7.5, MemorySaver)
| # | Probe | Result |
|---|---|---|
| 1 | `try { interrupt() } catch {}` | the run does not pause. It finishes with `out: "caught the pause"`, `next: []`. The gate is bypassed |
| 2 | a counter above `interrupt()` | 1 after the pause, 2 after the resume |
| 3 | resume a `thread_id` that never paused | no error. Returns `{ out: "" }`, the node never ran |
| 4 | invoke a paused thread with fresh input instead of `Command` | the node runs again from the top and pauses again (counter 2, 1 interrupt, `next: ["n"]`) |
| 5 | resume a thread that already finished | no error. Returns the old result, the second answer is ignored |
| 6 | two `interrupt()` calls in one node | each resume answers one. After the first resume the run asks "second?" |
| 7 | a function and a `Date` in the payload | the live result still has the function. Read back from the checkpoint, the function is gone and the `Date` is a string |

Real-model finding (the most useful result of the day, and no fake-model test could have found it): with the first version of the edit, the model's own message was rewritten with the edited arguments. The model then believed it had asked for the edited arguments, and in a real run it blamed itself. The fix keeps the model's message and reports the change in the tool result. After the fix, the model reported that the delete ran on `n3` instead of `n1`. A test now checks that the model is told what was changed and that its own message is not rewritten.

Also found while testing the agent:
- `new Command({ resume: null })` throws `Received empty Command input`. The thread stays paused.
- The docs example resumes with `true` to approve. My gate treats `true` as a rejection, because it only accepts `{ action: "approve" }`. A test covers `true`, `"yes"`, `"approve"`, `{}`, `{ action: "APPROVE" }` and `{ action: "edit" }` without args.

## Verified with a real model
- Real model (`claude-haiku-5-5`): reject, approve and edit all behaved as designed. After the edit fix, the model reported that the delete ran on `n3` instead of `n1`.

## Not verified
- Only `MemorySaver` was tested. A paused run surviving a new graph object is tested with the same `MemorySaver`. I did not try `PostgresSaver` with an interrupt.
- I did not try the built-in `interruptOn` middleware from the human-in-the-loop page, or `interruptBefore` / `interruptAfter`.
- No streaming. That is Day 27.

## Questions I still have
- Why does resuming a thread that never paused (probe 3) or one that already finished (probe 5) not raise an error? The resume value is silently ignored.
