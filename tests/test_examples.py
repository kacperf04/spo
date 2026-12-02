import copy
import unittest

from app.examples import example_ids, load_example, run_scenario


class ExampleScenarioTests(unittest.TestCase):
    """Every ready-made example in examples/ must behave exactly as its scenario says."""

    def test_there_are_examples(self):
        self.assertGreaterEqual(len(example_ids()), 5)

    def test_every_example_scenario_passes(self):
        for example_id in example_ids():
            with self.subTest(example=example_id):
                project = load_example(example_id)
                reports = run_scenario(project)
                self.assertTrue(reports, "przykład nie ma scenariusza")
                for report in reports:
                    self.assertTrue(report["ok"], f"krok {report['step']}: {report['message']}")

    def test_checker_detects_a_wrong_expectation(self):
        project = copy.deepcopy(load_example("01-podstawowa-zamiana"))
        project["scenario"]["steps"][0]["expect"]["matches"] = 5
        reports = run_scenario(project)
        self.assertFalse(reports[0]["ok"])


if __name__ == "__main__":
    unittest.main()
