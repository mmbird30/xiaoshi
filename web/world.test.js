// 运行：node --test web/
const test = require("node:test");
const assert = require("node:assert");
const { World } = require("./world.js");

const run = (w, years) => { const end = w.year + years; while (w.year < end) w.step(); return w; };

test("同一个种子，长出同一段历史", () => {
  assert.deepStrictEqual(run(new World(5), 40).events, run(new World(5), 40).events);
});

test("世界会长出历史，而不是很快灭绝", () => {
  const w = run(new World(3), 150);
  assert.ok(w.people.size > 0);
  assert.ok(w.events.some(e => e.kind === "split"), "应该有人出走建立新聚落");
});

test("存档读档后，历史和没中断时一模一样", () => {
  const a = run(new World(7), 60);
  const b = World.fromJSON(JSON.parse(JSON.stringify(a)));
  run(a, 60);
  run(b, 60);
  assert.deepStrictEqual(b.events, a.events);
  assert.strictEqual(b.people.size, a.people.size);
});

test("神之手会改变世界，并被写进档案", () => {
  const w = run(new World(1), 20);
  const [p] = w.people.values();
  const before = w.food[p.y][p.x];
  assert.ok(w.bless(p.x, p.y));
  assert.ok(w.food[p.y][p.x] > before || w.food[p.y][p.x] === 30);
  assert.ok(w.weather(0, "drought"));
  assert.strictEqual(w.rain[0], 0.15);
  assert.ok(!w.weather(9, "rain"));
  const n = w.people.size;
  assert.ok(w.stranger(p.x, p.y));
  assert.strictEqual(w.people.size, n + 4);
  const clans = w.clanStats().map(c => c.clan);
  assert.ok(w.reconcile(clans[0], clans[1]));
  assert.ok(w.relation(clans[0], clans[1]) >= 0.5);
  assert.ok(!w.reconcile(clans[0], clans[0]));
  assert.strictEqual(w.events.filter(e => e.kind === "god").length, 4);
});

test("年初改的天气，不会被当年的自然天气盖掉", () => {
  const w = run(new World(3), 5);
  assert.strictEqual(w.month % 12, 0);
  w.weather(0, "drought");
  w.step();
  assert.strictEqual(w.rain[0], 0.15);
});
