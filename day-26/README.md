# Day 26: human-in-the-loop with `interrupt()`

I added an approval gate to the Day 24 agent. When the model asks to run `delete_note`, the run pauses and returns the question. A person approves, rejects or edits the call, and the same thread resumes. Safe tools (`list_notes`) run without a pause.

## What I read before coding
- LangGraph interrupts: https://docs.langchain.com/oss/javascript/langgraph/interrupts.md
- Human-in-the-loop (built-in middleware): https://docs.langchain.com/oss/javascript/langchain/human-in-the-loop.md

## Files
| File | What it is |
|---|---|
| `notes-tools.ts` | `list_notes` (safe) and `delete_note` (dangerous) over an injectable notes store |
| `approval-agent.ts` | the graph: `agent`, `approval` (calls `interrupt()`), `tools`; `buildApprovalAgent(model, tools, checkpointer)` |
| `drive.ts` | `drive()` loop: invoke, and while paused ask and resume; `parseAnswer()` for `y` / `n` / `e <id>` |
| `demo.ts` | no API key: a scripted fake model asks to delete a note, three times (approve, reject, edit) |
| `run.ts` | real model (`claude-haiku-5-5` by default, `MODEL=...` changes it) plus a terminal prompt (needs `ANTHROPIC_API_KEY` in the repo-root `.env`) |
| `approval.test.ts` | 14 tests for the gate |
| `drive.test.ts` | 4 tests for the loop, the parser and `textOf` |
| `interrupt-pitfalls.ts` | 7 probes that print what really happens |

## Run it
From the repo root, same install as earlier days.
```bash
npx tsx day-26/demo.ts
npx tsx --test day-26/*.test.ts
npx tsx day-26/interrupt-pitfalls.ts
npx tsx day-26/run.ts "Delete the note about milk."
```

## How the gate works
```
START -> agent -> no tool calls ------------------------------> END
               -> only safe tool calls ----------------------> tools -> agent
               -> a dangerous tool call -> approval -approve-----> tools -> agent
                                                    \-edit/reject--> agent
```
- The resume value is `{ action: "approve" }`, `{ action: "reject", reason? }` or `{ action: "edit", args }`. Anything else is a rejection.
- Resuming needs the same `thread_id` and a checkpointer.

## Results
Sandbox run (Node, @langchain/langgraph 1.7.5, `MemorySaver`, current code):
- `demo.ts`: while paused all three notes were still there and `getState().next` was `["approval"]`. After approve `n1` was gone. After reject nothing changed. After edit `n3` was deleted instead of `n1`.
- Tests: 18 passed.
- `tsc --noEmit` with strict on the Day 23 and Day 26 files: no errors (checked before the edit fix).
- Mutation checks in the sandbox: the tests caught each break.

| Break | Tests that failed |
|---|---|
| any decision that is not a rejection runs the tool (fail open) | 1 |
| gate skipped, dangerous calls go straight to `tools` | 13 |
| reject answers only the dangerous call | 1 |
| no checkpointer | 12 |
| any object counts as approve | 7 |
| edit runs the original arguments | 3 |
| model is not told about the edit | 1 |
| edit just continues to `tools` with the original arguments | 3 |

My Mac: the demo, the 18 tests, the pitfalls and `run.ts` all ran, with reject, approve and edit.
- `demo.ts` (run before the edit fix): for approve, reject and edit the run paused with `next = ["approval"]` and all three notes still present. After approve the notes were `n2,n3`. After reject they were `n1,n2,n3`. After edit they were `n1,n2`. In the sandbox the demo gives the same notes after the fix.
- Tests: 18 passed (14 in `approval.test.ts`, 4 in `drive.test.ts`), 0 failed.
- `interrupt-pitfalls.ts`: all 7 probes printed the results listed in `NOTES.md`.
- `run.ts` with `claude-haiku-5-5` on "Delete the note about milk.":

| Answer | Notes after | What the model said |
|---|---|---|
| `n` (reject) | `n1, n2, n3` | It did not delete the milk note, because the deletion was rejected |
| `y` (approve) | `n2, n3` | It deleted the note "Buy milk" (`n1`) |
| `e n3` (edit) | `n1, n2` | The delete ran on `n3` instead of `n1`, and the milk note is still there |

## What surprised me
The probes are in `NOTES.md`. The one that matters most: a bare `try/catch` around `interrupt()` does not pause the run, it silently skips the approval.

The real model found a bug that no fake-model test could. My first edit rewrote the model's own message with the edited arguments, so the model believed it had asked for them, and it blamed itself. The fix keeps the model's message and tells it in the tool result what ran. After the fix the model reported that the delete ran on `n3` instead of `n1`.

## Not verified
- Only `MemorySaver` was used with an interrupt. No `PostgresSaver`, no `interruptOn` middleware, no streaming.
- The real model was run once per answer (reject, approve, edit). Its wording can differ between runs.
