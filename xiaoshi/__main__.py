"""用法：python -m xiaoshi [--years 100] [--dir worlds/default] [--seed 0] [--era 20] [--no-ai]

世界会存档在 --dir 里，每次运行都从上次停下的地方接着过日子。
"""
import argparse
import pickle
from pathlib import Path

from .historian import write_chapter
from .world import World


def main():
    ap = argparse.ArgumentParser(prog="xiaoshi")
    ap.add_argument("--years", type=int, default=100)
    ap.add_argument("--dir", default="worlds/default")
    ap.add_argument("--seed", type=int, default=0, help="只在新建世界时有用")
    ap.add_argument("--era", type=int, default=20, help="史官每多少年写一章")
    ap.add_argument("--no-ai", action="store_true", help="不请 AI 史官，直接用档案")
    args = ap.parse_args()

    d = Path(args.dir)
    d.mkdir(parents=True, exist_ok=True)
    save = d / "world.pkl"
    # shortcut: pickle 只适合读自己的存档，要分享世界时换成 JSON
    world = pickle.loads(save.read_bytes()) if save.exists() else World(args.seed)
    chronicle = d / "chronicle.md"
    prev = chronicle.read_text(encoding="utf-8").rsplit("\n## ", 1)[-1] if chronicle.exists() else ""

    end = world.year + args.years
    while world.year < end:
        a = world.year
        b = min(a + args.era, end)
        start = len(world.events)
        while world.year < b and world.people:
            world.step()
        era_events = world.events[start:]
        with open(d / "archive.md", "a", encoding="utf-8") as f:
            f.writelines(f"第{y}年：{line}\n" for y, line in era_events)
        prev = write_chapter(era_events, a, b, prev, use_ai=not args.no_ai)
        with open(chronicle, "a", encoding="utf-8") as f:
            f.write(f"\n## 第{a}–{b}年\n\n{prev}\n")
        save.write_bytes(pickle.dumps(world))
        print(f"第{b}年  人口{len(world.people)}  聚落{len(world.settlements)}  本章档案{len(era_events)}条")
        if not world.people:
            print("所有人都死了。世界安静了。")
            break


if __name__ == "__main__":
    main()
