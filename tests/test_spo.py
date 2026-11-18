import unittest

from app.models import GraphValidationError, normalize_rule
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

    def test_rejects_a_stale_or_fabricated_match(self):
        graph = {"nodes": [node("a", "A")], "edges": []}
        left = {"nodes": [node("la", "A")], "edges": []}
        right = {"nodes": [node("ra", "A")], "edges": []}
        rule = {"left": left, "right": right, "mapping": {"nodes": {"la": "ra"}, "edges": {}}}
        with self.assertRaises(GraphValidationError):
            apply_spo(graph, rule, {"nodeMapping": {"la": "missing"}, "edgeMapping": {}})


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

