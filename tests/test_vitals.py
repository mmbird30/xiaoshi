import unittest

from xiaoshi.vitals import classify


class VitalsTest(unittest.TestCase):
    def test_world_classification(self):
        churn = [(year, year + 9) for year in range(0, 400, 25)]
        cases = (
            (0, churn, [], "灭绝"),
            (None, churn, [], "噪音"),
            (None, [], [(0, 400)], "死水"),
            (None, [(100, 150)], [], "死水"),
            (None, [(0, 150)], [(351, 400)], "死水"),
            (None, [(0, 150)], [(350, 400)], "活"),
        )
        for extinct, completed, ongoing, expected in cases:
            with self.subTest(expected=expected, ongoing=ongoing):
                self.assertEqual(classify(extinct, 400, completed, ongoing), expected)
