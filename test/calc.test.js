const test = require("node:test");
const assert = require("node:assert/strict");
const { calculate, conversionAt, deriveDecay, payback, formatDuration } = require("../calc.js");

const base = {
  leadsPerMonth: 1000,
  currentMinutes: 240,
  targetMinutes: 30,
  conversionRate: 10,
  closeRate: 20,
  dealValue: 5000,
  decay: 10,
};

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not close to ${expected}`);
}

test("current revenue is leads x conversion x close rate x deal value", () => {
  const result = calculate(base);
  near(result.current.revenue, 1000 * 0.1 * 0.2 * 5000);
});

test("no change in response time means no gap", () => {
  const result = calculate({ ...base, targetMinutes: 240 });
  near(result.monthlyGap, 0);
});

test("halving response time recovers one step of decay", () => {
  near(conversionAt(120, base), 10 / 0.9);
});

test("three halvings compound", () => {
  const result = calculate(base); // 240 to 30 minutes is three halvings
  near(result.target.conversionRate, 10 / Math.pow(0.9, 3));
  near(result.annualGap, result.monthlyGap * 12);
  assert.ok(result.monthlyGap > 0);
});

test("a slower target produces a negative gap", () => {
  const result = calculate({ ...base, targetMinutes: 480 });
  assert.ok(result.monthlyGap < 0);
});

test("zero decay means response time does not matter", () => {
  const result = calculate({ ...base, decay: 0 });
  near(result.monthlyGap, 0);
});

test("conversion never goes above 100 percent", () => {
  const result = calculate({ ...base, conversionRate: 90, decay: 50, targetMinutes: 1 });
  assert.equal(result.target.conversionRate, 100);
});

test("bad inputs are reported, not calculated", () => {
  const result = calculate({ ...base, currentMinutes: 0, closeRate: 140, dealValue: NaN });
  assert.equal(result.ok, false);
  assert.deepEqual(result.problems.map((p) => p.field).sort(), ["closeRate", "currentMinutes", "dealValue"]);
});

test("scenario table covers five response times", () => {
  const result = calculate(base);
  assert.deepEqual(result.scenarios.map((s) => s.minutes), [5, 30, 60, 240, 1440]);
});

test("derived decay matches a known case", () => {
  // One doubling, 10% down to 9%: a 10% loss per doubling.
  near(deriveDecay({ fastMinutes: 30, fastRate: 10, slowMinutes: 60, slowRate: 9 }).decay, 10);
});

test("derived decay round-trips through the model", () => {
  const derived = deriveDecay({ fastMinutes: 5, fastRate: 18, slowMinutes: 240, slowRate: 10 });
  const input = { ...base, currentMinutes: 240, conversionRate: 10, decay: derived.decay };
  near(conversionAt(5, input), 18);
});

test("derived decay rejects data with no loss or a bad order", () => {
  assert.equal(deriveDecay({ fastMinutes: 5, fastRate: 10, slowMinutes: 60, slowRate: 12 }).ok, false);
  assert.equal(deriveDecay({ fastMinutes: 60, fastRate: 10, slowMinutes: 5, slowRate: 8 }).ok, false);
  assert.equal(deriveDecay({ fastMinutes: 5, fastRate: NaN, slowMinutes: 60, slowRate: 8 }).ok, false);
});

test("payback divides the one-time cost by the net monthly gain", () => {
  const result = payback(10000, 30000, 4000);
  near(result.netMonthly, 6000);
  near(result.paybackMonths, 5);
  near(result.firstYearNet, 6000 * 12 - 30000);
});

test("payback is null when running cost eats the gain", () => {
  const result = payback(3000, 10000, 3000);
  assert.equal(result.paybackMonths, null);
  near(result.firstYearNet, -10000);
});

test("payback with no one-time cost is immediate", () => {
  near(payback(5000, 0, 1000).paybackMonths, 0);
});

test("payback rejects negative costs", () => {
  assert.equal(payback(5000, -1, 0).ok, false);
});

test("oversized inputs are rejected so results stay finite", () => {
  const result = calculate({ ...base, leadsPerMonth: 1e300, dealValue: 1e300, currentMinutes: 1e9 });
  assert.equal(result.ok, false);
  assert.deepEqual(result.problems.map((p) => p.field).sort(), ["currentMinutes", "dealValue", "leadsPerMonth"]);
  assert.equal(payback(1000, 1e300, 0).ok, false);
});

test("largest allowed inputs still give finite numbers", () => {
  const result = calculate({ ...base, leadsPerMonth: 1e9, dealValue: 1e12, currentMinutes: 525600, targetMinutes: 1, decay: 90 });
  assert.ok(Number.isFinite(result.annualGap));
});

test("durations are rounded and pluralized", () => {
  assert.equal(formatDuration(5), "5 min");
  assert.equal(formatDuration(2.5), "2.5 min");
  assert.equal(formatDuration(60), "1 hr");
  assert.equal(formatDuration(100), "1.7 hr");
  assert.equal(formatDuration(1440), "1 day");
  assert.equal(formatDuration(2880), "2 days");
  assert.equal(formatDuration(2000), "1.4 days");
});
