"""Day 25: what goes wrong in Python. Each probe prints the REAL result, so you can compare it with Day 22 (TypeScript)."""
import operator
from typing import Annotated

from langgraph.graph import END, START, StateGraph
from typing_extensions import TypedDict

from router_graph import State, classify, finish, general_node, math_node


def show(title, fn):
    try:
        print(f"{title}\n  -> {fn()}\n")
    except Exception as e:  # noqa: BLE001
        print(f"{title}\n  -> {type(e).__name__}: {str(e).splitlines()[0]}\n")


def two_branch(route, path_map, extra=None):
    b = StateGraph(State)
    b.add_node("classify", classify)
    b.add_node("math", math_node)
    b.add_node("general", general_node)
    b.add_node("finish", finish)
    b.add_edge(START, "classify")
    if path_map is None:
        b.add_conditional_edges("classify", route)
    else:
        b.add_conditional_edges("classify", route, path_map)
    b.add_edge("math", "finish")
    b.add_edge("general", "finish")
    b.add_edge("finish", END)
    if extra:
        extra(b)
    return b.compile()


# 1. The router returns a key that is NOT in the path map.
show("1. router returns a key missing from the path map",
     lambda: two_branch(lambda s: "time", {"math": "math", "general": "general"}).invoke({"question": "what time is it"})["trail"])

# 2. No path map and the router returns a node name that does not exist.
show("2. no path map, router returns an unknown node name",
     lambda: two_branch(lambda s: "nope", None).invoke({"question": "hi"})["trail"])

# 3. The router returns END.
show("3. router returns END",
     lambda: two_branch(lambda s: END, {END: END, "math": "math", "general": "general"}).invoke({"question": "hi"}))

# 4. No path map: the diagram depends on the router's return ANNOTATION (a Python-only rule).
from typing import Literal

def route_plain(s):
    return "general"

def route_str(s) -> str:
    return "general"

def route_literal(s) -> Literal["math", "general"]:
    return "general"

def edges_from_classify(route):
    return [l.strip() for l in two_branch(route, None).get_graph().draw_mermaid().splitlines() if l.strip().startswith("classify -")]

show("4a. no path map, no annotation", lambda: edges_from_classify(route_plain))
show("4b. no path map, -> str", lambda: edges_from_classify(route_str))
show("4c. no path map, -> Literal['math', 'general']", lambda: edges_from_classify(route_literal))

# 5. A static edge AND a conditional edge from the same node.
show("5a. static + conditional edge, routed to math (a different branch from the static one)",
     lambda: two_branch(lambda s: "math", {"math": "math", "general": "general"},
                        extra=lambda b: b.add_edge("classify", "general")).invoke({"question": "1 + 1"})["trail"])

# 6. A field with no reducer is overwritten, a field with one is appended.
class S(TypedDict, total=False):
    plain: list[str]
    reduced: Annotated[list[str], operator.add]

def two_writers(builder):
    builder.add_node("a", lambda s: {"plain": ["a"], "reduced": ["a"]})
    builder.add_node("b", lambda s: {"plain": ["b"], "reduced": ["b"]})
    builder.add_edge(START, "a"); builder.add_edge("a", "b"); builder.add_edge("b", END)
    return builder.compile()

show("6. plain vs reduced field after two nodes wrote to both",
     lambda: two_writers(StateGraph(S)).invoke({}))

# 7. Two nodes in the SAME step write the same plain field.
def parallel(builder):
    builder.add_node("a", lambda s: {"plain": ["a"]})
    builder.add_node("b", lambda s: {"plain": ["b"]})
    builder.add_edge(START, "a"); builder.add_edge(START, "b"); builder.add_edge("a", END); builder.add_edge("b", END)
    return builder.compile()

show("7. two parallel nodes write one plain field in the same step", lambda: parallel(StateGraph(S)).invoke({}))

# 8. A node returns a key that is not in the state.
def unknown_key(builder):
    builder.add_node("a", lambda s: {"nope": 1})
    builder.add_edge(START, "a"); builder.add_edge("a", END)
    return builder.compile()

show("8. node returns a key that is not in the state schema (input has nothing else)", lambda: unknown_key(StateGraph(S)).invoke({}))
show("8b. same, but the input has plain=['x']", lambda: unknown_key(StateGraph(S)).invoke({"plain": ["x"]}))

# 9. A node mutates state in place and returns nothing.
def mutate(builder):
    def a(s):
        s["plain"].append("mutated")  # no return
    builder.add_node("a", a)
    builder.add_edge(START, "a"); builder.add_edge("a", END)
    return builder.compile()

show("9. node mutates state in place and returns None", lambda: mutate(StateGraph(S)).invoke({"plain": ["start"]}))

# 10. Input missing a key the first node needs.
from router_graph import graph
show("10. invoke without 'question'", lambda: graph.invoke({}))
