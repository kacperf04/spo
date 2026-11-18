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

    left_nodes = {node["id"]: node for node in left["nodes"]}
    right_nodes = {node["id"]: node for node in right["nodes"]}
    left_edges = {edge["id"]: edge for edge in left["edges"]}
    right_edges = {edge["id"]: edge for edge in right["edges"]}

    for left_id, right_id in mapping["nodes"].items():
        if left_id not in left_nodes or right_id not in right_nodes:
            raise GraphValidationError(f"Mapowanie węzłów {left_id} do {right_id} wskazuje brakujący element.")
        if left_nodes[left_id]["label"] != right_nodes[right_id]["label"]:
            raise GraphValidationError(
                f"Zachowywane węzły {left_id} i {right_id} muszą mieć tę samą etykietę."
            )

    for left_id, right_id in mapping["edges"].items():
        if left_id not in left_edges or right_id not in right_edges:
            raise GraphValidationError(
                f"Mapowanie krawędzi {left_id} do {right_id} wskazuje brakujący element."
            )
        left_edge = left_edges[left_id]
        right_edge = right_edges[right_id]
        if left_edge["label"] != right_edge["label"]:
            raise GraphValidationError(
                f"Zachowywane krawędzie {left_id} i {right_id} muszą mieć tę samą etykietę."
            )
        if mapping["nodes"].get(left_edge["source"]) != right_edge["source"] or mapping[
            "nodes"
        ].get(left_edge["target"]) != right_edge["target"]:
            raise GraphValidationError(
                f"Mapowanie krawędzi {left_id} do {right_id} nie zachowuje jej końców."
            )

    return {"left": left, "right": right, "mapping": mapping}
