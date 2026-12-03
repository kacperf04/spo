import unittest

from app.models import GraphValidationError, normalize_project, normalize_rule
from app.spo import adjacency_matrix_csv, apply_spo, find_matches


def node(identifier, label, x=100, y=100, attributes=None):
    return {
        "id": identifier,
        "label": label,
        "attributes": attributes or {},
        "position": {"x": x, "y": y},
    }


def edge(identifier, source, target, label="next", attributes=None):
    return {
        "id": identifier,
        "source": source,
        "target": target,
        "label": label,
        "attributes": attributes or {},
    }


class FindMatchesTests(unittest.TestCase):
    def setUp(self):
        self.graph = {
            "nodes": [
                node("a1", "A"), node("b1", "B"), node("c1", "C"),
                node("a2", "A"), node("b2", "B"), node("c2", "C"),
            ],
            "edges": [
                edge("g1", "a1", "b1"), edge("g2", "b1", "c1"),
                edge("g3", "a2", "b2"), edge("g4", "b2", "c2"),
            ],
        }
        self.left = {
            "nodes": [node("la", "A"), node("lb", "B"), node("lc", "C")],
            "edges": [edge("l1", "la", "lb"), edge("l2", "lb", "lc")],
        }

    def test_finds_every_injective_label_preserving_match(self):
        result = find_matches(self.graph, self.left)
        self.assertFalse(result["truncated"])
        self.assertEqual(len(result["matches"]), 2)
        images = {tuple(sorted(match["nodeMapping"].values())) for match in result["matches"]}
        self.assertEqual(images, {("a1", "b1", "c1"), ("a2", "b2", "c2")})

    def test_pattern_attributes_are_matched_as_a_subset(self):
        self.left["nodes"][0]["attributes"] = {"kind": "start"}
        self.graph["nodes"][0]["attributes"] = {"kind": "start", "color": "blue"}
        result = find_matches(self.graph, self.left)
        self.assertEqual(len(result["matches"]), 1)
        self.assertEqual(result["matches"][0]["nodeMapping"]["la"], "a1")


class ApplySPOTests(unittest.TestCase):
    def test_removes_incident_edges_and_adds_right_side(self):
        graph = {
            "nodes": [node("a", "A"), node("b", "B"), node("c", "C"), node("x", "X")],
            "edges": [
                edge("ab", "a", "b"),
                edge("bc", "b", "c"),
                edge("external", "x", "b", "ref"),
            ],
        }
        left = {
            "nodes": [node("la", "A"), node("lb", "B"), node("lc", "C")],
            "edges": [edge("l1", "la", "lb"), edge("l2", "lb", "lc")],
        }
        right = {
            "nodes": [node("ra", "A"), node("rd", "D"), node("rc", "C")],
            "edges": [edge("r1", "ra", "rd"), edge("r2", "rd", "rc")],
        }
        rule = {
            "left": left,
            "right": right,
            "mapping": {"nodes": {"la": "ra", "lc": "rc"}, "edges": {}},
        }
        match = find_matches(graph, left)["matches"][0]
        result = apply_spo(graph, rule, match)

        result_node_ids = {item["id"] for item in result["graph"]["nodes"]}
        result_edge_ids = {item["id"] for item in result["graph"]["edges"]}
        self.assertEqual(result_node_ids, {"a", "c", "x", "rd"})
        self.assertEqual(result_edge_ids, {"r1", "r2"})
        self.assertEqual(result["changes"]["deletedNodes"], ["b"])
        self.assertEqual(result["changes"]["deletedEdges"], ["ab", "bc", "external"])
        self.assertEqual(result["changes"]["danglingEdges"], ["external"])
        self.assertEqual(result["changes"]["preservedNodes"], ["a", "c"])

    def test_preserved_node_keeps_attributes_not_mentioned_in_left_side(self):
        graph = {"nodes": [node("s", "S", attributes={"stan": "on", "kolor": "red"})], "edges": []}
        left = {"nodes": [node("l", "S", attributes={"stan": "on"})], "edges": []}
        right = {"nodes": [node("r", "S", attributes={"stan": "off"})], "edges": []}
        rule = {"left": left, "right": right, "mapping": {"nodes": {"l": "r"}, "edges": {}}}
        match = find_matches(graph, left)["matches"][0]
        result = apply_spo(graph, rule, match)
        self.assertEqual(result["graph"]["nodes"][0]["attributes"], {"stan": "off", "kolor": "red"})

    def test_empty_left_side_always_matches_and_new_ids_do_not_collide(self):
        graph = {"nodes": [node("n", "N")], "edges": []}
        rule = {
            "left": {"nodes": [], "edges": []},
            "right": {"nodes": [node("n", "N")], "edges": []},
            "mapping": {"nodes": {}, "edges": {}},
        }
        match = find_matches(graph, rule["left"])["matches"][0]
        result = apply_spo(graph, rule, match)
        self.assertEqual([item["id"] for item in result["graph"]["nodes"]], ["n", "n_2"])

    def test_rejects_a_stale_or_fabricated_match(self):
        graph = {"nodes": [node("a", "A")], "edges": []}
        left = {"nodes": [node("la", "A")], "edges": []}
        right = {"nodes": [node("ra", "A")], "edges": []}
        rule = {"left": left, "right": right, "mapping": {"nodes": {"la": "ra"}, "edges": {}}}
        with self.assertRaises(GraphValidationError):
            apply_spo(graph, rule, {"nodeMapping": {"la": "missing"}, "edgeMapping": {}})


class TraceTests(unittest.TestCase):
    def test_trace_records_backtracking_and_matches(self):
        graph = {
            "nodes": [node("a1", "A"), node("b1", "B"), node("a2", "A")],
            "edges": [edge("g1", "a1", "b1")],
        }
        left = {"nodes": [node("la", "A"), node("lb", "B")], "edges": [edge("l1", "la", "lb")]}
        result = find_matches(graph, left, trace=True)
        types = [event["type"] for event in result["trace"]]
        self.assertEqual(types[0], "candidates")
        self.assertEqual(types[-1], "done")
        self.assertIn("reject", types)
        self.assertIn("backtrack", types)
        self.assertEqual(types.count("match"), len(result["matches"]))
        rejected = next(event for event in result["trace"] if event["type"] == "reject")
        self.assertEqual((rejected["left"], rejected["graph"], rejected["edge"]), ("la", "a2", "l1"))

    def test_trace_is_omitted_by_default(self):
        result = find_matches({"nodes": [], "edges": []}, {"nodes": [], "edges": []})
        self.assertNotIn("trace", result)


class ProjectTests(unittest.TestCase):
    def test_legacy_single_rule_project_becomes_one_production(self):
        project = normalize_project(
            {
                "graph": {"nodes": [node("a", "A")], "edges": []},
                "rule": {"left": {"nodes": [node("l", "A")]}, "right": {}, "mapping": {}},
            }
        )
        self.assertEqual([item["id"] for item in project["productions"]], ["P1"])
        self.assertEqual(project["activeProduction"], "P1")
        self.assertEqual((project["history"], project["historyIndex"]), ([], 0))

    def test_history_index_is_clamped_and_production_ids_unique(self):
        project = normalize_project({"graph": {}, "productions": [{"id": "P1"}], "historyIndex": 7})
        self.assertEqual(project["historyIndex"], 0)
        with self.assertRaises(GraphValidationError):
            normalize_project({"graph": {}, "productions": [{"id": "P1"}, {"id": "P1"}]})


class ExportTests(unittest.TestCase):
    def test_exports_directed_multigraph_as_count_matrix(self):
        graph = {
            "nodes": [node("A", "A"), node("B", "B")],
            "edges": [
                edge("e1", "A", "B"),
                edge("e2", "A", "B"),
                edge("loop", "B", "B"),
            ],
        }
        self.assertEqual(adjacency_matrix_csv(graph), "id,A,B\nA,0,2\nB,0,1\n")

    def test_rule_mapping_must_preserve_edge_endpoints(self):
        left = {
            "nodes": [node("a", "A"), node("b", "B")],
            "edges": [edge("e", "a", "b")],
        }
        right = {
            "nodes": [node("x", "A"), node("y", "B")],
            "edges": [edge("f", "y", "x")],
        }
        with self.assertRaises(GraphValidationError):
            normalize_rule(
                {
                    "left": left,
                    "right": right,
                    "mapping": {"nodes": {"a": "x", "b": "y"}, "edges": {"e": "f"}},
                }
            )


if __name__ == "__main__":
    unittest.main()

