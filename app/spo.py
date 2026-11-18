from __future__ import annotations

import csv
import io
from copy import deepcopy
from typing import Any

from .models import GraphValidationError, normalize_graph, normalize_rule


def _attributes_match(pattern: dict[str, Any], candidate: dict[str, Any]) -> bool:
    return all(key in candidate and candidate[key] == value for key, value in pattern.items())


def _element_match(pattern: dict[str, Any], candidate: dict[str, Any]) -> bool:
    return pattern["label"] == candidate["label"] and _attributes_match(
        pattern["attributes"], candidate["attributes"]
    )


def find_matches(raw_graph: Any, raw_left: Any, limit: int = 250) -> dict[str, Any]:
    graph = normalize_graph(raw_graph, "grafie G")
    left = normalize_graph(raw_left, "grafie L")
    limit = max(1, min(int(limit), 1000))

    if not left["nodes"]:
        return {
            "matches": [{"id": "match-1", "nodeMapping": {}, "edgeMapping": {}}],
            "truncated": False,
        }

    g_nodes = {node["id"]: node for node in graph["nodes"]}
    l_nodes = {node["id"]: node for node in left["nodes"]}
    g_edges = graph["edges"]
    l_edges = left["edges"]

    candidates: dict[str, list[str]] = {}
    for left_id, left_node in l_nodes.items():
        candidates[left_id] = [
            graph_id
            for graph_id, graph_node in g_nodes.items()
            if _element_match(left_node, graph_node)
        ]
        if not candidates[left_id]:
            return {"matches": [], "truncated": False}

    incident_count = {
        node_id: sum(edge["source"] == node_id or edge["target"] == node_id for edge in l_edges)
        for node_id in l_nodes
    }
    node_order = sorted(
        l_nodes,
        key=lambda node_id: (len(candidates[node_id]), -incident_count[node_id], node_id),
    )
    matches: list[dict[str, Any]] = []
    truncated = False

    def enumerate_edge_mappings(node_mapping: dict[str, str]) -> None:
        nonlocal truncated
        edge_candidates: dict[str, list[str]] = {}
        for left_edge in l_edges:
            options = [
                graph_edge["id"]
                for graph_edge in g_edges
                if graph_edge["source"] == node_mapping[left_edge["source"]]
                and graph_edge["target"] == node_mapping[left_edge["target"]]
                and _element_match(left_edge, graph_edge)
            ]
            if not options:
                return
            edge_candidates[left_edge["id"]] = options

        edge_order = sorted(edge_candidates, key=lambda edge_id: (len(edge_candidates[edge_id]), edge_id))

        def assign_edge(index: int, edge_mapping: dict[str, str], used: set[str]) -> None:
            nonlocal truncated
            if len(matches) >= limit:
                truncated = True
                return
            if index == len(edge_order):
                matches.append(
                    {
                        "id": f"match-{len(matches) + 1}",
                        "nodeMapping": dict(node_mapping),
                        "edgeMapping": dict(edge_mapping),
                    }
                )
                return
            left_edge_id = edge_order[index]
            for graph_edge_id in edge_candidates[left_edge_id]:
                if graph_edge_id in used:
                    continue
                edge_mapping[left_edge_id] = graph_edge_id
                used.add(graph_edge_id)
                assign_edge(index + 1, edge_mapping, used)
                used.remove(graph_edge_id)
                del edge_mapping[left_edge_id]
                if truncated:
                    return

        assign_edge(0, {}, set())

    def node_mapping_is_still_possible(mapping: dict[str, str]) -> bool:
        for left_edge in l_edges:
            if left_edge["source"] not in mapping or left_edge["target"] not in mapping:
                continue
            if not any(
                graph_edge["source"] == mapping[left_edge["source"]]
                and graph_edge["target"] == mapping[left_edge["target"]]
                and _element_match(left_edge, graph_edge)
                for graph_edge in g_edges
            ):
                return False
        return True

    def assign_node(index: int, mapping: dict[str, str], used: set[str]) -> None:
        nonlocal truncated
        if truncated:
            return
        if index == len(node_order):
            enumerate_edge_mappings(mapping)
            return
        left_node_id = node_order[index]
        for graph_node_id in candidates[left_node_id]:
            if graph_node_id in used:
                continue
            mapping[left_node_id] = graph_node_id
            used.add(graph_node_id)
            if node_mapping_is_still_possible(mapping):
                assign_node(index + 1, mapping, used)
            used.remove(graph_node_id)
            del mapping[left_node_id]
            if truncated:
                return

    assign_node(0, {}, set())
    return {"matches": matches, "truncated": truncated}


def _unique_id(preferred: str, occupied: set[str]) -> str:
    if preferred not in occupied:
        occupied.add(preferred)
        return preferred
    suffix = 2
    while f"{preferred}_{suffix}" in occupied:
        suffix += 1
    result = f"{preferred}_{suffix}"
    occupied.add(result)
    return result


def _verify_selected_match(
    graph: dict[str, Any], left: dict[str, Any], match: Any
) -> dict[str, dict[str, str]]:
    if not isinstance(match, dict):
        raise GraphValidationError("Wybrane dopasowanie musi być obiektem.")
    node_mapping = match.get("nodeMapping", {})
    edge_mapping = match.get("edgeMapping", {})
    if not isinstance(node_mapping, dict) or not isinstance(edge_mapping, dict):
        raise GraphValidationError("Wybrane dopasowanie ma nieprawidłową strukturę.")

    valid = find_matches(graph, left, limit=1000)["matches"]
    if not any(
        candidate["nodeMapping"] == node_mapping and candidate["edgeMapping"] == edge_mapping
        for candidate in valid
    ):
        raise GraphValidationError("Wybrane dopasowanie nie jest już poprawne dla aktualnego grafu.")
    return {"nodes": dict(node_mapping), "edges": dict(edge_mapping)}


def apply_spo(raw_graph: Any, raw_rule: Any, raw_match: Any) -> dict[str, Any]:
    graph = normalize_graph(raw_graph, "grafie G")
    rule = normalize_rule(raw_rule)
    left = rule["left"]
    right = rule["right"]
    rule_mapping = rule["mapping"]
    match = _verify_selected_match(graph, left, raw_match)

    preserved_left_nodes = set(rule_mapping["nodes"])
    preserved_left_edges = set(rule_mapping["edges"])
    deleted_node_ids = {
        match["nodes"][node["id"]]
        for node in left["nodes"]
        if node["id"] not in preserved_left_nodes
    }
    explicitly_deleted_edge_ids = {
        match["edges"][edge["id"]]
        for edge in left["edges"]
        if edge["id"] not in preserved_left_edges
    }

    incident_deleted_edge_ids = {
        edge["id"]
        for edge in graph["edges"]
        if edge["source"] in deleted_node_ids or edge["target"] in deleted_node_ids
    }
    all_deleted_edge_ids = explicitly_deleted_edge_ids | incident_deleted_edge_ids

    result_nodes = [deepcopy(node) for node in graph["nodes"] if node["id"] not in deleted_node_ids]
    result_edges = [deepcopy(edge) for edge in graph["edges"] if edge["id"] not in all_deleted_edge_ids]
    result_nodes_by_id = {node["id"]: node for node in result_nodes}
    result_edges_by_id = {edge["id"]: edge for edge in result_edges}

    right_to_result_nodes = {
        right_id: match["nodes"][left_id]
        for left_id, right_id in rule_mapping["nodes"].items()
    }
    right_to_result_edges = {
        right_id: match["edges"][left_id]
        for left_id, right_id in rule_mapping["edges"].items()
    }

    right_nodes = {node["id"]: node for node in right["nodes"]}
    right_edges = {edge["id"]: edge for edge in right["edges"]}

    for right_id, result_id in right_to_result_nodes.items():
        node = result_nodes_by_id[result_id]
        node["label"] = right_nodes[right_id]["label"]
        node["attributes"] = deepcopy(right_nodes[right_id]["attributes"])

    occupied_node_ids = set(result_nodes_by_id)
    preserved_positions = []
    for left_id, right_id in rule_mapping["nodes"].items():
        left_node = next(node for node in left["nodes"] if node["id"] == left_id)
        graph_node = result_nodes_by_id[match["nodes"][left_id]]
        preserved_positions.append(
            (
                graph_node["position"]["x"] - left_node["position"]["x"],
                graph_node["position"]["y"] - left_node["position"]["y"],
            )
        )
    if preserved_positions:
        offset_x = sum(value[0] for value in preserved_positions) / len(preserved_positions)
        offset_y = sum(value[1] for value in preserved_positions) / len(preserved_positions)
    else:
        offset_x = max((node["position"]["x"] for node in result_nodes), default=0) + 170
        offset_y = 80

    added_node_ids: list[str] = []
    for right_node in right["nodes"]:
        if right_node["id"] in right_to_result_nodes:
            continue
        result_id = _unique_id(right_node["id"], occupied_node_ids)
        new_node = deepcopy(right_node)
        new_node["id"] = result_id
        new_node["position"] = {
            "x": right_node["position"]["x"] + offset_x,
            "y": right_node["position"]["y"] + offset_y,
        }
        result_nodes.append(new_node)
        result_nodes_by_id[result_id] = new_node
        right_to_result_nodes[right_node["id"]] = result_id
        added_node_ids.append(result_id)

    for right_id, result_id in right_to_result_edges.items():
        edge = result_edges_by_id.get(result_id)
        if edge is None:
            raise GraphValidationError("Zachowywana krawędź została usunięta razem z wierzchołkiem.")
        right_edge = right_edges[right_id]
        edge["label"] = right_edge["label"]
        edge["attributes"] = deepcopy(right_edge["attributes"])

    occupied_edge_ids = set(result_edges_by_id)
    added_edge_ids: list[str] = []
    for right_edge in right["edges"]:
        if right_edge["id"] in right_to_result_edges:
            continue
        result_id = _unique_id(right_edge["id"], occupied_edge_ids)
        new_edge = deepcopy(right_edge)
        new_edge["id"] = result_id
        new_edge["source"] = right_to_result_nodes[right_edge["source"]]
        new_edge["target"] = right_to_result_nodes[right_edge["target"]]
        result_edges.append(new_edge)
        result_edges_by_id[result_id] = new_edge
        right_to_result_edges[right_edge["id"]] = result_id
        added_edge_ids.append(result_id)

    return {
        "graph": {"nodes": result_nodes, "edges": result_edges},
        "changes": {
            "deletedNodes": sorted(deleted_node_ids),
            "deletedEdges": sorted(all_deleted_edge_ids),
            "addedNodes": added_node_ids,
            "addedEdges": added_edge_ids,
        },
    }


def adjacency_matrix_csv(raw_graph: Any) -> str:
    graph = normalize_graph(raw_graph, "eksportowanym grafie")
    node_ids = [node["id"] for node in graph["nodes"]]
    index = {node_id: position for position, node_id in enumerate(node_ids)}
    matrix = [[0 for _ in node_ids] for _ in node_ids]
    for edge in graph["edges"]:
        matrix[index[edge["source"]]][index[edge["target"]]] += 1

    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["id", *node_ids])
    for node_id, row in zip(node_ids, matrix, strict=True):
        writer.writerow([node_id, *row])
    return output.getvalue()

