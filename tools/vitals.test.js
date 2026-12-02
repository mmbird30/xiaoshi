const test = require("node:test");
const assert = require("node:assert/strict");
const { classify } = require("./vitals.js");

const churn = Array.from({ length: 16 }, (_, index) => [index * 25, index * 25 + 9]);
const cases = [
  ["灭绝优先，即使第 0 年就灭绝", 0, churn, [], "灭绝"],
  ["短命聚落频繁消失", null, churn, [], "噪音"],
  ["只有一个始终存在的聚落", null, [], [[0, 400]], "死水"],
  ["长期聚落消失，但没有后继", null, [[100, 150]], [], "死水"],
  ["后继聚落只维持 49 年", null, [[0, 150]], [[351, 400]], "死水"],
  ["后继聚落恰好维持 50 年", null, [[0, 150]], [[350, 400]], "活"],
];

for (const [name, extinct, completed, ongoing, expected] of cases) {
  test(name, () => assert.equal(classify(extinct, 400, completed, ongoing), expected));
}
