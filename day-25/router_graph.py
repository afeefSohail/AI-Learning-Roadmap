"""Day 25: the Day 22 router graph, ported from TypeScript to Python.

Same graph: classify -> (conditional edge) -> math | time | weather | general -> finish.
No API key needed. The "router" is plain rules, so the only ideas are state, nodes and edges.
"""
from __future__ import annotations

import operator
import re
from datetime import datetime, timezone
from typing import Annotated, Callable, Literal
from zoneinfo import ZoneInfo

from langgraph.graph import END, START, StateGraph
from typing_extensions import TypedDict

Topic = Literal["math", "time", "weather", "general"]


# State. TS: StateSchema({... trail: ReducedValue(..., reducer) }). Python: a TypedDict, and a
# reducer is attached with Annotated[type, function]. Fields WITHOUT Annotated are overwritten.
class State(TypedDict, total=False):
    question: str
    topic: Topic
    answer: str
    trail: Annotated[list[str], operator.add]  # operator.add on two lists = left + right


# Node 1: decide the topic. It only returns a state update. It does NOT choose the next node.
def classify(state: State) -> dict:
    q = state["question"].lower()
    if re.search(r"\d+\s*[-+*/x]\s*\d+", q):
        topic: Topic = "math"
    elif re.search(r"\b(weather|rain|temperature)\b", q):
        topic = "weather"
    elif re.search(r"\b(time|date|day)\b", q):
        topic = "time"
    else:
        topic = "general"
    return {"topic": topic, "trail": ["classify"]}


# The routing function: reads state, returns the NAME of the next node (or a key of the path map).
# The Literal return type is documentation only. Python does not check it at runtime.
def route_by_topic(state: State) -> Topic:
    return state.get("topic", "general")


def math_node(state: State) -> dict:
    m = re.search(r"(-?\d+(?:\.\d+)?)\s*([-+*/x])\s*(-?\d+(?:\.\d+)?)", state["question"])
    if not m:
        return {"answer": "I could not find a calculation.", "trail": ["math"]}
    a, op, b = float(m.group(1)), m.group(2), float(m.group(3))
    op = "*" if op == "x" else op
    if op == "/" and b == 0:
        return {"answer": "Cannot divide by zero.", "trail": ["math"]}
    value = {"+": a + b, "-": a - b, "*": a * b}.get(op) if op != "/" else a / b
    # JS prints 84 for 84.0. Python would print 84.0, so format whole numbers like JS does.
    fmt = lambda x: str(int(x)) if x == int(x) else str(x)  # noqa: E731
    return {"answer": f"{fmt(a)} {op} {fmt(b)} = {fmt(value)}", "trail": ["math"]}


def make_time_node(now: Callable[[], datetime] = lambda: datetime.now(timezone.utc)):
    """The clock is injectable, so tests do not depend on today's date."""

    def time_node(state: State) -> dict:
        local = now().astimezone(ZoneInfo("Asia/Karachi"))
        text = f"{local.day} {local:%B %Y} at {local:%H:%M}"
        return {"answer": f"It is {text} in Lahore.", "trail": ["time"]}

    return time_node


def weather_node(state: State) -> dict:
    return {"answer": "I have no live weather data. This is a stub branch.", "trail": ["weather"]}


def general_node(state: State) -> dict:
    return {"answer": f'I do not have a specialist for that yet. You asked: "{state["question"]}"', "trail": ["general"]}


# Both paths end here.
def finish(state: State) -> dict:
    return {"answer": f"[{state['topic']}] {state['answer']}", "trail": ["finish"]}


def build_graph(now: Callable[[], datetime] | None = None):
    builder = StateGraph(State)
    builder.add_node("classify", classify)
    builder.add_node("math", math_node)
    builder.add_node("time", make_time_node(now) if now else make_time_node())
    builder.add_node("weather", weather_node)
    builder.add_node("general", general_node)
    builder.add_node("finish", finish)

    builder.add_edge(START, "classify")
    # The new piece (same as Day 22): after "classify", call route_by_topic(state) and follow the
    # edge it names. The third argument lists every legal destination, so the diagram can draw them.
    builder.add_conditional_edges(
        "classify",
        route_by_topic,
        {"math": "math", "time": "time", "weather": "weather", "general": "general"},
    )
    for name in ("math", "time", "weather", "general"):
        builder.add_edge(name, "finish")
    builder.add_edge("finish", END)
    return builder.compile()


graph = build_graph()

if __name__ == "__main__":
    for q in ["What is 12 x 7?", "What time is it?", "Will it rain today?", "Who wrote Hamlet?"]:
        out = graph.invoke({"question": q})
        print(f"{q}\n  -> {out['answer']}\n  trail: {' > '.join(out['trail'])}\n")
    print(graph.get_graph().draw_mermaid())
