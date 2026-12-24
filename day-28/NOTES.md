# Day 28 NOTES

Agent plus my MCP server. The Day 26 approval agent gets its tools from my Day 18 server through `@langchain/mcp-adapters` 2.0. A delete now asks two questions: the agent's approval, then the server's own confirmation.

## Pre-coding questions (I answered these after running the probes, so the answers cite them)
1. The adapter 2.0 hands the agent my tool as `userauth_delete_photo`, not `delete_photo`. Why does that matter for the Day 26 approval rule, and how should the agent decide which tools are dangerous?
2. Where does a client read that a tool is read-only or destructive, and what should it do when the server did not set that?
3. My Day 18 server answers every request as plain JSON (`responseMode: "json"`). The adapter's default mode is `auto`. What do I expect to happen?
4. `delete_photo` already asks the user to confirm on the server. Why also gate it in the agent? What does each question protect against?
5. A tool asks a question in the middle of a graph run. What does the graph need so it can pause and resume, and what happens to the code that ran before the question?
6. The model asks for two `delete_photo` calls in one step. Both want an answer. What do I expect?

My answers:
1. The Day 26 gate matches tool names, and the adapter gives my tool the name `userauth_delete_photo`. A rule written as `delete_photo` matches nothing, so my approval question never fires and only the server's own question is left (probe 6, test 12). The agent should build the dangerous set from the tool objects it was given (`dangerousNames()`), so the names always match, and `assertRulesMatch()` throws at start-up if a hand-written rule names a tool that does not exist.
2. In the tool's definition from the server. The adapter puts it in `tool.metadata.annotations` (`readOnlyHint`, `destructiveHint`, probe 1). When the server did not set it, the client should treat the tool as dangerous. A tool is safe only when the server said `readOnlyHint: true`, and a tool with no annotations at all counts as dangerous (test 3).
3. The adapter's `auto` mode needs the server to acknowledge a subscription, and a server that answers every request as plain JSON never does. I expected the connection to hang. It did: the adapter waits 60 s by itself. `connectMcp()` now gives up after its own timeout (1.5 s in probe 7, 10 s by default) and the message says to use `legacy` or a server that streams. On the same server `legacy` lists all five tools.
4. They protect against different things. My question stops the model from starting a delete at all. The server's question works for any client, not only mine. It shows the photo URL and the exact id the tool will delete, and its answer key contains the photo id. When I edited the id to 12 at question 1, question 2 asked about photo 12 (run 4c), so the person sees what will really be deleted. A client that cannot ask (`legacy`) gets a refusal from the server, not a delete (probe 3).
5. A checkpointer, and a graph run, because the pause is a LangGraph interrupt. Without them the tool throws "Invoke it inside a LangGraph with a checkpointer" and nothing is deleted (probe 2). On resume the code that ran before the question is expected to run again from the start (the Day 24 rule for `interrupt()`). I did not test that for an MCP tool (see Not verified).
6. I expected both questions at once, answered in one resume. They arrive one at a time (`pendingAtOnce: 1`), and only photo 11 is deleted. The tool for photo 12 gets an error, because its resume carried the other photo's key (probe 5, test 9). It fails closed, but it is not what I wanted.

## Design (what I built and why)
- `mcp-tools.ts`: `connectMcp()` opens the adapter and returns the tools and the set of dangerous names. `dangerousNames()` reads `tool.metadata.annotations` and treats a tool as safe only when the server said `readOnlyHint: true`. A tool with no annotations counts as dangerous. `assertRulesMatch()` throws if a hand-written rule names no real tool.
- The dangerous set is built from the tool objects, so it already holds the prefixed names (`userauth_delete_photo`). I never type a tool name into a rule.
- `elicit.ts`: `driveMcp()` is Day 26's `drive()` for a graph with two kinds of pause. A pause with `type: "mcp_elicitation"` is the server asking. Anything else is my approval question. `responsesFor()` accepts only a form made of boolean fields. Any other field, or a URL request, is declined.
- A resume for the server's question is built with `createMCPElicitationResume(pending, responses)`, keyed by the interrupt's id. My approval resume is the plain `{ action: "approve" }`.
- `server-stream.ts`: my Day 18 `createServer`, started without `responseMode: "json"`. `day-18/` has one changed line, the `CANCELLED` text.
- `day-26/approval-agent.ts` got two small changes: the edit path rethrows a pause that comes from inside a tool (`isGraphBubbleUp`), and the system prompt is a parameter.
- Two questions, two jobs. My approval stops the model from starting a delete. The server's question shows the photo's URL and the exact id the tool will delete, and its answer key contains the photo id, so an answer for photo 11 cannot open photo 12.

## What the probes showed (`mcp-pitfalls.ts`, @langchain/mcp-adapters 2.0.3, @modelcontextprotocol/server 2.6.0, @langchain/langgraph 1.7.5)
| # | Probe | Result |
|---|---|---|
| 1 | names and annotations | five tools, all named `userauth_<tool>`. The three reads have `readOnlyHint: true`. `update_profile` and `delete_photo` have `destructiveHint: true` |
| 2 | call a tool that asks a question with no graph around it | it throws "Invoke it inside a LangGraph with a checkpointer". Nothing is deleted |
| 3 | `legacy` mode, `delete_photo` | "This client cannot ask the user for confirmation, so the photo was not deleted." My server fails closed |
| 4 | the two pauses of one delete | the first has `question` and `calls`. The second has `type`, `server`, `tool`, `arguments`, `requests`. The request key is `confirm_delete_photo_11` |
| 5 | two deletes in one step, both accepted | the questions arrive one at a time. Only photo 11 is deleted. The tool for photo 12 gets an error because its resume carried the other photo's key. My server's per-photo key is why it fails closed |
| 6 | an approval rule with the 1.x name `delete_photo` | the first pause is the server's question. My gate never fires |
| 7 | my Day 18 server (JSON mode) with `auto` | no answer. The adapter's own wait is 60 s ("subscriptions/listen ack timed out"). `legacy` lists all five tools on the same server |

Also found while building:
- `close()` waits for the connection attempt that never finished. After a failed `auto` connect, `await adapter.close()` took the full 60 s. `connectMcp()` does not await it on the failure path.
- The SDK leaves a 60 s timer behind after that failed attempt. In the test process it made the whole run wait a minute after the last test. The JSON-server check now runs in its own process (`json-server-check.ts`).
- A bad token comes back to the model as a tool error ("Authentication required."), not as an HTTP 401, because `server-stream.ts` does not have the Day 17 wrapper. The wrapper buffers each POST response, and that does not fit a streaming server.
- My Day 26 edit path had `try { await tool.invoke(...) } catch { ... }`. That catch turned a tool's pause into an error message. It is the same rule as `try { interrupt() } catch {}`. Test 10 caught it once the tools could pause.
- The Day 26 gate was written for a tool list I typed myself. With MCP tools the names come from the server and from the adapter, so the gate has to be built from the tool objects.

## Verified with a real model
Real model (`claude-haiku-5-5`), `run.ts`, four runs on the mock API (`MOCK=1`) and three on my real UserAuth backend.

Mock API, "List my photos, then delete photo 11." The columns are my answers to the two questions.
| Run | Question 1 | Question 2 | Photos after | What the model said |
|---|---|---|---|---|
| 4a | `y` | `y` | 12 | deleted photo 11, photo 12 is still there |
| 4b | `y` | `n` | 11, 12 | the delete "was cancelled", and it asked to try again |
| 4c | `e 12` | `y` | 11 | "I deleted the wrong photo", because "your approval changed the request to photo 12" |
| 4d | not `y` | never asked | 11, 12 | the deletion "was rejected", it did not retry |

My real UserAuth backend (the server at `http://127.0.0.1:3334/mcp`, `MCP_TOKEN` from the clipboard, not printed):
- "List my photos." Six photos came back, with links that point at `localhost:3000`.
- "List my photos, then delete photo 7." Question 1 and question 2 both appeared, for photo 7. I answered `y` to both. The model said photo 7 was deleted.
- "List my photos." again. Five photos. Photo 7 is no longer in the list, where it was between 6 and 9 before. `run.ts` prints only the first 300 characters of the answer, so the listings end in the middle of a line, and I did not check the backend by hand.

Findings:
- Question 2 shows the edited id. In 4c the server asked about photo 12, not photo 11, so the person sees what will really be deleted. I typed `e 12`, so photo 12 went, as asked.
- After a decline at question 2 (4b) the model called it a cancellation that "didn't go through" and guessed the confirmation had failed. It did not say that I had declined. The same thing happened on Day 27, when it did not say I had edited.
- After the edit (4c) the model did know about it ("your approval changed the request to photo 12") and still called the result "the wrong photo".
- 4d was an accident: stray terminal text went in instead of `n`. In `parseApproval` anything that is not `y` or `e <number>` rejects, so it counted as a reject. The model did not try again, and question 2 never appeared.

## Not verified
- `npx tsc --noEmit -p tsconfig.json` without `--skipLibCheck` reports one error inside `node_modules/@langchain/anthropic` (a type name that `@anthropic-ai/sdk` 1.16.0 no longer exports). I did not fix it. Setting `"skipLibCheck": true` in `tsconfig.json` is the option.
- The new `CANCELLED` text with the real model. The Day 18 and Day 28 tests pass with it (30 of 30 on my Mac), but the decline run with the real model (run 4b) is from before the change.
- Code before the question runs again on resume, not tested for an MCP tool. `delete_photo` has none before its question.
- Decline and edit on my real UserAuth backend. There I only tried approve and accept. Decline and edit ran on the mock API.
- The photo count on the real backend by hand. `run.ts` prints no photo list there, only the model's answer.
- Two `delete_photo` calls in one step end with one deletion and one tool error. I did not find a way to answer both questions and have both run. The cause is in how parallel tools resume. `Send` (one task per tool call) is the thing to try.
- `modern` mode on its own (`auto` picked the modern protocol in every test).
- Resuming after a server restart. Elicitation reruns the tool from the start, so a tool with a side effect before its question would repeat it. `delete_photo` looks the photo up first and changes nothing before the question.
- OAuth. I used the static Bearer header.

## Questions I still have
- When I decline at the server's question, the model only sees a cancellation and guesses why (run 4b). Can the tool result say that the person declined, so the model reports it that way?
  - Yes. The model saw "Deletion cancelled. The photo was not deleted.", which is the `CANCELLED` text in `day-18/create-server.ts`. I changed it to "The user declined to confirm this deletion, so the photo was not deleted. Do not offer to retry unless the user asks." and updated the check in test 7 to match. The Day 18 and Day 28 tests pass with the new text on my Mac (30 of 30). I have not re-run the decline case with the real model yet, so I do not know yet whether the model now says that I declined.
