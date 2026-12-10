# Day 25: the router graph in Python

I ported the Day 22 router graph from TypeScript to Python with LangGraph. The graph is `classify`, then one of math, time, weather or general, then `finish`. No API key is needed, because the router is plain rules.

## What I read before coding
- LangGraph Python quickstart, Graph API steps 1 to 6: https://docs.langchain.com/oss/python/langgraph/quickstart.md. It shows `StateGraph`, nodes and edges in Python.
- Thinking in the Graph API: https://docs.langchain.com/oss/python/langgraph/thinking-in-graph-api.md. It explains how state and nodes fit together.

## Files
| File | What it is |
|---|---|
| `router_graph.py` | the graph. `python router_graph.py` prints 4 questions and the Mermaid diagram |
| `test_router_graph.py` | 15 pytest tests (11 port tests, 4 Python-specific) |
| `routing_pitfalls.py` | 10 probes that print what Python really does |
| `router-diagram.mmd` | Mermaid text of the graph |
| `requirements.txt` | `langgraph==1.3.1`, `pytest==9.2.0` |

## Run it
This needs Python 3.11 or newer (the `langgraph` package metadata says `>=3.11`).
```bash
cd day-25
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python router_graph.py
python -m pytest -q
python routing_pitfalls.py
```
`.venv/` stays out of git.

## Results
On my Mac, `python router_graph.py` gave:

| Question | Topic | Trail |
|---|---|---|
| What is 12 x 7? | math, `12 * 7 = 84` | classify > math > finish |
| What time is it? | time | classify > time > finish |
| Will it rain today? | weather | classify > weather > finish |
| Who wrote Hamlet? | general | classify > general > finish |

The diagram shows four dotted edges from `classify`, one per topic, and solid edges from each branch to `finish`.

`python -m pytest -q` on my Mac gave 15 passed in 5.07 s. `python routing_pitfalls.py` printed the 10 results listed in `NOTES.md`. Probe 2 also logged `Task classify ... wrote to unknown channel branch:to:nope, ignoring it`.

In a clean venv in a sandbox (Python 3.13, langgraph 1.3.1), `pytest` also gave 15 passed. I broke the code five ways there, and the tests caught each one:

| Break | Tests that failed |
|---|---|
| removed the reducer | 6 |
| dropped `weather` from the path map | 2 |
| wrong time zone | 1 |
| no divide-by-zero guard | 1 |
| classifier always "general" | 7 |

## What differed from TypeScript
The full list is in `NOTES.md`. In short:
- `TypedDict` with `Annotated` replaces Zod with `ReducedValue`.
- Without a path map, the router's `Literal[...]` return type draws the edges.
- A missing path-map key raises `KeyError`.
- Python prints `84.0` where JavaScript prints `84`, so `math_node` formats whole numbers by hand.

## Not verified
- No real model, no checkpointer and no Functional API in Python. Only the routing graph was ported.
- The diagram was not rendered to a PNG.
