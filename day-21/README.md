# Day 21: Why graphs?

**Week 5: LangGraph.js basics**

## What I read before coding
- LangGraph Graph API: state, nodes, edges, reducers, START/END, compile [https://docs.langchain.com/oss/javascript/langgraph/graph-api#reducers]
- LangGraph quickstart [https://docs.langchain.com/oss/javascript/langgraph/quickstart]
- StateGraph reference [https://reference.langchain.com/javascript/classes/_langchain_langgraph.index.StateGraph.html]
- Define Input and Out Schema [https://docs.langchain.com/oss/javascript/langgraph/graph-api-state#define-input-and-output-schemas]
- Resetting a reducer field [https://docs.langchain.com/oss/javascript/langgraph/graph-api-state#resetting-a-reducer-field]
- Define and Update State [https://docs.langchain.com/oss/javascript/langgraph/graph-api-state]
- Control flow [https://docs.langchain.com/oss/javascript/langgraph/graph-api-control-flow]
- Build and Command [https://docs.langchain.com/oss/javascript/langgraph/graph-api-send-command]
- Configure Nodes [https://docs.langchain.com/oss/javascript/langgraph/graph-api-nodes]
(Keep only the pages you actually opened, and add one line on what you took from each.)

## What I built
- `hello-graph.ts`: a 3-node graph (`clean` → `classify` → `draft`) with no model call, so only the graph machinery is new. `runByHand()` runs the same three functions in a plain loop.
- `hello-graph.test.ts`: 7 tests. The graph gives the right category and trail, the graph and the hand-written loop give identical results, and the reducer appends while a plain field overwrites.
- `compile-checks.ts`: shows what `.compile()` rejects.

```bash
npx tsx day-21/hello-graph.ts
npx tsx --test day-21/hello-graph.test.ts
npx tsx day-21/compile-checks.ts
```

## The three parts
| Part | What it is | In my code |
|---|---|---|
| State | Shared snapshot of the run, a typed schema | `StateSchema` with Zod: `message`, `category`, `reply`, `trail` |
| Nodes | Functions that read state and return partial updates | `clean`, `classify`, `draft` |
| Edges | Fixed or conditional moves to the next node | `addEdge` x4, with `START` and `END` |

## Reducers
A node returns only the keys it changes. A plain key is overwritten (last value wins). `trail` uses `ReducedValue` with a concat reducer, so `["draft"]` is appended to what is already there: `["clean", "classify"]` becomes `["clean", "classify", "draft"]`. Without the reducer the trail would end as `["draft"]`. If two nodes write the same key in the same step and it has no reducer, LangGraph raises an error because it cannot pick a winner.

## Why compile()
`StateGraph` is a blueprint with no `.invoke()`. `.compile()` validates it and returns the runnable graph. Checked in `compile-checks.ts`:

| What I built | Result |
|---|---|
| A node with no edges | `Node orphan is not reachable.` |
| An edge to a node that does not exist | `Found edge ending at unknown node nope` |
| No edge from `START` | `Node one is not reachable.` |
| A node named like a state key | `value is already being used as a state attribute ... cannot also be used as a node name.` |
| `.invoke` on the uncompiled builder | `undefined` (the method does not exist) |

So mistakes in the wiring show up at compile time, before anything runs. Compile once, then invoke as many times as needed.

## Day 7 loop vs graph
| | Day 7 loop | LangGraph |
|---|---|---|
| Who picks the next step | The model: `stop_reason` says `tool_use` or `end_turn`, and my loop reacts | I define the allowed paths (nodes and edges). The model can choose inside a node, and a routing function can read its output |
| State merge | I keep `messages` and the token totals by hand | Declared once with reducers, nodes return updates |
| Step limit | `MAX_STEPS` in the loop | The graph's recursion limit |
| Logging | `console.log` per step | Built-in streaming and tracing |
| Checkpoints, interrupts | Not written | Can be added |
| Reading the flow | One top-to-bottom function | Spread across nodes and edges |

## Findings
1. **Same result.** Graph and hand-written loop gave identical state: `category: 'billing'`, the same reply, `trail: ['clean', 'classify', 'draft']`. All 7 tests passed.
2. **Reading:** for a straight 3-step pipeline the hand-written loop was easier. The graph needs a schema, a reducer, node registration and four `addEdge` calls before the order is visible.
3. **Changing:** adding a 4th step to the graph is one node, one `.addNode`, and re-pointing two edges. The hand-written merge only handles `trail`, so a second list field would mean editing the merge too.
4. **Diagram:** `drawMermaid()` printed a straight line from `__start__` to `__end__`, matching the edges. It is generated from the compiled graph, so it cannot drift from the code. It shows the order only, not the state or the reducer.
5. **Cost:** extra concepts (schema, reducers, nodes, edges, compile) and harder debugging, because a wrong result can come from a reducer or a routing function. For a loop with one decision, like my Day 7 agent, the graph adds structure the task does not need. The gains show up with branching, loops and parallel steps.

## Errors I hit
None while running the code. All 7 tests passed on the first run.

The errors in `compile-checks.ts` are on purpose. They show what `.compile()` rejects (see "Why compile()").
One I did not expect: a node cannot have the same name as a state key.

## Not verified
- Only fixed edges. Conditional edges are Day 22.
- No model call, so no streaming, tool calls, checkpoints or interrupts.
- The parallel-write error without a reducer (`InvalidUpdateError`) is from my reading, not something I ran.
