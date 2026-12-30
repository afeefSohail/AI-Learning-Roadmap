# Day 29 NOTES

Multi-agent. A supervisor agent calls two specialists as tools: my Day 26 notes agent and my Day 28 photos agent. Each specialist keeps its own approval gate. The question reaches me through two levels of agents.

## Pre-coding questions (I answered these after running the probes, so the answers cite them)
1. A supervisor calls a specialist as a tool. What does the supervisor see of the specialist's work, and what does the specialist see of the supervisor's?
2. The specialist's `delete_note` is gated by an interrupt, and the supervisor never makes that tool call itself. Who gets the question, and what does the caller resume with?
3. After I answer, what runs again: the supervisor's model, the specialist's model, the tool function that wraps the specialist?
4. Where should the approval gate live: in the supervisor, in the specialist, or in both? What does each choice cost me?
5. The model asks two specialists in one step and both can pause. What do I expect?
6. Should a specialist be compiled with its own checkpointer, with none, or with `checkpointer: false`?

My answers:
1. The supervisor sees only the specialist's last message, as the text of one tool result. The specialist sees only the `request` string, as a fresh first message, and nothing of the supervisor's history. The specialist's own tool calls never reach the supervisor, and a second request starts from scratch again (the tests "the specialist gets only the request" and "a specialist keeps no memory", and probe 4: the specialist's model got 2, 4, 2, 4 messages).
2. The top-level caller gets it. A pause inside a specialist comes out of the supervisor's `invoke()` as an ordinary `__interrupt__`, and `Command({ resume })` on the same thread finishes it. Day 26's single unkeyed resume value is not safe here: it goes to the next interrupt that asks, including one nobody has shown to me yet (probe 2: I saw one question and two notes were gone). So every answer is keyed by the interrupt's id (`driveTeam()`).
3. The wrapper function and the specialist's own `invoke` run again from the top. No model is called again (the test "a resume does not call any model again"). Anything in the wrapper before the pause would run twice.
4. In the specialist that owns the dangerous tool, because the supervisor never makes that call itself. Gating `ask_photos` in the supervisor as well costs a third question for one photo delete: approval, approval, server (probe 6), and the first one asks "may I call the photos agent?", which is not "may it delete photo 11?". Take the gate away from a specialist and the tests catch it (4 tests for photos, 5 for notes).
5. I expected both questions to arrive and both to be answered. Without `Exclusive` that is not what happens: the deletes are right, but the finished specialists run again and their answers are replaced (probe 7: 6 questions instead of 4, a third model call each, and both answers became "AGAIN-1"). With `Exclusive` the second call is refused and the supervisor asks for it again in its next step (4 questions, two model calls each). The real model did ask for both deletes in one step once (run B), and this is what happened.
6. None of its own. The specialists borrow the supervisor's checkpointer. `checkpointer: false` still pauses, but after one approve the specialist starts again from its first node and asks again, and nothing is deleted (probe 3). A `MemorySaver` of its own gives no memory either (probe 4), so it would only add a second place for state.

## Design (what I built and why)
- `subagent-tool.ts`: `makeSubagentTool({ name, description, agent, exclusive })` wraps a compiled agent as one tool that takes `{ request }`. It starts the specialist with one fresh `HumanMessage(request)` and returns the text of the specialist's last message. It does not catch errors around `invoke()`, because a pause leaves a specialist as a thrown `GraphInterrupt`.
- `Exclusive` (same file): one specialist at a time per thread. A second specialist called in the same step is refused with an error that tells the supervisor to ask again in its next step. A call with no thread id or tool call id is refused too (fail closed).
- `team.ts`: `buildTeam()`. The notes specialist is the Day 26 agent with `delete_note` gated. The photos specialist is the Day 28 agent with the MCP tools, gated from the server's annotations. Neither specialist has its own checkpointer: they use the supervisor's. The supervisor is the Day 26 agent with an empty dangerous set, so the gate lives only in the specialist that owns the dangerous tool.
- `drive-team.ts`: `driveTeam()`. It answers every pending question with a value keyed by the question's id (`{ [id]: decision }` for my approval, `createMCPElicitationResume` for the server's). It also returns the list of questions it asked.
- `harness.ts`: scripted models for the supervisor and both specialists in front of the Day 28 world. `spyModel` records how many messages each model call was given.
- Nothing in Day 17, 18, 20, 23, 26, 27 or 28 changed.

## What the probes showed (`team-pitfalls.ts`, @langchain/langgraph 1.7.5, @langchain/mcp-adapters 2.0.3)
| # | Probe | Result |
|---|---|---|
| 1 | a `try/catch` around the specialist's `invoke()` | I am never asked. The supervisor gets a successful tool message whose text is the pause, serialised as an error string. Nothing is deleted, so the gate failed closed, but silently |
| 2 | two specialists pause in one step, resumed with Day 26's single unkeyed value | I saw one question, and two notes are gone. The unkeyed value went to the second specialist's pause, which I never saw |
| 3 | specialist compiled with `checkpointer: false` | it still pauses. After one approve it starts again from its first node and asks again, and nothing was deleted |
| 4 | specialist with its own `MemorySaver`, same request twice | its model got 2, 4, 2, 4 messages. It starts fresh each time, the same as with the supervisor's checkpointer |
| 5 | `stream` with and without `subgraphs: true` | without: `agent`, then `__interrupt__`. With: the specialist's own `agent` and `__interrupt__` show up under the namespace `tools` |
| 6 | the supervisor also gates `ask_notes` and `ask_photos` | one photo delete costs three questions instead of two |
| 7 | two photo specialists in one step, both accepted | without `Exclusive`: both photos are deleted once, but each specialist's model ran a third time and the supervisor got the rerun's text. With it: the second call is refused, asked again in the next step, and each model runs twice |

Also found while building:
- A pause inside a specialist reaches the top-level caller as an ordinary `__interrupt__`, and `Command({ resume })` on the same thread finishes it. Nothing is deleted before the answer.
- On resume the wrapper function and the specialist's own `invoke` run again from the top. No model is called again. A resume never re-called the supervisor's model or the specialist's model in the single-specialist tests.
- The supervisor sees only the specialist's last message. The specialist's own tool calls, tool output and its `delete_note` never reach it.
- A specialist is stateless in this setup: on a second request its model gets 2 messages, not 4.
- A specialist that throws becomes a `ToolMessage` with `status: "error"` ("Error: model exploded ... Please fix your mistakes."). The supervisor carries on.
- Parallel specialists share a checkpoint namespace (both ran under `tools`). In one earlier version that waited for the first specialist instead of refusing, the photos specialist returned the notes specialist's answer ("Deleted n1.") and its own delete never started. That is why `Exclusive` refuses.
- With two photo specialists both pending and no `Exclusive`, LangGraph showed the same server question twice (same id) after I had answered it: 6 questions instead of 4. I always gave the same answer both times, so I do not know which showing counts.

## Verified with a real model
The default model of `run.ts` (`claude-haiku-5-5`), on the mock API (`MOCK=1`), with the question "List my notes and my photos. Then delete note n1 and photo 11." Two runs:

| Run | My answers | Questions asked | Notes after | Photos after |
|---|---|---|---|---|
| A | approve the note, approve the photo, accept at the server | approval, approval, server | n2, n3 | 12 |
| B | reject the note, approve the photo, accept at the server | approval, approval, server | n1, n2, n3 | 12 |

- In both runs the question came from the specialist that owns the tool, and nothing was deleted before I answered.
- Run B: the notes specialist told the supervisor that the deletion was rejected and that it would not retry. The note stayed and the photo went. The start of the supervisor's answer is "Note n1 (Buy milk): Not deleted", but `run.ts` prints only the first 300 characters, so I did not see the rest.
- Run B: the model asked for the note delete and the photo delete in the same step, although the prompt says to call only one specialist per step. `Exclusive` refused the photos call ("Not run: another specialist is working in this step ... Please fix your mistakes."), the model asked again in its next step, and the photo was deleted.
- Run A: the model put "list" and "delete" in one request to each specialist, and both specialists listed first and deleted second. In run B it listed with two separate requests first. The same question was handled in two different ways.
- The notes question shows the hint "e <photoId> = run another photo instead", because `run.ts` has one prompt for every approval question. I did not try `e` on a note.

## Not verified
- My real UserAuth backend. The real-model runs used the Day 20 mock API.
- Reject and decline in every combination with a real model. I ran only the two runs above.
- `e` (edit) on a notes question. The hint at the prompt talks about a photo.
- `demo.ts` on my Mac after I changed its script. The output I had does not match the current script (see the README).
- The Postgres checkpointer. A restart in the middle of a question: the wrapper reruns, and a specialist's already-finished work would run again.
- Handoffs, the router pattern and the prebuilt `@langchain/langgraph-supervisor`. I only built the supervisor-with-tools pattern.
- Specialists as graph nodes (subgraphs added with `addNode`) instead of tools. I did not test whether they avoid the shared-namespace problem.
- `getState(config, { subgraphs: true })`. The docs say it does not work for a subgraph called inside a tool function. I did not try it.
- Whether a real model obeys "call only one specialist per step". In run B it did not, and `Exclusive` made it safe at the cost of one extra step. I do not know how often it happens.

## Questions I still have
- The prompt tells the supervisor to call one specialist per step, and in run B it asked for both deletes in one step anyway. Would a shorter or stricter prompt stop that, or is `Exclusive` the only reliable answer?
