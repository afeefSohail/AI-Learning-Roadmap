# Day 23: Tool-calling agent

**Week 5: LangGraph.js basics**

## What I read before coding
- LangGraph v1 migration notes: `createReactAgent` is deprecated, `createAgent` from `langchain` replaces it, and `prompt` became `systemPrompt`.
- LangGraph Graph API: conditional edges (from Day 22). The routing function reads the newest message and picks the next node.
- `ToolNode` in the prebuilt reference: it runs the tool calls in the last message and returns one tool message per call.
- My own Day 7 agent loop: the loop I rebuilt as a graph.

## What I built
- `tools.ts`: the Day 6 tools (calculator, current time) as LangChain tools: name, description, Zod schema, function.
- `agent-graph.ts`: the Day 7 loop as a graph, built by hand: `agent` node (model call), `tools` node (`ToolNode`), a conditional edge after `agent`, and a fixed edge back from `tools` to `agent`.
- `prebuilt-agent.ts`: the same agent with `createAgent`, in about 5 lines.
- `agent.test.ts`: 12 tests with a fake model, so no API key. Both agents are run through the same 4 scenarios.
- `run.ts`: runs both agents on a real model.

```bash
npx tsx --test day-23/agent.test.ts
npx tsx day-23/run.ts
```

## The loop as a graph
```
START -> agent --(model asked for tools?)--yes--> tools --> agent ...
                          \--no--> END
```
| Day 7 | Graph |
|---|---|
| `for` loop | the edge `tools -> agent` |
| `if (stop_reason === "tool_use")` | `routeAfterAgent` on the conditional edge |
| run the tools, push results | `ToolNode` |
| `messages.push(...)` | the `messages` reducer (`MessagesValue`) |
| `MAX_STEPS` | `recursionLimit` in the invoke config |

## Tests
Both agents go through the same scenarios and produce the same message sequence:
| Scenario | Messages |
|---|---|
| Tool call, then answer | human, ai, tool, ai |
| No tool needed | human, ai |
| Two tool calls in one turn | human, ai, tool, tool, ai |
| A tool returns an error | the error text goes back to the model, the run continues |

Also tested: the loop stops at the recursion limit with `GraphRecursionError`, the routing function alone, the tools alone, and that the hand-built agent passes both tools to `bindTools`.

**What the tests cannot show.** The fake model returns what I queue. It does not decide anything and it answers even when it was never told about the tools. I checked this by deleting `bindTools`: 11 of 12 tests still passed. Only the extra test that spies on `bindTools` fails. Whether a real model chooses the right tool is only visible in `run.ts`.

## createReactAgent is deprecated
`createReactAgent` (from `@langchain/langgraph/prebuilt`) is deprecated in LangGraph v1. The replacement is `createAgent` from the `langchain` package. The `prompt` option is now `systemPrompt`. A lot of older tutorials still use the old name.

## Gained and lost
| | Gained | Lost |
|---|---|---|
| Hand-built graph | State merge, step limit and tool running come from the framework | The whole loop is now spread over a schema, 2 nodes, 3 edges |
| Prebuilt | 5 lines | I cannot see or change the loop without learning the framework |
- **Gained (no code to write):** tool-result assembly with the call IDs, running several tool calls in one turn, tool errors going back to the model, the step limit (`recursionLimit`), and a diagram. The Day 7 feature I did not have to write is the tool-result handling.
- **Lost:** the Day 7 per-step lines, the token and cost totals, and the graceful `step_limit` result, which is now a `GraphRecursionError`. A reply cut off by `max_tokens` also looks like a final answer, because `routeAfterAgent` sends anything without tool calls to `END`.

## Findings
- With two tools in one turn, the real model asked for both in one message (`ai[current_time,calculator] > tool > tool > ai`).
- The hand-built and prebuilt agents took the same path on all three questions. Only the wording of the final answer differed (for example "Assalam-o-Alaikum" and "Assalamu Alaikum").
- "Say hello in Urdu" used no tool: human > ai, one model call.
- The fake model could not show whether a real model picks the right tool or whether `bindTools` was called. Only `run.ts` and the `bindTools` spy test show that.
- `tool-errors.ts` (fake model): a tool that throws and a wrong argument name both end as a tool message with `status=error`, and the run finishes in both agents. The wording differs. The hand-built `ToolNode` says "Received tool input did not match expected schema". The prebuilt agent wraps it as "Error invoking tool 'calculator' with kwargs ... with error: ...".

## Errors I hit
- Six of the 12 tests failed. The tests passed `op` to the calculator, but the tool schema names the argument `operation`, so the tool returned a schema error instead of a result. I renamed `op` to `operation` in the tests, and all 12 pass.
- This also showed that `ToolNode` turns a schema error into a tool message instead of crashing the run.

## Not verified
- The real-model output above comes from one run of `run.ts` on my machine. Model answers vary between runs, so the exact wording can differ.
- `claude-haiku-5-5` is the model name `run.ts` uses by default. Change it with `MODEL=...` if the account uses another.