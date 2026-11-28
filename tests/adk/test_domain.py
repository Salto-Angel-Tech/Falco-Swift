import pytest

from falco.adk.domain import Edge, Graph, InvalidGraph, Node


def spec(nodes, edges, name="g"):
    return Graph.from_spec("graph-1", name, {"nodes": nodes, "edges": edges})


def router(node_id="router", threshold=0.5, **config):
    return {
        "id": node_id,
        "kind": "router",
        "config": {"instructions": "which team handles it", "threshold": threshold, **config},
        "position": {"x": 10, "y": 20},
    }


def agent(node_id, agent_id):
    return {"id": node_id, "kind": "agent", "config": {"agent_id": agent_id}}


def edge(source, target):
    return {"id": f"{source}->{target}", "source": source, "target": target}


INPUT = {"id": "in", "kind": "input"}
AGENTS = {"a1": "billing questions", "a2": "technical problems"}


def simple_graph(**router_config):
    return spec(
        [INPUT, router(**router_config), agent("n1", "a1"), agent("n2", "a2")],
        [edge("in", "router"), edge("router", "n1"), edge("router", "n2")],
    )


def errors_of(graph, descriptions=AGENTS, max_options=20):
    with pytest.raises(InvalidGraph) as info:
        graph.validate(descriptions, max_options=max_options)
    return " | ".join(info.value.errors)


def test_a_valid_graph_round_trips_through_its_spec():
    graph = simple_graph()

    graph.validate(AGENTS)
    again = Graph.from_spec("graph-1", "g", graph.to_spec())

    assert again.to_spec() == graph.to_spec()
    assert graph.node("router").position == {"x": 10.0, "y": 20.0}
    assert graph.node("n1").position == {"x": 0.0, "y": 0.0}
    assert isinstance(graph.edges[0], Edge)
    assert isinstance(graph.node("in"), Node)


def test_exactly_one_input_node_is_required():
    graph = spec([agent("n1", "a1")], [])

    assert "exactly one input node" in errors_of(graph)


def test_the_input_needs_exactly_one_outgoing_edge():
    graph = spec(
        [INPUT, agent("n1", "a1"), agent("n2", "a2")], [edge("in", "n1"), edge("in", "n2")]
    )

    assert "input node must have exactly one outgoing edge" in errors_of(graph)


def test_edges_must_point_at_existing_nodes():
    graph = spec([INPUT, agent("n1", "a1")], [edge("in", "n1"), edge("n1", "ghost")])

    assert "unknown node 'ghost'" in errors_of(graph)


def test_unknown_node_kinds_and_duplicate_ids_are_rejected():
    graph = spec([INPUT, {"id": "x", "kind": "magic"}, INPUT], [edge("in", "x")])

    message = errors_of(graph)
    assert "unknown kind 'magic'" in message
    assert "duplicate node id 'in'" in message


def test_routers_need_instructions_and_a_threshold_between_0_and_1():
    graph = simple_graph(threshold=1.5, instructions="")

    message = errors_of(graph)
    assert "threshold" in message
    assert "instructions" in message


def test_routers_need_at_least_one_option():
    graph = spec([INPUT, router()], [edge("in", "router")])

    assert "at least one outgoing edge" in errors_of(graph)


def test_routers_cannot_exceed_the_option_limit():
    assert "too many options: 2 (max 1)" in errors_of(simple_graph(), max_options=1)


def test_router_options_need_unique_descriptions():
    assert "duplicate option" in errors_of(simple_graph(), {"a1": "same", "a2": "same"})


def test_agent_nodes_must_reference_a_known_agent():
    message = errors_of(simple_graph(), {"a1": "billing"})

    assert "unknown agent 'a2'" in message


def test_a_router_target_router_needs_a_description():
    graph = spec(
        [INPUT, router(), router("inner"), agent("n1", "a1"), agent("n2", "a2")],
        [edge("in", "router"), edge("router", "inner"), edge("router", "n1"), edge("inner", "n2")],
    )

    assert "needs a description" in errors_of(graph)


def test_one_fallback_edge_is_allowed_and_not_counted_as_an_option():
    fallback = {"id": "fb", "kind": "fallback", "config": {"message": "Sorry, try again"}}
    graph = spec(
        [INPUT, router(), agent("n1", "a1"), fallback],
        [edge("in", "router"), edge("router", "n1"), edge("router", "fb")],
    )

    graph.validate(AGENTS, max_options=1)
    assert graph.fallback_of("router").id == "fb"
    assert [n.id for n in graph.options_of("router")] == ["n1"]


def test_two_fallback_edges_on_one_router_are_rejected():
    fb1 = {"id": "fb1", "kind": "fallback", "config": {"message": "a"}}
    fb2 = {"id": "fb2", "kind": "fallback", "config": {"message": "b"}}
    graph = spec(
        [INPUT, router(), agent("n1", "a1"), fb1, fb2],
        [edge("in", "router"), edge("router", "n1"), edge("router", "fb1"), edge("router", "fb2")],
    )

    assert "at most one fallback" in errors_of(graph)


def test_a_fallback_needs_a_message_or_an_agent():
    fallback = {"id": "fb", "kind": "fallback", "config": {}}
    graph = spec([INPUT, fallback], [edge("in", "fb")])

    assert "message or an agent_id" in errors_of(graph)


def test_cycles_are_rejected():
    graph = spec(
        [
            INPUT,
            router("r1", description="first"),
            router("r2", description="second"),
            agent("n1", "a1"),
        ],
        [edge("in", "r1"), edge("r1", "r2"), edge("r2", "r1"), edge("r2", "n1")],
    )

    assert "cycle" in errors_of(graph)


def test_terminal_nodes_cannot_have_outgoing_edges():
    graph = spec(
        [INPUT, agent("n1", "a1"), agent("n2", "a2")], [edge("in", "n1"), edge("n1", "n2")]
    )

    assert "agent node 'n1' cannot have outgoing edges" in errors_of(graph)


# ---------- router coverage: was the model trained on this routing question? ----------

TRAINED = [("which team handles it", ["billing questions", "technical problems", "feedback"])]


def coverage(graph, trained=TRAINED, descriptions=AGENTS):
    from falco.adk.domain import router_coverage_warnings

    return router_coverage_warnings(graph, descriptions, trained)


def test_a_router_asking_a_trained_question_has_no_warning():
    assert coverage(simple_graph()) == []


def test_a_router_using_some_of_the_trained_options_is_covered():
    trained = [("which team handles it", ["technical problems", "billing questions"])]

    assert coverage(simple_graph(), trained) == []


def test_changed_router_instructions_are_not_covered():
    warnings = coverage(simple_graph(instructions="who takes the ticket"))

    assert len(warnings) == 1
    assert warnings[0].startswith("Router router asks") and "not trained" in warnings[0]


def test_a_changed_agent_description_is_not_covered():
    descriptions = {**AGENTS, "a2": "anything about the app"}

    assert len(coverage(simple_graph(), descriptions=descriptions)) == 1


def test_a_single_option_router_never_asks_the_model():
    graph = spec(
        [INPUT, router(instructions="unseen"), agent("n1", "a1")],
        [edge("in", "router"), edge("router", "n1")],
    )

    assert coverage(graph) == []


def test_without_trained_questions_nothing_is_reported():
    assert coverage(simple_graph(instructions="unseen"), trained=None) == []
