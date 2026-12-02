"""小史的世界：这里只有规则，没有剧情。

每个月，每个人做几件事：觅食、吃饭、分享或偷窃、记仇或记恩、挪地方、生孩子。
每一年，人们互相模仿口音，慢慢原谅彼此，聚落被重新辨认一次。
历史不写在这里，它要自己长出来。
"""
import math
import random
from collections import Counter, defaultdict

W, H = 24, 16
POOL = "阿木禾山石云青岚溪桑柏松竹兰月星河川谷原丘泉风雪霜晨夕田芦苇柳梅杏桃李榆枫苔鹿雁鹰鱼"
SURNAMES = "林石柯岳江白沈陆顾韩秦苏乔向莫穆蓝殷车葛"
SUFFIX = "村坪谷川屯寨湾"
REGIONS = ["西北", "东北", "西南", "东南"]
STEPS = [(dx, dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1) if dx or dy]


def region(x, y):
    return (2 * x // W) + 2 * (2 * y // H)


class Person:
    def __init__(self, pid, clan, x, y, born, dialect, generosity, opinion, parents, given):
        self.id, self.clan, self.x, self.y, self.born = pid, clan, x, y, born
        self.dialect = dialect          # 6 个音节，就是这个人的口音
        self.generosity = generosity    # 0..1，天性里有多愿意分享
        self.opinion = opinion          # 姓氏 -> 好感，负数就是仇
        self.parents = parents
        self.given = given
        self.food = 3.0
        self.starving = 0

    @property
    def name(self):
        return self.clan + self.given


class World:
    def __init__(self, seed=0):
        self.seed = seed
        self.rng = rng = random.Random(seed)
        self.month = 0
        self.next_id = 0
        # 几块彼此隔开的沃土，中间是荒地：聚落要有地方扎根，也要有地方被隔开
        blobs = [(rng.uniform(0, W), rng.uniform(0, H), rng.uniform(1.0, 2.5), rng.uniform(0.6, 1.2))
                 for _ in range(9)]
        self.fert = [[max(0.0, min(1.0, sum(s * math.exp(-((x - bx) ** 2 + (y - by) ** 2) / (2 * r * r))
                                            for bx, by, r, s in blobs) - 0.15)) for x in range(W)] for y in range(H)]
        self.food = [[f * 5 for f in row] for row in self.fert]
        self.rain = [1.0] * 4
        self.people = {}
        self.events = []            # (year, line)：留给史官的档案
        self.settlements = {}       # sid -> {name, members, dialect, founded}
        self.home = {}              # pid -> sid
        self.next_sid = 0
        self.split_pairs = set()
        self.starved = Counter()    # 今年各聚落饿死的人数

        fx, fy = max(((x, y) for y in range(H) for x in range(W)), key=lambda t: self.fert[t[1]][t[0]])
        dialect = rng.sample(POOL, 6)
        clans = rng.sample(SURNAMES, 3)
        for i in range(20):
            self.spawn(clans[i % 3], fx, fy, -rng.randint(5, 35) * 12, list(dialect), rng.random(), {}, ())
        self.log(f"一群二十人的人在{REGIONS[region(fx, fy)]}最肥沃的土地上住了下来，"
                 f"他们有三个姓：{'、'.join(clans)}。")

    @property
    def year(self):
        return self.month // 12

    def log(self, line):
        self.events.append((self.year, line))

    def spawn(self, clan, x, y, born, dialect, generosity, opinion, parents):
        p = Person(self.next_id, clan, x, y, born, dialect, generosity, opinion, parents,
                   "".join(self.rng.sample(dialect, 2)))
        self.people[p.id] = p
        self.next_id += 1
        return p

    def op(self, p, clan):
        return 1.0 if clan == p.clan else p.opinion.get(clan, 0.0)

    def bump(self, p, clan, d):
        if clan != p.clan:
            p.opinion[clan] = max(-3.0, min(3.0, p.opinion.get(clan, 0.0) + d))

    def age(self, p):
        return (self.month - p.born) / 12

    # ---- 每个月 ----

    def step(self):
        if self.month % 12 == 0:
            self.new_year()
        if 2 <= self.month % 12 <= 9:  # 生长季，冬天什么也不长，得靠存粮
            for y in range(H):
                row, frow = self.food[y], self.fert[y]
                for x in range(W):
                    row[x] = min(frow[x] * 30, row[x] + 3 * frow[x] * self.rain[region(x, y)])
        everyone = list(self.people.values())
        self.rng.shuffle(everyone)
        tiles = defaultdict(list)
        for p in everyone:
            tiles[(p.x, p.y)].append(p)
        for p in everyone:
            if p.id in self.people:
                self.act(p, tiles)
        self.month += 1

    def act(self, p, tiles):
        rng, age = self.rng, self.age(p)
        q = 0.03 if age < 5 else 0.008 if age < 50 else 0.04 + (age - 50) * 0.015
        if rng.random() < q / 12:
            return self.die(p, "老死")

        # 觅食、吃饭
        row = self.food[p.y]
        got = max(0.0, min(row[p.x], 1.5, 6 - p.food))
        row[p.x] -= got
        p.food += got - 1
        if p.food < 0:
            p.food = 0
            p.starving += 1
            if p.starving >= 3:
                return self.die(p, "饿死")
        else:
            p.starving = 0

        mates = [o for o in tiles[(p.x, p.y)] if o is not p and o.id in self.people]

        # 分享：给了的人被记住，不给的人也被记住
        for o in mates:
            if o.starving and p.food > 2:
                if rng.random() < p.generosity + 0.3 * self.op(p, o.clan):
                    p.food -= 1
                    o.food += 1
                    self.bump(o, p.clan, 0.1)
                else:
                    self.bump(o, p.clan, -0.05)

        # 偷：饿极了的人会对不喜欢的姓下手
        if p.starving:
            victims = [o for o in mates if o.food > 2 and self.op(p, o.clan) < 0.3]
            if victims:
                o = rng.choice(victims)
                o.food -= 1.5
                p.food += 1.5
                self.bump(o, p.clan, -0.3)

        # 仇杀：仇深到一定程度，碰面就可能出人命，然后整个姓都会记住
        for o in mates:
            if o.id in self.people and self.op(p, o.clan) < -1 and rng.random() < 0.05:
                victim, killer = (o, p) if rng.random() < 0.6 else (p, o)
                for r in self.people.values():
                    if r.clan == victim.clan:
                        self.bump(r, killer.clan, -0.5)
                self.die(victim, "被杀", killer)
                if victim is p:
                    return
                break

        # 挪地方：孩子跟着父母，大人找吃的多、人少、合得来的地方
        if age < 12:
            parent = next((self.people[i] for i in p.parents if i in self.people), None)
            if parent:
                self.move(p, parent.x, parent.y, tiles)
        else:
            def score(x, y):
                occ = tiles[(x, y)]
                return (self.food[y][x] + 0.5 * sum(self.op(p, o.clan) for o in occ if o is not p)) / (1 + len(occ))
            # 吃得饱、处得来的人不挪窝；饿了，或身边仇人比亲人多，就望向四格以内最好的地方，朝那边走一步
            if p.food < 2 or sum(self.op(p, o.clan) for o in mates if o.id in self.people) < -1:
                here = score(p.x, p.y)
                seen = [(x, y) for x in range(max(0, p.x - 4), min(W, p.x + 5))
                        for y in range(max(0, p.y - 4), min(H, p.y + 5))]
                bx, by = max(seen, key=lambda t: score(*t))
                if score(bx, by) > here * 1.3 + 0.2:
                    self.move(p, p.x + (bx > p.x) - (bx < p.x), p.y + (by > p.y) - (by < p.y), tiles)
            elif rng.random() < 0.01:
                dx, dy = rng.choice(STEPS)
                self.move(p, min(W - 1, max(0, p.x + dx)), min(H - 1, max(0, p.y + dy)), tiles)

        # 生孩子：要吃得饱、彼此不讨厌、不是近亲
        if 16 <= age <= 45 and p.food > 3 and rng.random() < 0.04:
            near = [o for dx, dy in STEPS + [(0, 0)] for o in tiles.get((p.x + dx, p.y + dy), ())]
            partners = [o for o in near if o is not p and o.id in self.people
                        and 16 <= self.age(o) <= 45 and o.food > 3
                        and self.op(p, o.clan) > 0 and self.op(o, p.clan) > 0
                        and o.id not in p.parents and p.id not in o.parents
                        and not set(p.parents) & set(o.parents)]
            if partners:
                self.birth(p, rng.choice(partners), tiles)

    def move(self, p, x, y, tiles):
        tiles[(p.x, p.y)].remove(p)
        p.x, p.y = x, y
        tiles[(x, y)].append(p)

    def birth(self, a, b, tiles):
        rng = self.rng
        a.food -= 1.5
        b.food -= 1.5
        dialect = [rng.choice(pair) for pair in zip(a.dialect, b.dialect)]
        if rng.random() < 0.3:  # 每代人都会说错一点点
            dialect[rng.randrange(6)] = rng.choice(POOL)
        clan = rng.choice((a.clan, b.clan))
        # 孩子继承父母的恩怨，但淡了两成
        opinion = {c: 0.8 * (a.opinion.get(c, 0) + b.opinion.get(c, 0)) / 2
                   for c in set(a.opinion) | set(b.opinion) if c != clan}
        other = b.clan if clan == a.clan else a.clan
        if other != clan:
            opinion[other] = max(opinion.get(other, 0), 0.5)
        generosity = min(1.0, max(0.0, (a.generosity + b.generosity) / 2 + rng.gauss(0, 0.1)))
        child = self.spawn(clan, a.x, a.y, self.month, dialect, generosity, opinion, (a.id, b.id))
        tiles[(a.x, a.y)].append(child)

    def die(self, p, cause, killer=None):
        del self.people[p.id]
        if cause == "饿死" and p.id in self.home:
            self.starved[self.home[p.id]] += 1
        if killer:
            self.log(f"{killer.name}杀了{p.name}，{p.clan}家记下了这笔血债。")
        if not any(o.clan == p.clan for o in self.people.values()):
            self.log(f"{p.clan}姓的最后一个人{p.name}{cause}了，从此世上再没有这个姓。")

    # ---- 每一年 ----

    def new_year(self):
        rng = self.rng
        for r in range(4):
            self.rain[r] = min(1.6, max(0.1, self.rain[r] + 0.3 * (1 - self.rain[r]) + rng.gauss(0, 0.2)))
            if self.rain[r] < 0.4:
                self.log(f"{REGIONS[r]}大旱，雨水不到往年一半。")

        tiles = defaultdict(list)
        for p in self.people.values():
            tiles[(p.x, p.y)].append(p)
        for p in self.people.values():
            # 模仿身边合得来的人说话、待人
            near = [o for dx, dy in STEPS + [(0, 0)] for o in tiles.get((p.x + dx, p.y + dy), ()) if o is not p]
            if near:
                o = rng.choice(near)
                if self.op(p, o.clan) > 0 and rng.random() < 0.5:
                    i = rng.randrange(6)
                    p.dialect[i] = o.dialect[i]
                    p.generosity += 0.1 * (o.generosity - p.generosity)
            # 时间冲淡恩怨
            for c in p.opinion:
                p.opinion[c] *= 0.9

        if self.month:
            for sid, n in self.starved.items():
                if sid in self.settlements and n >= max(3, len(self.settlements[sid]["members"]) // 10):
                    self.log(f"{self.settlements[sid]['name']}闹饥荒，饿死了{n}个人。")
        self.starved.clear()
        self.track_settlements()
        if self.year % 10 == 0:
            clans = {p.clan for p in self.people.values()}
            self.log(f"（人口{len(self.people)}，聚落{len(self.settlements)}个，姓氏{len(clans)}个）")

    def track_settlements(self):
        rng = self.rng
        by_tile = defaultdict(list)
        for p in self.people.values():
            by_tile[(p.x, p.y)].append(p)
        # 相距两格以内的有人格子连成一片，就算一个聚落
        seen, groups = set(), []
        for start in by_tile:
            if start in seen:
                continue
            seen.add(start)
            stack, members = [start], []
            while stack:
                x, y = stack.pop()
                members += by_tile[(x, y)]
                for dx in range(-2, 3):
                    for dy in range(-2, 3):
                        t = (x + dx, y + dy)
                        if t in by_tile and t not in seen:
                            seen.add(t)
                            stack.append(t)
            if len(members) >= 4:
                groups.append(members)

        new, claimed = {}, set()
        for members in sorted(groups, key=len, reverse=True):
            origins = Counter(self.home[p.id] for p in members if p.id in self.home)
            sid, n = origins.most_common(1)[0] if origins else (None, 0)
            dialect = [Counter(p.dialect[i] for p in members).most_common(1)[0][0] for i in range(6)]
            ids = {p.id for p in members}
            if sid is not None and sid not in claimed and n >= 0.4 * len(members):
                claimed.add(sid)
                new[sid] = dict(self.settlements[sid], members=ids, dialect=dialect)
                continue
            a, b = rng.sample(dialect, 2)
            new[self.next_sid] = dict(name=a + b + rng.choice(SUFFIX), members=ids, dialect=dialect,
                                      founded=self.year, announced=False, where=REGIONS[region(members[0].x, members[0].y)],
                                      origin=self.settlements[sid]["name"] if sid is not None else None, migrants=n)
            self.next_sid += 1

        for sid, s in self.settlements.items():
            if sid not in new and s["announced"]:
                self.log(f"{s['name']}空了，人都走了或者死了。")
        self.settlements = new
        self.home = {pid: sid for sid, s in new.items() for pid in s["members"]}
        # 撑过三年的人群才算真的扎下了根，史官才记它
        for s in new.values():
            if not s["announced"] and self.year - s["founded"] >= 3:
                s["announced"] = True
                self.announce(s)

        sids = sorted(k for k, s in new.items() if s["announced"] and self.year - s["founded"] >= 10)
        for i, a in enumerate(sids):
            for b in sids[i + 1:]:
                d = sum(x != y for x, y in zip(new[a]["dialect"], new[b]["dialect"]))
                if d >= 4 and (a, b) not in self.split_pairs:
                    self.split_pairs.add((a, b))
                    self.log(f"{new[a]['name']}和{new[b]['name']}的人说话，已经不太听得懂彼此了。")

    def announce(self, s):
        rng, name = self.rng, s["name"]
        if not s["origin"]:
            return self.log(f"{s['where']}有{len(s['members'])}个人聚在一起，人们叫那里{name}。")
        self.log(f"从{s['origin']}出来的{s['migrants']}个人在{s['where']}扎下了根，叫{name}。")
        # 一半的时候，出走的人会改姓，自立一支
        members = [self.people[i] for i in s["members"]]
        main = Counter(p.clan for p in members).most_common(1)[0][0]
        used = {p.clan for p in self.people.values()}
        fresh = [c for c in SURNAMES if c not in used]
        if fresh and rng.random() < 0.5:
            clan = rng.choice(fresh)
            for p in members:
                if p.clan == main:
                    p.clan = clan
                    p.opinion[main] = 0.6
            for p in self.people.values():
                if p.clan == main:
                    p.opinion[clan] = 0.6
            self.log(f"{name}的{main}家人从此改姓{clan}。")
