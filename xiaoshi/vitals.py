"""用法：python -m xiaoshi.vitals --seeds 20 --years 400

每年末采样，聚落使用该年年初的追踪结果。寿命从创立算起，仅统计已公告
的聚落。仍在的聚落用观测年限作为寿命下限。灭绝后停止采样。
世纪按档案年份 0–99、100–199 等分段。事件类型统计每段出现的不同社会
事件，地名统计在全程首次公告的名字。异音率只在有至少两个聚落的年份计算。
"""
import argparse
import os
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from itertools import combinations, repeat
from statistics import fmean, median, pstdev

from .world import World


EVENT_TYPES = {
    "人们叫那里": "建村",
    "扎下了根，叫": "分村",
    "空了，人都走了或者死了": "弃村",
    "记下了这笔血债": "仇杀",
    "从此世上再没有这个姓": "绝姓",
    "家人从此改姓": "改姓",
    "闹饥荒，饿死了": "饥荒",
    "已经不太听得懂彼此了": "方言分化",
}


def classify(extinct, years, completed, ongoing):
    """寿命记录为 (创立年, 结算年)。基线为前 100 年或前半程，取较短者。

    灭绝优先。每百年至少消失 4 个聚落、其中至少 2/3 不满 10 年、
    且全程最多 1 个聚落撑过 50 年，判为噪音。要判为活，基线结束后
    既要有一个至少维持 50 年的聚落消失，也要有另一个在基线后新建、
    维持至少 50 年且比前者留得更晚的聚落。其余为死水。
    短跑可能还来不及观察到长期更替。
    """
    if extinct is not None:
        return "灭绝"
    durable = [(start, end) for start, end in completed + ongoing if end - start >= 50]
    short = sum(end - start < 10 for start, end in completed)
    if 25 * len(completed) >= years and 3 * short >= 2 * len(completed) and len(durable) <= 1:
        return "噪音"
    baseline = min(100, years // 2)
    first_loss = min((end for start, end in completed if end >= baseline and end - start >= 50), default=None)
    if first_loss is not None and any(start >= baseline and end > first_loss for start, end in durable):
        return "活"
    return "死水"


@dataclass
class Vitals:
    seed: int
    extinct: int | None
    population: float
    population_cv: float
    settlements: float
    max_settlements: int
    median_life: float | None
    durable: int
    durable_losses: int
    clans: float
    final_clans: int
    dialect: float | None
    feud_rate: float
    event_types: list[int]
    new_names: list[int]
    verdict: str


def measure(seed, years):
    world = World(seed)
    populations, counts, clans, dialects = [], [], [], []
    active, completed, names = {}, [], set()
    new_names = []
    extinct = None
    for year in range(years):
        if year % 100 == 0:
            new_names.append(0)
        for _ in range(12):
            world.step()
            if not world.people:
                extinct = (world.month - 1) // 12
                break

        announced = {sid: s for sid, s in world.settlements.items() if s["announced"]}
        for s in announced.values():
            if s["name"] not in names:
                names.add(s["name"])
                new_names[-1] += 1
        completed.extend((founded, year) for sid, founded in active.items() if sid not in announced)
        active = {sid: s["founded"] for sid, s in announced.items()}

        populations.append(len(world.people))
        clans.append(len({p.clan for p in world.people.values()}))
        if extinct is not None:
            counts.append(0)
            completed.extend((founded, extinct) for founded in active.values())
            active.clear()
            break
        counts.append(len(announced))
        if len(announced) >= 2:
            dialects.append(fmean(
                sum(x != y for x, y in zip(a["dialect"], b["dialect"])) / len(a["dialect"])
                for a, b in combinations(announced.values(), 2)
            ))

    ongoing = [(founded, years) for founded in active.values()]
    lifespans = [end - start for start, end in completed + ongoing]
    types = [set() for _ in new_names]
    kills = 0
    for year, line in world.events:
        for marker, kind in EVENT_TYPES.items():
            if marker in line:
                types[year // 100].add(kind)
                kills += kind == "仇杀"
                break

    population = fmean(populations)
    return Vitals(
        seed=seed,
        extinct=extinct,
        population=population,
        population_cv=pstdev(populations) / population if population else 0,
        settlements=fmean(counts),
        max_settlements=max(counts),
        median_life=median(lifespans) if lifespans else None,
        durable=sum(life >= 50 for life in lifespans),
        durable_losses=sum(end - start >= 50 for start, end in completed),
        clans=fmean(clans),
        final_clans=clans[-1],
        dialect=fmean(dialects) if dialects else None,
        feud_rate=kills * 1200 / world.month,
        event_types=[len(kinds) for kinds in types],
        new_names=new_names,
        verdict=classify(extinct, years, completed, ongoing),
    )


def print_report(results, years):
    centuries = (years + 99) // 100
    width = max(7, 2 * centuries - 1)
    print(f"{len(results)} 个世界 × {years} 年（种子 0–{len(results) - 1}，档案始于第 0 年）")
    print("End 灭绝年 | Pop 均值/变异系数 | Villages 公告聚落均值/峰值 | Life 寿命中位数 | 50y 达标数/已消失数")
    print("Clans 均值/末年 | Dialect 异音率 | Feud 仇杀/百年 | Types/Names 各世纪社会事件类型数/首次公告地名数")
    print(f"Seed  End       Pop Villages  Life   50y   Clans Dialect   Feud {'Types':>{width}} {'Names':>{width}}  判定")
    for r in results:
        end = str(r.extinct) if r.extinct is not None else "-"
        life = f"{r.median_life:g}" if r.median_life is not None else "-"
        dialect = f"{r.dialect:.0%}" if r.dialect is not None else "-"
        types = "/".join(map(str, r.event_types)) + "/-" * (centuries - len(r.event_types))
        names = "/".join(map(str, r.new_names)) + "/-" * (centuries - len(r.new_names))
        print(f"{r.seed:>4} {end:>4} {r.population:>5.1f}/{r.population_cv:.2f}"
              f" {r.settlements:>5.1f}/{r.max_settlements:<2} {life:>5} {r.durable:>3}/{r.durable_losses:<1}"
              f" {r.clans:>4.1f}/{r.final_clans:<2} {dialect:>7} {r.feud_rate:>6.1f}"
              f" {types:>{width}} {names:>{width}}  {r.verdict}")

    verdicts = Counter(r.verdict for r in results)
    print("\n判定  " + " | ".join(f"{kind} {verdicts[kind]}" for kind in ("活", "死水", "噪音", "灭绝")))
    print(f"各世界均值  人口 {fmean(r.population for r in results):.1f}"
          f" | 人口变异系数 {fmean(r.population_cv for r in results):.2f}"
          f" | 聚落 {fmean(r.settlements for r in results):.1f}"
          f" | 姓氏 {fmean(r.clans for r in results):.1f}"
          f" | 仇杀/百年 {fmean(r.feud_rate for r in results):.1f}")
    dialects = [r.dialect for r in results if r.dialect is not None]
    if dialects:
        print(f"平均异音率 {fmean(dialects):.1%}（{len(dialects)} 个世界可比较）")
    print(f"至少有一个 50 年聚落的世界 {sum(r.durable > 0 for r in results)}/{len(results)}"
          f" | 50 年聚落合计 {sum(r.durable for r in results)} 个"
          f"，其中已消失 {sum(r.durable_losses for r in results)} 个")
    for century in range(max(len(r.event_types) for r in results)):
        observed = [r for r in results if century < len(r.event_types)]
        start, end = century * 100, min((century + 1) * 100, years) - 1
        print(f"第 {start}–{end} 年（采样到该段的世界 {len(observed)} 个）"
              f"  类型均值 {fmean(r.event_types[century] for r in observed):.2f}"
              f" | 新地名均值 {fmean(r.new_names[century] for r in observed):.2f}")


def main():
    parser = argparse.ArgumentParser(description="运行多个独立世界并汇总体征（不生成编年史）")
    parser.add_argument("--seeds", type=int, default=20, help="从 0 开始的种子数量")
    parser.add_argument("--years", type=int, default=400, help="每个世界最多跑多少年")
    parser.add_argument("--jobs", type=int, default=min(8, os.cpu_count() or 1), help="并行进程数")
    args = parser.parse_args()
    if min(args.seeds, args.years, args.jobs) < 1:
        parser.error("--seeds、--years、--jobs 都必须是正整数")

    seeds = range(args.seeds)
    jobs = min(args.jobs, args.seeds)
    if jobs == 1:
        results = [measure(seed, args.years) for seed in seeds]
    else:
        with ProcessPoolExecutor(max_workers=jobs) as pool:
            results = list(pool.map(measure, seeds, repeat(args.years)))
    print_report(results, args.years)


if __name__ == "__main__":
    main()
