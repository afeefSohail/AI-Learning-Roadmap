# Day 23 notes: Tool-calling agent

## Read before coding (about 45 min)
1. LangGraph v1 migration notes, the `createReactAgent` section:
   https://docs.langchain.com/oss/javascript/migrate/langgraph-v1
   Focus: `createReactAgent` is deprecated, the replacement is `createAgent` from the `langchain` package, and `prompt` became `systemPrompt`.
2. LangGraph Graph API (re-read the conditional edges part from Day 22):
   https://docs.langchain.com/oss/javascript/langgraph/graph-api
3. `ToolNode` in the prebuilt reference:
   https://reference.langchain.com/javascript/langchain-langgraph/prebuilt
4. Your own `day-07/agent.ts` (the loop you are rebuilding).
5. LangGraph quickstart [https://docs.langchain.com/oss/javascript/langgraph/quickstart]

Install: `npm i langchain @langchain/anthropic @langchain/core` (the graph packages you installed on Day 21 stay).

## Answer these before you run the code (your own words)
1. Draw the Day 7 loop and the graph in `agent-graph.ts` side by side. Which graph piece replaces each Day 7 piece: the `for` loop, the `stop_reason` check, running the tools, and `messages.push`?
   - **Answer:** The `for` loop becomes the cycle `agent -> tools -> agent`, and the graph runtime does the looping. The `stop_reason` check becomes `routeAfterAgent` on the conditional edge. It checks whether the last message has `tool_calls`. Running the tools and building the results becomes `ToolNode`. `messages.push` becomes the `messages` state with `MessagesValue`: the `agent` node returns `{ messages: [reply] }` and `ToolNode` returns the tool messages. `MAX_STEPS` becomes `recursionLimit`.
2. What does `bindTools` do? What would happen if you forgot it? (Look at what the tests can and cannot catch.)
   - **Answer:** `bindTools` attaches each tool's name, description and argument schema to every model request, so the model knows it can call them. Without it a real model never produces `tool_calls`, so it does the math itself or guesses the time, and `routeAfterAgent` sends the run straight to `END`. The fake model answers whatever is queued, so the tool-call tests still pass without it. I deleted `bindTools` and 11 of 12 tests still passed. Only the spy test fails.
3. `ToolNode` runs the tools. What does it do when the model asks for two tools in one turn? What does it do if a tool throws?
   - **Answer:** With two tool calls in one turn, `ToolNode` runs both and returns one tool message per call, matched by the call ID. The real run showed `ai[current_time,calculator] > tool > tool > ai`. If a tool throws, `ToolNode` catches the error by default and returns it as a tool message, so the model sees it and can recover. A bad argument did the same: the schema error came back as a tool message. My failing-tool test returns an error string and does not throw, so it does not test a throw.
4. Why does the last edge go `tools -> agent` as a fixed edge and not a conditional one?
   - **Answer:** After the tools run, the model must always see the results, so there is nothing to decide. The decision happens at `agent`, where the run either goes to `tools` or ends. A conditional edge after `tools` would have only one possible destination.
5. Day 7 had `MAX_STEPS`. What replaces it here, and what happens when it is reached?
   - **Answer:** `recursionLimit` in the invoke config replaces it. When it is reached, the graph throws `GraphRecursionError`. Day 7 returned a normal result with `status: "step_limit"`, so here the caller has to catch the error.
6. `createReactAgent` is deprecated. What replaced it, and what is the one option that was renamed?
   - **Answer:** `createAgent` from the `langchain` package replaced it. The option that was renamed is `prompt`, now `systemPrompt`.
7. After reading both versions: what did you gain and what did you lose by using the graph? Be specific, and say which Day 7 feature you did not have to write.
   - **Answer:** Gained: tool-result assembly with the tool call IDs (the Day 7 feature I did not have to write), running several tool calls in one turn, tool errors going back to the model, the step limit, and a diagram. Any chat model also works, not only Anthropic. Lost: the Day 7 per-step lines (`STEP n | stop_reason | tokens`), the token and cost totals, and the graceful `step_limit` result, which is now an exception. `routeAfterAgent` also sends any message without tool calls to `END`, so a reply cut off by `max_tokens` looks like a final answer, where Day 7 reported it as `stopped`. The loop is no longer one readable function, and part of the work happens inside the library.

## Run
npx tsx --test day-23/agent.test.ts
npx tsx day-23/run.ts        (needs ANTHROPIC_API_KEY, makes real API calls)

## After running (fill in)
- Tests: how many passed? 12 of 12. Six of them failed at first because the tests passed `op` to the calculator while the tool schema names the argument `operation`. After renaming it in the tests, all 12 pass.
- run.ts: paste the output for the 3 questions. Did the hand-built and prebuilt agents take the same path (ai[tool] > tool > ai)? Yes, on all three questions.
  ```
  Q: What is 1234 * 5678?
    hand-built human > ai[calculator] > tool > ai
               1234 × 5678 = 7,006,652
    prebuilt   human > ai[calculator] > tool > ai
               1234 × 5678 = 7,006,652

  Q: What time is it in London, and what is 12 divided by 5?
    hand-built human > ai[current_time,calculator] > tool > tool > ai
               It's 18:15 on Thursday, 3 December 2026 in London. 12 divided by 5 is 2.4.
    prebuilt   human > ai[current_time,calculator] > tool > tool > ai
               It's 18:15 on Thursday, 3 December 2026 in London. 12 divided by 5 is 2.4.

  Q: Say hello in Urdu.
    hand-built human > ai
               Assalam-o-Alaikum! (السلام علیکم)
    prebuilt   human > ai
               Assalamu Alaikum! (السلام علیکم)
  ```
- Question 2 asks for two tools in one turn. Did the model call both at once or one after the other? Both at once: one `ai` message with `current_time` and `calculator`, then two `tool` messages, then the final `ai`.
- The "Say hello in Urdu" question: did it use a tool? Why not? No. A greeting needs neither the calculator nor the time, so the model answered in one call (human > ai). The wording differed between the two agents ("Assalam-o-Alaikum" and "Assalamu Alaikum"), but the path was the same.
- Which was easier to read, and which was easier to change (add a third tool)? The prebuilt agent was easier to read (about 5 lines). The hand-built graph was easier to change, because the routing and the loop are visible. Adding a third tool is the same in both: write it in `tools.ts` and add it to `makeTools`. Neither graph needs an edit.
