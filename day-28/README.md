# Day 28: the approval agent with my MCP server

I gave the Day 26 approval agent the tools of my Day 18 MCP server through `@langchain/mcp-adapters` 2.0. A delete asks two questions: the agent's approval first, then the server's own confirmation, which the adapter turns into a second LangGraph pause.

## What I read before coding
- My own Day 18 server code and the Day 26 approval agent, the two things this day joins

## Files
| File | What it is |
|---|---|
| `mcp-tools.ts` | `connectMcp()`, `dangerousNames()` (from the server's annotations, fail closed), `assertRulesMatch()` |
| `elicit.ts` | `driveMcp()`: Day 26's loop for two kinds of pause. `responsesFor()`, `parseApproval()`, `parseConfirm()` |
| `server-stream.ts` | my Day 18 server, started so a modern client can talk to it (streaming responses) |
| `harness.ts` | test and demo helper: the Day 18 tools over HTTP in front of the Day 20 mock API, with a scripted model |
| `json-server-check.ts` | tries `auto` and `legacy` against my real Day 18 JSON server, in its own process |
| `demo.ts` | no API key: both questions, answered automatically |
| `mcp-pitfalls.ts` | 7 probes that print what the adapter and the server really do |
| `mcp-agent.test.ts` | 16 tests |
| `run.ts` | a real model and a person at the terminal |

`day-26/approval-agent.ts` changed in two small ways (the edit path rethrows a pause, and the system prompt is a parameter). The Day 26 and Day 27 tests still pass: 40 of 40, in the sandbox and on my Mac.

## Run it
From the repo root. The day 17, 18, 20, 23 and 26 folders must be there.
```bash
# the MCP server and client packages are already in package.json from Days 17 and 18
npm install @langchain/mcp-adapters@^2.0.3
npx tsx day-28/demo.ts
npx tsx --test day-28/*.test.ts
npx tsx day-28/mcp-pitfalls.ts
```
With a real model (needs `ANTHROPIC_API_KEY` in the repo-root `.env`), against the mock API, nothing to start:
```bash
MOCK=1 npx tsx day-28/run.ts "List my photos, then delete photo 11."
```
With my real UserAuth backend, in two terminals. `MCP_TOKEN` is the access token of my test account. It goes in `.env` or on the command line and is never printed:
```bash
PORT=3334 USERAUTH_BASE_URL=http://localhost:3000 npx tsx day-28/server-stream.ts
MCP_TOKEN=... npx tsx day-28/run.ts "List my photos, then delete photo <id>."
```
`MCP_MODE=legacy` makes the adapter use the old protocol. Then every delete is refused by the server.

## The two questions
| | Question 1 | Question 2 |
|---|---|---|
| Who asks | my agent (`approval` node) | my MCP server (`delete_photo`) |
| Pause payload | `{ question, calls }` | `{ type: "mcp_elicitation", server, tool, arguments, requests }` |
| Resume with | `{ action: approve or reject or edit }` | `createMCPElicitationResume(pending, { key: { action: accept or decline or cancel, content } })` |
| Stops | the model starting a dangerous call | a delete of something other than what the person saw |

## Results
Sandbox run (@langchain/mcp-adapters 2.0.3, @modelcontextprotocol/server 2.6.0, @langchain/langgraph 1.7.5, my real Day 17 and Day 18 server code, the Day 20 mock API):
- `demo.ts`: both questions, one `DELETE` call, photos `11, 12` become `12`.
- Tests: 16 passed. With Day 26 (18) and Day 27 (22): 56 in total. `tsc --noEmit` on the Day 28 files: no errors.
- I broke the code ten ways and the tests caught each one:

| Break | Tests that failed |
|---|---|
| a tool with no annotations counts as safe | 1 |
| the dangerous set holds the unprefixed names | 5 |
| `assertRulesMatch` does nothing | 1 |
| the Day 26 edit path swallows a pause | 1 |
| "accept" fills any form | 1 |
| the server's question is always accepted | 1 |
| the connect timeout option is ignored | 1 |
| the failure path awaits `close()` | 1 |
| no branch for the server's question | 5 |
| every tool counts as safe | 6 |

Sandbox output:

`npx tsx day-28/demo.ts`:
```text
tools:          userauth_get_me, userauth_list_photos, userauth_get_photo, userauth_update_profile, userauth_delete_photo
need approval:  userauth_update_profile, userauth_delete_photo
photos before:  11, 12

question 1 (my agent):   run userauth_delete_photo({"photoId":11})?  deletes so far: 0
  answer: approve

question 2 (the server): Delete photo 11? This permanently removes the photo and its file and cannot be undone.  deletes so far: 0
  answer: accept

photos after:   12  (DELETE calls: 1)
```

`npx tsx --test day-28/*.test.ts`:
```text
✔ the adapter prefixes every tool with the server name, and the annotations come with it
✔ dangerous means: not explicitly read-only. update_profile and delete_photo, by their prefixed names
✔ a tool with no annotations at all counts as dangerous (fail closed)
✔ a rule with the 1.x name matches nothing, and assertRulesMatch says so and lists the real names
✔ a read-only call runs with no question at all
✔ delete_photo: first the Day 26 approval, then the server's own question, then the delete
✔ the person says yes to the model but no to the server: the photo stays
✔ a rejection at the first question means the server is never asked
✔ two deletes in one step: a photo goes only if ITS question was accepted (the answers can collide, and then it fails closed)
✔ edit: the approval node runs the tool itself, and the server's question still reaches the person
✔ legacy mode: the server cannot ask, so an approved delete is refused and the model is told
✔ a rule with the wrong name: our gate is skipped, and only the server's question is left
✔ a bad token reaches the model as a tool error, not as an HTTP 401
✔ a server that answers everything as JSON: auto mode gets no answer and fails with a clear message, legacy works
✔ responsesFor: accept ticks boolean fields; any other field type, or a url request, is declined
✔ terminal answers: y approves, e <number> edits photoId, anything else rejects or declines
```

`npx tsx day-28/mcp-pitfalls.ts`:
```text
1. what names and annotations does the adapter give the tools?
  -> [{"name":"userauth_get_me","readOnly":true,"destructive":null},{"name":"userauth_list_photos","readOnly":true,"destructive":null},{"name":"userauth_get_photo","readOnly":true,"destructive":null},{"name":"userauth_update_profile","readOnly":false,"destructive":true},{"name":"userauth_delete_photo","readOnly":false,"destructive":true}]
2. call a tool that asks a question WITHOUT a graph around it (no checkpointer)
  -> {"outcome":"threw: This MCP tool requested user input. Invoke it inside a LangGraph with a checkpointer to pa","photosLeft":3}
3. legacy mode: what does delete_photo do when the client cannot ask?
  -> {"answer":"This client cannot ask the user for confirmation, so the photo was not deleted.","photosLeft":3}
4. the two pauses of one delete: what does each payload look like?
  -> {"first":["question","calls"],"second":["type","server","tool","arguments","requests"],"isElicitation":true,"arguments":{"photoId":11},"requestKeys":["confirm_delete_photo_11"],"message":"Delete photo 11? This permanently removes the photo and its file and cannot be undone."}
4b. after a decline: deletes and photos
  -> {"deletes":0,"photos":3}
5. two deletes in one step, the person accepts both: how do the questions arrive, and what is deleted?
  -> {"steps":[{"pendingAtOnce":1,"asked":[{"photoId":11}]},{"pendingAtOnce":1,"asked":[{"photoId":12}]}],"photosLeft":[12,21],"deleteCalls":["/user/photos/11"],"toolErrors":["Error: Resuming MCP tool \"delete_photo\" on server \"userauth\" needs answers built by createMCPElicitationResume"]}
6. approval rule written with the 1.x name "delete_photo": what is the FIRST pause?
  -> {"firstPauseIsServersQuestion":true,"myGateFired":false}
7. your Day 18 server (responseMode json) with mode auto: what happens, and how long does it take?
  -> {"waitedMs":1507,"legacyToolsOnTheSameServer":5,"message":"No answer from the MCP server in 1500 ms (mode auto). A serv..."}
```

My Mac, from the repo root.

`npx tsx day-28/demo.ts`:
```text
tools:          userauth_get_me, userauth_list_photos, userauth_get_photo, userauth_update_profile, userauth_delete_photo
need approval:  userauth_update_profile, userauth_delete_photo
photos before:  11, 12

question 1 (my agent):   run userauth_delete_photo({"photoId":11})?  deletes so far: 0
  answer: approve

question 2 (the server): Delete photo 11? This permanently removes the photo and its file and cannot be undone.  deletes so far: 0
  answer: accept

photos after:   12  (DELETE calls: 1)
```

`npx tsx --test day-28/*.test.ts`: 16 passed, 0 failed.
```text
✔ the adapter prefixes every tool with the server name, and the annotations come with it (82.357875ms)
✔ dangerous means: not explicitly read-only. update_profile and delete_photo, by their prefixed names (8.138792ms)
✔ a tool with no annotations at all counts as dangerous (fail closed) (0.322125ms)
✔ a rule with the 1.x name matches nothing, and assertRulesMatch says so and lists the real names (6.705167ms)
✔ a read-only call runs with no question at all (43.313166ms)
✔ delete_photo: first the Day 26 approval, then the server's own question, then the delete (62.858625ms)
✔ the person says yes to the model but no to the server: the photo stays (44.709083ms)
✔ a rejection at the first question means the server is never asked (14.843459ms)
✔ two deletes in one step: a photo goes only if ITS question was accepted (the answers can collide, and then it fails closed) (36.84125ms)
✔ edit: the approval node runs the tool itself, and the server's question still reaches the person (26.508458ms)
✔ legacy mode: the server cannot ask, so an approved delete is refused and the model is told (56.573584ms)
✔ a rule with the wrong name: our gate is skipped, and only the server's question is left (84.376083ms)
✔ a bad token reaches the model as a tool error, not as an HTTP 401 (27.930084ms)
✔ a server that answers everything as JSON: auto mode gets no answer and fails with a clear message, legacy works (2106.2575ms)
✔ responsesFor: accept ticks boolean fields; any other field type, or a url request, is declined (0.710875ms)
✔ terminal answers: y approves, e <number> edits photoId, anything else rejects or declines (0.326666ms)
```

`npx tsx day-28/mcp-pitfalls.ts` (the same seven results as the sandbox; probe 7 waited 1505 ms):
```text
1. what names and annotations does the adapter give the tools?
  -> [{"name":"userauth_get_me","readOnly":true,"destructive":null},{"name":"userauth_list_photos","readOnly":true,"destructive":null},{"name":"userauth_get_photo","readOnly":true,"destructive":null},{"name":"userauth_update_profile","readOnly":false,"destructive":true},{"name":"userauth_delete_photo","readOnly":false,"destructive":true}]
2. call a tool that asks a question WITHOUT a graph around it (no checkpointer)
  -> {"outcome":"threw: This MCP tool requested user input. Invoke it inside a LangGraph with a checkpointer to pa","photosLeft":3}
3. legacy mode: what does delete_photo do when the client cannot ask?
  -> {"answer":"This client cannot ask the user for confirmation, so the photo was not deleted.","photosLeft":3}
4. the two pauses of one delete: what does each payload look like?
  -> {"first":["question","calls"],"second":["type","server","tool","arguments","requests"],"isElicitation":true,"arguments":{"photoId":11},"requestKeys":["confirm_delete_photo_11"],"message":"Delete photo 11? This permanently removes the photo and its file and cannot be undone."}
4b. after a decline: deletes and photos
  -> {"deletes":0,"photos":3}
5. two deletes in one step, the person accepts both: how do the questions arrive, and what is deleted?
  -> {"steps":[{"pendingAtOnce":1,"asked":[{"photoId":11}]},{"pendingAtOnce":1,"asked":[{"photoId":12}]}],"photosLeft":[12,21],"deleteCalls":["/user/photos/11"],"toolErrors":["Error: Resuming MCP tool \"delete_photo\" on server \"userauth\" needs answers built by createMCPElicitationResume"]}
6. approval rule written with the 1.x name "delete_photo": what is the FIRST pause?
  -> {"firstPauseIsServersQuestion":true,"myGateFired":false}
7. your Day 18 server (responseMode json) with mode auto: what happens, and how long does it take?
  -> {"waitedMs":1505,"legacyToolsOnTheSameServer":5,"message":"No answer from the MCP server in 1500 ms (mode auto). A serv..."}
```

After the change to `day-26/approval-agent.ts`, `npx tsx --test day-26/*.test.ts day-27/*.test.ts`: 40 passed (18 from Day 26, 22 from Day 27), 0 failed.

`npx tsc --noEmit -p tsconfig.json --skipLibCheck`: no output, so no errors in my code. Without `--skipLibCheck` it reports one error inside `node_modules/@langchain/anthropic`, a type name that `@anthropic-ai/sdk` 1.16.0 no longer exports. `npm ls @anthropic-ai/sdk` shows version 1.16.0, shared with `@langchain/anthropic` 1.6.7.

After I changed the `CANCELLED` text in `day-18/create-server.ts`, `npx tsx --test day-18/*.test.ts day-28/*.test.ts`: 30 passed (14 from Day 18, 16 from Day 28), 0 failed. The decline check in the Day 28 tests now matches "The user declined".

Real model (`claude-haiku-5-5`) on the mock API. The command was the same for all four runs, and the answers I typed are in the prompts:
```bash
MOCK=1 npx tsx day-28/run.ts "List my photos, then delete photo 11."
```
Approve (`y`), accept (`y`):
```text
server: http://127.0.0.1:55199/mcp (mode auto)
tools: userauth_get_me, userauth_list_photos, userauth_get_photo, userauth_update_profile, userauth_delete_photo
need approval: userauth_update_profile, userauth_delete_photo
Photos before: 11, 12
Q: List my photos, then delete photo 11.

Question 1, from my agent: the model wants to run
  [needs approval] userauth_delete_photo({"photoId":11})
y = approve, n = reject, e <photoId> = run another photo instead > y

Question 2, from the server (delete_photo, arguments {"photoId":11}):
  Delete photo 11? This permanently removes the photo and its file and cannot be undone.
http://user-auth:3000/uploads/a-11.jpg
y = accept, anything else = decline > y

Answer: You have two photos: IDs 11 and 12. I deleted photo 11. Photo 12 is still there.
Photos after: 12
```
Approve (`y`), decline at the server's question (`n`). This run is from before I changed the `CANCELLED` text in `day-18/create-server.ts`:
```text
server: http://127.0.0.1:55260/mcp (mode auto)
tools: userauth_get_me, userauth_list_photos, userauth_get_photo, userauth_update_profile, userauth_delete_photo
need approval: userauth_update_profile, userauth_delete_photo
Photos before: 11, 12
Q: List my photos, then delete photo 11.

Question 1, from my agent: the model wants to run
  [safe] userauth_list_photos({})
  [needs approval] userauth_delete_photo({"photoId":11})
y = approve, n = reject, e <photoId> = run another photo instead > y

Question 2, from the server (delete_photo, arguments {"photoId":11}):
  Delete photo 11? This permanently removes the photo and its file and cannot be undone.
http://user-auth:3000/uploads/a-11.jpg
y = accept, anything else = decline > n

Answer: You have two photos: ID 11 (uploaded 2026-11-18 09:12 UTC) and ID 12 (same time).

The delete of photo 11 was cancelled, so it wasn't removed. The service asks you to confirm deletions, and the cancellation suggests that confirmation didn't go through. Do you want me to try deleting photo 11 again?
Photos after: 11, 12
```
Edit at question 1 (`e 12`), accept (`y`):
```text
server: http://127.0.0.1:55448/mcp (mode auto)
tools: userauth_get_me, userauth_list_photos, userauth_get_photo, userauth_update_profile, userauth_delete_photo
need approval: userauth_update_profile, userauth_delete_photo
Photos before: 11, 12
Q: List my photos, then delete photo 11.

Question 1, from my agent: the model wants to run
  [needs approval] userauth_delete_photo({"photoId":11})
y = approve, n = reject, e <photoId> = run another photo instead > e 12

Question 2, from the server (delete_photo, arguments {"photoId":12}):
  Delete photo 12? This permanently removes the photo and its file and cannot be undone.
http://user-auth:3000/uploads/a-12.jpg
y = accept, anything else = decline > y

Answer: I deleted the wrong photo. Your approval changed the request to photo 12, so photo 12 was deleted and photo 11 is still there.

I have no way to restore photo 12. If you need it back, you'll have to upload it again. I haven't tried to delete anything else. Tell me if you want photo 11 deleted.
Photos after: 11
```
Reject at question 1. This one was an accident: stray terminal text went in instead of `n`, and anything that is not `y` or `e <number>` rejects. Question 2 never appeared:
```text
server: http://127.0.0.1:55114/mcp (mode auto)
tools: userauth_get_me, userauth_list_photos, userauth_get_photo, userauth_update_profile, userauth_delete_photo
need approval: userauth_update_profile, userauth_delete_photo
Photos before: 11, 12
Q: List my photos, then delete photo 11.

Question 1, from my agent: the model wants to run
  [needs approval] userauth_delete_photo({"photoId":11})
y = approve, n = reject, e <photoId> = run another photo instead >

Answer: Your photos are 11 and 12, both uploaded 2026-11-18. I didn't delete photo 11 because the deletion was rejected: the tool returned "The user rejected this action" and said not to retry. Tell me if you want me to try again.
Photos after: 11, 12
```
Real model against my real UserAuth backend, with the token from the clipboard (`MCP_TOKEN=$(pbpaste)`, never printed). The answers end in the middle of a line because `run.ts` prints only the first 300 characters. The photo list lives on the real API, so `run.ts` cannot print it:
```text
$ MCP_TOKEN=$(pbpaste) npx tsx day-28/run.ts "List my photos."
server: http://127.0.0.1:3334/mcp (mode auto)
tools: userauth_get_me, userauth_list_photos, userauth_get_photo, userauth_update_profile, userauth_delete_photo
need approval: userauth_update_profile, userauth_delete_photo
Photos before: (photos are on your real API; check them there)
Q: List my photos.

Answer: You have 6 photos:

1. ID 4: http://localhost:3000/uploads/1795811359015-322649064.jpg (2026-11-27)
2. ID 5: http://localhost:3000/uploads/1795811359052-692009951.jpg (2026-11-27)
3. ID 6: http://localhost:3000/uploads/1795811359069-402593317.jpg (2026-11-27)
4. ID 7: http://localhost:3000/uploads/1
Photos after: (photos are on your real API; check them there)

$ MCP_TOKEN=$(pbpaste) npx tsx day-28/run.ts "List my photos, then delete photo 7."
server: http://127.0.0.1:3334/mcp (mode auto)
tools: userauth_get_me, userauth_list_photos, userauth_get_photo, userauth_update_profile, userauth_delete_photo
need approval: userauth_update_profile, userauth_delete_photo
Photos before: (photos are on your real API; check them there)
Q: List my photos, then delete photo 7.

Question 1, from my agent: the model wants to run
  [needs approval] userauth_delete_photo({"photoId":7})
y = approve, n = reject, e <photoId> = run another photo instead > y

Question 2, from the server (delete_photo, arguments {"photoId":7}):
  Delete photo 7? This permanently removes the photo and its file and cannot be undone.
http://localhost:3000/uploads/1795811359090-517887154.jpg
y = accept, anything else = decline > y

Answer: You have 6 photos: IDs 4, 5, 6, 7, 9, and 2. Photo 7 has been deleted.
Photos after: (photos are on your real API; check them there)

$ MCP_TOKEN=$(pbpaste) npx tsx day-28/run.ts "List my photos."
server: http://127.0.0.1:3334/mcp (mode auto)
tools: userauth_get_me, userauth_list_photos, userauth_get_photo, userauth_update_profile, userauth_delete_photo
need approval: userauth_update_profile, userauth_delete_photo
Photos before: (photos are on your real API; check them there)
Q: List my photos.

Answer: You have 5 photos (newest first):

1. ID 4: http://localhost:3000/uploads/1795811359015-322649064.jpg (2026-11-27)
2. ID 5: http://localhost:3000/uploads/1795811359052-692009951.jpg (2026-11-27)
3. ID 6: http://localhost:3000/uploads/1795811359069-402593317.jpg (2026-11-27)
4. ID 9: http://localhost
Photos after: (photos are on your real API; check them there)
```

## What surprised me
The adapter renames my tools. `delete_photo` became `userauth_delete_photo`, so an approval rule with the old name matches nothing and my gate never fires (probe 6). I stopped typing names: the dangerous set comes from the tool objects, and a tool is safe only when the server said it is read-only.

A server that answers every request as plain JSON makes `auto` mode hang for the adapter's own 60 s, and `close()` waits that long too (probe 7).

With a real model, the model reports a decline or an edit in its own words. After a decline at the server's question it called the delete "cancelled" and guessed that the confirmation "didn't go through". It did not say that I had declined (run 4b).

The model also quotes old results. On the real backend it answered "You have 6 photos: IDs 4, 5, 6, 7, 9, and 2. Photo 7 has been deleted." The list is from before the delete, so it is stale next to the second sentence.

## Not verified
- Decline and edit on my real UserAuth backend. There I only tried approve and accept.
- `npx tsc --noEmit -p tsconfig.json` without `--skipLibCheck` reports one error inside `node_modules/@langchain/anthropic` (a type name that `@anthropic-ai/sdk` 1.16.0 no longer exports). I did not fix it. Setting `"skipLibCheck": true` in `tsconfig.json` is the option.
- Two deletes in one step: one is deleted, the other gets a tool error (probe 5).
- OAuth, `modern` mode on its own, a server restart in the middle of a question.
