from datetime import datetime, timezone

import pytest

from router_graph import build_graph, classify, route_by_topic

fixed = lambda: datetime(2026, 12, 2, 15, 2, tzinfo=timezone.utc)  # 20:02 in Lahore  # noqa: E731
graph = build_graph(fixed)

CASES = [
    ("What is 12 x 7?", "math", ["classify", "math", "finish"]),
    ("what is 100 / 4", "math", ["classify", "math", "finish"]),
    ("What time is it?", "time", ["classify", "time", "finish"]),
    ("Will it rain today?", "weather", ["classify", "weather", "finish"]),
    ("Who wrote Hamlet?", "general", ["classify", "general", "finish"]),
]


@pytest.mark.parametrize("question,topic,trail", CASES)
def test_routes(question, topic, trail):
    out = graph.invoke({"question": question})
    assert out["topic"] == topic
    assert out["trail"] == trail
    assert out["answer"].startswith(f"[{topic}]")


def test_math_answers_are_right():
    assert "12 * 7 = 84" in graph.invoke({"question": "12 x 7"})["answer"]
    assert "9 - 10 = -1" in graph.invoke({"question": "9 - 10"})["answer"]
    assert "7 / 2 = 3.5" in graph.invoke({"question": "7 / 2"})["answer"]
    assert "Cannot divide by zero" in graph.invoke({"question": "5 / 0"})["answer"]


def test_time_node_uses_injected_clock_in_karachi():
    out = graph.invoke({"question": "what time is it"})
    assert "2 December 2026 at 20:02 in Lahore" in out["answer"]


def test_routing_function_is_pure_and_only_reads_state():
    state = {"question": "x", "topic": "time"}
    assert route_by_topic(state) == "time"
    assert state == {"question": "x", "topic": "time"}


def test_classify_returns_an_update_and_does_not_mutate_state():
    state = {"question": "2 + 2", "trail": []}
    assert classify(state) == {"topic": "math", "trail": ["classify"]}
    assert state == {"question": "2 + 2", "trail": []}


def test_trail_is_appended_by_the_reducer_not_overwritten():
    out = graph.invoke({"question": "Who wrote Hamlet?", "trail": ["earlier"]})
    assert out["trail"] == ["earlier", "classify", "general", "finish"]


def test_diagram_has_one_dotted_edge_per_route():
    mermaid = graph.get_graph().draw_mermaid()
    for to in ("math", "time", "weather", "general"):
        assert f"classify -.-> {to};" in mermaid


# ---- Python-specific behaviour found in routing_pitfalls.py -------------------------------
from typing import Literal  # noqa: E402

from langgraph.graph import END, START, StateGraph  # noqa: E402

from router_graph import State, finish, general_node, math_node  # noqa: E402


def _two_branch(route, path_map=None):
    b = StateGraph(State)
    for name, fn in [("classify", classify), ("math", math_node), ("general", general_node), ("finish", finish)]:
        b.add_node(name, fn)
    b.add_edge(START, "classify")
    if path_map is None:
        b.add_conditional_edges("classify", route)
    else:
        b.add_conditional_edges("classify", route, path_map)
    b.add_edge("math", "finish")
    b.add_edge("general", "finish")
    b.add_edge("finish", END)
    return b.compile()


def test_router_key_missing_from_path_map_raises_keyerror():
    g = _two_branch(lambda s: "time", {"math": "math", "general": "general"})
    with pytest.raises(KeyError):
        g.invoke({"question": "x"})


def test_router_returning_end_stops_the_run_after_classify():
    g = _two_branch(lambda s: END, {END: END, "math": "math", "general": "general"})
    assert g.invoke({"question": "hi"})["trail"] == ["classify"]


def test_without_path_map_the_literal_annotation_draws_the_edges():
    def annotated(s) -> Literal["math", "general"]:
        return "general"

    def bare(s):
        return "general"

    drawn = _two_branch(annotated).get_graph().draw_mermaid()
    assert "classify -.-> math;" in drawn and "classify -.-> general;" in drawn
    assert "classify -.-> math;" not in _two_branch(bare).get_graph().draw_mermaid()


def test_static_plus_conditional_edge_collides_on_a_plain_field():
    b = StateGraph(State)
    for name, fn in [("classify", classify), ("math", math_node), ("general", general_node), ("finish", finish)]:
        b.add_node(name, fn)
    b.add_edge(START, "classify")
    b.add_edge("classify", "general")  # static edge, always runs
    b.add_conditional_edges("classify", lambda s: "math", {"math": "math", "general": "general"})
    b.add_edge("math", "finish"); b.add_edge("general", "finish"); b.add_edge("finish", END)  # noqa: E702
    with pytest.raises(Exception, match="one value per step"):
        b.compile().invoke({"question": "1 + 1"})
