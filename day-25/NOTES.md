# Day 25 NOTES

Python reading day. Port of the Day 22 router graph (`router_graph.py`).

## Pre-coding questions (answer BEFORE you read the code, then compare)
1. In TypeScript, `trail` used `ReducedValue(..., reducer)`. How do you say "append, don't overwrite" in Python?
2. In Python, what do you pass to `add_conditional_edges` so the diagram still draws the three branches?
3. What does a node return in Python? Does it return the whole state or only a change?
4. Which Python version does the library need?
5. Name one thing in the port you expect to behave differently from TypeScript.

My answers:
1. I attach the reducer to the field type: `trail: Annotated[list[str], operator.add]` in the `TypedDict`. `operator.add` on two lists gives `left + right`, so each node's update is appended. A field without `Annotated` is overwritten (probe 6).
2. The path map, as the third argument: `add_conditional_edges("classify", route_by_topic, {"math": "math", "time": "time", "weather": "weather", "general": "general"})`. It translates the router's return value into a node name and lists the destinations, so the diagram draws one dotted edge per route. Python has a second way: without a map, a `-> Literal[...]` return annotation on the router draws the edges (probe 4c).
3. A node returns a dict with only the keys that changed, for example `{"topic": topic, "trail": ["classify"]}`. It does not return the whole state. Keys it leaves out stay as they were.
4. Python 3.11 or newer, according to the `langgraph` package metadata. I ran it on Python 3.13.
5. The thing I expected to differ is the error for a router key that is missing from the path map. TypeScript raised `Branch condition returned unknown or null destination`. Python raises `KeyError: 'time'` (probe 1). I also expected the number formatting to differ: Python prints `84.0` where JavaScript prints `84`.

## What the port showed (checked by running `routing_pitfalls.py`, langgraph 1.3.1)
| # | Probe | Python result |
|---|---|---|
| 1 | Router returns a key missing from the path map | `KeyError: 'time'` at run time |
| 2 | No path map, router returns an unknown node name | run stops after `classify`; only a log line "wrote to unknown channel branch:to:nope, ignoring it" |
| 3 | Router returns `END` | run stops after `classify` |
| 4a/4b | No path map, router has no annotation or `-> str` | diagram shows only `classify --> __end__` |
| 4c | No path map, router annotated `-> Literal["math", "general"]` | diagram draws both dotted edges |
| 5 | Static edge + conditional edge from `classify`, routed to `math` | `InvalidUpdateError ... Can receive only one value per step` |
| 6 | Plain list field vs `Annotated[..., operator.add]` after two writes | plain keeps the last (`['b']`), reduced appends (`['a','b']`) |
| 7 | Two parallel nodes write one plain field | `InvalidUpdateError` |
| 8 | Node returns a key not in the state | silently dropped, no error |
| 9 | Node mutates the input list and returns `None` | the change showed up in the output in this test, and the caller's own input was changed too. Do not rely on it |
| 10 | `invoke({})` without `question` | `KeyError: 'question'` from my `classify` |

## TypeScript vs Python (the same graph)
- State: `StateSchema` + Zod + `ReducedValue` becomes `TypedDict` + `Annotated[list[str], operator.add]`.
- Nodes: same idea, a function that returns a partial update (a dict).
- Builder: `addNode / addEdge / addConditionalEdges / compile` becomes `add_node / add_edge / add_conditional_edges / compile`.
- Run and diagram: `await graph.invoke(...)` becomes `graph.invoke(...)`; `getGraphAsync().drawMermaid()` becomes `get_graph().draw_mermaid()`.
- Python-only: the `Literal[...]` return annotation of the router is used to draw edges when there is no path map (probe 4c). It does not check anything at run time.
- Python-only: formatting. `str(84.0)` is `84.0`, JavaScript prints `84`, so `math_node` formats whole numbers by hand.
- Versions: the Python package reported 1.3.1, the JS package 1.7.5. Version numbers are per language, not comparable.

## Not verified
- I did not run this with a real model or a checkpointer in Python. Only the routing graph was ported.
- I did not check the Functional API (`@task`, `@entrypoint`).
- Mermaid output was not rendered to a PNG.

## Week 5 review (fill in)
- Day 21 StateGraph basics: A `StateGraph` is only a blueprint. I declared the state with a reducer on `trail`, added nodes that return partial updates, and added edges. `.compile()` validates it and returns the runnable that has `.invoke()`. The graph and my hand-written version gave the same result, and the diagram was a straight line.
- Day 22 conditional edges: `classify` writes the topic and `routeByTopic` picks the next node. The path map translates the return value and declares the destinations, which is why the diagram shows dotted edges. Without a path map, an unknown node name ended the run silently. A static edge plus a conditional edge from one node ran both branches, and raised `InvalidUpdateError` when both wrote the same plain field. Adding `weather` took 6 edits in the graph file and 1 in the test.
- Day 23 tool-calling agent: I rebuilt the Day 7 loop as a graph: an `agent` node, a `ToolNode`, and `routeAfterAgent` on the conditional edge. `bindTools` is what tells the model about the tools. The hand-built and prebuilt agents took the same path on all three questions. The `recursionLimit` replaced `MAX_STEPS` and raises `GraphRecursionError`. Several tests failed at first because they passed `op` while the tool schema names the argument `operation`.
- Day 24 checkpointer and Postgres memory: A checkpoint is a snapshot saved after each step, and the `thread_id` is the only key that picks a thread. `PostgresSaver` kept the thread across separate processes. `setup()` created 4 tables, and forgetting `end()` made the process wait about 12 seconds (14.0 s against 2.5 s). Every turn sends the whole history to the model, and nothing limits it yet.
- Day 25 Python port: The same router graph in Python. `TypedDict` with `Annotated` replaces Zod with `ReducedValue`, and the builder methods are the same in snake_case. All 15 pytest tests pass, and the 10 probes show where Python differs: a missing path-map key is a `KeyError`, and the router's `Literal` annotation draws the edges when there is no path map.
- One thing that surprised me this week: A wrong node name without a path map did not raise an error in either language. The run just stopped after `classify` (Day 22 and probe 2). A path map turns that into a loud failure.
- One thing I still cannot explain: Why a wrong node name without a path map only logs a warning (`wrote to unknown channel branch:to:nope, ignoring it`) and ends the run, instead of raising an error. I do not know why LangGraph chose to ignore it.
