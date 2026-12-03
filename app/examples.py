"""Ready-made demonstration projects and the checker that verifies their scenarios.

Every file in ``examples/`` is a full project (graph G, productions, optional
scenario). A scenario is a list of steps: which production to use, which match
to pick and what result to expect. The same checker is used by the unit tests
and by the "Uruchom testy" button in the application.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from .models import GraphValidationError, normalize_project
from .spo import apply_spo, find_matches

EXAMPLES_ROOT = Path(__file__).resolve().parent.parent / "examples"
EXAMPLE_ID = re.compile(r"^[a-z0-9-]+$")


def _example_path(example_id: str) -> Path:
    if not EXAMPLE_ID.match(example_id):
        raise GraphValidationError("Nieprawidłowy identyfikator przykładu.")
    path = EXAMPLES_ROOT / f"{example_id}.json"
    if not path.is_file():
        raise GraphValidationError(f"Nie ma przykładu „{example_id}”.")
    return path


def example_ids() -> list[str]:
    return sorted(path.stem for path in EXAMPLES_ROOT.glob("*.json"))


def load_example(example_id: str) -> dict[str, Any]:
    raw = json.loads(_example_path(example_id).read_text(encoding="utf-8"))
    return normalize_project(raw)


def list_examples() -> list[dict[str, Any]]:
    items = []
    for example_id in example_ids():
        project = load_example(example_id)
        items.append(
            {
                "id": example_id,
                "title": project["title"] or example_id,
                "description": project["description"],
                "productions": len(project["productions"]),
                "steps": len(project.get("scenario", {}).get("steps", [])),
            }
        )
    return items


def _check(condition: bool, message: str, failures: list[str]) -> None:
    if not condition:
        failures.append(message)


def run_scenario(project: dict[str, Any]) -> list[dict[str, Any]]:
    """Run every scenario step from the initial graph; return one report per step."""
    productions = {production["id"]: production for production in project["productions"]}
    graph = project["graph"]
    reports = []
    for number, step in enumerate(project.get("scenario", {}).get("steps", []), start=1):
        production = productions[step["production"]]
        expect = step["expect"]
        failures: list[str] = []
        found = find_matches(graph, production["left"])["matches"]
        if "matches" in expect:
            _check(
                len(found) == expect["matches"],
                f"oczekiwano {expect['matches']} dopasowań, jest {len(found)}",
                failures,
            )
        if step["apply"] and not failures:
            if step["match"] >= len(found):
                failures.append(f"brak dopasowania nr {step['match'] + 1}")
            else:
                result = apply_spo(graph, production, found[step["match"]])
                graph = result["graph"]
                node_ids = sorted(node["id"] for node in graph["nodes"])
                edge_ids = sorted(edge["id"] for edge in graph["edges"])
                if "nodes" in expect:
                    _check(node_ids == sorted(expect["nodes"]), f"węzły H: {node_ids}", failures)
                if "edges" in expect:
                    _check(edge_ids == sorted(expect["edges"]), f"krawędzie H: {edge_ids}", failures)
                nodes_by_id = {node["id"]: node for node in graph["nodes"]}
                for node_id, attributes in expect.get("attributes", {}).items():
                    actual = nodes_by_id.get(node_id, {}).get("attributes")
                    _check(actual == attributes, f"atrybuty {node_id}: {actual}", failures)
                for key in ("deletedNodes", "deletedEdges", "danglingEdges", "addedNodes", "addedEdges"):
                    if key in expect:
                        actual = sorted(result["changes"][key])
                        _check(actual == sorted(expect[key]), f"{key}: {actual}", failures)
        reports.append(
            {
                "step": number,
                "production": production["name"],
                "note": step["note"],
                "ok": not failures,
                "message": "; ".join(failures) if failures else "zgodnie z oczekiwaniami",
            }
        )
    return reports


def check_all_examples() -> list[dict[str, Any]]:
    results = []
    for example_id in example_ids():
        try:
            project = load_example(example_id)
            steps = run_scenario(project)
            results.append(
                {
                    "id": example_id,
                    "title": project["title"] or example_id,
                    "ok": all(step["ok"] for step in steps),
                    "steps": steps,
                }
            )
        except (GraphValidationError, ValueError, KeyError) as exc:
            results.append({"id": example_id, "title": example_id, "ok": False, "steps": [], "error": str(exc)})
    return results
