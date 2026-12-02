/* 小史的世界：这里只有规则，没有剧情。
 *
 * 每个月，每个人做几件事：觅食、吃饭、分享或偷窃、记仇或记恩、挪地方、生孩子。
 * 每一年，人们互相模仿口音，慢慢原谅彼此，聚落被重新辨认一次。
 * 历史不写在这里，它要自己长出来。
 *
 * 浏览器里是全局 Xiaoshi；在 node 里 require 它。
 */
(function (root) {
  "use strict";
  const W = 24, H = 16;
  const POOL = [..."阿木禾山石云青岚溪桑柏松竹兰月星河川谷原丘泉风雪霜晨夕田芦苇柳梅杏桃李榆枫苔鹿雁鹰鱼"];
  const SURNAMES = [..."林石柯岳江白沈陆顾韩秦苏乔向莫穆蓝殷车葛"];
  const SUFFIX = [..."村坪谷川屯寨湾"];
  const REGIONS = ["西北", "东北", "西南", "东南"];
  const STEPS = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (dx || dy) STEPS.push([dx, dy]);
  const NEAR = STEPS.concat([[0, 0]]);

  const region = (x, y) => Math.floor(2 * x / W) + 2 * Math.floor(2 * y / H);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const key = (x, y) => (x >= 0 && x < W && y >= 0 && y < H ? y * W + x : -1); // 地图外是 -1，查不到任何人

  // 可存档的随机数（mulberry32）：整个世界的命运就是这一个整数
  class Rng {
    constructor(s) { this.s = s >>> 0; }
    random() {
      let t = this.s = (this.s + 0x6D2B79F5) >>> 0;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    uniform(a, b) { return a + (b - a) * this.random(); }
    int(n) { return Math.floor(this.random() * n); }
    randint(a, b) { return a + this.int(b - a + 1); }
    choice(a) { return a[this.int(a.length)]; }
    sample(a, k) {
      const c = a.slice();
      for (let i = 0; i < k; i++) { const j = i + this.int(c.length - i); [c[i], c[j]] = [c[j], c[i]]; }
      return c.slice(0, k);
    }
    shuffle(a) {
      for (let i = a.length - 1; i > 0; i--) { const j = this.int(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
      return a;
    }
    gauss(m, s) { return m + s * Math.sqrt(-2 * Math.log(1 - this.random())) * Math.cos(2 * Math.PI * this.random()); }
  }

  function mostCommon(items) {
    const c = new Map();
    for (const it of items) c.set(it, (c.get(it) || 0) + 1);
    let best = null, n = 0;
    for (const [k, v] of c) if (v > n) { best = k; n = v; }
    return [best, n];
  }

  class Person {
    get name() { return this.clan + this.given; }
  }

  class World {
    constructor(seed = 0) {
      if (seed === null) return; // fromJSON 用
      this.seed = seed;
      const rng = this.rng = new Rng(seed);
      this.month = 0;
      this.nextId = 0;
      // 几块彼此隔开的沃土，中间是荒地：聚落要有地方扎根，也要有地方被隔开
      const blobs = Array.from({ length: 9 }, () =>
        [rng.uniform(0, W), rng.uniform(0, H), rng.uniform(1.0, 2.5), rng.uniform(0.6, 1.2)]);
      this.fert = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) =>
        clamp(blobs.reduce((t, [bx, by, r, s]) => t + s * Math.exp(-((x - bx) ** 2 + (y - by) ** 2) / (2 * r * r)), 0) - 0.15, 0, 1)));
      this.food = this.fert.map(row => row.map(f => f * 5));
      this.rain = [1, 1, 1, 1];
      this.forced = [];          // [区域, 雨量, 年份]：神定下的天气，当年不被自然天气改写
      this.people = new Map();
      this.dead = new Map();
      this.events = [];          // {year, kind, text}：留给史官的档案
      this.settlements = new Map();
      this.home = new Map();     // pid -> sid
      this.nextSid = 0;
      this.splitPairs = new Set();
      this.starved = new Map();  // 今年各聚落饿死的人数

      let fx = 0, fy = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (this.fert[y][x] > this.fert[fy][fx]) { fx = x; fy = y; }
      const dialect = rng.sample(POOL, 6);
      const clans = rng.sample(SURNAMES, 3);
      for (let i = 0; i < 20; i++) this.spawn(clans[i % 3], fx, fy, -rng.randint(5, 35) * 12, dialect.slice(), rng.random(), {}, []);
      this.log("found", `一群二十人的人在${REGIONS[region(fx, fy)]}最肥沃的土地上住了下来，他们有三个姓：${clans.join("、")}。`);
    }

    get year() { return Math.floor(this.month / 12); }
    log(kind, text) { this.events.push({ year: this.year, kind, text }); }
    age(p) { return (this.month - p.born) / 12; }
    op(p, clan) { return clan === p.clan ? 1 : (p.opinion[clan] || 0); }
    bump(p, clan, d) { if (clan !== p.clan) p.opinion[clan] = clamp((p.opinion[clan] || 0) + d, -3, 3); }

    spawn(clan, x, y, born, dialect, generosity, opinion, parents) {
      const p = Object.assign(new Person(), {
        id: this.nextId++, clan, given: this.rng.sample(dialect, 2).join(""), x, y, born,
        dialect,            // 6 个音节，就是这个人的口音
        generosity,         // 0..1，天性里有多愿意分享
        opinion,            // 姓氏 -> 好感，负数就是仇
        parents, food: 3, starving: 0,
      });
      this.people.set(p.id, p);
      return p;
    }

    // ---- 每个月 ----

    step() {
      if (this.month % 12 === 0) this.newYear();
      const season = this.month % 12;
      if (season >= 2 && season <= 9) { // 生长季，冬天什么也不长，得靠存粮
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const f = this.fert[y][x];
          this.food[y][x] = Math.min(f * 30, this.food[y][x] + 3 * f * this.rain[region(x, y)]);
        }
      }
      const everyone = this.rng.shuffle([...this.people.values()]);
      const tiles = this.byTile(everyone);
      for (const p of everyone) if (this.people.has(p.id)) this.act(p, tiles);
      this.month++;
    }

    byTile(people) {
      const tiles = new Map();
      for (const p of people) {
        const k = key(p.x, p.y);
        if (!tiles.has(k)) tiles.set(k, []);
        tiles.get(k).push(p);
      }
      return tiles;
    }

    act(p, tiles) {
      const rng = this.rng, age = this.age(p);
      const at = (x, y) => tiles.get(key(x, y)) || [];
      const q = age < 5 ? 0.03 : age < 50 ? 0.008 : 0.04 + (age - 50) * 0.015;
      if (rng.random() < q / 12) return this.die(p, "老死");

      // 觅食、吃饭
      const got = Math.max(0, Math.min(this.food[p.y][p.x], 1.5, 6 - p.food));
      this.food[p.y][p.x] -= got;
      p.food += got - 1;
      if (p.food < 0) {
        p.food = 0;
        if (++p.starving >= 3) return this.die(p, "饿死");
      } else p.starving = 0;

      const mates = at(p.x, p.y).filter(o => o !== p && this.people.has(o.id));

      // 分享：给了的人被记住，不给的人也被记住
      for (const o of mates) {
        if (o.starving && p.food > 2) {
          if (rng.random() < p.generosity + 0.3 * this.op(p, o.clan)) {
            p.food -= 1; o.food += 1;
            this.bump(o, p.clan, 0.1);
          } else this.bump(o, p.clan, -0.05);
        }
      }

      // 偷：饿极了的人会对不喜欢的姓下手
      if (p.starving) {
        const victims = mates.filter(o => o.food > 2 && this.op(p, o.clan) < 0.3);
        if (victims.length) {
          const o = rng.choice(victims);
          o.food -= 1.5; p.food += 1.5;
          this.bump(o, p.clan, -0.3);
        }
      }

      // 仇杀：仇深到一定程度，碰面就可能出人命，然后整个姓都会记住
      for (const o of mates) {
        if (this.people.has(o.id) && this.op(p, o.clan) < -1 && rng.random() < 0.05) {
          const [victim, killer] = rng.random() < 0.6 ? [o, p] : [p, o];
          for (const r of this.people.values()) if (r.clan === victim.clan) this.bump(r, killer.clan, -0.5);
          this.die(victim, "被杀", killer);
          if (victim === p) return;
          break;
        }
      }

      // 挪地方：孩子跟着父母，大人找吃的多、人少、合得来的地方
      if (age < 12) {
        const parent = p.parents.map(i => this.people.get(i)).find(Boolean);
        if (parent) this.move(p, parent.x, parent.y, tiles);
      } else {
        const score = (x, y) => {
          const occ = at(x, y);
          let s = this.food[y][x];
          for (const o of occ) if (o !== p) s += 0.5 * this.op(p, o.clan);
          return s / (1 + occ.length);
        };
        // 吃得饱、处得来的人不挪窝；饿了，或身边仇人比亲人多，就望向四格以内最好的地方，朝那边走一步
        if (p.food < 2 || mates.reduce((t, o) => t + (this.people.has(o.id) ? this.op(p, o.clan) : 0), 0) < -1) {
          const here = score(p.x, p.y);
          let bx = p.x, by = p.y, best = -Infinity;
          for (let x = Math.max(0, p.x - 4); x < Math.min(W, p.x + 5); x++)
            for (let y = Math.max(0, p.y - 4); y < Math.min(H, p.y + 5); y++) {
              const s = score(x, y);
              if (s > best) { best = s; bx = x; by = y; }
            }
          if (best > here * 1.3 + 0.2) this.move(p, p.x + Math.sign(bx - p.x), p.y + Math.sign(by - p.y), tiles);
        } else if (rng.random() < 0.01) {
          const [dx, dy] = rng.choice(STEPS);
          this.move(p, clamp(p.x + dx, 0, W - 1), clamp(p.y + dy, 0, H - 1), tiles);
        }
      }

      // 生孩子：要吃得饱、彼此不讨厌、不是近亲
      if (age >= 16 && age <= 45 && p.food > 3 && rng.random() < 0.04) {
        const partners = NEAR.flatMap(([dx, dy]) => at(p.x + dx, p.y + dy)).filter(o =>
          o !== p && this.people.has(o.id) && this.age(o) >= 16 && this.age(o) <= 45 && o.food > 3 &&
          this.op(p, o.clan) > 0 && this.op(o, p.clan) > 0 &&
          !p.parents.includes(o.id) && !o.parents.includes(p.id) && !p.parents.some(i => o.parents.includes(i)));
        if (partners.length) this.birth(p, rng.choice(partners), tiles);
      }
    }

    move(p, x, y, tiles) {
      const from = tiles.get(key(p.x, p.y));
      from.splice(from.indexOf(p), 1);
      p.x = x; p.y = y;
      const k = key(x, y);
      if (!tiles.has(k)) tiles.set(k, []);
      tiles.get(k).push(p);
    }

    birth(a, b, tiles) {
      const rng = this.rng;
      a.food -= 1.5; b.food -= 1.5;
      const dialect = a.dialect.map((s, i) => rng.choice([s, b.dialect[i]]));
      if (rng.random() < 0.3) dialect[rng.int(6)] = rng.choice(POOL); // 每代人都会说错一点点
      const clan = rng.choice([a.clan, b.clan]);
      // 孩子继承父母的恩怨，但淡了两成
      const opinion = {};
      for (const c of new Set([...Object.keys(a.opinion), ...Object.keys(b.opinion)]))
        if (c !== clan) opinion[c] = 0.8 * ((a.opinion[c] || 0) + (b.opinion[c] || 0)) / 2;
      const other = clan === a.clan ? b.clan : a.clan;
      if (other !== clan) opinion[other] = Math.max(opinion[other] || 0, 0.5);
      const generosity = clamp((a.generosity + b.generosity) / 2 + rng.gauss(0, 0.1), 0, 1);
      const child = this.spawn(clan, a.x, a.y, this.month, dialect, generosity, opinion, [a.id, b.id]);
      tiles.get(key(a.x, a.y)).push(child);
    }

    die(p, cause, killer = null) {
      this.people.delete(p.id);
      this.dead.set(p.id, { id: p.id, name: p.name, clan: p.clan, born: Math.floor(p.born / 12), died: this.year,
                            cause, killer: killer && killer.name, parents: p.parents });
      if (cause === "饿死" && this.home.has(p.id)) {
        const sid = this.home.get(p.id);
        this.starved.set(sid, (this.starved.get(sid) || 0) + 1);
      }
      if (killer) this.log("kill", `${killer.name}杀了${p.name}，${p.clan}家记下了这笔血债。`);
      for (const o of this.people.values()) if (o.clan === p.clan) return;
      this.log("extinct", `${p.clan}姓的最后一个人${p.name}${cause}了，从此世上再没有这个姓。`);
    }

    // ---- 每一年 ----

    newYear() {
      const rng = this.rng;
      for (let r = 0; r < 4; r++) {
        const f = this.forced.find(f => f[0] === r && f[2] === this.year);
        if (f) { this.rain[r] = f[1]; continue; }
        this.rain[r] = clamp(this.rain[r] + 0.3 * (1 - this.rain[r]) + rng.gauss(0, 0.2), 0.1, 1.6);
        if (this.rain[r] < 0.4) this.log("drought", `${REGIONS[r]}大旱，雨水不到往年一半。`);
      }

      const tiles = this.byTile(this.people.values());
      for (const p of this.people.values()) {
        // 模仿身边合得来的人说话、待人
        const near = NEAR.flatMap(([dx, dy]) => tiles.get(key(p.x + dx, p.y + dy)) || []).filter(o => o !== p);
        if (near.length) {
          const o = rng.choice(near);
          if (this.op(p, o.clan) > 0 && rng.random() < 0.5) {
            const i = rng.int(6);
            p.dialect[i] = o.dialect[i];
            p.generosity += 0.1 * (o.generosity - p.generosity);
          }
        }
        for (const c in p.opinion) p.opinion[c] *= 0.9; // 时间冲淡恩怨
      }

      if (this.month) {
        for (const [sid, n] of this.starved) {
          const s = this.settlements.get(sid);
          if (s && s.announced && n >= Math.max(3, Math.floor(s.members.size / 10))) this.log("famine", `${s.name}闹饥荒，饿死了${n}个人。`);
        }
      }
      this.starved.clear();
      this.trackSettlements();
      if (this.year % 10 === 0) {
        this.log("census", `（人口${this.people.size}，聚落${this.settlements.size}个，姓氏${this.clanStats().length}个）`);
      }
    }

    trackSettlements() {
      const rng = this.rng;
      const byTile = this.byTile(this.people.values());
      // 相距两格以内的有人格子连成一片，就算一个聚落
      const seen = new Set(), groups = [];
      for (const start of byTile.keys()) {
        if (seen.has(start)) continue;
        seen.add(start);
        const stack = [start], members = [];
        while (stack.length) {
          const k = stack.pop(), x = k % W, y = Math.floor(k / W);
          members.push(...byTile.get(k));
          for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
            const nx = x + dx, ny = y + dy, t = key(nx, ny);
            if (nx >= 0 && nx < W && ny >= 0 && ny < H && byTile.has(t) && !seen.has(t)) { seen.add(t); stack.push(t); }
          }
        }
        if (members.length >= 4) groups.push(members);
      }

      const fresh = new Map(), claimed = new Set();
      groups.sort((a, b) => b.length - a.length);
      for (const members of groups) {
        const [sid, n] = mostCommon(members.filter(p => this.home.has(p.id)).map(p => this.home.get(p.id)));
        const dialect = [0, 1, 2, 3, 4, 5].map(i => mostCommon(members.map(p => p.dialect[i]))[0]);
        const ids = new Set(members.map(p => p.id));
        if (sid !== null && !claimed.has(sid) && n >= 0.4 * members.length) {
          claimed.add(sid);
          fresh.set(sid, { ...this.settlements.get(sid), members: ids, dialect });
          continue;
        }
        const [a, b] = rng.sample(dialect, 2);
        fresh.set(this.nextSid++, {
          name: a + b + rng.choice(SUFFIX), members: ids, dialect, founded: this.year, announced: false,
          where: REGIONS[region(members[0].x, members[0].y)],
          origin: sid !== null ? this.settlements.get(sid).name : null, migrants: n,
        });
      }

      for (const [sid, s] of this.settlements)
        if (!fresh.has(sid) && s.announced) this.log("abandon", `${s.name}空了，人都走了或者死了。`);
      this.settlements = fresh;
      this.home = new Map();
      for (const [sid, s] of fresh) for (const pid of s.members) this.home.set(pid, sid);
      // 撑过三年的人群才算真的扎下了根，史官才记它
      for (const s of fresh.values()) {
        if (!s.announced && this.year - s.founded >= 3) { s.announced = true; this.announce(s); }
      }

      const sids = [...fresh.keys()].filter(k => fresh.get(k).announced && this.year - fresh.get(k).founded >= 10).sort((a, b) => a - b);
      for (let i = 0; i < sids.length; i++) for (const b of sids.slice(i + 1)) {
        const A = fresh.get(sids[i]), B = fresh.get(b), pair = sids[i] + "," + b;
        if (A.dialect.filter((s, j) => s !== B.dialect[j]).length >= 4 && !this.splitPairs.has(pair)) {
          this.splitPairs.add(pair);
          this.log("dialect", `${A.name}和${B.name}的人说话，已经不太听得懂彼此了。`);
        }
      }
    }

    announce(s) {
      if (!s.origin) return this.log("found", `${s.where}有${s.members.size}个人聚在一起，人们叫那里${s.name}。`);
      this.log("split", `从${s.origin}出来的${s.migrants}个人在${s.where}扎下了根，叫${s.name}。`);
      // 一半的时候，出走的人会改姓，自立一支
      const members = [...s.members].map(i => this.people.get(i));
      const main = mostCommon(members.map(p => p.clan))[0];
      const unused = this.unusedSurnames();
      if (unused.length && this.rng.random() < 0.5) {
        const clan = this.rng.choice(unused);
        for (const p of members) if (p.clan === main) { p.clan = clan; p.opinion[main] = 0.6; }
        for (const p of this.people.values()) if (p.clan === main) p.opinion[clan] = 0.6;
        this.log("rename", `${s.name}的${main}家人从此改姓${clan}。`);
      }
    }

    unusedSurnames() {
      const used = new Set([...this.people.values()].map(p => p.clan));
      return SURNAMES.filter(c => !used.has(c));
    }

    // ---- 给界面看的 ----

    clanStats() {
      const c = new Map();
      for (const p of this.people.values()) c.set(p.clan, (c.get(p.clan) || 0) + 1);
      return [...c].map(([clan, count]) => ({ clan, count })).sort((a, b) => b.count - a.count);
    }

    relation(a, b) {
      let t = 0, n = 0;
      for (const p of this.people.values()) if (p.clan === a) { t += this.op(p, b); n++; }
      return n ? t / n : 0;
    }

    // ---- 神之手：每一次插手都会被写进档案 ----

    bless(x, y) {
      for (const [dx, dy] of NEAR) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && nx < W && ny >= 0 && ny < H) this.food[ny][nx] = Math.min(30, this.food[ny][nx] + 15);
      }
      this.log("god", `${REGIONS[region(x, y)]}的原野上，一夜之间长满了能吃的东西。`);
      return true;
    }

    weather(r, kind) {
      if (!(r >= 0 && r < 4) || (kind !== "rain" && kind !== "drought")) return false;
      this.rain[r] = kind === "rain" ? 1.6 : 0.15;
      this.forced = this.forced.filter(f => f[2] === this.year && f[0] !== r).concat([[r, this.rain[r], this.year]]);
      this.log("god", kind === "rain" ? `${REGIONS[r]}忽降甘霖，连月不绝。` : `${REGIONS[r]}烈日当空，滴雨不下。`);
      return true;
    }

    stranger(x, y) {
      const unused = this.unusedSurnames();
      if (!unused.length) return false;
      const clan = this.rng.choice(unused), dialect = this.rng.sample(POOL, 6);
      for (let i = 0; i < 4; i++)
        this.spawn(clan, x, y, this.month - this.rng.randint(18, 35) * 12, dialect.slice(), this.rng.random(), {}, []);
      this.log("god", `四个说着陌生口音的${clan}姓人，来到了${REGIONS[region(x, y)]}。`);
      return true;
    }

    reconcile(a, b) {
      const clans = new Set([...this.people.values()].map(p => p.clan));
      if (a === b || !clans.has(a) || !clans.has(b)) return false;
      for (const p of this.people.values()) {
        if (p.clan === a) p.opinion[b] = Math.max(p.opinion[b] || 0, 0.5);
        if (p.clan === b) p.opinion[a] = Math.max(p.opinion[a] || 0, 0.5);
      }
      this.log("god", `${a}、${b}两家的人在同一夜梦见了对方。醒来以后，旧怨淡了许多。`);
      return true;
    }

    // ---- 存档 ----

    toJSON() {
      return {
        v: 1, seed: this.seed, rng: this.rng.s, month: this.month, nextId: this.nextId,
        fert: this.fert, food: this.food, rain: this.rain, forced: this.forced,
        people: [...this.people.values()].map(p => ({ ...p })), dead: [...this.dead.values()], events: this.events,
        settlements: [...this.settlements].map(([sid, s]) => [sid, { ...s, members: [...s.members] }]),
        home: [...this.home], nextSid: this.nextSid, splitPairs: [...this.splitPairs], starved: [...this.starved],
      };
    }

    static fromJSON(o) {
      if (!o || o.v !== 1) throw new Error("不认识的存档");
      const w = new World(null);
      Object.assign(w, {
        seed: o.seed, rng: new Rng(o.rng), month: o.month, nextId: o.nextId,
        fert: o.fert, food: o.food, rain: o.rain, forced: o.forced || [],
        people: new Map(o.people.map(p => [p.id, Object.assign(new Person(), p)])),
        dead: new Map(o.dead.map(d => [d.id, d])), events: o.events,
        settlements: new Map(o.settlements.map(([sid, s]) => [sid, { ...s, members: new Set(s.members) }])),
        home: new Map(o.home), nextSid: o.nextSid, splitPairs: new Set(o.splitPairs), starved: new Map(o.starved),
      });
      return w;
    }
  }

  const Xiaoshi = { W, H, REGIONS, region, World };
  if (typeof module !== "undefined" && module.exports) module.exports = Xiaoshi;
  root.Xiaoshi = Xiaoshi;
})(typeof globalThis !== "undefined" ? globalThis : this);
