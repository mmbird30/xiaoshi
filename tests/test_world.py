import unittest

from xiaoshi.world import World


def run(seed, years):
    w = World(seed)
    while w.year < years:
        w.step()
    return w


class WorldTest(unittest.TestCase):
    def test_same_seed_same_history(self):
        self.assertEqual(run(5, 40).events, run(5, 40).events)

    def test_world_grows_a_history(self):
        w = run(3, 120)
        self.assertTrue(w.people, "世界不该在 120 年内灭绝")
        self.assertTrue(any("扎下了根" in line for _, line in w.events), "应该有人出走建立新聚落")


if __name__ == "__main__":
    unittest.main()
