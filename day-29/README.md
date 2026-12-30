# Day 29: a supervisor with two specialists

I built a supervisor agent that calls two specialists as tools: my Day 26 notes agent and my Day 28 photos agent (my MCP server). Each specialist keeps its own approval gate. A delete in a specialist reaches me as a question at the top, and the answer goes back down.

## What I read before coding
- My own Day 26 notes agent and Day 28 photos agent, the two specialists, and the Day 26 approval agent that the supervisor reuses

## Files
| File | What it is |
|---|---|
| `subagent-tool.ts` | `makeSubagentTool()`: a compiled agent as one tool. `Exclusive`: one specialist per step |
| `team.ts` | `buildTeam()`: supervisor, notes specialist, photos specialist |
| `drive-team.ts` | `driveTeam()`: answers every pending question, keyed by its id, and lists what it asked |
| `harness.ts` | test and demo helper: scripted models, `spyModel`, the Day 28 world |
| `demo.ts` | no API key: "delete note n1 and photo 11" through the whole team |
| `team-pitfalls.ts` | 7 probes that print what really happens |
| `team.test.ts` | 20 tests |
| `run.ts` | a real model and a person at the terminal |

No earlier day changed.

## Run it
From the repo root. The day 17, 18, 20, 23, 26 and 28 folders must be there. No new package.
```bash
npx tsx day-29/demo.ts
npx tsx --test day-29/*.test.ts
npx tsx day-29/team-pitfalls.ts
```
With a real model (needs `ANTHROPIC_API_KEY` in the repo-root `.env`), against the mock API, nothing to start:
```bash
MOCK=1 npx tsx day-29/run.ts "List my notes and my photos. Then delete note n1 and photo 11."
```
With my real UserAuth backend, in two terminals. `MCP_TOKEN` is the access token of my test account. It goes in `.env` or on the command line and is never printed:
```bash
PORT=3334 USERAUTH_BASE_URL=http://localhost:3000 npx tsx day-28/server-stream.ts
MCP_TOKEN=... npx tsx day-29/run.ts "List my photos, then delete photo <id>."
```

## How the pieces fit
```text
user -> supervisor (Day 26 agent, no dangerous tools of its own)
          |-- ask_notes({request}) --> notes agent:  list_notes, delete_note [gated by my approval node]
          |-- ask_photos({request}) -> photos agent: userauth_* tools     [gated by my approval node, then the server's question]
          <-- only the specialist's LAST message comes back
```
- The person is asked by the specialist that owns the dangerous tool. One photo delete is two questions (approval, then the server's). If the supervisor gated `ask_photos` too it would be three.
- The questions come up through the supervisor as normal `__interrupt__` values. `driveTeam()` answers each with a value keyed by its id.
- The specialist gets only `request`. It does not see the supervisor's history, and the supervisor does not see the specialist's tool calls.
- One specialist per supervisor step. If the model asks for two, the second gets an error and is asked for again in the next step.

## Results
Sandbox run (@langchain/langgraph 1.7.5 and the other versions from my package-lock, my real Day 17 and Day 18 server code, the Day 20 mock API, scripted models):
- `demo.ts`: three questions in order (notes approval, photo approval, the server's), note n1 and photo 11 deleted, nothing deleted before the answers.
- Tests: 20 passed. Day 28 still passes: 16 of 16. `tsc --noEmit` on the Day 29 files: no errors.
- I broke the code twelve ways and the tests caught each one:

| Break | Tests that failed |
|---|---|
| the wrapper catches errors around `invoke()` | 13 |
| the caller resumes with one unkeyed value | 2 |
| the photos specialist has no gate | 4 |
| the wrapper returns the first message instead of the last | 3 |
| the notes specialist has no gate | 5 |
| the supervisor gates `ask_notes` and `ask_photos` too | 8 |
| the wrapper passes extra history to the specialist | 2 |
| the server's question is always accepted without asking | 2 |
| `Exclusive` never refuses | 2 |
| `Exclusive` never frees its place | 5 |
| the team is built without `Exclusive` | 2 |
| a guarded tool with no ids runs anyway | 1 |

One change I tried did not matter for any test: `driveTeam()` answering only the first of several pending questions. I never saw LangGraph show more than one pending question at a time, so that code path has no test.

Sandbox output:

`npx tsx day-29/demo.ts`:
```text
notes before: n1, n2, n3
question 1 (approval): delete_note({"id":"n1"})  [notes now: n1, n2, n3; photo deletes so far: 0] -> approve
question 2 (approval): userauth_delete_photo({"photoId":11})  [notes now: n2, n3; photo deletes so far: 0] -> approve
question 3 (server): Delete photo 11? This permanently removes the photo and its file and cannot be undone.  [photo deletes so far: 0] -> accept

what the supervisor saw from its specialists:
  ask_notes: Deleted n1.
  ask_photos: Error: Not run: another specialist is working in this step. Call ask_photos again in your next step, after it has answered.
 Please fix your mistakes.
  ask_photos: Deleted photo 11.
answer: Note n1 and photo 11 are deleted.
notes after: n2, n3 | photo deletes: ["/user/photos/11"]
```

`npx tsx --test day-29/*.test.ts`:
```text
✔ two read-only specialists: no questions, the supervisor sees two short answers (the second is asked for in its own step)
✔ the specialist gets only the request, and the supervisor never sees the specialist's own tool calls
✔ a specialist keeps no memory between two requests
✔ notes: the question reaches the top, nothing is deleted before the answer, approve deletes
✔ notes: reject keeps the note, and the supervisor is told it was rejected
✔ photos: two questions in order (approval, then the server's), one delete after the second
✔ photos: approve at the first question, decline at the server's: nothing is deleted
✔ photos: reject at the first question means the server is never asked
✔ both specialists asked to delete in one step: the second is told to wait and runs in the next step, every question asked once
✔ both specialists, person rejects the notes question and approves the photo: only the photo goes
✔ a resume does not call any model again: the pause came from a tool, so only the tool code reruns
✔ anything but an approve is a rejection, two levels down too (fail closed)
✔ a specialist that throws becomes an error tool message, and the supervisor carries on
✔ TRAP 1, pinned: Day 26's unkeyed resume approves a question nobody was shown
✔ TRAP 1, fixed: driveTeam asks about both deletions, and an answer for one cannot approve the other
✔ TRAP 2, pinned: a try/catch around the specialist swallows the pause and reports success
✔ resuming a thread that never paused does nothing
✔ a specialist that fails frees the place: the next step can use the other specialist
✔ TRAP 3, pinned: two specialists in one step WITHOUT Exclusive: the deletes are right, but finished specialists run again and their answers are replaced
✔ fail closed: a guarded specialist tool called with no thread or tool call id refuses to run
ℹ tests 20
ℹ pass 20
ℹ fail 0
```

`npx tsx day-29/team-pitfalls.ts`:
```text
PROBE 1: a try/catch around the specialist's invoke()
  person asked: NO | supervisor's tool message -> success: Error: [ { "id": "e47d2c0785d84f7868edde8dcf12680b", "value" | notes left: n1,n2,n3
PROBE 2: two specialists pause in one step, the caller resumes with Day 26's single unkeyed value
  questions the person saw: 1 | notes left: n3 (started n1,n2,n3)
PROBE 3: the specialist compiled with checkpointer: false
  first run paused: yes | after one approve: paused again: yes, specialist model calls: 2, notes left: n1,n2,n3
PROBE 4: the specialist with its own MemorySaver, and the same request twice
  messages the specialist's model was given, per call: 2, 4, 2, 4 (2,4,2,4 = it starts fresh each time)
PROBE 5: streaming updates, without and with subgraphs: true
  without: agent  ->  __interrupt__
  with:    [top] agent  ->  [tools] agent  ->  [tools] __interrupt__  ->  [top] __interrupt__
PROBE 6: the supervisor ALSO gates the two ask_* tools (double gate)
  specialists gate (shipped): 2 questions -> approval, server | deletes: 1
  supervisor gates too: 3 questions -> approval, approval, server | deletes: 1
PROBE 7: two photo specialists in one step, no Exclusive. Person accepts both server questions
  no Exclusive: questions 6, deletes 11,12, model calls 11/12: 3/3, supervisor was told: ask_a[success] "AGAIN-1"; ask_b[success] "AGAIN-1"
  with Exclusive: questions 4, deletes 11,12, model calls 11/12: 2/2, supervisor was told: ask_a[success] "Deleted 11"; ask_b[error] "Error: Not run: another spec"; ask_b[success] "Deleted 12"
```

My Mac, from the repo root.

`npx tsx --test day-28/*.test.ts day-29/*.test.ts`: 36 passed (16 from Day 28, 20 from Day 29), 0 failed.
```text
✔ the adapter prefixes every tool with the server name, and the annotations come with it (112.582041ms)
✔ dangerous means: not explicitly read-only. update_profile and delete_photo, by their prefixed names (16.068041ms)
✔ a tool with no annotations at all counts as dangerous (fail closed) (0.37425ms)
✔ a rule with the 1.x name matches nothing, and assertRulesMatch says so and lists the real names (9.324958ms)
✔ a read-only call runs with no question at all (70.2515ms)
✔ delete_photo: first the Day 26 approval, then the server's own question, then the delete (59.233084ms)
✔ the person says yes to the model but no to the server: the photo stays (74.775166ms)
✔ a rejection at the first question means the server is never asked (22.832708ms)
✔ two deletes in one step: a photo goes only if ITS question was accepted (the answers can collide, and then it fails closed) (48.369375ms)
✔ edit: the approval node runs the tool itself, and the server's question still reaches the person (20.615583ms)
✔ legacy mode: the server cannot ask, so an approved delete is refused and the model is told (30.371ms)
✔ a rule with the wrong name: our gate is skipped, and only the server's question is left (16.06775ms)
✔ a bad token reaches the model as a tool error, not as an HTTP 401 (17.15675ms)
✔ a server that answers everything as JSON: auto mode gets no answer and fails with a clear message, legacy works (3018.763417ms)
✔ responsesFor: accept ticks boolean fields; any other field type, or a url request, is declined (2.451416ms)
✔ terminal answers: y approves, e <number> edits photoId, anything else rejects or declines (0.934708ms)
✔ two read-only specialists: no questions, the supervisor sees two short answers (the second is asked for in its own step) (177.126958ms)
✔ the specialist gets only the request, and the supervisor never sees the specialist's own tool calls (29.175291ms)
✔ a specialist keeps no memory between two requests (26.6965ms)
✔ notes: the question reaches the top, nothing is deleted before the answer, approve deletes (35.873583ms)
✔ notes: reject keeps the note, and the supervisor is told it was rejected (38.890542ms)
✔ photos: two questions in order (approval, then the server's), one delete after the second (75.660583ms)
✔ photos: approve at the first question, decline at the server's: nothing is deleted (34.016083ms)
✔ photos: reject at the first question means the server is never asked (13.236959ms)
✔ both specialists asked to delete in one step: the second is told to wait and runs in the next step, every question asked once (45.275125ms)
✔ both specialists, person rejects the notes question and approves the photo: only the photo goes (35.269959ms)
✔ a resume does not call any model again: the pause came from a tool, so only the tool code reruns (26.757125ms)
✔ anything but an approve is a rejection, two levels down too (fail closed) (44.263125ms)
✔ a specialist that throws becomes an error tool message, and the supervisor carries on (14.191667ms)
✔ TRAP 1, pinned: Day 26's unkeyed resume approves a question nobody was shown (28.486875ms)
✔ TRAP 1, fixed: driveTeam asks about both deletions, and an answer for one cannot approve the other (31.697542ms)
✔ TRAP 2, pinned: a try/catch around the specialist swallows the pause and reports success (4.073834ms)
✔ resuming a thread that never paused does nothing (6.157958ms)
✔ a specialist that fails frees the place: the next step can use the other specialist (43.430708ms)
✔ TRAP 3, pinned: two specialists in one step WITHOUT Exclusive: the deletes are right, but finished specialists run again and their answers are replaced (77.408625ms)
✔ fail closed: a guarded specialist tool called with no thread or tool call id refuses to run (0.800916ms)
```

`npx tsx day-29/team-pitfalls.ts`:
```text
PROBE 1: a try/catch around the specialist's invoke()
  person asked: NO | supervisor's tool message -> success: Error: [ { "id": "58b3432b437194747e53dc8731be4d9d", "value" | notes left: n1,n2,n3
PROBE 2: two specialists pause in one step, the caller resumes with Day 26's single unkeyed value
  questions the person saw: 1 | notes left: n3 (started n1,n2,n3)
PROBE 3: the specialist compiled with checkpointer: false
  first run paused: yes | after one approve: paused again: yes, specialist model calls: 2, notes left: n1,n2,n3
PROBE 4: the specialist with its own MemorySaver, and the same request twice
  messages the specialist's model was given, per call: 2, 4, 2, 4 (2,4,2,4 = it starts fresh each time)
PROBE 5: streaming updates, without and with subgraphs: true
  without: agent  ->  __interrupt__
  with:    [top] agent  ->  [tools] agent  ->  [tools] __interrupt__  ->  [top] __interrupt__
PROBE 6: the supervisor ALSO gates the two ask_* tools (double gate)
  specialists gate (shipped): 2 questions -> approval, server | deletes: 1
  supervisor gates too: 3 questions -> approval, approval, server | deletes: 1
PROBE 7: two photo specialists in one step, no Exclusive. Person accepts both server questions
  no Exclusive: questions 6, deletes 11,12, model calls 11/12: 3/3, supervisor was told: ask_a[success] "AGAIN-1"; ask_b[success]"AGAIN-1"
  with Exclusive: questions 4, deletes 11,12, model calls 11/12: 2/2, supervisor was told: ask_a[success] "Deleted 11"; ask_b[error] "Error: Not run: another spec"; ask_b[success] "Deleted 12"
```

The output I pasted for `demo.ts` does not match the current `demo.ts`. It shows one question, a refused `ask_photos` that is never asked again, and `photo deletes: []`, while the script asks for it again in step 2 and the sandbox run above shows three questions and one delete. The last line of that output, "Note n1 and photo 11 are deleted.", is the supervisor's scripted answer, so it says nothing about what was deleted. I did not paste it. The demo has to be run again on my Mac.

Real model (the default model of `run.ts`, `claude-haiku-5-5`) on the mock API, the same command both times. The answers I typed are in the prompts. `run.ts` prints only the first 200 characters of each specialist's message and 300 of the answer, so some lines end in the middle of a sentence.
```bash
MOCK=1 npx tsx day-29/run.ts "List my notes and my photos. Then delete note n1 and photo 11."
```
Run A: approve (`y`), approve (`y`), accept (`y`):
```text
Notes before: n1, n2, n3
Photos before: 11, 12
Q: List my notes and my photos. Then delete note n1 and photo 11.

Question, from a specialist: it wants to run
  [needs approval] delete_note({"id":"n1"})
y = approve, n = reject, e <photoId> = run another photo instead > y

Question, from a specialist: it wants to run
  [needs approval] userauth_delete_photo({"photoId":11})
y = approve, n = reject, e <photoId> = run another photo instead > y

Question, from the server (delete_photo, arguments {"photoId":11}):
  Delete photo 11? This permanently removes the photo and its file and cannot be undone.
http://user-auth:3000/uploads/a-11.jpg
y = accept, anything else = decline > y

What the specialists told the supervisor:
  ask_notes: Before deletion, your notes were: n1: Buy milk; n2: Call the bank; n3: Read the interrupts page. Note n1 ("Buy milk") was deleted.
  ask_photos: Before deletion you had two photos:

1. ID 11: http://user-auth:3000/uploads/a-11.jpg (created 2026-11-18T09:12:44.000Z)
2. ID 12: http://user-auth:3000/uploads/a-12.jpg (created 2026-11-18T09:12:44.0

Answer: **Notes** (before deletion):
- n1: Buy milk
- n2: Call the bank
- n3: Read the interrupts page

Note n1 ("Buy milk") has been deleted.

**Photos** (before deletion):
- ID 11: http://user-auth:3000/uploads/a-11.jpg (created 2026-11-18 09:12:44 UTC)
- ID 12: http://user-auth:3000/uploads/a-12.jpg (cre
Questions asked: approval, approval, server
Notes after: n2, n3
Photos after: 12
```
Run B: reject the note (`n`), approve the photo (`y`), accept (`y`):
```text
Notes before: n1, n2, n3
Photos before: 11, 12
Q: List my notes and my photos. Then delete note n1 and photo 11.

Question, from a specialist: it wants to run
  [needs approval] delete_note({"id":"n1"})
y = approve, n = reject, e <photoId> = run another photo instead > n

Question, from a specialist: it wants to run
  [needs approval] userauth_delete_photo({"photoId":11})
y = approve, n = reject, e <photoId> = run another photo instead > y

Question, from the server (delete_photo, arguments {"photoId":11}):
  Delete photo 11? This permanently removes the photo and its file and cannot be undone.
http://user-auth:3000/uploads/a-11.jpg
y = accept, anything else = decline > y

What the specialists told the supervisor:
  ask_notes: You have 3 notes:

- n1: Buy milk
- n2: Call the bank
- n3: Read the interrupts page
  ask_photos: You have 2 photos, but neither has a name or description stored, so here are their IDs and URLs:
- ID 11: http://user-auth:3000/uploads/a-11.jpg
- ID 12: http://user-auth:3000/uploads/a-12.jpg
  ask_notes: I couldn't delete note n1 (Buy milk). The deletion was rejected, so the note is still there, and I won't retry.
  ask_photos: Error: Not run: another specialist is working in this step. Call ask_photos again in your next step, after it has answered.
 Please fix your mistakes.
  ask_photos: Photo 11 (http://user-auth:3000/uploads/a-11.jpg) has been deleted.

Answer: Here's what I found and what happened:

**Notes (3):**
- n1: Buy milk
- n2: Call the bank
- n3: Read the interrupts page

**Photos (2):**
- ID 11: http://user-auth:3000/uploads/a-11.jpg
- ID 12: http://user-auth:3000/uploads/a-12.jpg

**Deletions:**
- **Note n1 (Buy milk):** Not deleted. The deletio
Questions asked: approval, approval, server
Notes after: n1, n2, n3
Photos after: 12
```

## What surprised me
Day 26's resume does not fit a team. A single unkeyed resume value goes to the next interrupt that asks, and with two specialists that can be one nobody showed me: I saw one question and two notes were gone (probe 2). Every answer is now keyed by the interrupt's id.

A `try/catch` around the specialist turns a pause into a normal-looking tool message, and the person is never asked (probe 1). Nothing is deleted, so it fails closed, but silently.

Two specialists in one step do not work without a guard. The finished one runs again and its answer is replaced, and the same server question is shown twice (probe 7). With a real model this is not rare: in run B it asked for both deletes in one step although the prompt said one per step, and the refusal plus a retry in the next step was what kept it correct.

## Not verified
- `demo.ts` on my Mac with the current script. The output I had does not match it (see "My Mac").
- My real UserAuth backend. The real-model runs used the Day 20 mock API.
- Only two real-model runs (approve all, and reject the note). No decline at the server's question, no `e` (edit), and the `e <photoId>` hint is shown on the notes question too.
- The Postgres checkpointer, a restart in the middle of a question.
- Handoffs, the router pattern, the prebuilt supervisor package, and specialists as subgraph nodes.
