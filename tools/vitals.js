// 用法：node tools/vitals.js --seeds 20 --years 400
const { parseArgs } = require("node:util");
const { World } = require("../web/world.js");

const EVENT_TYPES = new Set(["found", "split", "abandon", "kill", "extinct", "rename", "famine", "dialect"]);
const VERDICTS = ["活", "死水", "噪音", "灭绝"];

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function fixed(value, digits) {
  // Python 在恰好一半时舍入到偶数。先乘 2 的幂，以辨别浮点数是否真的正好一半。
  const binary = value * 2 ** (digits + 1);
  const doubled = binary * 5 ** digits;
  if (Number.isSafeInteger(binary) && Number.isSafeInteger(doubled) && doubled % 4 === 1) {
    value = (doubled - 1) / (2 * 10 ** digits);
  }
  return value.toFixed(digits);
}

// 寿命记录为 [创立年, 结算年]。灭绝优先。
// 消失聚落每百年至少 4 个，其中至少 2/3 不满 10 年，且全程最多 1 个聚落
// 达到 50 年，判为噪音。活要求基线结束后消失一个至少维持 50 年的聚落，
// 并有另一个基线后新建的聚落维持至少 50 年且留得更晚。其余为死水。
// 基线取前 100 年和前半程中较短者，短跑可能来不及观察长期更替。
function classify(extinct, years, completed, ongoing) {
  if (extinct !== null) return "灭绝";

  const durable = [...completed, ...ongoing].filter(([start, end]) => end - start >= 50);
  const short = completed.filter(([start, end]) => end - start < 10).length;
  if (25 * completed.length >= years && 3 * short >= 2 * completed.length && durable.length <= 1) {
    return "噪音";
  }

  const baseline = Math.min(100, Math.floor(years / 2));
  let firstLoss = Infinity;
  for (const [start, end] of completed) {
    if (end >= baseline && end - start >= 50) firstLoss = Math.min(firstLoss, end);
  }
  return durable.some(([start, end]) => start >= baseline && end > firstLoss) ? "活" : "死水";
}

function measure(seed, years) {
  const world = new World(seed);
  const populations = [];
  const counts = [];
  const clans = [];
  const dialects = [];
  const completed = [];
  const names = new Set();
  const newNames = [];
  let active = new Map();
  let extinct = null;

  // 每年末采样。聚落使用年初的追踪结果，仅统计已公告的聚落。
  for (let year = 0; year < years; year++) {
    if (year % 100 === 0) newNames.push(0);
    for (let month = 0; month < 12; month++) {
      world.step();
      if (world.people.size === 0) {
        extinct = Math.floor((world.month - 1) / 12);
        break;
      }
    }

    const announced = [...world.settlements].filter(([, settlement]) => settlement.announced);
    const nextActive = new Map();
    for (const [id, settlement] of announced) {
      nextActive.set(id, settlement.founded);
      if (!names.has(settlement.name)) {
        names.add(settlement.name);
        newNames[newNames.length - 1]++;
      }
    }
    for (const [id, founded] of active) {
      if (!nextActive.has(id)) completed.push([founded, year]);
    }
    active = nextActive;

    populations.push(world.people.size);
    clans.push(new Set([...world.people.values()].map(person => person.clan)).size);
    if (extinct !== null) {
      counts.push(0);
      for (const founded of active.values()) completed.push([founded, extinct]);
      active.clear();
      break;
    }

    counts.push(announced.length);
    // 每年先对聚落两两计算异音率，再汇总有至少两个聚落的年份。
    if (announced.length >= 2) {
      let distance = 0;
      let pairs = 0;
      for (let i = 0; i < announced.length; i++) {
        const a = announced[i][1].dialect;
        for (let j = i + 1; j < announced.length; j++) {
          const b = announced[j][1].dialect;
          distance += a.filter((sound, index) => sound !== b[index]).length / a.length;
          pairs++;
        }
      }
      dialects.push(distance / pairs);
    }
  }

  // 仍在的聚落以观测结束时的寿命作为下限。
  const ongoing = [...active.values()].map(founded => [founded, years]);
  const lifespans = [...completed, ...ongoing].map(([start, end]) => end - start).sort((a, b) => a - b);
  const middle = Math.floor(lifespans.length / 2);
  const medianLife = lifespans.length === 0 ? null
    : (lifespans[middle] + lifespans[Math.floor((lifespans.length - 1) / 2)]) / 2;
  const types = newNames.map(() => new Set());
  let kills = 0;
  // 首条 found 是开场定居叙事，Python 从首次公告聚落起才统计建村。
  for (let i = 1; i < world.events.length; i++) {
    const { year, kind } = world.events[i];
    if (EVENT_TYPES.has(kind)) types[Math.floor(year / 100)].add(kind);
    if (kind === "kill") kills++;
  }

  const population = mean(populations);
  return {
    seed,
    extinct,
    population,
    populationCv: population ? Math.sqrt(mean(populations.map(count => (count - population) ** 2))) / population : 0,
    settlements: mean(counts),
    maxSettlements: counts.reduce((max, count) => Math.max(max, count), 0),
    medianLife,
    durable: lifespans.filter(life => life >= 50).length,
    durableLosses: completed.filter(([start, end]) => end - start >= 50).length,
    clans: mean(clans),
    finalClans: clans[clans.length - 1],
    dialect: dialects.length ? mean(dialects) : null,
    feudRate: kills * 1200 / world.month,
    eventTypes: types.map(kinds => kinds.size),
    newNames,
    verdict: classify(extinct, years, completed, ongoing),
  };
}

function printReport(results, years) {
  const centuries = Math.ceil(years / 100);
  const width = Math.max(7, 2 * centuries - 1);
  const right = (value, size) => String(value).padStart(size);
  const left = (value, size) => String(value).padEnd(size);
  const centuryColumns = values => right(values.join("/") + "/-".repeat(centuries - values.length), width);
  const average = (field, digits) => fixed(mean(results.map(result => result[field])), digits);

  console.log(`${results.length} 个世界 × ${years} 年（种子 0–${results.length - 1}，档案始于第 0 年）`);
  console.log("End 灭绝年 | Pop 均值/变异系数 | Villages 公告聚落均值/峰值 | Life 寿命中位数 | 50y 达标数/已消失数");
  console.log("Clans 均值/末年 | Dialect 异音率 | Feud 仇杀/百年 | Types/Names 各世纪社会事件类型数/首次公告地名数");
  console.log(`Seed  End       Pop Villages  Life   50y   Clans Dialect   Feud ${right("Types", width)} ${right("Names", width)}  判定`);
  for (const r of results) {
    const dialect = r.dialect === null ? "-" : `${fixed(r.dialect * 100, 0)}%`;
    console.log(`${right(r.seed, 4)} ${right(r.extinct ?? "-", 4)} ${right(fixed(r.population, 1), 5)}/${fixed(r.populationCv, 2)}`
      + ` ${right(fixed(r.settlements, 1), 5)}/${left(r.maxSettlements, 2)} ${right(r.medianLife ?? "-", 5)} ${right(r.durable, 3)}/${r.durableLosses}`
      + ` ${right(fixed(r.clans, 1), 4)}/${left(r.finalClans, 2)} ${right(dialect, 7)} ${right(fixed(r.feudRate, 1), 6)}`
      + ` ${centuryColumns(r.eventTypes)} ${centuryColumns(r.newNames)}  ${r.verdict}`);
  }

  console.log("\n判定  " + VERDICTS.map(kind => `${kind} ${results.filter(r => r.verdict === kind).length}`).join(" | "));
  console.log(`各世界均值  人口 ${average("population", 1)} | 人口变异系数 ${average("populationCv", 2)}`
    + ` | 聚落 ${average("settlements", 1)} | 姓氏 ${average("clans", 1)} | 仇杀/百年 ${average("feudRate", 1)}`);
  const dialects = results.map(r => r.dialect).filter(dialect => dialect !== null);
  if (dialects.length) {
    console.log(`平均异音率 ${fixed(mean(dialects) * 100, 1)}%（${dialects.length} 个世界可比较）`);
  }
  console.log(`至少有一个 50 年聚落的世界 ${results.filter(r => r.durable > 0).length}/${results.length}`
    + ` | 50 年聚落合计 ${results.reduce((sum, r) => sum + r.durable, 0)} 个`
    + `，其中已消失 ${results.reduce((sum, r) => sum + r.durableLosses, 0)} 个`);
  for (let century = 0; century < centuries; century++) {
    const observed = results.filter(r => century < r.eventTypes.length);
    if (!observed.length) break;
    const start = century * 100;
    const end = Math.min(start + 100, years) - 1;
    console.log(`第 ${start}–${end} 年（采样到该段的世界 ${observed.length} 个）`
      + `  类型均值 ${fixed(mean(observed.map(r => r.eventTypes[century])), 2)}`
      + ` | 新地名均值 ${fixed(mean(observed.map(r => r.newNames[century])), 2)}`);
  }
}

function main() {
  let seeds;
  let years;
  try {
    const { values } = parseArgs({
      options: {
        seeds: { type: "string", default: "20" },
        years: { type: "string", default: "400" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help) {
      console.log("用法：node tools/vitals.js [--seeds 20] [--years 400]");
      console.log("运行多个独立世界并汇总体征（不生成编年史）。种子从 0 开始。");
      return;
    }
    seeds = Number(values.seeds);
    years = Number(values.years);
    if (![values.seeds, values.years].every(value => /^\+?\d+$/.test(value))
      || ![seeds, years].every(value => Number.isSafeInteger(value) && value > 0)) {
      throw new Error("--seeds、--years 都必须是正整数");
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }

  const results = [];
  for (let seed = 0; seed < seeds; seed++) results.push(measure(seed, years));
  printReport(results, years);
}

if (require.main === module) main();
module.exports = { classify };
