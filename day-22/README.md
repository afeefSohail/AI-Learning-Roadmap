# Day 22: Routing

**Week 5: LangGraph.js basics**

## What I read before coding
- LangGraph Graph API, the Edges section: a conditional edge calls a routing function after a node and follows the name it returns. The path map lists the legal destinations. Mixing a fixed edge and a conditional edge from one node is a trap.
- Visualize a graph: `getGraphAsync()` and `drawMermaid()` turn the compiled graph into a Mermaid diagram, and a conditional edge shows up as a dotted line.
- StateGraph reference: the signature of `addConditionalEdges(source, path, pathMap)`.

## What I built
- `router-graph.ts`: a router graph. `classify` writes a `topic` into state. A conditional edge then sends the run to `math`, `time`, `weather` or `general`, and all four go to `finish`. No model call, so routing is the only new idea.
- `router-graph.test.ts`: 10 tests (routing for 5 questions, math answers, an injected clock for the time node, the routing function alone, the classify node alone, the diagram edges).
- `routing-cases.test.ts`: a golden set of 10 real questions with the route or routes each may take. Four fit two topics. Two are known misses, marked `todo`.
- `routing-pitfalls.ts`: five ways conditional edges go wrong.
- `router-diagram.mmd` and `router-diagram.png`: the diagram, generated from the compiled graph.

```bash
npx tsx day-22/router-graph.ts
npx tsx --test day-22/router-graph.test.ts
npx tsx --test day-22/routing-cases.test.ts
npx tsx day-22/routing-pitfalls.ts
```

## How routing works
```ts
.addConditionalEdges("classify", routeByTopic, { math: "math", time: "time", weather: "weather", general: "general" })
```
- After `classify` finishes, LangGraph calls `routeByTopic(state)`. The string it returns picks the next node.
- The node does the work (it writes `topic`). The routing function only reads state and returns a name. Keeping them apart makes the routing function easy to test alone.
- The third argument is the path map: it translates the returned value into a node name, and it tells the diagram every place the run can go.

## Results from the run
| Question | Branch | Trail |
|---|---|---|
| What is 12 x 7? | math | classify > math > finish |
| What time is it? | time | classify > time > finish |
| Will it rain tomorrow? | weather | classify > weather > finish |
| Who wrote Hamlet? | general | classify > general > finish |

All 10 tests pass.

## Diagram
![router graph](router-diagram.png)

Solid arrows are fixed edges. Dotted arrows are conditional edges, one per entry in the path map. The diagram shows where a run *can* go, not where one *did* go. For that, read `trail` in the state. The source of the current diagram, with `weather`, is `router-diagram.mmd`.

## Pitfalls (from `routing-pitfalls.ts`)
| Case | Result |
|---|---|
| Router returns a key that is not in the path map | Error: `Branch condition returned unknown or null destination` |
| No path map, router returns a name that is not a node | No error. The run stops after the router node and returns the state so far |
| Router returns `END` | The run ends right there |
| A fixed edge and a conditional edge from the same node | Both run in the same step. With no reducer on `path`, this raised `InvalidUpdateError` |
| No path map: what does the diagram draw? | Dotted edges from the node to every node and to `__end__`, because it cannot know the real destinations |

So: always pass the path map. It turns a silent dead end into an error, and it keeps the diagram honest.

## Exercise: add a 4th topic ("weather")
I added `weather` to the router. It took **6 edits in `router-graph.ts`** and **1 in `router-graph.test.ts`**:

1. The `Topic` enum: add `"weather"`.
2. The `classify` rules: add a rule for weather words (`weather`, `rain`, `temperature`, `forecast`). It goes before the `time` rule.
3. A new `weatherNode` function. It calls no weather service. It only returns a fixed answer and adds `"weather"` to the trail.
4. `.addNode("weather", weatherNode)`.
5. The path map entry: `weather: "weather"`.
6. `.addEdge("weather", "finish")`.

In the test file, one new row in `cases` for "Will it rain tomorrow?", plus `"weather"` in the list of dotted edges the diagram test checks.

`routeByTopic` needed no change, because it returns `s.topic` and the enum now includes `"weather"`. Forgetting step 5 or step 6 is easy, and the diagram test would catch a missing dotted edge.

## Day 7 loop vs conditional edge
| | Day 7 loop | Conditional edge |
|---|---|---|
| Where the decision lives | `if (stop_reason === "tool_use")` inside the loop | A routing function plus the edges |
| What can happen next | Whatever the code does | Only the destinations I listed |
| Can I see all options | Read the code | Look at the diagram |
| Test the decision alone | Hard, it is inside the loop | Easy, it is a small pure function |

## Findings
- The surprise was the silent dead end. With no path map, a router that returns a name that is not a node did not raise an error. The run just stopped after the router node and returned `{"path":"r"}`.
- A fixed edge next to a conditional edge from the same node runs both branches in the same step. With a plain field that has no reducer, LangGraph raises `InvalidUpdateError`.
- Without a path map, the diagram draws a dotted edge to every other node and to `__end__`, so it cannot show the real routes.
- Adding a 4th topic touches 6 places in the graph file, but the routing function stays the same. The wiring is the work, not the decision logic.
- The golden set found two misses in the rules. "What is the temperature on 12-5?" and "Is it going to rain at 5 x 3 pm?" go to `math`, because the math rule runs first and reads `12-5` and `5 x 3` as sums. A person means `weather`. On my Mac: 8 passed, 0 failed, 2 todo (`npx tsx --test day-22/routing-cases.test.ts`).
- A path map only catches a name that does not exist. When a model does the routing it will mostly return a name that exists and is the wrong one, and the graph runs fine. So I keep real inputs with the routes each may take, and run them whenever the prompt changes. The questions that fit two topics accept either route and nothing else, because that is where it goes wrong first.
- The three dotted edges in the first diagram were `classify` to `math`, `time` and `general`. With `weather` there are four.

## Errors I hit
None. The `ERROR` lines that `routing-pitfalls.ts` prints are the expected output of the pitfall cases, not errors in my code.

## Not verified
- The router is rules, not a model. Routing on a model's answer is a later day. The golden set has only been run against the rules.
- No loops yet: every path ends at `finish`. A conditional edge that goes back to an earlier node is what makes a real agent loop.
- The `weather` branch does not call a weather service. It only returns a fixed answer.
- `router-diagram.png` was made before `weather` existed, so it still shows three topics. `router-diagram.mmd` is up to date. Regenerate the PNG to match.
- The PNG came from a local Mermaid renderer. `drawMermaidPng()` calls the Mermaid.ink web service, which I did not try.
