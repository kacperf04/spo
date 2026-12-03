from __future__ import annotations

from copy import deepcopy
from typing import Any


class GraphValidationError(ValueError):
    """Raised when a graph or a rule does not satisfy the application schema."""


def _require_identifier(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise GraphValidationError(f"Pole „{field}” musi być niepustym napisem.")
    return value.strip()


def normalize_graph(raw: Any, name: str = "graf") -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise GraphValidationError(f"{name.capitalize()} musi być obiektem JSON.")

    raw_nodes = raw.get("nodes", [])
    raw_edges = raw.get("edges", [])
    if not isinstance(raw_nodes, list) or not isinstance(raw_edges, list):
        raise GraphValidationError(f"Pola nodes i edges w {name} muszą być tablicami.")

    nodes: list[dict[str, Any]] = []
    node_ids: set[str] = set()
    for index, raw_node in enumerate(raw_nodes):
        if not isinstance(raw_node, dict):
            raise GraphValidationError(f"Węzeł {index} w {name} musi być obiektem.")
        node_id = _require_identifier(raw_node.get("id"), f"{name}.nodes[{index}].id")
        if node_id in node_ids:
            raise GraphValidationError(f"Identyfikator węzła „{node_id}” powtarza się w {name}.")
        node_ids.add(node_id)

        label = raw_node.get("label", "")
        attributes = raw_node.get("attributes", {})
        position = raw_node.get("position", {})
        if not isinstance(label, str):
            raise GraphValidationError(f"Etykieta węzła „{node_id}” musi być napisem.")
        if not isinstance(attributes, dict):
            raise GraphValidationError(f"Atrybuty węzła „{node_id}” muszą być obiektem.")
        if not isinstance(position, dict):
            position = {}
        x = position.get("x", 120 + (index % 5) * 145)
        y = position.get("y", 130 + (index // 5) * 145)
        if not isinstance(x, (int, float)) or not isinstance(y, (int, float)):
            raise GraphValidationError(f"Pozycja węzła „{node_id}” musi zawierać liczby x i y.")

        nodes.append(
            {
                "id": node_id,
                "label": label,
                "attributes": deepcopy(attributes),
                "position": {"x": float(x), "y": float(y)},
            }
        )

    edges: list[dict[str, Any]] = []
    edge_ids: set[str] = set()
    for index, raw_edge in enumerate(raw_edges):
        if not isinstance(raw_edge, dict):
            raise GraphValidationError(f"Krawędź {index} w {name} musi być obiektem.")
        edge_id = _require_identifier(raw_edge.get("id"), f"{name}.edges[{index}].id")
        if edge_id in edge_ids:
            raise GraphValidationError(f"Identyfikator krawędzi „{edge_id}” powtarza się w {name}.")
        edge_ids.add(edge_id)
        source = _require_identifier(raw_edge.get("source"), f"{name}.edges[{index}].source")
        target = _require_identifier(raw_edge.get("target"), f"{name}.edges[{index}].target")
        if source not in node_ids or target not in node_ids:
            raise GraphValidationError(
                f"Krawędź „{edge_id}” wskazuje nieistniejący węzeł ({source}, {target})."
            )
        label = raw_edge.get("label", "")
        attributes = raw_edge.get("attributes", {})
        if not isinstance(label, str):
            raise GraphValidationError(f"Etykieta krawędzi „{edge_id}” musi być napisem.")
        if not isinstance(attributes, dict):
            raise GraphValidationError(f"Atrybuty krawędzi „{edge_id}” muszą być obiektem.")
        edges.append(
            {
                "id": edge_id,
                "source": source,
                "target": target,
                "label": label,
                "attributes": deepcopy(attributes),
            }
        )

    return {"nodes": nodes, "edges": edges}


def normalize_mapping(raw: Any) -> dict[str, dict[str, str]]:
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise GraphValidationError("Mapowanie reguły musi być obiektem JSON.")

    result: dict[str, dict[str, str]] = {"nodes": {}, "edges": {}}
    for kind in ("nodes", "edges"):
        values = raw.get(kind, {})
        if not isinstance(values, dict):
            raise GraphValidationError(f"Mapowanie {kind} musi być obiektem.")
        for left_id, right_id in values.items():
            result[kind][_require_identifier(left_id, f"mapping.{kind}.key")] = _require_identifier(
                right_id, f"mapping.{kind}.{left_id}"
            )
        if len(set(result[kind].values())) != len(result[kind]):
            raise GraphValidationError(f"Mapowanie {kind} musi być iniektywne.")
    return result


def normalize_rule(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise GraphValidationError("Reguła musi być obiektem JSON.")
    left = normalize_graph(raw.get("left", {}), "lewej stronie reguły")
    right = normalize_graph(raw.get("right", {}), "prawej stronie reguły")
    mapping = normalize_mapping(raw.get("mapping", {}))
    # Strict SPO: a preserved element keeps its label. With "relabel" the rule may
    # change the label of a preserved node/edge (like attributes), so it is not deleted.
    relabel = raw.get("relabel", False)
    if not isinstance(relabel, bool):
        raise GraphValidationError("Pole relabel musi mieć wartość true albo false.")

    left_nodes = {node["id"]: node for node in left["nodes"]}
    right_nodes = {node["id"]: node for node in right["nodes"]}
    left_edges = {edge["id"]: edge for edge in left["edges"]}
    right_edges = {edge["id"]: edge for edge in right["edges"]}

    for left_id, right_id in mapping["nodes"].items():
        if left_id not in left_nodes or right_id not in right_nodes:
            raise GraphValidationError(f"Mapowanie węzłów {left_id} do {right_id} wskazuje brakujący element.")
        if not relabel and left_nodes[left_id]["label"] != right_nodes[right_id]["label"]:
            raise GraphValidationError(
                f"Zachowywane węzły {left_id} i {right_id} muszą mieć tę samą etykietę "
                "(albo włącz w produkcji zmianę etykiet)."
            )

    for left_id, right_id in mapping["edges"].items():
        if left_id not in left_edges or right_id not in right_edges:
            raise GraphValidationError(
                f"Mapowanie krawędzi {left_id} do {right_id} wskazuje brakujący element."
            )
        left_edge = left_edges[left_id]
        right_edge = right_edges[right_id]
        if not relabel and left_edge["label"] != right_edge["label"]:
            raise GraphValidationError(
                f"Zachowywane krawędzie {left_id} i {right_id} muszą mieć tę samą etykietę "
                "(albo włącz w produkcji zmianę etykiet)."
            )
        if mapping["nodes"].get(left_edge["source"]) != right_edge["source"] or mapping[
            "nodes"
        ].get(left_edge["target"]) != right_edge["target"]:
            raise GraphValidationError(
                f"Mapowanie krawędzi {left_id} do {right_id} nie zachowuje jej końców."
            )

    return {"left": left, "right": right, "mapping": mapping, "relabel": relabel}


def normalize_match(raw: Any) -> dict[str, dict[str, str]]:
    if not isinstance(raw, dict):
        raise GraphValidationError("Dopasowanie musi być obiektem.")
    result: dict[str, dict[str, str]] = {}
    for key in ("nodeMapping", "edgeMapping"):
        values = raw.get(key, {})
        if not isinstance(values, dict):
            raise GraphValidationError(f"Pole {key} dopasowania musi być obiektem.")
        result[key] = {
            _require_identifier(left, f"{key}.key"): _require_identifier(right, f"{key}.{left}")
            for left, right in values.items()
        }
    return result


def normalize_production(raw: Any, index: int) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise GraphValidationError(f"Produkcja {index + 1} musi być obiektem.")
    production_id = _require_identifier(raw.get("id", f"P{index + 1}"), f"productions[{index}].id")
    name = raw.get("name", production_id)
    description = raw.get("description", "")
    if not isinstance(name, str) or not isinstance(description, str):
        raise GraphValidationError(f"Nazwa i opis produkcji „{production_id}” muszą być napisami.")
    rule = normalize_rule(raw)
    return {
        "id": production_id,
        "name": name.strip() or production_id,
        "description": description,
        **rule,
    }


CHANGE_KEYS = (
    "deletedNodes",
    "deletedEdges",
    "danglingEdges",
    "addedNodes",
    "addedEdges",
    "preservedNodes",
    "preservedEdges",
)


def _normalize_history_entry(raw: Any, index: int) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise GraphValidationError(f"Wpis historii {index + 1} musi być obiektem.")
    production_id = _require_identifier(raw.get("productionId"), f"history[{index}].productionId")
    production_name = raw.get("productionName", production_id)
    if not isinstance(production_name, str):
        raise GraphValidationError(f"Nazwa produkcji we wpisie historii {index + 1} musi być napisem.")
    raw_changes = raw.get("changes", {})
    if not isinstance(raw_changes, dict):
        raise GraphValidationError(f"Zmiany we wpisie historii {index + 1} muszą być obiektem.")
    changes: dict[str, list[str]] = {}
    for key in CHANGE_KEYS:
        values = raw_changes.get(key, [])
        if not isinstance(values, list) or not all(isinstance(value, str) for value in values):
            raise GraphValidationError(f"Pole {key} we wpisie historii {index + 1} musi być listą napisów.")
        changes[key] = list(values)
    return {
        "id": str(raw.get("id", f"h{index + 1}")),
        "productionId": production_id,
        "productionName": production_name,
        "match": normalize_match(raw.get("match", {})),
        "before": normalize_graph(raw.get("before", {}), f"historii (krok {index + 1}, przed)"),
        "after": normalize_graph(raw.get("after", {}), f"historii (krok {index + 1}, po)"),
        "changes": changes,
    }


def _normalize_scenario(raw: Any, production_ids: set[str]) -> dict[str, Any] | None:
    if raw is None:
        return None
    if not isinstance(raw, dict) or not isinstance(raw.get("steps", []), list):
        raise GraphValidationError("Scenariusz musi być obiektem z listą steps.")
    steps = []
    for index, step in enumerate(raw.get("steps", [])):
        if not isinstance(step, dict):
            raise GraphValidationError(f"Krok scenariusza {index + 1} musi być obiektem.")
        production_id = _require_identifier(step.get("production"), f"scenario.steps[{index}].production")
        if production_id not in production_ids:
            raise GraphValidationError(
                f"Krok scenariusza {index + 1} wskazuje nieistniejącą produkcję „{production_id}”."
            )
        match_index = step.get("match", 0)
        if not isinstance(match_index, int) or isinstance(match_index, bool) or match_index < 0:
            raise GraphValidationError(f"Numer dopasowania w kroku {index + 1} musi być liczbą ≥ 0.")
        expect = step.get("expect", {})
        if not isinstance(expect, dict):
            raise GraphValidationError(f"Oczekiwania w kroku {index + 1} muszą być obiektem.")
        steps.append(
            {
                "production": production_id,
                "match": match_index,
                "apply": bool(step.get("apply", True)),
                "note": str(step.get("note", "")),
                "expect": deepcopy(expect),
            }
        )
    return {"steps": steps}


def normalize_project(raw: Any) -> dict[str, Any]:
    """Validate a whole project; the legacy single-rule format is converted to productions."""
    if not isinstance(raw, dict):
        raise GraphValidationError("Projekt musi być obiektem JSON.")
    graph = normalize_graph(raw.get("graph", {}), "grafie G")

    raw_productions = raw.get("productions")
    if raw_productions is None:
        legacy_rule = raw.get("rule", {})
        if not isinstance(legacy_rule, dict):
            raise GraphValidationError("Reguła musi być obiektem JSON.")
        raw_productions = [{"id": "P1", "name": "P1", **legacy_rule}]
    if not isinstance(raw_productions, list):
        raise GraphValidationError("Pole productions musi być tablicą.")
    productions = [normalize_production(item, index) for index, item in enumerate(raw_productions)]
    if not productions:
        productions = [normalize_production({"id": "P1"}, 0)]
    production_ids = [production["id"] for production in productions]
    if len(set(production_ids)) != len(production_ids):
        raise GraphValidationError("Identyfikatory produkcji muszą być unikalne.")

    active = raw.get("activeProduction", production_ids[0])
    if active not in production_ids:
        active = production_ids[0]

    raw_history = raw.get("history", [])
    if not isinstance(raw_history, list):
        raise GraphValidationError("Historia musi być tablicą.")
    history = [_normalize_history_entry(entry, index) for index, entry in enumerate(raw_history)]
    history_index = raw.get("historyIndex", len(history))
    if not isinstance(history_index, int) or isinstance(history_index, bool):
        raise GraphValidationError("Pole historyIndex musi być liczbą całkowitą.")
    history_index = max(0, min(history_index, len(history)))

    project: dict[str, Any] = {
        "title": str(raw.get("title", "")),
        "description": str(raw.get("description", "")),
        "graph": graph,
        "productions": productions,
        "activeProduction": active,
        "history": history,
        "historyIndex": history_index,
    }
    scenario = _normalize_scenario(raw.get("scenario"), set(production_ids))
    if scenario is not None:
        project["scenario"] = scenario
    return project
