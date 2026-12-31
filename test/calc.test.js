const test = require("node:test");
const assert = require("node:assert/strict");
const {
  calculate,
  conversionAt,
  deriveDecay,
  payback,
  formatDuration,
  blend,
  segmentGaps,
  responseStats,
  parseWhen,
  parseStamp,
  minutesBetween,
  responseTimes,
  groupBreakdown,
  arrivalSpan,
  staffingByBlock,
  detectDayFirst,
  arrivalGrid,
  solveTarget,
  erlangC,
  answeredWithin,
  staffing,
  responseBuckets,
  groupExport,
  bucketExport,
  staffingExport,
  timeZones,
  readOffset,
  offsetLabel,
} = require("../calc.js");
const { serialize, parse } = require("../csv.js");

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

test("one group blends to its own response time", () => {
  const result = blend([{ name: "All", leads: 500, minutes: 240 }], 10);
  assert.equal(result.leads, 500);
  near(result.effectiveMinutes, 240);
});

test("a blend sits between its groups and loses the same conversion as the mix", () => {
  const groups = [
    { name: "Day", leads: 700, minutes: 30 },
    { name: "Night", leads: 300, minutes: 720 },
  ];
  const result = blend(groups, 10);
  assert.ok(result.effectiveMinutes > 30 && result.effectiveMinutes < 720);
  const mixed = { ...base, currentMinutes: result.effectiveMinutes, conversionRate: 10 };
  const fast = conversionAt(30, mixed);
  const slow = conversionAt(720, mixed);
  near((700 * fast + 300 * slow) / 1000, 10);
});

test("with no decay a blend is the plain average", () => {
  near(blend([{ leads: 1, minutes: 10 }, { leads: 3, minutes: 50 }], 0).effectiveMinutes, 40);
});

test("a blend refuses bad groups", () => {
  assert.equal(blend([], 10).ok, false);
  assert.equal(blend([{ leads: 5, minutes: 0 }], 10).ok, false);
  assert.equal(blend([{ leads: -1, minutes: 5 }], 10).ok, false);
  assert.equal(blend([{ leads: 0, minutes: 5 }], 10).ok, false);
  assert.equal(blend([{ leads: 5, minutes: 5 }], NaN).ok, false);
});

test("the gaps of the groups add up to the whole gap", () => {
  const groups = [
    { name: "Day", leads: 700, minutes: 30 },
    { name: "Night", leads: 300, minutes: 720 },
  ];
  const mix = blend(groups, 10);
  const input = { ...base, leadsPerMonth: mix.leads, currentMinutes: mix.effectiveMinutes, targetMinutes: 5 };
  const parts = segmentGaps(input, groups);
  near(parts[0].monthlyGap + parts[1].monthlyGap, calculate(input).monthlyGap);
  assert.ok(parts[1].monthlyGap / 300 > parts[0].monthlyGap / 700);
});

test("a group already faster than the target shows a negative gap", () => {
  const groups = [{ name: "Chat", leads: 100, minutes: 2 }, { name: "Form", leads: 100, minutes: 600 }];
  const mix = blend(groups, 10);
  const input = { ...base, leadsPerMonth: mix.leads, currentMinutes: mix.effectiveMinutes, targetMinutes: 5 };
  assert.ok(segmentGaps(input, groups)[0].monthlyGap < 0);
});

test("response time stats give the median, the spread, and the share on target", () => {
  const stats = responseStats([2, 4, 10, 45, 300, 3000, NaN, -1], 5, 10);
  assert.equal(stats.count, 6);
  assert.equal(stats.skipped, 2);
  assert.equal(stats.median, 27.5);
  assert.equal(stats.p90, 3000);
  near(stats.withinTarget, 2 / 6);
  assert.deepEqual(stats.buckets.map((b) => b.count), [2, 1, 1, 0, 1, 1]);
  near(stats.effectiveMinutes, blend([2, 4, 10, 45, 300, 3000].map((m) => ({ leads: 1, minutes: m })), 10).effectiveMinutes);
});

test("response times under a minute count as one minute, and an empty list is refused", () => {
  assert.equal(responseStats([0, 0.2], 5, 10).median, 1);
  assert.equal(responseStats(["x"], 5, 10).ok, false);
});

test("a date and time is read as written, with Monday as day 0", () => {
  // 2 March 2026 is a Monday.
  assert.deepEqual(parseWhen("2026-03-02 09:15"), { day: 0, hour: 9 });
  assert.deepEqual(parseWhen("2026-03-02T09:15:30"), { day: 0, hour: 9 });
  assert.deepEqual(parseWhen("  2026-03-08 23:59  "), { day: 6, hour: 23 });
  assert.deepEqual(parseWhen("3/2/2026 9:15 AM"), { day: 0, hour: 9 });
  assert.deepEqual(parseWhen("3/2/2026 12:05 am"), { day: 0, hour: 0 });
  assert.deepEqual(parseWhen("3/2/2026 12:05 PM"), { day: 0, hour: 12 });
  assert.deepEqual(parseWhen("03/07/2026, 5:40 pm"), { day: 5, hour: 17 });
});

test("a time zone mark does not move the hour", () => {
  assert.deepEqual(parseWhen("2026-03-02T23:30:00Z"), { day: 0, hour: 23 });
  assert.deepEqual(parseWhen("2026-03-02T23:30:00.000+05:30"), { day: 0, hour: 23 });
  assert.deepEqual(parseWhen("2026-03-02 23:30 -0800"), { day: 0, hour: 23 });
});

test("day first dates are read when asked for", () => {
  assert.deepEqual(parseWhen("02/03/2026 09:15", true), { day: 0, hour: 9 });
  assert.deepEqual(parseWhen("02.03.2026 09:15", true), { day: 0, hour: 9 });
  assert.equal(parseWhen("25/03/2026 09:15", false), null);
  assert.deepEqual(parseWhen("25/03/2026 09:15", true), { day: 2, hour: 9 });
});

test("text that is not a date with a time is refused", () => {
  const bad = [
    "",
    "soon",
    "2026-03-02",
    "2026-02-30 10:00",
    "2026-13-01 10:00",
    "2026-03-02 24:00",
    "2026-03-02 10:60",
    "3/2/2026 13:00 PM",
    "3/2/26 10:00",
    "1772442900",
    "<b>2026-03-02 10:00</b>",
    "2026-03-02 10:00 " + "x".repeat(40),
  ];
  for (const text of bad) assert.equal(parseWhen(text), null, `${text} should not parse`);
  assert.equal(parseWhen(undefined), null);
  assert.equal(parseWhen(12), null);
});

test("the date order is worked out from the file", () => {
  assert.equal(detectDayFirst(["3/2/2026 9:00", "4/5/2026 9:00"]), false);
  assert.equal(detectDayFirst(["3/2/2026 9:00", "25/3/2026 9:00"]), true);
  assert.equal(detectDayFirst(["3/25/2026 9:00"]), false);
  assert.equal(detectDayFirst(["25/3/2026 9:00", "3/25/2026 9:00"]), false);
  assert.equal(detectDayFirst(["2026-03-25 09:00", undefined, ""]), false);
});

test("leads are sorted into a day by hour grid with a median and a count", () => {
  const grid = arrivalGrid([
    { when: "2026-03-02 09:05", minutes: 10 },
    { when: "2026-03-02 09:50", minutes: 30 },
    { when: "2026-03-09 09:20", minutes: 20 },
    { when: "2026-03-07 22:10", minutes: 600 },
    { when: "2026-03-07 22:40", minutes: 0.2 },
  ]);
  assert.equal(grid.ok, true);
  assert.equal(grid.used, 5);
  assert.equal(grid.cells.length, 7);
  assert.equal(grid.cells[0].length, 24);
  assert.deepEqual(grid.cells[0][9], { count: 3, median: 20, band: 1 });
  // Times under one minute count as one minute, as in the other stats.
  assert.deepEqual(grid.cells[5][22], { count: 2, median: 300.5, band: 4 });
  assert.deepEqual(grid.cells[3][3], { count: 0, median: null, band: null });
  let total = 0;
  for (const row of grid.cells) for (const cell of row) total += cell.count;
  assert.equal(total, grid.used);
});

test("dates that cannot be read are counted, not dropped quietly", () => {
  const grid = arrivalGrid([
    { when: "2026-03-02 09:05", minutes: 10 },
    { when: "not recorded", minutes: 10 },
    { when: "", minutes: 10 },
    { when: "2026-03-02 09:05", minutes: NaN },
    { when: "nonsense", minutes: NaN },
  ]);
  assert.equal(grid.used, 1);
  assert.equal(grid.badDates, 2);
  assert.equal(grid.skipped, 2);

  const none = arrivalGrid([{ when: "tomorrow", minutes: 10 }]);
  assert.equal(none.ok, false);
  assert.equal(none.badDates, 1);
  assert.match(none.message, /could be read/);
  assert.equal(arrivalGrid([{ when: "2026-03-02 09:05", minutes: NaN }]).ok, false);
  assert.equal(arrivalGrid([]).ok, false);
});

test("the slowest block needs enough leads to matter", () => {
  const records = [];
  // Five leads on Tuesday between 8 am and noon, answered in about an hour.
  for (let i = 0; i < 5; i++) records.push({ when: `2026-03-03 ${8 + (i % 4)}:15`, minutes: 50 + i * 5 });
  // Six leads on Saturday night, answered the next working day.
  for (let i = 0; i < 6; i++) records.push({ when: `2026-03-07 2${i % 4}:30`, minutes: 2000 + i });
  // One very slow lead on Sunday. One lead is not enough to name the block.
  records.push({ when: "2026-03-08 03:00", minutes: 9000 });
  const grid = arrivalGrid(records);
  assert.deepEqual(grid.slowest, { day: 5, dayName: "Saturday", startHour: 20, endHour: 24, median: 2002.5, count: 6 });
  assert.equal(grid.minLeads, 5);

  assert.equal(arrivalGrid(records.slice(0, 4)).slowest, null);
  assert.equal(arrivalGrid(records, { minLeads: 1 }).slowest.dayName, "Sunday");
});

test("a day first file is placed on the right days", () => {
  const grid = arrivalGrid([
    { when: "02/03/2026 09:00", minutes: 10 },
    { when: "25/03/2026 09:00", minutes: 10 },
  ]);
  assert.equal(grid.dayFirst, true);
  assert.equal(grid.cells[0][9].count, 1); // 2 March 2026, a Monday
  assert.equal(grid.cells[2][9].count, 1); // 25 March 2026, a Wednesday
});

test("the target finder gives a response time that reaches the goal when fed back in", () => {
  for (const goal of [1, 2500, 20000, 61000]) {
    const found = solveTarget(base, goal);
    assert.equal(found.ok, true);
    assert.equal(found.reachable, true);
    assert.ok(found.minutes >= 1 && found.minutes < base.currentMinutes);
    const forward = calculate({ ...base, targetMinutes: found.minutes });
    near(forward.monthlyGap, goal);
    near(forward.target.conversionRate, found.conversionRate);
    near(forward.target.revenue, found.revenue);
  }
});

test("the target finder matches a case worked by hand", () => {
  // One halving lifts revenue by a ninth at a 10% loss per doubling.
  const found = solveTarget(base, 100000 / 9);
  near(found.minutes, 120);
});

test("a goal above the gain at one minute cannot be reached", () => {
  const best = calculate({ ...base, targetMinutes: 1 }).monthlyGap;
  const edge = solveTarget(base, best);
  assert.equal(edge.reachable, true);
  near(edge.minutes, 1);

  const over = solveTarget(base, best + 500);
  assert.equal(over.ok, true);
  assert.equal(over.reachable, false);
  near(over.maxGain, best);
  near(over.shortBy, 500);
});

test("the target finder says so when speed cannot add revenue", () => {
  assert.equal(solveTarget({ ...base, decay: 0 }, 100).reachable, false);
  assert.equal(solveTarget({ ...base, leadsPerMonth: 0 }, 100).reachable, false);
  assert.equal(solveTarget({ ...base, conversionRate: 0 }, 100).reachable, false);
  const fastAlready = solveTarget({ ...base, currentMinutes: 1 }, 100);
  assert.equal(fastAlready.reachable, false);
  assert.equal(fastAlready.maxGain, 0);
  assert.equal(fastAlready.shortBy, 100);
});

test("the target finder respects the cap of 100% conversion", () => {
  // At one minute this input would convert above 100%, so the model caps it.
  const steep = { ...base, conversionRate: 60, decay: 30 };
  const best = calculate({ ...steep, targetMinutes: 1 }).monthlyGap;
  near(best, 1000 * 0.4 * 0.2 * 5000);
  assert.equal(solveTarget(steep, best + 1).reachable, false);
  const found = solveTarget(steep, best - 1000);
  assert.equal(found.reachable, true);
  near(calculate({ ...steep, targetMinutes: found.minutes }).monthlyGap, best - 1000);
});

test("the target finder refuses a missing, zero, or absurd goal and bad inputs", () => {
  assert.equal(solveTarget(base, NaN).ok, false);
  assert.equal(solveTarget(base, 0).ok, false);
  assert.equal(solveTarget(base, -5).ok, false);
  assert.equal(solveTarget(base, 1e16).ok, false);
  assert.equal(solveTarget({ ...base, decay: 95 }, 100).ok, false);
  assert.equal(solveTarget({ ...base, currentMinutes: NaN }, 100).ok, false);
});

function close(actual, expected, tolerance) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not within ${tolerance} of ${expected}`);
}

test("Erlang C matches the closed forms for one and two reps", () => {
  // One rep: the chance of waiting equals the share of time the rep is busy.
  near(erlangC(1, 0.5), 0.5);
  near(erlangC(1, 0.9), 0.9);
  // Two reps, each busy a share r of the time: 2r^2 / (1 + r).
  near(erlangC(2, 1), 1 / 3);
  near(erlangC(2, 1.5), (2 * 0.75 * 0.75) / 1.75);
});

test("Erlang C matches published table values", () => {
  close(erlangC(10, 5), 0.0361, 0.00005);
  close(erlangC(11, 10), 0.6821, 0.00005);
  close(erlangC(12, 10), 0.4494, 0.00005);
  close(erlangC(13, 10), 0.2853, 0.00005);
  close(erlangC(14, 10), 0.1741, 0.00005);
  close(erlangC(100, 90), 0.2169, 0.00005);
});

test("Erlang C matches the textbook sum for many sizes", () => {
  function direct(reps, load) {
    let term = 1;
    let sum = 0;
    for (let k = 0; k < reps; k++) {
      if (k > 0) term *= load / k;
      sum += term;
    }
    const top = ((term * load) / reps) * (reps / (reps - load));
    return top / (sum + top);
  }
  for (const [reps, load] of [[3, 0.2], [5, 4.9], [8, 3], [25, 20], [60, 48.5], [150, 140]]) near(erlangC(reps, load), direct(reps, load));
});

test("Erlang C handles the edges", () => {
  assert.equal(erlangC(3, 0), 0);
  assert.equal(erlangC(3, 3), 1);
  assert.equal(erlangC(3, 7), 1);
  assert.ok(Number.isNaN(erlangC(0, 1)));
  assert.ok(Number.isNaN(erlangC(2.5, 1)));
  assert.ok(Number.isNaN(erlangC(2, -1)));
  // Large teams stay finite.
  const big = erlangC(2100, 2000);
  assert.ok(big > 0 && big < 1);
});

test("the share answered in time matches a standard worked example", () => {
  // 200 leads an hour at 3 minutes each is a load of 10. Target wait: 20 seconds.
  close(answeredWithin(14, 10, 20 / 60, 3), 0.8884, 0.00005);
  close(answeredWithin(13, 10, 20 / 60, 3), 0.7956, 0.00005);
  assert.equal(answeredWithin(10, 10, 20 / 60, 3), 0);
  // With no allowed wait, the share is the chance of not waiting at all.
  near(answeredWithin(12, 10, 0, 3), 1 - erlangC(12, 10));
});

test("staffing finds the smallest team that reaches the share", () => {
  // 10 staffed hours a week is 43.33 hours a month, so this is 200 leads an hour.
  const plan = staffing({ leadsPerMonth: (200 * 10 * 52) / 12, hoursPerWeek: 10, handleMinutes: 3, targetMinutes: 20 / 60, sharePercent: 80 });
  assert.equal(plan.ok, true);
  assert.equal(plan.reps, 14);
  near(plan.leadsPerHour, 200);
  near(plan.load, 10);
  near(plan.busy, 10 / 14);
  close(plan.share, 0.8884, 0.00005);
  assert.deepEqual({ reps: plan.oneFewer.reps, keepsUp: plan.oneFewer.keepsUp }, { reps: 13, keepsUp: true });
  close(plan.oneFewer.share, 0.7956, 0.00005);
  // Average wait is the chance of waiting times handling time over spare reps.
  near(plan.averageWait, (erlangC(14, 10) * 3) / 4);
});

test("staffing answers are the smallest that work, across many inputs", () => {
  for (const leadsPerMonth of [40, 500, 3000, 20000]) {
    for (const handleMinutes of [4, 10, 45]) {
      for (const sharePercent of [50, 80, 95]) {
        const input = { leadsPerMonth, hoursPerWeek: 40, handleMinutes, targetMinutes: 5, sharePercent };
        const plan = staffing(input);
        assert.equal(plan.ok, true);
        assert.ok(plan.share >= sharePercent / 100);
        near(plan.share, answeredWithin(plan.reps, plan.load, 5, handleMinutes));
        if (plan.reps > 1) {
          near(plan.oneFewer.share, answeredWithin(plan.reps - 1, plan.load, 5, handleMinutes));
          assert.ok(plan.oneFewer.share < sharePercent / 100);
          assert.equal(plan.oneFewer.keepsUp, plan.load < plan.reps - 1);
        } else assert.equal(plan.oneFewer, null);
      }
    }
  }
});

test("staffing says when one fewer rep cannot keep up", () => {
  // A load of 1.5 with a loose target: two reps are enough, one falls behind for good.
  const plan = staffing({ leadsPerMonth: (9 * 40 * 52) / 12, hoursPerWeek: 40, handleMinutes: 10, targetMinutes: 60, sharePercent: 50 });
  assert.equal(plan.reps, 2);
  assert.deepEqual(plan.oneFewer, { reps: 1, keepsUp: false, share: 0 });
});

test("staffing refuses impossible or silly inputs with a clear message", () => {
  const good = { leadsPerMonth: 500, hoursPerWeek: 40, handleMinutes: 10, targetMinutes: 5, sharePercent: 80 };
  assert.equal(staffing(good).ok, true);
  const bad = [
    [{ hoursPerWeek: 0 }, /at least 1/],
    [{ hoursPerWeek: 169 }, /168 or less/],
    [{ hoursPerWeek: NaN }, /must be a number/],
    [{ handleMinutes: 0 }, /at least 0.1/],
    [{ handleMinutes: 5000 }, /1440 or less/],
    [{ targetMinutes: -1 }, /at least 0/],
    [{ sharePercent: 100 }, /99.9 or less/],
    [{ sharePercent: 0 }, /at least 1/],
    [{ leadsPerMonth: -3 }, /at least 0/],
    [{ leadsPerMonth: 0 }, /nothing to staff/],
    [{ leadsPerMonth: 1e9, hoursPerWeek: 1, handleMinutes: 1440 }, /Check the numbers/],
  ];
  for (const [change, message] of bad) {
    const plan = staffing({ ...good, ...change });
    assert.equal(plan.ok, false);
    assert.match(plan.message, message);
  }
  // The largest load the view accepts still gives a finite answer.
  const edge = staffing({ leadsPerMonth: 2000 * 6 * 168 * (52 / 12) * 0.999, hoursPerWeek: 168, handleMinutes: 10, targetMinutes: 0, sharePercent: 99.9 });
  assert.equal(edge.ok, true);
  assert.ok(Number.isFinite(edge.share) && edge.reps > 1998);
});

test("a full timestamp is read as written, in every accepted format", () => {
  const monday = parseStamp("2026-03-02 09:15");
  assert.deepEqual({ day: monday.day, hour: monday.hour, date: monday.date }, { day: 0, hour: 9, date: "2026-03-02" });
  // Day numbers and minutes run on one clock that starts on 1 January 1970.
  assert.equal(parseStamp("1970-01-01 00:00").minutes, 0);
  assert.equal(parseStamp("1970-01-02 00:01").minutes, 1441);
  assert.equal(monday.minutes, monday.dayNumber * 1440 + 9 * 60 + 15);
  for (const text of ["2026-03-02T09:15:00Z", "2026-03-02T09:15:00+05:30", "3/2/2026 9:15 AM", "2026/03/02, 09:15"])
    assert.equal(parseStamp(text).minutes, monday.minutes, text);
  assert.equal(parseStamp("02.03.2026 09:15", true).minutes, monday.minutes);
  // Seconds are kept.
  near(parseStamp("2026-03-02 09:15:30").minutes - monday.minutes, 0.5);
  near(parseStamp("3/2/2026 9:15:45 PM").minutes - monday.minutes, 12 * 60 + 0.75);
  for (const bad of ["", "soon", "2026-03-02", "2026-02-30 10:00", "2026-03-02 10:00:75", "1772442900", "x".repeat(41), null, 12])
    assert.equal(parseStamp(bad), null);
});

test("minutes between two timestamps cross midnight, month ends, and a leap day", () => {
  assert.equal(minutesBetween("2026-03-02 09:15", "2026-03-02 09:45"), 30);
  assert.equal(minutesBetween("2026-03-02 23:50", "2026-03-03 00:10"), 20);
  assert.equal(minutesBetween("2026-01-31 23:30", "2026-02-01 00:30"), 60);
  assert.equal(minutesBetween("2026-04-30 12:00", "2026-05-01 12:00"), 1440);
  assert.equal(minutesBetween("2026-12-31 23:59", "2027-01-01 00:01"), 2);
  // 2026 has no leap day and 2028 has one.
  assert.equal(minutesBetween("2026-02-28 23:30", "2026-03-01 00:10"), 40);
  assert.equal(minutesBetween("2028-02-28 23:30", "2028-03-01 00:10"), 1480);
  assert.equal(minutesBetween("2028-02-29 08:00", "2028-02-29 08:05"), 5);
  assert.equal(minutesBetween("2026-02-29 08:00", "2026-03-01 08:00"), null);
  // A response days later, and one in another format.
  assert.equal(minutesBetween("2026-03-02 09:00", "2026-03-12 10:30"), 10 * 1440 + 90);
  assert.equal(minutesBetween("3/2/2026 9:00 AM", "2026-03-02T21:00:00Z"), 720);
  assert.equal(minutesBetween("02/03/2026 09:00", "03/03/2026 09:00", { dayFirst: true }), 1440);
  // No daylight saving step is applied: every day is 24 hours as written.
  assert.equal(minutesBetween("2026-03-08 00:00", "2026-03-09 00:00"), 1440);
  // Backwards gives a negative number, and unreadable gives null. Neither is guessed.
  assert.equal(minutesBetween("2026-03-02 09:15", "2026-03-02 09:00"), -15);
  assert.equal(minutesBetween("2026-03-02 09:15", ""), null);
  assert.equal(minutesBetween("yesterday", "2026-03-02 09:00"), null);
});

const office = { start: 9, end: 17, weekdaysOnly: true };

test("business hours count only working time between the two timestamps", () => {
  const worked = (from, to, hours = office) => minutesBetween(from, to, { hours });
  // Inside one working day nothing changes.
  assert.equal(worked("2026-03-02 09:15", "2026-03-02 09:45"), 30);
  // A lead at night starts its clock at 9 am on the next working day.
  assert.equal(worked("2026-03-02 23:00", "2026-03-03 09:10"), 10);
  assert.equal(worked("2026-03-03 06:30", "2026-03-03 09:10"), 10);
  // Late afternoon to the next morning: 30 minutes today and 20 tomorrow.
  assert.equal(worked("2026-03-02 16:30", "2026-03-03 09:20"), 50);
  // Friday afternoon to Monday morning skips the whole weekend.
  assert.equal(worked("2026-03-06 16:30", "2026-03-09 09:20"), 50);
  assert.equal(worked("2026-03-07 11:00", "2026-03-09 09:05"), 5);
  // Created and answered outside working hours: no working time passed.
  assert.equal(worked("2026-03-06 23:00", "2026-03-07 03:00"), 0);
  assert.equal(worked("2026-03-07 10:00", "2026-03-08 16:00"), 0);
  // Two full working weeks, across a month end.
  assert.equal(worked("2026-03-23 09:00", "2026-04-06 09:00"), 10 * 8 * 60);
  // Across the leap day of 2028, a Tuesday.
  assert.equal(worked("2028-02-28 16:00", "2028-03-01 10:00"), 60 + 480 + 60);
  // With every day counted, the weekend hours count too.
  assert.equal(worked("2026-03-06 16:30", "2026-03-09 09:20", { start: 9, end: 17, weekdaysOnly: false }), 30 + 480 + 480 + 20);
  // All 24 hours of every day is the same as no business hours.
  assert.equal(worked("2026-03-06 16:30", "2026-03-09 09:20", { start: 0, end: 24, weekdaysOnly: false }), minutesBetween("2026-03-06 16:30", "2026-03-09 09:20"));
  // Backwards stays negative, so it is still caught.
  assert.ok(worked("2026-03-03 10:00", "2026-03-02 10:00") < 0);
});

test("business hours agree with counting minute by minute", () => {
  function slow(from, to, hours) {
    let total = 0;
    for (let at = parseStamp(from).minutes; at < parseStamp(to).minutes; at++) {
      const weekday = (Math.floor(at / 1440) + 3) % 7;
      const hour = Math.floor((at % 1440) / 60);
      if (hour >= hours.start && hour < hours.end && (!hours.weekdaysOnly || weekday < 5)) total += 1;
    }
    return total;
  }
  const pairs = [
    ["2026-03-02 00:00", "2026-03-02 23:59"],
    ["2026-03-05 13:37", "2026-03-17 02:11"],
    ["2026-02-27 18:20", "2026-03-02 08:59"],
    ["2026-03-07 23:59", "2026-03-23 12:00"],
    ["2028-02-25 07:00", "2028-03-04 19:30"],
  ];
  for (const hours of [office, { start: 0, end: 24, weekdaysOnly: true }, { start: 7, end: 22, weekdaysOnly: false }, { start: 23, end: 24, weekdaysOnly: true }])
    for (const [from, to] of pairs) assert.equal(minutesBetween(from, to, { hours }), slow(from, to, hours), `${from} to ${to}`);
});

test("business hours that make no sense are refused", () => {
  for (const hours of [{ start: 17, end: 9 }, { start: 9, end: 9 }, { start: -1, end: 9 }, { start: 9, end: 25 }, { start: 9.5, end: 17 }, { start: NaN, end: 17 }, {}]) {
    assert.equal(minutesBetween("2026-03-02 09:00", "2026-03-02 10:00", { hours }), null);
    const times = responseTimes([{ created: "2026-03-02 09:00", responded: "2026-03-02 10:00" }], { hours });
    assert.equal(times.ok, false);
    assert.ok(times.message.length > 0);
  }
});

test("response times from two columns count what they leave out and never guess", () => {
  const times = responseTimes([
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30" },
    { created: "2026-03-31 23:50", responded: "2026-04-01 00:05" },
    { created: "2026-03-02 09:00", responded: "" },
    { created: "2026-03-02 09:00", responded: "   " },
    { created: "2026-03-02 09:00", responded: "2026-03-02 08:00" },
    { created: "not recorded", responded: "2026-03-02 09:30" },
    { created: "", responded: "" },
    { created: "2026-03-02 09:00", responded: "pending" },
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:00" },
  ]);
  assert.equal(times.ok, true);
  assert.deepEqual(times.minutes.slice(0, 2), [30, 15]);
  assert.equal(times.minutes[8], 0);
  for (const index of [2, 3, 4, 5, 6, 7]) assert.ok(Number.isNaN(times.minutes[index]));
  assert.deepEqual(times.never, [false, false, true, true, false, false, false, false, false]);
  assert.deepEqual(
    { answered: times.answered, neverAnswered: times.neverAnswered, badDates: times.badDates, backwards: times.backwards },
    { answered: 3, neverAnswered: 2, badDates: 3, backwards: 1 },
  );
  // Every row is in exactly one count.
  assert.equal(times.answered + times.neverAnswered + times.badDates + times.backwards, 9);
  // The result feeds the same stats as a ready-made column.
  const stats = responseStats(times.minutes, 20, 10);
  assert.equal(stats.count, 3);
  assert.equal(stats.median, 15);
});

test("the two columns settle the date order together", () => {
  // Only the response column shows that the file is day first.
  const dayFirst = responseTimes([
    { created: "02/03/2026 09:00", responded: "02/03/2026 09:20" },
    { created: "03/03/2026 09:00", responded: "13/03/2026 09:00" },
  ]);
  assert.equal(dayFirst.dayFirst, true);
  assert.deepEqual(dayFirst.minutes, [20, 14400]);
  const monthFirst = responseTimes([{ created: "03/02/2026 09:00", responded: "03/13/2026 09:00" }]);
  assert.equal(monthFirst.dayFirst, false);
  assert.deepEqual(monthFirst.minutes, [11 * 1440]);
});

test("response times from two columns can count business hours only", () => {
  const times = responseTimes(
    [
      { created: "2026-03-06 16:30", responded: "2026-03-09 09:20" },
      { created: "2026-03-07 02:00", responded: "2026-03-07 03:00" },
      { created: "2026-03-07 02:00", responded: "" },
    ],
    { hours: office },
  );
  assert.deepEqual(times.minutes.slice(0, 2), [50, 0]);
  assert.equal(times.neverAnswered, 1);
});

test("leads are split by rep or source, slowest median first", () => {
  const split = groupBreakdown(
    [
      { group: "Ana", minutes: 10 },
      { group: "Ana", minutes: 20 },
      { group: "Ana", minutes: 90 },
      { group: "Ben", minutes: 200 },
      { group: "Ben", minutes: 4 },
      { group: "Ben", minutes: NaN, never: true },
      { group: "Cy", minutes: 0.2 },
      { group: "Cy", minutes: NaN },
    ],
    { targetMinutes: 20 },
  );
  assert.equal(split.ok, true);
  assert.equal(split.total, 3);
  assert.deepEqual(split.groups, [
    { label: "Ben", leads: 3, answered: 2, never: 1, median: 102, withinTarget: 1 / 3 },
    { label: "Ana", leads: 3, answered: 3, never: 0, median: 20, withinTarget: 2 / 3 },
    // Times under one minute count as one minute, as in the other stats.
    { label: "Cy", leads: 1, answered: 1, never: 0, median: 1, withinTarget: 1 },
  ]);
  // A row with no response time that is not marked never answered is left out and counted.
  assert.equal(split.skipped, 1);
  assert.deepEqual(split.rest, { groups: 0, leads: 0 });
});

test("group values are compared without letter case or outer spaces, and blanks are one row", () => {
  const split = groupBreakdown([
    { group: "Web form", minutes: 10 },
    { group: " web FORM  ", minutes: 30 },
    { group: "WEB FORM", minutes: 50 },
    { group: "Web  form", minutes: 5 },
    { group: "", minutes: 70 },
    { group: "   ", minutes: 90 },
    { group: undefined, minutes: 110 },
    { group: null, minutes: NaN, never: true },
  ]);
  assert.deepEqual(
    split.groups.map((group) => [group.label, group.leads, group.median, group.never]),
    [["(blank)", 4, 90, 1], ["Web form", 3, 30, 0], ["Web  form", 1, 5, 0]],
  );
  // With no target the share is not worked out.
  assert.equal(split.groups[0].withinTarget, null);
});

test("a group where nobody was answered sorts first, and ties go to the bigger group", () => {
  const split = groupBreakdown(
    [
      { group: "b", minutes: 30 },
      { group: "a", minutes: 30 },
      { group: "big", minutes: 30 },
      { group: "big", minutes: 30 },
      { group: "ghost", never: true },
      { group: "fast", minutes: 2 },
    ],
    { targetMinutes: 5 },
  );
  assert.deepEqual(split.groups.map((group) => group.label), ["ghost", "big", "a", "b", "fast"]);
  assert.deepEqual(split.groups[0], { label: "ghost", leads: 1, answered: 0, never: 1, median: null, withinTarget: 0 });
});

test("only the 20 slowest groups are shown, with a count of the rest", () => {
  const records = [];
  for (let i = 0; i < 50; i++) {
    records.push({ group: "rep " + i, minutes: 10 + i });
    records.push({ group: "REP " + i, minutes: 10 + i });
  }
  const split = groupBreakdown(records);
  assert.equal(split.total, 50);
  assert.equal(split.groups.length, 20);
  assert.equal(split.groups[0].label, "rep 49");
  assert.equal(split.groups[19].label, "rep 30");
  assert.deepEqual(split.rest, { groups: 30, leads: 60 });
  assert.equal(groupBreakdown(records, { limit: 3 }).groups.length, 3);
  assert.deepEqual(groupBreakdown(records, { limit: 50 }).rest, { groups: 0, leads: 0 });
});

test("a breakdown with nothing to split says so", () => {
  assert.equal(groupBreakdown([]).ok, false);
  const none = groupBreakdown([{ group: "a", minutes: NaN }, { group: "b", minutes: -4 }]);
  assert.equal(none.ok, false);
  assert.equal(none.skipped, 2);
  assert.match(none.message, /No leads/);
});

test("group names from a file cannot reach object internals and are cut to a sane length", () => {
  const split = groupBreakdown([
    { group: "__proto__", minutes: 10 },
    { group: "constructor", minutes: 20 },
    { group: "toString", minutes: 30 },
    { group: "hasOwnProperty", minutes: 40 },
    { group: "x".repeat(5000), minutes: 50 },
    { group: 42, minutes: 60 },
  ]);
  assert.deepEqual(
    split.groups.map((group) => group.label),
    ["42", "x".repeat(60) + "...", "hasOwnProperty", "toString", "constructor", "__proto__"],
  );
  assert.equal({}.leads, undefined);
  assert.equal(Object.prototype.leads, undefined);
});

test("the weeks a file covers come from its earliest and latest creation dates", () => {
  // Monday 2 March to Sunday 29 March 2026 is exactly four weeks.
  const span = arrivalSpan(["2026-03-29 23:10", "2026-03-02 09:15", "2026-03-02 09:40", "2026-03-10 14:00", "soon", ""]);
  assert.equal(span.ok, true);
  assert.deepEqual(
    { used: span.used, badDates: span.badDates, firstDate: span.firstDate, lastDate: span.lastDate, days: span.days, weeks: span.weeks },
    { used: 4, badDates: 2, firstDate: "2026-03-02", lastDate: "2026-03-29", days: 28, weeks: 4 },
  );
  assert.deepEqual(span.occurrences, [4, 4, 4, 4, 4, 4, 4]);
  assert.equal(span.counts[0][9], 2);
  assert.equal(span.counts[1][14], 1);
  assert.equal(span.counts[6][23], 1);
  let total = 0;
  for (const row of span.counts) for (const cell of row) total += cell;
  assert.equal(total, 4);
});

test("a span that is not whole weeks counts how often each weekday falls in it", () => {
  // Saturday 28 February to Monday 9 March 2026: ten days across a month end.
  const span = arrivalSpan(["2026-02-28 10:00", "2026-03-09 10:00"]);
  assert.equal(span.days, 10);
  near(span.weeks, 10 / 7);
  assert.deepEqual(span.occurrences, [2, 1, 1, 1, 1, 2, 2]);
  // Across the leap day of 2028: Monday 28 February to Sunday 5 March is one week.
  assert.equal(arrivalSpan(["2028-02-28 08:00", "2028-03-05 08:00"]).days, 7);
  assert.equal(arrivalSpan(["2026-02-23 08:00", "2026-03-01 08:00"]).days, 7);
  // A day first file is read day first.
  const dayFirst = arrivalSpan(["02/03/2026 09:00", "25/03/2026 09:00"]);
  assert.equal(dayFirst.dayFirst, true);
  assert.equal(dayFirst.days, 24);
});

test("the span is never guessed", () => {
  const none = arrivalSpan(["soon", "", "2026-03-02"]);
  assert.equal(none.ok, false);
  assert.equal(none.badDates, 3);
  assert.match(none.message, /cannot be worked out/);
  assert.equal(none.counts, undefined);
  assert.equal(arrivalSpan([]).ok, false);
  const short = arrivalSpan(["2026-03-02 09:00", "2026-03-07 17:00"]);
  assert.equal(short.ok, false);
  assert.equal(short.days, 6);
  assert.match(short.message, /6 days.*at least one full week/);
  assert.match(arrivalSpan(["2026-03-02 09:00"]).message, /1 day\./);
});

function emptyCounts() {
  return Array.from({ length: 7 }, () => new Array(24).fill(0));
}

test("reps by block match the staffing view for the same leads an hour", () => {
  const counts = emptyCounts();
  // Tuesday 8 am to noon: 800 leads an hour, every week for 4 weeks. Spread unevenly inside the block.
  counts[1][8] = 6400;
  counts[1][9] = 3200;
  counts[1][10] = 1600;
  counts[1][11] = 1600;
  // Saturday 8 pm to midnight: one lead in four weeks.
  counts[5][22] = 1;
  const plan = staffingByBlock({ counts, occurrences: [4, 4, 4, 4, 4, 4, 4], handleMinutes: 3, targetMinutes: 20 / 60, sharePercent: 80 });
  assert.equal(plan.ok, true);
  assert.equal(plan.blocks.length, 7);
  assert.equal(plan.blocks[0].length, 6);
  const busy = plan.blocks[1][2];
  assert.deepEqual({ startHour: busy.startHour, endHour: busy.endHour, leads: busy.leads }, { startHour: 8, endHour: 12, leads: 12800 });
  near(busy.leadsPerHour, 800);
  near(busy.load, 40);
  // The same load through the staffing view: 800 leads an hour over 10 staffed hours a week.
  const whole = staffing({ leadsPerMonth: (800 * 10 * 52) / 12, hoursPerWeek: 10, handleMinutes: 3, targetMinutes: 20 / 60, sharePercent: 80 });
  assert.equal(busy.reps, whole.reps);
  near(busy.share, whole.share);
  near(busy.share, answeredWithin(busy.reps, 40, 20 / 60, 3));
  assert.ok(answeredWithin(busy.reps - 1, 40, 20 / 60, 3) < 0.8);
  // One lead in four weeks still needs someone on.
  const quiet = plan.blocks[5][5];
  near(quiet.leadsPerHour, 1 / 16);
  assert.equal(quiet.reps, 1);
  // A block with no leads needs nobody and has no share to report.
  assert.deepEqual(plan.blocks[0][0], { startHour: 0, endHour: 4, leads: 0, leadsPerHour: 0, load: 0, reps: 0, share: null });
  assert.deepEqual(
    { day: plan.peak.day, dayName: plan.peak.dayName, startHour: plan.peak.startHour, endHour: plan.peak.endHour, reps: plan.peak.reps },
    { day: 1, dayName: "Tuesday", startHour: 8, endHour: 12, reps: busy.reps },
  );
});

test("reps by block match a standard worked example", () => {
  // 200 leads an hour at 3 minutes each is a load of 10: 14 reps for 80% in 20 seconds.
  const counts = emptyCounts();
  for (let hour = 12; hour < 16; hour++) counts[2][hour] = 200 * 3;
  const plan = staffingByBlock({ counts, occurrences: [3, 3, 3, 3, 3, 3, 3], handleMinutes: 3, targetMinutes: 20 / 60, sharePercent: 80 });
  assert.equal(plan.blocks[2][3].reps, 14);
  close(plan.blocks[2][3].share, 0.8884, 0.00005);
});

test("each weekday is divided by the number of times it falls in the file", () => {
  const counts = emptyCounts();
  counts[0][9] = 240; // Mondays
  counts[3][9] = 240; // Thursdays
  const plan = staffingByBlock({ counts, occurrences: [2, 1, 1, 1, 1, 1, 1], handleMinutes: 10, targetMinutes: 5, sharePercent: 80 });
  near(plan.blocks[0][2].leadsPerHour, 30);
  near(plan.blocks[3][2].leadsPerHour, 60);
  assert.ok(plan.blocks[3][2].reps > plan.blocks[0][2].reps);
  assert.equal(plan.peak.dayName, "Thursday");
});

test("blocks that need the same team: the one with more leads is named", () => {
  const counts = emptyCounts();
  counts[4][13] = 3;
  counts[2][1] = 5;
  counts[6][20] = 4;
  const plan = staffingByBlock({ counts, occurrences: [1, 1, 1, 1, 1, 1, 1], handleMinutes: 10, targetMinutes: 30, sharePercent: 80 });
  assert.equal(plan.blocks[4][3].reps, 1);
  assert.equal(plan.blocks[2][0].reps, 1);
  assert.deepEqual([plan.peak.dayName, plan.peak.startHour], ["Wednesday", 0]);
  assert.equal(staffingByBlock({ counts: emptyCounts(), occurrences: [1, 1, 1, 1, 1, 1, 1], handleMinutes: 10, targetMinutes: 30, sharePercent: 80 }).peak, null);
});

test("reps by block refuse missing or absurd inputs", () => {
  const good = { counts: emptyCounts(), occurrences: [4, 4, 4, 4, 4, 4, 4], handleMinutes: 10, targetMinutes: 5, sharePercent: 80 };
  good.counts[0][9] = 40;
  assert.equal(staffingByBlock(good).ok, true);
  const heavy = emptyCounts();
  heavy[0][9] = 1e9;
  const holed = emptyCounts();
  holed[3][7] = NaN;
  const bad = [
    [{ handleMinutes: 0 }, /at least 0.1/],
    [{ handleMinutes: 5000 }, /1440 or less/],
    [{ handleMinutes: NaN }, /must be a number/],
    [{ targetMinutes: -1 }, /at least 0/],
    [{ sharePercent: 100 }, /99.9 or less/],
    [{ sharePercent: 0 }, /at least 1/],
    [{ counts: null }, /missing/],
    [{ counts: [[1]] }, /missing/],
    [{ counts: holed }, /missing/],
    [{ occurrences: [4] }, /missing/],
    [{ occurrences: [0, 4, 4, 4, 4, 4, 4] }, /number of weeks/],
    [{ counts: heavy }, /over 2000 reps/],
  ];
  for (const [change, message] of bad) {
    const plan = staffingByBlock({ ...good, ...change });
    assert.equal(plan.ok, false);
    assert.match(plan.message, message);
  }
});

test("the file's dates feed straight into reps by block", () => {
  const texts = [];
  // Four weeks, 6 leads every Wednesday at 10 am and at 11 am.
  for (const day of ["04", "11", "18", "25"]) for (let i = 0; i < 6; i++) texts.push(`2026-03-${day} 10:0${i}`, `2026-03-${day} 11:0${i}`);
  texts.push("2026-03-02 00:00", "2026-03-29 23:59");
  const span = arrivalSpan(texts);
  assert.equal(span.weeks, 4);
  const plan = staffingByBlock({ counts: span.counts, occurrences: span.occurrences, handleMinutes: 10, targetMinutes: 5, sharePercent: 80 });
  near(plan.blocks[2][2].leadsPerHour, 3);
  assert.equal(plan.blocks[2][2].reps, staffing({ leadsPerMonth: (3 * 40 * 52) / 12, hoursPerWeek: 40, handleMinutes: 10, targetMinutes: 5, sharePercent: 80 }).reps);
  assert.equal(plan.peak.dayName, "Wednesday");
});

// Time zone setting

test("the time zone list runs from UTC-12:00 to UTC+14:00 in half hours", () => {
  const zones = timeZones();
  assert.equal(zones.length, 53);
  assert.deepEqual(zones[0], { minutes: -720, label: "UTC-12:00" });
  assert.deepEqual(zones[zones.length - 1], { minutes: 840, label: "UTC+14:00" });
  assert.equal(offsetLabel(0), "UTC+00:00");
  assert.equal(offsetLabel(330), "UTC+05:30");
  assert.equal(offsetLabel(-210), "UTC-03:30");
  for (const zone of zones) assert.equal(readOffset(String(zone.minutes)), zone.minutes);
});

test("the time zone picker only accepts an offset from the list", () => {
  for (const bad of ["written", "", "15", "45", "-750", "900", "1e2", " 60", "60 ", "+60", "0x3c", "<script>", "60.0", "9999", "-0", "060", null, undefined, 60, {}]) {
    assert.equal(readOffset(bad), null, `${bad} should mean as written`);
  }
  assert.equal(readOffset("0"), 0);
});

test("as written stays as it was: no offset, null, or an offset off the list changes nothing", () => {
  for (const offset of [undefined, null, 15, 900, -1000, "60", NaN, Infinity]) {
    assert.deepEqual(parseWhen("2026-03-02T23:30:00Z", false, offset), { day: 0, hour: 23 });
    assert.deepEqual(parseWhen("2026-03-02 23:30 -0800", false, offset), { day: 0, hour: 23 });
    assert.equal(parseStamp("2026-03-02 09:15", false, offset).minutes, parseStamp("2026-03-02 09:15").minutes);
  }
});

test("a fixed offset moves a time with no zone, or one in UTC, to that zone", () => {
  // 11:30 pm on Monday in UTC is 4:30 am on Tuesday at UTC+05:00.
  for (const text of ["2026-03-02 23:30", "2026-03-02T23:30:00Z", "2026-03-02 23:30 UTC", "2026-03-02 23:30 gmt", "3/2/2026 11:30 PM"]) {
    assert.deepEqual(parseWhen(text, false, 300), { day: 1, hour: 4 }, text);
  }
  // 2:15 am on Monday in UTC is 6:15 pm on Sunday at UTC-08:00.
  const stamp = parseStamp("2026-03-02 02:15:30", false, -480);
  assert.equal(stamp.day, 6);
  assert.equal(stamp.hour, 18);
  assert.equal(stamp.date, "2026-03-01");
  assert.equal(stamp.minutes, parseStamp("2026-03-01 18:15:30").minutes);
  // Half hours work, and an offset of zero leaves a UTC time alone.
  assert.deepEqual(parseWhen("2026-03-02 09:15", false, 330), { day: 0, hour: 14 });
  assert.deepEqual(parseWhen("2026-03-02 09:45", false, -210), { day: 0, hour: 6 });
  assert.deepEqual(parseWhen("2026-03-02 09:15Z", false, 0), { day: 0, hour: 9 });
  // Month ends, leap days and year ends roll over.
  assert.equal(parseStamp("2028-02-28 22:00", false, 180).date, "2028-02-29");
  assert.equal(parseStamp("2026-12-31 20:00", false, 840).date, "2027-01-01");
  assert.equal(parseStamp("2026-01-01 03:00", false, -720).date, "2025-12-31");
});

test("with an offset picked, a time that carries its own offset is converted first", () => {
  // 9:00 at +02:00 is 7:00 UTC, which is 2:00 am at UTC-05:00.
  assert.deepEqual(parseWhen("2026-03-02T09:00:00+02:00", false, -300), { day: 0, hour: 2 });
  assert.deepEqual(parseWhen("2026-03-02 09:00 +0200", false, 120), { day: 0, hour: 9 });
  assert.deepEqual(parseWhen("2026-03-02T23:30:00.000-08:00", false, 0), { day: 1, hour: 7 });
  // Two columns in different zones now line up: both are 7:00 UTC.
  assert.equal(minutesBetween("2026-03-02T09:00:00+02:00", "2026-03-02T07:30:00Z", { offsetMinutes: 0 }), 30);
  assert.equal(minutesBetween("2026-03-02T09:00:00+02:00", "2026-03-02T07:30:00Z"), -90);
  // An offset no zone has is not read.
  assert.equal(parseWhen("2026-03-02 09:00 +9900", false, 0), null);
  assert.equal(parseWhen("2026-03-02 09:00 +0260", false, 0), null);
  assert.deepEqual(parseWhen("2026-03-02 09:00 +9900"), { day: 0, hour: 9 });
});

test("a date pushed outside the years this tool reads is not read", () => {
  assert.equal(parseStamp("1970-01-01 03:00", false, -720), null);
  assert.equal(parseStamp("2200-12-31 20:00", false, 840), null);
  assert.notEqual(parseStamp("1970-01-01 03:00", false, 0), null);
});

test("every hour of every day gives the same response time in any zone", () => {
  const records = [
    { created: "2026-03-06 16:30", responded: "2026-03-09 09:20" },
    { created: "2026-03-02 23:00", responded: "" },
  ];
  const written = responseTimes(records);
  for (const zone of timeZones()) {
    const moved = responseTimes(records, { offsetMinutes: zone.minutes });
    assert.equal(moved.minutes[0], written.minutes[0]);
    assert.equal(moved.neverAnswered, 1);
  }
});

test("business hours are counted in the chosen zone", () => {
  const hours = { start: 9, end: 17, weekdaysOnly: true };
  // Written: created Friday 4:30 pm, answered Monday 9:20 am. 30 + 20 working minutes.
  const records = [{ created: "2026-03-06 16:30", responded: "2026-03-09 09:20" }];
  assert.equal(responseTimes(records, { hours }).minutes[0], 50);
  // At UTC-05:00 that is Friday 11:30 am to Monday 4:20 am: the rest of Friday, 5.5 hours.
  assert.equal(responseTimes(records, { hours, offsetMinutes: -300 }).minutes[0], 330);
  assert.equal(minutesBetween("2026-03-06 16:30", "2026-03-09 09:20", { hours, offsetMinutes: -300 }), 330);
  // At UTC+10:00 the lead arrives on Saturday at 2:30 am, so only Monday counts: 9 am to 5 pm is 8 hours.
  assert.equal(responseTimes(records, { hours, offsetMinutes: 600 }).minutes[0], 480);
});

test("the day by hour grid and the staffing counts move with the zone", () => {
  const records = [];
  // Four weeks of leads every Monday at 11 pm as written.
  for (const day of ["02", "09", "16", "23"]) for (let i = 0; i < 3; i++) records.push({ when: `2026-03-${day} 23:1${i}`, minutes: 10 });
  const written = arrivalGrid(records);
  assert.equal(written.cells[0][23].count, 12);
  const moved = arrivalGrid(records, { offsetMinutes: 120 });
  assert.equal(moved.cells[0][23].count, 0);
  assert.equal(moved.cells[1][1].count, 12);
  assert.equal(moved.used, 12);
  assert.equal(moved.slowest.dayName, "Tuesday");
  const texts = records.map((record) => record.when).concat(["2026-03-29 12:00"]);
  const span = arrivalSpan(texts, undefined, 120);
  assert.equal(span.counts[1][1], 12);
  assert.equal(span.counts[0][23], 0);
  assert.equal(span.firstDate, "2026-03-03");
  assert.equal(arrivalSpan(texts).firstDate, "2026-03-02");
  const plan = staffingByBlock({ counts: span.counts, occurrences: span.occurrences, handleMinutes: 10, targetMinutes: 5, sharePercent: 80 });
  assert.equal(plan.peak.dayName, "Tuesday");
  assert.equal(plan.peak.startHour, 0);
});

// Response time buckets

test("buckets count leads in six bands, each including its upper limit", () => {
  const buckets = responseBuckets([0.5, 4.9, 5, 5.1, 30, 31, 60, 61, 240, 241, 1440, 1441, 90000]);
  assert.equal(buckets.ok, true);
  assert.deepEqual(buckets.rows.map((row) => row.label), ["5 min or less", "5 to 30 min", "30 to 60 min", "1 to 4 hr", "4 to 24 hr", "Over 24 hr"]);
  assert.deepEqual(buckets.rows.map((row) => row.count), [3, 2, 2, 2, 2, 2]);
  assert.equal(buckets.total, 13);
  assert.equal(buckets.answered, 13);
  assert.equal(buckets.never, null);
  assert.equal(buckets.largest, 3);
  near(buckets.rows.reduce((sum, row) => sum + row.share, 0), 1);
});

test("buckets agree with the response time stats on the same list", () => {
  const values = [2, 4, 10, 45, 300, 3000, NaN, -1, "7", null, Infinity];
  const buckets = responseBuckets(values);
  assert.deepEqual(buckets.rows.map((row) => row.count), responseStats(values, 5, 10).buckets.map((bucket) => bucket.count));
  assert.equal(buckets.total, 6);
});

test("with two timestamps the buckets add a never answered row, and shares cover every lead", () => {
  const buckets = responseBuckets([3, 20, NaN, NaN], 2);
  assert.equal(buckets.rows.length, 7);
  const last = buckets.rows[6];
  assert.deepEqual([last.key, last.label, last.count], ["never", "Never answered", 2]);
  assert.equal(buckets.total, 4);
  assert.equal(buckets.answered, 2);
  assert.equal(buckets.never, 2);
  near(last.share, 0.5);
  near(buckets.rows[0].share, 0.25);
  near(buckets.rows.reduce((sum, row) => sum + row.share, 0), 1);
  // Nobody was answered: the row still shows them.
  const none = responseBuckets([NaN], 3);
  assert.equal(none.ok, true);
  assert.equal(none.rows[6].share, 1);
  assert.equal(none.largest, 3);
  // A zero is still a row, so the table keeps its shape.
  assert.equal(responseBuckets([3], 0).rows.length, 7);
});

test("buckets with nothing to count are refused, and a bad never count is ignored", () => {
  assert.equal(responseBuckets([]).ok, false);
  assert.equal(responseBuckets([NaN, -4], 0).ok, false);
  assert.equal(responseBuckets(undefined).ok, false);
  for (const bad of [-1, NaN, Infinity, "4", null, undefined]) assert.equal(responseBuckets([3], bad).rows.length, 6);
});

// CSV downloads

test("the bucket download has one row for each bucket, as numbers", () => {
  const rows = bucketExport(responseBuckets([3, 20, 20, 50000], 1));
  assert.deepEqual(rows[0], ["Answered in", "Leads", "Share (%)"]);
  assert.equal(rows.length, 8);
  assert.deepEqual(rows[1], ["5 min or less", 1, 20]);
  assert.deepEqual(rows[2], ["5 to 30 min", 2, 40]);
  assert.deepEqual(rows[7], ["Never answered", 1, 20]);
  assert.equal(serialize(rows).split("\r\n")[2], "5 to 30 min,2,40");
  // Nothing to export gives the header alone.
  assert.deepEqual(bucketExport({ ok: false }), [rows[0]]);
  assert.deepEqual(bucketExport(null), [rows[0]]);
});

test("the breakdown download has every figure in the table, and blanks where there is none", () => {
  const split = groupBreakdown(
    [
      { group: "Rep A", minutes: 4 },
      { group: "Rep A", minutes: 21.333 },
      { group: "Rep B", minutes: NaN, never: true },
    ],
    { targetMinutes: 5 },
  );
  const rows = groupExport(split, "owner");
  assert.deepEqual(rows[0], ["owner", "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"]);
  assert.deepEqual(rows[1], ["Rep B", 1, 0, 1, "", 0]);
  assert.deepEqual(rows[2], ["Rep A", 2, 2, 0, 12.67, 50]);
  // With no target the share is blank, and a missing column name falls back.
  const open = groupExport(groupBreakdown([{ group: "x", minutes: 3 }]), "  ");
  assert.equal(open[0][0], "Value");
  assert.equal(open[1][5], "");
  assert.deepEqual(groupExport({ ok: false }, "owner").length, 1);
});

test("a breakdown download keeps formula-like names and column names as text", () => {
  const hostile = ['=HYPERLINK("http://example.invalid")', "+1+1", "-2+3", "@SUM(A1)", "\t=1+1", "\r=1+1", "<script>alert(1)</script>", "__proto__", "constructor"];
  const split = groupBreakdown(hostile.map((group, index) => ({ group: "x" + group, minutes: index + 1 })).concat(hostile.map((group) => ({ group, minutes: 3 }))), { targetMinutes: 5, limit: 1000 });
  for (const header of hostile) {
    const text = serialize(groupExport(split, header));
    const back = parse(text);
    assert.equal(back.ok, true);
    const cells = [back.headers[0]].concat(back.rows.map((row) => row[0]));
    for (const cell of cells) assert.doesNotMatch(cell, /^[=+\-@\t\r]/, `${JSON.stringify(cell)} could run as a formula`);
    // The figures are still plain numbers.
    for (const row of back.rows) assert.match(row[1], /^\d+$/);
  }
  // The values are all there, each with a leading apostrophe where it was needed.
  const names = parse(serialize(groupExport(split, "owner"))).rows.map((row) => row[0]);
  assert.ok(names.includes("'=HYPERLINK(\"http://example.invalid\")"));
  assert.ok(names.includes("'-2+3"));
  assert.ok(names.includes("<script>alert(1)</script>"));
  assert.ok(names.includes("__proto__"));
  assert.equal({}.polluted, undefined);
});

test("the staffing download has one row for each day and block", () => {
  const texts = [];
  for (const day of ["04", "11", "18", "25"]) for (let i = 0; i < 6; i++) texts.push(`2026-03-${day} 10:0${i}`);
  texts.push("2026-03-02 00:00", "2026-03-29 23:59");
  const span = arrivalSpan(texts);
  const plan = staffingByBlock({ counts: span.counts, occurrences: span.occurrences, handleMinutes: 10, targetMinutes: 5, sharePercent: 80 });
  const rows = staffingExport(plan);
  assert.deepEqual(rows[0], ["Day", "Block start (hour)", "Block end (hour)", "Leads in the file", "Leads per hour", "Reps needed"]);
  assert.equal(rows.length, 1 + 7 * 6);
  assert.deepEqual(rows[1], ["Monday", 0, 4, 1, 0.06, 1]);
  assert.deepEqual(rows[2], ["Monday", 4, 8, 0, 0, 0]);
  const wednesday = rows.find((row) => row[0] === "Wednesday" && row[1] === 8);
  assert.deepEqual(wednesday, ["Wednesday", 8, 12, 24, 1.5, plan.blocks[2][2].reps]);
  assert.deepEqual(rows[42].slice(0, 3), ["Sunday", 20, 24]);
  // It reads back as the same table.
  const back = parse(serialize(rows));
  assert.equal(back.rows.length, 42);
  assert.deepEqual(back.rows[0], ["Monday", "0", "4", "1", "0.06", "1"]);
  assert.deepEqual(staffingExport({ ok: false }).length, 1);
});

// Work days picked one by one, clock time beside business hours time, the
// leads that missed the target, the grid download, and the weeks

const { missedTarget, missedExport, weeklyTrend, trendExport, gridExport } = require("../calc.js");
const { serialize: writeCsv, parse: readCsv } = require("../csv.js");

// Monday first. Tuesday to Saturday, Sunday to Thursday, and Wednesday only.
const tuesdayToSaturday = { start: 9, end: 17, days: [false, true, true, true, true, true, false] };
const sundayToThursday = { start: 9, end: 17, days: [true, true, true, true, false, false, true] };
const wednesdayOnly = { start: 9, end: 17, days: [false, false, true, false, false, false, false] };

test("picked work days count only those days", () => {
  const worked = (from, to, hours) => minutesBetween(from, to, { hours });
  // 2026-03-02 is a Monday. Inside one working day nothing changes.
  assert.equal(worked("2026-03-03 09:15", "2026-03-03 09:45", tuesdayToSaturday), 30);
  // Overnight: a lead at 11 pm starts its clock at 9 am on the next work day.
  assert.equal(worked("2026-03-03 23:00", "2026-03-04 09:10", tuesdayToSaturday), 10);
  // Late afternoon to the next morning: 30 minutes today and 20 tomorrow.
  assert.equal(worked("2026-03-03 16:30", "2026-03-04 09:20", tuesdayToSaturday), 50);
  // This team's weekend is Sunday and Monday. Saturday afternoon to Tuesday morning skips both.
  assert.equal(worked("2026-03-07 16:30", "2026-03-10 09:20", tuesdayToSaturday), 50);
  // Saturday is a work day here, so Friday afternoon to Saturday morning is one night.
  assert.equal(worked("2026-03-06 16:30", "2026-03-07 09:20", tuesdayToSaturday), 50);
  // A week that runs Sunday to Thursday: Thursday afternoon to Sunday morning.
  assert.equal(worked("2026-03-05 16:30", "2026-03-08 09:10", sundayToThursday), 40);
  // Created on a day off: the clock starts when the next work day opens.
  assert.equal(worked("2026-03-02 11:00", "2026-03-03 09:05", tuesdayToSaturday), 5);
  assert.equal(worked("2026-03-06 11:00", "2026-03-08 09:05", sundayToThursday), 5);
  // Created outside hours and answered before the doors open: no working time passed.
  assert.equal(worked("2026-03-03 18:00", "2026-03-04 07:30", tuesdayToSaturday), 0);
  assert.equal(worked("2026-03-08 22:00", "2026-03-10 08:59", tuesdayToSaturday), 0);
  // Created before closing and answered before the next opening: only the time before closing.
  assert.equal(worked("2026-03-03 16:50", "2026-03-04 08:00", tuesdayToSaturday), 10);
  // One work day a week: Wednesday 4 pm to the next Wednesday 10 am.
  assert.equal(worked("2026-03-04 16:00", "2026-03-11 10:00", wednesdayOnly), 120);
  assert.equal(worked("2026-03-05 00:00", "2026-03-10 23:59", wednesdayOnly), 0);
  // Two full weeks at five days a week, whichever five they are.
  assert.equal(worked("2026-03-23 00:00", "2026-04-06 00:00", tuesdayToSaturday), 10 * 8 * 60);
  assert.equal(worked("2026-03-23 00:00", "2026-04-06 00:00", sundayToThursday), 10 * 8 * 60);
  // Backwards stays negative, so it is still caught.
  assert.ok(worked("2026-03-04 10:00", "2026-03-03 10:00", tuesdayToSaturday) < 0);
});

test("picked work days agree with the two older settings and with counting minute by minute", () => {
  const pairs = [
    ["2026-03-02 00:00", "2026-03-02 23:59"],
    ["2026-03-05 13:37", "2026-03-17 02:11"],
    ["2026-02-27 18:20", "2026-03-02 08:59"],
    ["2026-03-07 23:59", "2026-03-23 12:00"],
    ["2028-02-25 07:00", "2028-03-04 19:30"],
  ];
  const mondayToFriday = [true, true, true, true, true, false, false];
  const everyDay = [true, true, true, true, true, true, true];
  for (const [from, to] of pairs) {
    assert.equal(minutesBetween(from, to, { hours: { start: 9, end: 17, days: mondayToFriday } }), minutesBetween(from, to, { hours: office }));
    assert.equal(
      minutesBetween(from, to, { hours: { start: 9, end: 17, days: everyDay } }),
      minutesBetween(from, to, { hours: { start: 9, end: 17, weekdaysOnly: false } }),
    );
    // The list of days wins over the older setting when both are given.
    assert.equal(
      minutesBetween(from, to, { hours: { start: 9, end: 17, days: everyDay, weekdaysOnly: true } }),
      minutesBetween(from, to, { hours: { start: 9, end: 17, weekdaysOnly: false } }),
    );
  }
  function slow(from, to, hours) {
    let total = 0;
    for (let at = parseStamp(from).minutes; at < parseStamp(to).minutes; at++) {
      const weekday = (Math.floor(at / 1440) + 3) % 7;
      const hour = Math.floor((at % 1440) / 60);
      if (hour >= hours.start && hour < hours.end && hours.days[weekday]) total += 1;
    }
    return total;
  }
  const sets = [tuesdayToSaturday, sundayToThursday, wednesdayOnly, { start: 0, end: 24, days: [true, false, true, false, true, false, true] }, { start: 22, end: 24, days: [false, false, false, false, false, true, true] }];
  for (const hours of sets) for (const [from, to] of pairs) assert.equal(minutesBetween(from, to, { hours }), slow(from, to, hours), `${from} to ${to}`);
});

test("work days that make no sense are refused", () => {
  const bad = [[], [true, true, true, true, true, true], [false, false, false, false, false, false, false], [1, 1, 1, 1, 1, 0, 0], "weekdays", { 0: true, length: 7 }, [true, true, true, true, true, true, true, true]];
  for (const days of bad) {
    const hours = { start: 9, end: 17, days };
    assert.equal(minutesBetween("2026-03-02 09:00", "2026-03-02 10:00", { hours }), null);
    const times = responseTimes([{ created: "2026-03-02 09:00", responded: "2026-03-02 10:00" }], { hours });
    assert.equal(times.ok, false);
    assert.ok(times.message.length > 0);
  }
  assert.equal(responseTimes([], { hours: { start: 9, end: 17, days: [false, false, false, false, false, false, false] } }).message, "Pick at least one work day.");
});

test("every lead carries its clock time beside its business hours time", () => {
  const records = [
    { created: "2026-03-06 16:30", responded: "2026-03-09 09:20" }, // Friday afternoon to Monday morning
    { created: "2026-03-03 10:00", responded: "2026-03-03 10:12" }, // inside one working day
    { created: "2026-03-03 23:00", responded: "2026-03-04 07:00" }, // created and answered at night
    { created: "2026-03-03 10:00", responded: "" }, // never answered
    { created: "soon", responded: "2026-03-03 10:00" }, // unreadable
    { created: "2026-03-03 10:00", responded: "2026-03-03 09:00" }, // backwards
  ];
  const times = responseTimes(records, { hours: office });
  assert.deepEqual(times.minutes.slice(0, 3), [50, 12, 0]);
  assert.deepEqual(times.clock.slice(0, 3), [3890, 12, 480]);
  assert.equal(times.clock.length, records.length);
  for (const index of [3, 4, 5]) {
    assert.ok(Number.isNaN(times.minutes[index]));
    assert.ok(Number.isNaN(times.clock[index]));
  }
  // Business hours time is never longer than clock time.
  times.minutes.slice(0, 3).forEach((value, index) => assert.ok(value <= times.clock[index]));
  // With every hour counted the two are the same.
  const plain = responseTimes(records);
  assert.deepEqual(plain.clock, plain.minutes);
  // The clock time does not depend on which days are picked, and it moves with the zone the same way.
  assert.deepEqual(responseTimes(records, { hours: tuesdayToSaturday }).clock, times.clock);
  assert.deepEqual(responseTimes(records, { hours: office, offsetMinutes: -300 }).clock.slice(0, 3), [3890, 12, 480]);
  // Summaries of the two lists stand side by side.
  assert.equal(responseStats(times.minutes, 15).median, 12);
  assert.equal(responseStats(times.clock, 15).median, 480);
});

test("the missed target list is slowest first, with the row in the file and the minutes late", () => {
  const records = [
    { minutes: 3, never: false, group: "Rep A" }, // row 2, in time
    { minutes: 45, never: false, group: "Rep B" }, // row 3
    { minutes: NaN, never: true, group: " rep c " }, // row 4, never answered
    { minutes: 5, never: false, group: "Rep A" }, // row 5, exactly on target
    { minutes: 600, never: false, group: "" }, // row 6
    { minutes: NaN, never: false, group: "Rep A" }, // row 7, not usable
    { minutes: 45, never: false, group: "Rep D" }, // row 8, ties with row 3
    { minutes: NaN, never: true, group: "Rep B" }, // row 9, never answered
    { minutes: 5.5, never: false, group: "Rep A" }, // row 10
    { minutes: -4, never: false, group: "Rep A" }, // row 11, not usable
    { minutes: 0.2, never: false, group: "Rep A" }, // row 12, counts as one minute
  ];
  const list = missedTarget(records, { targetMinutes: 5, grouped: true });
  assert.equal(list.ok, true);
  assert.equal(list.counted, 9);
  assert.equal(list.skipped, 2);
  assert.equal(list.missed, 6);
  assert.equal(list.never, 2);
  assert.equal(list.late, 4);
  assert.equal(list.share, 6 / 9);
  assert.equal(list.rest, 0);
  assert.deepEqual(list.rows.map((row) => row.row), [4, 9, 6, 3, 8, 10]);
  assert.deepEqual(list.rows.map((row) => row.late), [null, null, 595, 40, 40, 0.5]);
  assert.deepEqual(list.rows.map((row) => row.minutes), [null, null, 600, 45, 45, 5.5]);
  assert.deepEqual(list.rows.map((row) => row.group), ["rep c", "Rep B", "(blank)", "Rep B", "Rep D", "Rep A"]);
  assert.deepEqual(list.rows.map((row) => row.never), [true, true, false, false, false, false]);
  // Without a group column no group is carried.
  const plain = missedTarget(records, { targetMinutes: 5 });
  assert.equal(plain.grouped, false);
  assert.ok(plain.rows.every((row) => !("group" in row)));
  // A looser target leaves fewer leads on the list. Never answered leads always miss.
  assert.deepEqual(missedTarget(records, { targetMinutes: 45 }).rows.map((row) => row.row), [4, 9, 6]);
  assert.deepEqual(missedTarget(records, { targetMinutes: 525600 }).rows.map((row) => row.row), [4, 9]);
});

test("the missed target list shows 20 by default and reports the rest", () => {
  const records = [];
  for (let i = 0; i < 500; i++) records.push({ minutes: i % 10 === 0 ? 2 : 10 + ((i * 37) % 400), never: false });
  const list = missedTarget(records, { targetMinutes: 5 });
  assert.equal(list.missed, 450);
  assert.equal(list.rows.length, 20);
  assert.equal(list.rest, 430);
  for (let i = 1; i < list.rows.length; i++) assert.ok(list.rows[i - 1].minutes >= list.rows[i].minutes);
  const all = missedTarget(records, { targetMinutes: 5, limit: 200000 });
  assert.equal(all.rows.length, 450);
  assert.equal(all.rest, 0);
  assert.deepEqual(all.rows.slice(0, 20), list.rows);
  // Every row on the list is over the target, and no lead over the target is left off.
  assert.ok(all.rows.every((row) => row.minutes > 5 && row.late === row.minutes - 5));
  assert.equal(new Set(all.rows.map((row) => row.row)).size, 450);
  // Nobody missed: the list is empty and still usable.
  const none = missedTarget([{ minutes: 2 }, { minutes: 5 }], { targetMinutes: 5 });
  assert.equal(none.ok, true);
  assert.equal(none.missed, 0);
  assert.deepEqual(none.rows, []);
});

test("the missed target list refuses a missing target and a file with nothing to check", () => {
  for (const targetMinutes of [NaN, undefined, 0, -5, 525601, Infinity, "5"]) {
    const list = missedTarget([{ minutes: 10 }], { targetMinutes });
    assert.equal(list.ok, false);
    assert.match(list.message, /Set a target response time/);
  }
  assert.equal(missedTarget([{ minutes: 10 }]).ok, false);
  for (const records of [[], null, undefined, [{ minutes: NaN }, { minutes: "10" }]]) {
    const list = missedTarget(records, { targetMinutes: 5 });
    assert.equal(list.ok, false);
    assert.match(list.message, /No leads with a usable response time/);
  }
});

test("group values on the missed target list are plain text, however odd", () => {
  const long = "x".repeat(200);
  const names = ["__proto__", "constructor", "<img src=x onerror=alert(1)>", "=1+1", long, null, undefined, 42];
  const list = missedTarget(names.map((group) => ({ minutes: 90, never: false, group })), { targetMinutes: 5, grouped: true });
  assert.deepEqual(list.rows.map((row) => row.group), ["__proto__", "constructor", "<img src=x onerror=alert(1)>", "=1+1", "x".repeat(60) + "...", "(blank)", "(blank)", "42"]);
  assert.ok(list.rows.every((row) => typeof row.group === "string"));
  assert.equal({}.polluted, undefined);
});

test("the missed target download has a row for each lead and safe cells", () => {
  const records = [
    { minutes: 45.126, never: false, group: "=HYPERLINK(\"http://example.invalid\")" },
    { minutes: NaN, never: true, group: "+Rep B" },
    { minutes: 2, never: false, group: "Rep A" },
  ];
  const list = missedTarget(records, { targetMinutes: 5, grouped: true });
  const rows = missedExport(list, "owner");
  assert.deepEqual(rows, [
    ["Row in file", "owner", "Status", "Response time (minutes)", "Late by (minutes)"],
    [3, "+Rep B", "Never answered", "", ""],
    [2, "=HYPERLINK(\"http://example.invalid\")", "Answered late", 45.13, 40.13],
  ]);
  // Written through the CSV writer, no cell can run as a formula.
  const back = readCsv(writeCsv(rows));
  assert.equal(back.rows[0][1], "'+Rep B");
  assert.equal(back.rows[1][1], "'=HYPERLINK(\"http://example.invalid\")");
  for (const row of [back.headers].concat(back.rows)) for (const cell of row) assert.doesNotMatch(cell, /^[=+\-@\t\r]/);
  assert.equal(readCsv(writeCsv(missedExport(list, "=owner"))).headers[1], "'=owner");
  // With business hours on, the headers say so.
  assert.deepEqual(missedExport(list, "owner", true)[0], ["Row in file", "owner", "Status", "Response time (business minutes)", "Late by (business minutes)"]);
  // Without groups there is no group column, and a blank column name falls back to a plain word.
  assert.deepEqual(missedExport(missedTarget(records, { targetMinutes: 5 }), "owner")[0], ["Row in file", "Status", "Response time (minutes)", "Late by (minutes)"]);
  assert.equal(missedExport(list, "  ")[0][1], "Value");
  // Nothing to write gives the header row only.
  assert.equal(missedExport(null).length, 1);
  assert.equal(missedExport({ ok: false }, "owner").length, 1);
});

test("the grid download has one row for each day and hour", () => {
  const grid = arrivalGrid([
    { when: "2026-03-02 09:15", minutes: 10 },
    { when: "2026-03-02 09:45", minutes: 25 },
    { when: "2026-03-08 23:59", minutes: 90.456 },
  ]);
  const rows = gridExport(grid);
  assert.equal(rows.length, 1 + 7 * 24);
  assert.deepEqual(rows[0], ["Day", "Hour", "Leads", "Median (minutes)"]);
  assert.deepEqual(rows[1], ["Monday", 0, 0, ""]);
  assert.deepEqual(rows[1 + 9], ["Monday", 9, 2, 17.5]);
  assert.deepEqual(rows[rows.length - 1], ["Sunday", 23, 1, 90.46]);
  // The lead counts add up to the leads placed on the grid.
  assert.equal(rows.slice(1).reduce((sum, row) => sum + row[2], 0), grid.used);
  // Every cell is the page's own word or a number.
  const back = readCsv(writeCsv(rows));
  assert.equal(back.rows.length, 168);
  assert.equal(gridExport(null).length, 1);
  assert.equal(gridExport({ ok: false }).length, 1);
});

test("the weeks run Monday to Sunday and are listed oldest first", () => {
  const records = [
    { when: "2026-03-02 00:00", minutes: 10 }, // Monday, week of 2 March
    { when: "2026-03-08 23:59", minutes: 30 }, // Sunday, the same week
    { when: "2026-03-04 12:00", minutes: NaN, never: true }, // never answered, the same week
    { when: "2026-03-09 00:00", minutes: 4 }, // Monday, week of 9 March
    { when: "2026-03-25 10:00", minutes: 0.5 }, // week of 23 March, counts as one minute
    { when: "2026-03-26 10:00", minutes: 200 },
    { when: "2026-03-27 10:00", minutes: 60 },
    { when: "not a date", minutes: 60 }, // unreadable date
    { when: "2026-03-27 10:00", minutes: NaN }, // no usable response time
  ];
  const trend = weeklyTrend(records, { targetMinutes: 5 });
  assert.equal(trend.ok, true);
  assert.equal(trend.used, 7);
  assert.equal(trend.badDates, 1);
  assert.equal(trend.skipped, 1);
  assert.equal(trend.total, 4);
  assert.deepEqual(trend.weeks, [
    { start: "2026-03-02", leads: 3, answered: 2, never: 1, median: 20, withinTarget: 0 },
    { start: "2026-03-09", leads: 1, answered: 1, never: 0, median: 4, withinTarget: 1 },
    // A week with no leads is still listed, so a gap in the file can be seen.
    { start: "2026-03-16", leads: 0, answered: 0, never: 0, median: null, withinTarget: null },
    { start: "2026-03-23", leads: 3, answered: 3, never: 0, median: 60, withinTarget: 1 / 3 },
  ]);
  // The leads add up, and the order of the records does not matter.
  assert.equal(trend.weeks.reduce((sum, week) => sum + week.leads, 0), trend.used);
  assert.deepEqual(weeklyTrend(records.slice().reverse(), { targetMinutes: 5 }).weeks, trend.weeks);
  // With no target there is no share.
  assert.ok(weeklyTrend(records).weeks.every((week) => week.withinTarget === null));
  // Only the latest weeks are kept when a limit is set.
  const latest = weeklyTrend(records, { targetMinutes: 5, limit: 2 });
  assert.equal(latest.total, 4);
  assert.deepEqual(latest.weeks.map((week) => week.start), ["2026-03-16", "2026-03-23"]);
});

test("the weeks follow the time zone setting, the date order, and month and year ends", () => {
  // Sunday 11:30 pm as written is Monday in a zone two hours ahead.
  const late = [{ when: "2026-03-08 23:30", minutes: 10 }];
  assert.equal(weeklyTrend(late).weeks[0].start, "2026-03-02");
  assert.equal(weeklyTrend(late, { offsetMinutes: 120 }).weeks[0].start, "2026-03-09");
  // Monday 1 am as written is Sunday in a zone five hours behind.
  assert.equal(weeklyTrend([{ when: "2026-03-09T01:00:00Z", minutes: 10 }], { offsetMinutes: -300 }).weeks[0].start, "2026-03-02");
  // A week that crosses a year end is named by its Monday.
  const yearEnd = weeklyTrend([{ when: "2027-01-01 10:00", minutes: 10 }, { when: "2027-01-04 10:00", minutes: 10 }]);
  assert.deepEqual(yearEnd.weeks.map((week) => week.start), ["2026-12-28", "2027-01-04"]);
  // Across the leap day of 2028.
  assert.equal(weeklyTrend([{ when: "2028-03-01 10:00", minutes: 10 }]).weeks[0].start, "2028-02-28");
  // Day first dates are worked out from the file, or set.
  const dayFirst = weeklyTrend([{ when: "13/03/2026 10:00", minutes: 10 }, { when: "02/03/2026 10:00", minutes: 10 }]);
  assert.equal(dayFirst.dayFirst, true);
  assert.deepEqual(dayFirst.weeks.map((week) => week.start), ["2026-03-02", "2026-03-09"]);
  assert.equal(weeklyTrend([{ when: "02/03/2026 10:00", minutes: 10 }], { dayFirst: false }).weeks[0].start, "2026-02-02");
  // Fifty years of weeks is still one quick pass.
  const wide = weeklyTrend([{ when: "1976-01-05 10:00", minutes: 10 }, { when: "2026-03-02 10:00", minutes: 10 }], { limit: 200000 });
  assert.equal(wide.total, wide.weeks.length);
  assert.equal(wide.weeks.length, 2618);
  assert.equal(wide.weeks[0].start, "1976-01-05");
  assert.equal(wide.weeks[wide.weeks.length - 1].start, "2026-03-02");
});

test("the weeks refuse a file with no readable dates or no response times", () => {
  const noDates = weeklyTrend([{ when: "soon", minutes: 10 }, { when: "", minutes: 10 }]);
  assert.equal(noDates.ok, false);
  assert.equal(noDates.badDates, 2);
  assert.match(noDates.message, /No dates in that column could be read/);
  const noTimes = weeklyTrend([{ when: "2026-03-02 10:00", minutes: NaN }]);
  assert.equal(noTimes.ok, false);
  assert.match(noTimes.message, /No leads with a usable response time/);
  assert.equal(weeklyTrend([]).ok, false);
  assert.equal(weeklyTrend(null).ok, false);
});

test("the weeks download has a row for each week", () => {
  const trend = weeklyTrend(
    [
      { when: "2026-03-02 10:00", minutes: 10.126 },
      { when: "2026-03-03 10:00", minutes: NaN, never: true },
      { when: "2026-03-17 10:00", minutes: 3 },
    ],
    { targetMinutes: 5 },
  );
  assert.deepEqual(trendExport(trend), [
    ["Week starting (Monday)", "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"],
    ["2026-03-02", 2, 1, 1, 10.13, 0],
    ["2026-03-09", 0, 0, 0, "", ""],
    ["2026-03-16", 1, 1, 0, 3, 100],
  ]);
  const back = readCsv(writeCsv(trendExport(trend)));
  assert.equal(back.rows.length, 3);
  for (const row of [back.headers].concat(back.rows)) for (const cell of row) assert.doesNotMatch(cell, /^[=+\-@\t\r]/);
  assert.equal(trendExport(null).length, 1);
  assert.equal(trendExport({ ok: false }).length, 1);
});

// Holidays that business hours skip
test("holidays are read from typed dates, and nothing else is guessed", () => {
  const { parseHolidays } = require("../calc.js");
  assert.deepEqual(parseHolidays(""), { ok: true, days: [], dates: [], bad: [], repeats: 0 });
  assert.deepEqual(parseHolidays("   \n "), { ok: true, days: [], dates: [], bad: [], repeats: 0 });
  assert.deepEqual(parseHolidays(null).days, []);
  const day = Date.UTC(2026, 11, 25) / 86400000;
  assert.deepEqual(parseHolidays("2026-12-25").days, [day]);
  // Commas, semicolons, spaces and both kinds of line break all split dates. The list comes back oldest first.
  const many = parseHolidays("2027-01-01, 2026-12-25;2026-11-26\r\n2026-12-25\n\t2026-07-03 ");
  assert.equal(many.ok, true);
  assert.deepEqual(many.dates, ["2026-07-03", "2026-11-26", "2026-12-25", "2027-01-01"]);
  assert.equal(many.repeats, 1);
  assert.deepEqual(many.bad, []);
  // Only one way of writing a date is read. A date that does not exist is not moved to a nearby day.
  const bad = parseHolidays("12/25/2026 2026-02-30 2026-13-01 2026-1-5 25.12.2026 xmas 1969-12-25 2201-01-01 2028-02-29");
  assert.deepEqual(bad.dates, ["2028-02-29"]);
  assert.deepEqual(bad.bad, ["12/25/2026", "2026-02-30", "2026-13-01", "2026-1-5", "25.12.2026", "and more"]);
  // A long entry is cut before it is shown.
  assert.deepEqual(parseHolidays("x".repeat(500)).bad, ["x".repeat(20) + "..."]);
});

test("the holiday list has a size limit", () => {
  const { parseHolidays, MAX_HOLIDAYS } = require("../calc.js");
  assert.equal(MAX_HOLIDAYS, 400);
  const dates = [];
  for (let i = 0; i < 401; i++) dates.push(new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
  assert.equal(parseHolidays(dates.slice(0, 400).join(" ")).days.length, 400);
  const over = parseHolidays(dates.join(" "));
  assert.equal(over.ok, false);
  assert.deepEqual(over.days, []);
  assert.match(over.message, /more than 400 holidays/);
  const long = parseHolidays("2026-12-25 ".repeat(1000));
  assert.equal(long.ok, false);
  assert.match(long.message, /too long/);
});

test("no minute of a holiday counts toward business hours", () => {
  const day = (text) => Date.parse(text + "T00:00:00Z") / 86400000;
  const hours = { start: 9, end: 17, weekdaysOnly: true, holidays: [day("2026-03-06")] };
  const plain = { start: 9, end: 17, weekdaysOnly: true };
  // 2026-03-06 is a Friday. Thursday 4 pm to Monday 10 am is 1 hour, then 8 hours of Friday, then 1 hour.
  assert.equal(minutesBetween("2026-03-05 16:00", "2026-03-09 10:00", { hours: plain }), 600);
  assert.equal(minutesBetween("2026-03-05 16:00", "2026-03-09 10:00", { hours }), 120);
  // Created on the holiday: the clock starts when business hours next open, on Monday.
  assert.equal(minutesBetween("2026-03-06 10:00", "2026-03-09 09:10", { hours }), 10);
  // Answered on the holiday: only the time before it counts.
  assert.equal(minutesBetween("2026-03-05 16:30", "2026-03-06 12:00", { hours }), 30);
  // Created and answered on the holiday: nothing counts.
  assert.equal(minutesBetween("2026-03-06 10:00", "2026-03-06 15:00", { hours }), 0);
  // A holiday outside the gap changes nothing, and neither does one on a day off.
  assert.equal(minutesBetween("2026-03-09 16:00", "2026-03-10 10:00", { hours }), 120);
  const weekend = { start: 9, end: 17, weekdaysOnly: true, holidays: [day("2026-03-07"), day("2026-03-08")] };
  assert.equal(minutesBetween("2026-03-05 16:00", "2026-03-09 10:00", { hours: weekend }), 600);
  // The same holiday listed twice is skipped once.
  const twice = { start: 9, end: 17, weekdaysOnly: true, holidays: [day("2026-03-06"), day("2026-03-06")] };
  assert.equal(minutesBetween("2026-03-05 16:00", "2026-03-09 10:00", { hours: twice }), 120);
  // An empty list is the same as no list.
  assert.equal(minutesBetween("2026-03-05 16:00", "2026-03-09 10:00", { hours: { start: 9, end: 17, weekdaysOnly: true, holidays: [] } }), 600);
});

test("business hours with holidays match a count made one minute at a time", () => {
  const day = (text) => Date.parse(text + "T00:00:00Z") / 86400000;
  const days = [false, true, true, true, true, true, false]; // Tuesday to Saturday
  const holidays = ["2026-03-03", "2026-03-07", "2026-03-08", "2026-03-18", "2026-03-19", "2026-04-01"].map(day);
  const hours = { start: 8, end: 18, days, holidays };
  const closed = new Set(holidays);
  const stamp = (minutes) => new Date(minutes * 60000).toISOString().slice(0, 16).replace("T", " ");
  const slow = (from, to) => {
    let total = 0;
    for (let minute = from; minute < to; minute++) {
      const dayNumber = Math.floor(minute / 1440);
      const inDay = minute - dayNumber * 1440;
      if (days[(dayNumber + 3) % 7] && !closed.has(dayNumber) && inDay >= 480 && inDay < 1080) total += 1;
    }
    return total;
  };
  // Fixed arithmetic picks the pairs, so every run checks the same ones.
  const base = day("2026-02-27") * 1440;
  let seed = 7;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) {
    const from = base + Math.floor(next() * 40 * 1440);
    const to = from + Math.floor(next() * next() * 12 * 1440);
    assert.equal(minutesBetween(stamp(from), stamp(to), { hours }), slow(from, to), `${stamp(from)} to ${stamp(to)}`);
  }
});

test("a bad holiday list is refused, and response times report the holidays that count", () => {
  for (const holidays of ["2026-03-06", [1.5], ["20518"], [NaN], new Array(401).fill(20518)]) {
    const hours = { start: 9, end: 17, weekdaysOnly: true, holidays };
    assert.equal(minutesBetween("2026-03-05 16:00", "2026-03-09 10:00", { hours }), null);
    assert.equal(responseTimes([{ created: "2026-03-05 16:00", responded: "2026-03-09 10:00" }], { hours }).ok, false);
  }
  const friday = Date.parse("2026-03-06T00:00:00Z") / 86400000;
  const records = [
    { created: "2026-03-05 16:00", responded: "2026-03-09 10:00" },
    { created: "2026-03-06 10:00", responded: "2026-03-06 10:20" },
  ];
  const times = responseTimes(records, { hours: { start: 9, end: 17, weekdaysOnly: true, holidays: [friday, friday + 1] } });
  assert.equal(times.ok, true);
  assert.deepEqual(times.minutes, [120, 0]);
  // Clock time is never changed by a holiday.
  assert.deepEqual(times.clock, [5400, 20]);
  // Saturday is already a day off, so one holiday counts.
  assert.equal(times.holidays, 1);
  assert.equal(responseTimes(records, {}).holidays, 0);
  // With a time zone, the holiday is a day in the moved time. 2026-03-06 03:00 UTC is still Thursday at UTC-05:00.
  const moved = responseTimes([{ created: "2026-03-06 03:00", responded: "2026-03-06 15:00" }], {
    hours: { start: 9, end: 23, weekdaysOnly: true, holidays: [friday] },
    offsetMinutes: -300,
  });
  assert.deepEqual(moved.minutes, [60]);
});

// Finding the rep column and the lead source column by name
test("the rep and the lead source columns are found by their names", () => {
  const { guessGroupColumns } = require("../calc.js");
  assert.deepEqual(guessGroupColumns(["lead_id", "email", "created_at", "first_response_at", "owner", "source", "response_minutes"]), { owner: 4, source: 5 });
  assert.deepEqual(guessGroupColumns(["Lead Source", "Lead Owner"]), { owner: 1, source: 0 });
  assert.deepEqual(guessGroupColumns(["Assigned To", "Channel"]), { owner: 0, source: 1 });
  assert.deepEqual(guessGroupColumns(["OwnerId", "utm_campaign"]), { owner: 0, source: 1 });
  assert.deepEqual(guessGroupColumns(["Sales Rep", "utm_medium"]), { owner: 0, source: 1 });
  assert.deepEqual(guessGroupColumns(["rep", "origin"]), { owner: 0, source: 1 });
  // "rep" inside another word is not a rep column.
  assert.deepEqual(guessGroupColumns(["response_minutes", "first_reply_at", "report", "prepared", "premium"]), { owner: -1, source: -1 });
  // The first name that fits wins, and a column used for something else is skipped.
  assert.deepEqual(guessGroupColumns(["owner", "owner_2", "source", "source_detail"]), { owner: 0, source: 2 });
  assert.deepEqual(guessGroupColumns(["owner", "owner_2", "source"], [0]), { owner: 1, source: 2 });
  assert.deepEqual(guessGroupColumns([]), { owner: -1, source: -1 });
  assert.deepEqual(guessGroupColumns(null), { owner: -1, source: -1 });
  assert.deepEqual(guessGroupColumns([null, 5, "owner"]), { owner: 2, source: -1 });
});

// The share within target on the day by hour grid, and the order of the
// list of leads that missed the target

test("the grid says how each hour did against the target, and counts a never answered lead as a miss", () => {
  const records = [
    { when: "2026-03-02 09:05", minutes: 3 },
    { when: "2026-03-02 09:20", minutes: 5 },
    { when: "2026-03-02 09:40", minutes: 5.01 },
    { when: "2026-03-02 09:50", minutes: null, never: true },
    { when: "2026-03-03 14:00", minutes: null, never: true },
    { when: "2026-03-04 10:00", minutes: 400 },
    // Not marked as never answered, so it is not on the grid at all.
    { when: "2026-03-04 10:10", minutes: null },
    { when: "not a date", minutes: null, never: true },
  ];
  const grid = arrivalGrid(records, { targetMinutes: 5 });
  assert.equal(grid.target, 5);
  assert.equal(grid.used, 4);
  assert.equal(grid.neverPlaced, 2);
  // Exactly on the target is within it. Just over is not.
  assert.deepEqual(grid.cells[0][9], { count: 3, median: 5, band: 0, never: 1, within: 2, share: 0.5, shareBand: 2 });
  // An hour where nobody was answered has no median, and a share of zero.
  assert.deepEqual(grid.cells[1][14], { count: 0, median: null, band: null, never: 1, within: 0, share: 0, shareBand: 5 });
  assert.deepEqual(grid.cells[2][10], { count: 1, median: 400, band: 4, never: 0, within: 0, share: 0, shareBand: 5 });
  // An hour with no leads has no share to show.
  assert.deepEqual(grid.cells[6][23], { count: 0, median: null, band: null, never: 0, within: 0, share: null, shareBand: null });
  assert.deepEqual(grid.shareBands, ["90% or more", "75% to 90%", "50% to 75%", "25% to 50%", "10% to 25%", "Under 10%"]);
  // Every lead placed is counted once, within or not.
  let leads = 0;
  let within = 0;
  for (const day of grid.cells) for (const cell of day) (leads += cell.count + cell.never), (within += cell.within);
  assert.equal(leads, 6);
  assert.equal(within, 2);
  // The medians and the slowest block are the same with or without a target.
  const plain = arrivalGrid(records);
  assert.deepEqual(plain.slowest, grid.slowest);
  for (let day = 0; day < 7; day++)
    for (let hour = 0; hour < 24; hour++) {
      assert.equal(plain.cells[day][hour].count, grid.cells[day][hour].count);
      assert.equal(plain.cells[day][hour].median, grid.cells[day][hour].median);
    }
});

test("each share band starts at its own limit", () => {
  const cases = [
    [10, 10, 0],
    [9, 10, 0],
    [89, 100, 1],
    [3, 4, 1],
    [1, 2, 2],
    [1, 4, 3],
    [1, 10, 4],
    [9, 100, 5],
    [0, 3, 5],
  ];
  for (const [within, leads, band] of cases) {
    const records = [];
    for (let i = 0; i < leads; i++) records.push({ when: "2026-03-02 09:00", minutes: i < within ? 1 : 60 });
    assert.equal(arrivalGrid(records, { targetMinutes: 5 }).cells[0][9].shareBand, band, `${within} of ${leads}`);
  }
});

test("the block that missed the target most needs enough leads, and a tie goes to the busier block", () => {
  const records = [];
  const add = (when, minutes, times, never) => {
    for (let i = 0; i < times; i++) records.push({ when, minutes, never });
  };
  add("2026-03-02 09:10", 2, 4);
  add("2026-03-02 10:10", 60, 4);
  // Tuesday afternoon: nobody in time, six leads, one of them never answered.
  add("2026-03-03 13:00", 90, 5);
  add("2026-03-03 14:00", null, 1, true);
  // Wednesday: nobody in time either, but only five leads.
  add("2026-03-04 13:00", 90, 5);
  // Thursday: nobody in time, but too few leads to name.
  add("2026-03-05 13:00", 90, 4);
  const grid = arrivalGrid(records, { targetMinutes: 5 });
  assert.deepEqual(grid.worst, { day: 1, dayName: "Tuesday", startHour: 12, endHour: 16, share: 0, within: 0, leads: 6 });
  assert.equal(arrivalGrid(records, { targetMinutes: 5, minLeads: 9 }).worst, null);
  // With a target nobody missed, the first block that qualifies is named, at a full share.
  assert.equal(arrivalGrid(records.slice(0, 8), { targetMinutes: 600 }).worst.share, 1);
  // The time zone setting moves the block with the leads in it.
  assert.equal(arrivalGrid(records, { targetMinutes: 5, offsetMinutes: -300 }).worst.startHour, 8);
});

test("a target that is missing or out of range leaves the grid as it was", () => {
  const records = [
    { when: "2026-03-02 09:05", minutes: 10 },
    { when: "2026-03-02 09:20", minutes: null, never: true },
  ];
  for (const targetMinutes of [undefined, null, NaN, 0, 0.5, -5, Infinity, 525601, "5", "<script>", {}, [], true, { valueOf: () => 5 }]) {
    const grid = arrivalGrid(records, { targetMinutes });
    assert.equal(grid.ok, true);
    assert.equal(grid.target, null);
    assert.equal(grid.worst, null);
    assert.deepEqual(grid.cells[0][9], { count: 1, median: 10, band: 1 });
    assert.deepEqual(gridExport(grid)[0], ["Day", "Hour", "Leads", "Median (minutes)"]);
  }
  // No options at all is the oldest call, and still works.
  assert.deepEqual(arrivalGrid(records).cells[0][9], { count: 1, median: 10, band: 1 });
  // A file where nobody was answered has no grid without a target.
  assert.equal(arrivalGrid([records[1]]).ok, false);
  assert.equal(arrivalGrid([records[1]], { targetMinutes: 0 }).ok, false);
});

test("the grid download with a target adds three columns at the end and keeps the first four", () => {
  const records = [
    { when: "2026-03-02 09:15", minutes: 4 },
    { when: "2026-03-02 09:45", minutes: 25 },
    { when: "2026-03-02 09:50", minutes: 30 },
    { when: "2026-03-03 11:00", minutes: null, never: true },
    { when: "2026-03-08 23:59", minutes: 90.456 },
  ];
  const rows = gridExport(arrivalGrid(records, { targetMinutes: 5 }));
  const old = gridExport(arrivalGrid(records));
  assert.equal(rows.length, 1 + 7 * 24);
  assert.deepEqual(rows[0], ["Day", "Hour", "Leads", "Median (minutes)", "Never answered", "Within target", "Within target (%)"]);
  // Someone who reads the first four columns by place gets what they always got.
  rows.forEach((row, index) => assert.deepEqual(row.slice(0, 4), old[index]));
  assert.deepEqual(rows[1], ["Monday", 0, 0, "", 0, 0, ""]);
  assert.deepEqual(rows[1 + 9], ["Monday", 9, 3, 25, 0, 1, 33.3]);
  assert.deepEqual(rows[1 + 24 + 11], ["Tuesday", 11, 0, "", 1, 0, 0]);
  assert.deepEqual(rows[rows.length - 1], ["Sunday", 23, 1, 90.46, 0, 0, 0]);
  // Every cell is the page's own word or a number, so the file reads back the same.
  const back = readCsv(writeCsv(rows));
  assert.equal(back.rows.length, 168);
  assert.equal(back.headers.length, 7);
  for (const row of back.rows) for (const cell of row.slice(1)) assert.match(cell, /^(\d+(\.\d+)?)?$/);
});

const sortable = [
  { minutes: 90, group: "beta" }, // row 2
  { minutes: 3, group: "alpha" }, // row 3, met the target
  { minutes: null, never: true, group: "Alpha" }, // row 4
  { minutes: 20, group: "" }, // row 5
  { minutes: 90, group: "alpha " }, // row 6
  { minutes: 6, group: "Gamma" }, // row 7
  { minutes: null, never: true, group: "beta" }, // row 8
  { minutes: "soon", group: "alpha" }, // row 9, left out
  { minutes: 20, group: "Beta" }, // row 10
];
const order = (sort, extra) => missedTarget(sortable, Object.assign({ targetMinutes: 5, grouped: true, sort }, extra)).rows.map((row) => row.row);

test("the missed target list can be put in six orders, and ties are settled the same way every time", () => {
  // Slowest first is the order the list always had.
  assert.deepEqual(order("slowest"), [4, 8, 2, 6, 5, 10, 7]);
  assert.deepEqual(order(undefined), order("slowest"));
  // Fastest first puts the near misses on top and the never answered leads last, each tie in file order.
  assert.deepEqual(order("fastest"), [7, 5, 10, 2, 6, 4, 8]);
  assert.deepEqual(order("row"), [2, 4, 5, 6, 7, 8, 10]);
  assert.deepEqual(order("row-desc"), [10, 8, 7, 6, 5, 4, 2]);
  // By group: capitals and outer spaces do not split a value, "(blank)" sorts by its own name,
  // and leads with the same value stay slowest first.
  assert.deepEqual(order("group"), [5, 4, 6, 8, 2, 10, 7]);
  assert.deepEqual(order("group-desc"), [7, 8, 2, 10, 4, 6, 5]);
  const list = missedTarget(sortable, { targetMinutes: 5, grouped: true, sort: "group" });
  assert.equal(list.sort, "group");
  assert.deepEqual(list.rows.map((row) => row.group), ["(blank)", "Alpha", "alpha", "beta", "beta", "Beta", "Gamma"]);
  // The counts do not depend on the order.
  for (const sort of ["slowest", "fastest", "row", "row-desc", "group", "group-desc"]) {
    const sorted = missedTarget(sortable, { targetMinutes: 5, grouped: true, sort });
    assert.deepEqual([sorted.counted, sorted.missed, sorted.never, sorted.late, sorted.skipped, sorted.rest], [8, 7, 2, 5, 1, 0]);
    assert.equal(sorted.sort, sort);
  }
});

test("the cap on the missed target list is applied after the order is", () => {
  assert.deepEqual(order("fastest", { limit: 2 }), [7, 5]);
  assert.deepEqual(order("row-desc", { limit: 3 }), [10, 8, 7]);
  const capped = missedTarget(sortable, { targetMinutes: 5, grouped: true, sort: "group", limit: 3 });
  assert.equal(capped.missed, 7);
  assert.equal(capped.rest, 4);
  // 450 leads late: the 20 shown are the 20 quickest of them, and the full list has every one.
  const records = [];
  for (let i = 0; i < 500; i++) records.push({ minutes: i < 50 ? 2 : 1000 - i });
  const shown = missedTarget(records, { targetMinutes: 5, sort: "fastest" });
  assert.equal(shown.rows.length, 20);
  assert.equal(shown.rest, 430);
  assert.deepEqual(shown.rows.map((row) => row.minutes), Array.from({ length: 20 }, (unused, i) => 501 + i));
  const all = missedTarget(records, { targetMinutes: 5, sort: "fastest", limit: 200000 });
  assert.equal(all.rows.length, 450);
  for (let i = 1; i < all.rows.length; i++) assert.ok(all.rows[i - 1].minutes <= all.rows[i].minutes);
});

test("an order that is not on the list means slowest first, and the records are left as they were", () => {
  const before = JSON.stringify(sortable);
  for (const sort of ["", "Slowest", "ROW", "row asc", "__proto__", "constructor", "toString", "<script>alert(1)</script>", 3, null, {}, ["row"], true, { toString: () => "row" }]) {
    const list = missedTarget(sortable, { targetMinutes: 5, grouped: true, sort });
    assert.equal(list.sort, "slowest");
    assert.deepEqual(list.rows.map((row) => row.row), [4, 8, 2, 6, 5, 10, 7]);
  }
  // Ordering by a group needs a group column.
  for (const sort of ["group", "group-desc"]) {
    const list = missedTarget(sortable, { targetMinutes: 5, sort });
    assert.equal(list.sort, "slowest");
    assert.deepEqual(list.rows.map((row) => row.row), [4, 8, 2, 6, 5, 10, 7]);
    assert.equal("group" in list.rows[0], false);
  }
  assert.equal(JSON.stringify(sortable), before);
});

test("odd group values sort as plain text and never break the order", () => {
  const names = ["__proto__", "constructor", "<b>x</b>", "=1+1", undefined, null, 7, "x".repeat(200), "Zed", "abe", "hasOwnProperty"];
  const records = names.map((group) => ({ minutes: 90, group }));
  const list = missedTarget(records, { targetMinutes: 5, grouped: true, sort: "group" });
  assert.equal(list.missed, names.length);
  const labels = list.rows.map((row) => row.group);
  for (const label of labels) assert.equal(typeof label, "string");
  assert.deepEqual(labels, labels.slice().sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0)));
  assert.deepEqual(labels.slice().reverse(), missedTarget(records.slice().reverse(), { targetMinutes: 5, grouped: true, sort: "group-desc" }).rows.map((row) => row.group));
  // The download follows the order of the list it is given.
  const rows = missedExport(missedTarget(sortable, { targetMinutes: 5, grouped: true, sort: "row-desc" }), "owner");
  assert.deepEqual(rows.slice(1).map((row) => row[0]), [10, 8, 7, 6, 5, 4, 2]);
  assert.equal(readCsv(writeCsv(missedExport(list, "owner"))).rows.filter((row) => row[1] === "'=1+1").length, 1);
});

test("the shown share never rounds up into the next band or to 100% with a miss", () => {
  const { sharePercent } = require("../calc.js");
  // 26 of 29 is 89.66%, in the 75% to 90% band, so it is not written as 90%.
  assert.equal(sharePercent(26, 29), 89);
  assert.equal(sharePercent(26, 29, 1), 89.7);
  // One miss in 200 or in 2,000 is not 100%.
  assert.equal(sharePercent(199, 200), 99);
  assert.equal(sharePercent(1999, 2000, 1), 99.9);
  assert.equal(sharePercent(200, 200), 100);
  assert.equal(sharePercent(200, 200, 1), 100);
  // Every band edge: just under it stays under, on it stays on.
  for (const edge of [10, 25, 50, 75, 90]) {
    assert.equal(sharePercent(edge * 100 - 4, 10000), edge - 1, `just under ${edge}`);
    assert.equal(sharePercent(edge * 100 - 4, 10000, 1), edge - 0.1, `just under ${edge}, one place`);
    assert.equal(sharePercent(edge, 100), edge);
  }
  // Away from an edge the percent is rounded the usual way.
  assert.equal(sharePercent(1, 8), 13);
  assert.equal(sharePercent(1, 3, 1), 33.3);
  assert.equal(sharePercent(2, 3), 67);
  assert.equal(sharePercent(0, 3), 0);
  // The shown percent always sits in the band the cell is shaded with.
  const edges = [0.9, 0.75, 0.5, 0.25, 0.1, 0];
  const bandOf = (share) => edges.findIndex((edge) => share >= edge);
  for (let leads = 1; leads <= 120; leads++)
    for (let within = 0; within <= leads; within++)
      for (const places of [0, 1]) {
        const shown = sharePercent(within, leads, places);
        assert.equal(bandOf(shown / 100), bandOf(within / leads), `${within} of ${leads}`);
        if (within < leads) assert.ok(shown < 100, `${within} of ${leads}`);
      }
  for (const bad of [
    [1, 0],
    [2, 1],
    [-1, 5],
    [NaN, 5],
    ["1", 5],
    [1, Infinity],
  ])
    assert.equal(sharePercent(bad[0], bad[1]), null);
});

test("the grid and its download show 26 of 29 in the band it is shaded with", () => {
  const records = [];
  for (let i = 0; i < 29; i++) records.push({ when: "2026-03-02 09:00", minutes: i < 26 ? 1 : 60 });
  const grid = arrivalGrid(records, { targetMinutes: 5 });
  assert.equal(grid.cells[0][9].shareBand, 1);
  const { sharePercent } = require("../calc.js");
  assert.equal(sharePercent(grid.cells[0][9].within, 29), 89);
  // 1,999 of 2,000 would round to 100.0 in the download.
  const many = [];
  for (let i = 0; i < 2000; i++) many.push({ when: "2026-03-02 09:00", minutes: i < 1999 ? 1 : 60 });
  assert.equal(gridExport(arrivalGrid(many, { targetMinutes: 5 }))[1 + 9][6], 99.9);
  const edge = [];
  for (let i = 0; i < 10000; i++) edge.push({ when: "2026-03-02 09:00", minutes: i < 8996 ? 1 : 60 });
  assert.equal(gridExport(arrivalGrid(edge, { targetMinutes: 5 }))[1 + 9][6], 89.9);
});

test("the count of leads placed on the grid includes the never answered ones when a target is set", () => {
  const records = [
    { when: "2026-03-02 09:05", minutes: 3 },
    { when: "2026-03-02 09:20", minutes: 50 },
    { when: "2026-03-02 09:50", minutes: null, never: true },
    { when: "2026-03-03 14:00", minutes: null, never: true },
    { when: "not a date", minutes: null, never: true },
    { when: "2026-03-04 10:10", minutes: null },
  ];
  const grid = arrivalGrid(records, { targetMinutes: 5 });
  assert.equal(grid.used, 2);
  assert.equal(grid.neverPlaced, 2);
  assert.equal(grid.placed, 4);
  // The number matches the leads in the cells.
  let inCells = 0;
  for (const day of grid.cells) for (const cell of day) inCells += cell.count + cell.never;
  assert.equal(inCells, grid.placed);
  // With no target the cells hold answered leads only.
  assert.equal(arrivalGrid(records).placed, 2);
  // The page uses that number for the share view.
  const page = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "app.js"), "utf8");
  assert.match(page, /leadWord\(grid\.placed\) \+ " placed on the grid"/);
});

test("a file where every lead was never answered still gets a grid when a target is set", () => {
  const records = [
    { when: "2026-03-02 09:05", minutes: null, never: true },
    { when: "2026-03-02 09:40", minutes: null, never: true },
    { when: "2026-03-03 14:00", minutes: null, never: true },
    { when: "not a date", minutes: null, never: true },
  ];
  const grid = arrivalGrid(records, { targetMinutes: 5 });
  assert.equal(grid.ok, true);
  assert.equal(grid.used, 0);
  assert.equal(grid.neverPlaced, 3);
  assert.equal(grid.placed, 3);
  assert.deepEqual(grid.cells[0][9], { count: 0, median: null, band: null, never: 2, within: 0, share: 0, shareBand: 5 });
  assert.equal(grid.slowest, null);
  // Too few leads for a named block here, and with enough the block is named at a share of zero.
  assert.equal(grid.worst, null);
  assert.deepEqual(arrivalGrid(records, { targetMinutes: 5, minLeads: 2 }).worst, {
    day: 0, dayName: "Monday", startHour: 8, endHour: 12, share: 0, within: 0, leads: 2,
  });
  assert.deepEqual(gridExport(grid)[1 + 9], ["Monday", 9, 0, "", 2, 0, 0]);
  // With no target, or with no date that can be read, there is still nothing to place.
  assert.equal(arrivalGrid(records).ok, false);
  assert.equal(arrivalGrid([records[3]], { targetMinutes: 5 }).ok, false);
  // Leads with no response time that are not marked as never answered are not placed.
  assert.equal(arrivalGrid([{ when: "2026-03-02 09:05", minutes: null }], { targetMinutes: 5 }).ok, false);
});

// The coverage gap finder: blocks of the week ranked by how leads fared

const { coverageGaps, gapExport, GAP_BLOCKS, MAX_GAPS_SHOWN } = require("../calc.js");

// Leads for one block: `answered` response times and `never` leads with no answer.
// 2026-03-02 is a Monday, so day 0 is Monday.
function gapLeads(day, hour, answered, never) {
  const when = "2026-03-0" + (2 + day) + " " + (hour < 10 ? "0" : "") + hour + ":30";
  return answered
    .map((minutes) => ({ when, minutes, never: false }))
    .concat(Array.from({ length: never || 0 }, () => ({ when, minutes: NaN, never: true })));
}

test("coverage gaps count leads, never answered and the median wait for each block", () => {
  const gaps = coverageGaps(gapLeads(0, 9, [10, 20, 30, 400], 1).concat(gapLeads(1, 22, [5, 5, 5, 5, 5])), { targetMinutes: 30 });
  assert.equal(gaps.ok, true);
  assert.equal(gaps.blockHours, 4);
  assert.equal(gaps.minLeads, 5);
  assert.equal(gaps.target, 30);
  assert.equal(gaps.placed, 10);
  assert.equal(gaps.neverPlaced, 1);
  assert.equal(gaps.total, 2);
  const [first, second] = gaps.ranked;
  assert.deepEqual(
    { rank: first.rank, dayName: first.dayName, startHour: first.startHour, endHour: first.endHour, leads: first.leads, answered: first.answered, never: first.never },
    { rank: 1, dayName: "Monday", startHour: 8, endHour: 12, leads: 5, answered: 4, never: 1 },
  );
  assert.equal(first.neverShare, 0.2);
  assert.equal(first.median, 25);
  // Answered in exactly the target time is within it. One late and one never answered missed.
  assert.equal(first.late, 1);
  assert.equal(first.missed, 2);
  assert.equal(first.missedShare, 0.4);
  assert.deepEqual([second.rank, second.dayName, second.startHour, second.endHour, second.leads, second.missed, second.median], [2, "Tuesday", 20, 24, 5, 0, 5]);
  assert.deepEqual(gaps.thin, []);
});

test("the ranking rule is share missed, then share never answered, then median wait, then leads, then the earlier block", () => {
  const records = []
    // Same share missed (all of them), told apart by the share never answered.
    .concat(gapLeads(0, 0, [100, 100, 100, 100], 1))
    .concat(gapLeads(0, 4, [100, 100, 100], 2))
    // Same share missed and none never answered, told apart by the median wait.
    .concat(gapLeads(0, 8, [90, 90, 90, 90, 90]))
    .concat(gapLeads(0, 12, [500, 500, 500, 500, 500]))
    // Same on all three, told apart by the number of leads.
    .concat(gapLeads(1, 0, [70, 70, 70, 70, 70]))
    .concat(gapLeads(1, 4, [70, 70, 70, 70, 70, 70]))
    // Same on everything, so the earlier day and hour comes first.
    .concat(gapLeads(3, 8, [65, 65, 65, 65, 65]))
    .concat(gapLeads(2, 20, [65, 65, 65, 65, 65]))
    // A lower share missed comes after all of those, however slow its misses were.
    .concat(gapLeads(4, 0, [1, 1, 1, 1, 9000], 0))
    .concat(gapLeads(4, 4, [1, 1, 1, 1, 1, 1]));
  const gaps = coverageGaps(records, { targetMinutes: 60 });
  assert.deepEqual(
    gaps.ranked.map((block) => block.dayName + " " + block.startHour),
    ["Monday 4", "Monday 0", "Monday 12", "Monday 8", "Tuesday 4", "Tuesday 0", "Wednesday 20", "Thursday 8", "Friday 0", "Friday 4"],
  );
  assert.deepEqual(gaps.ranked.map((block) => block.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  // A block where nobody was answered has no median and waits longest of all.
  const silent = coverageGaps(gapLeads(0, 0, [], 5).concat(gapLeads(0, 4, [9000, 9000, 9000, 9000, 9000])), { targetMinutes: 60 });
  assert.equal(silent.ranked[0].median, null);
  assert.equal(silent.ranked[0].neverShare, 1);
  assert.equal(silent.ranked[1].median, 9000);
});

test("with no usable target the ranking starts at the share never answered and says nothing about misses", () => {
  const records = gapLeads(0, 0, [5000, 5000, 5000, 5000, 5000]).concat(gapLeads(0, 4, [2, 2, 2, 2], 1));
  for (const target of [undefined, NaN, 0, -5, 1e9, "60", null]) {
    const gaps = coverageGaps(records, { targetMinutes: target });
    assert.equal(gaps.target, null);
    assert.deepEqual(gaps.ranked.map((block) => block.startHour), [4, 0]);
    for (const block of gaps.ranked) assert.deepEqual([block.late, block.missed, block.missedShare], [null, null, null]);
    assert.deepEqual(gapExport(gaps)[0], ["Rank", "Day", "Start hour", "End hour", "Leads", "Answered", "Never answered", "Never answered (%)", "Median wait (minutes)"]);
  }
});

test("blocks under the minimum lead count are not ranked and still show their counts", () => {
  const records = gapLeads(0, 0, [10, 10, 10, 10, 10, 10]).concat(gapLeads(5, 12, [9000], 1)).concat(gapLeads(6, 20, [], 1));
  const gaps = coverageGaps(records, { targetMinutes: 30, minLeads: 3 });
  // Two thin blocks where every lead missed do not outrank the one block with enough leads.
  assert.equal(gaps.total, 1);
  assert.equal(gaps.ranked[0].dayName, "Monday");
  assert.equal(gaps.ranked[0].missed, 0);
  assert.deepEqual(gaps.thin.map((block) => [block.rank, block.dayName, block.leads, block.never, block.missed]), [[null, "Saturday", 2, 1, 2], [null, "Sunday", 1, 1, 1]]);
  assert.equal(gaps.thinLeads, 3);
  assert.equal(gaps.thinNever, 2);
  // Every lead is in a ranked block or a thin one.
  assert.equal(gaps.ranked.reduce((sum, block) => sum + block.leads, 0) + gaps.thinLeads, gaps.placed);
  // With a minimum of 1 every block is ranked, and with a high one none is.
  assert.equal(coverageGaps(records, { targetMinutes: 30, minLeads: 1 }).thin.length, 0);
  const none = coverageGaps(records, { targetMinutes: 30, minLeads: 7 });
  assert.equal(none.ok, true);
  assert.equal(none.total, 0);
  assert.equal(none.thin.length, 3);
  // The default is 5 leads.
  assert.equal(coverageGaps(records, {}).minLeads, 5);
  assert.equal(coverageGaps(records).minLeads, 5);
});

test("the minimum lead count must be a whole number from 1 to 200,000, and nothing is guessed from a bad one", () => {
  const records = gapLeads(0, 0, [10, 10, 10, 10, 10]);
  for (const bad of [0, -1, 2.5, NaN, Infinity, "5", null, 200001, {}, []]) {
    const gaps = coverageGaps(records, { minLeads: bad });
    assert.equal(gaps.ok, false, String(bad));
    assert.match(gaps.message, /whole number from 1 to 200000/);
    assert.equal(gaps.ranked, undefined);
  }
  assert.equal(coverageGaps(records, { minLeads: 200000 }).ok, true);
});

test("blocks can be 1, 2 or 4 hours long, and any other length means 4", () => {
  assert.deepEqual(GAP_BLOCKS, [1, 2, 4]);
  const records = gapLeads(0, 9, [10, 10, 10]).concat(gapLeads(0, 10, [50, 50, 50])).concat(gapLeads(0, 11, [90, 90, 90]));
  const one = coverageGaps(records, { blockHours: 1, minLeads: 1, targetMinutes: 30 });
  assert.deepEqual(one.ranked.map((block) => [block.startHour, block.endHour, block.leads]), [[11, 12, 3], [10, 11, 3], [9, 10, 3]]);
  const two = coverageGaps(records, { blockHours: 2, minLeads: 1, targetMinutes: 30 });
  assert.deepEqual(two.ranked.map((block) => [block.startHour, block.endHour, block.leads]), [[10, 12, 6], [8, 10, 3]]);
  for (const length of [4, 3, 0, 24, "1", NaN, undefined, -1]) {
    const gaps = coverageGaps(records, { blockHours: length, minLeads: 1, targetMinutes: 30 });
    assert.equal(gaps.blockHours, 4);
    assert.deepEqual(gaps.ranked.map((block) => [block.startHour, block.endHour, block.leads]), [[8, 12, 9]]);
  }
  // The last block of a day ends at hour 24 and Sunday is the last day.
  const late = coverageGaps([{ when: "2026-03-08 23:59", minutes: 5 }], { blockHours: 1, minLeads: 1 });
  assert.deepEqual([late.ranked[0].dayName, late.ranked[0].startHour, late.ranked[0].endHour], ["Sunday", 23, 24]);
});

test("coverage gaps follow the time zone setting and leave out what cannot be placed", () => {
  const records = [
    { when: "2026-03-02 01:30", minutes: 10 },
    { when: "2026-03-02T01:45:00Z", minutes: NaN, never: true },
    { when: "not a date", minutes: 10 },
    { when: "", minutes: NaN, never: true },
    { when: "2026-03-02 09:00", minutes: NaN },
    { when: "2026-03-02 09:00", minutes: -4 },
    { when: "2026-03-02 09:00", minutes: "12" },
  ];
  const plain = coverageGaps(records, { minLeads: 1 });
  assert.deepEqual([plain.placed, plain.neverPlaced, plain.badDates, plain.skipped], [2, 1, 2, 3]);
  assert.deepEqual([plain.ranked[0].dayName, plain.ranked[0].startHour, plain.ranked[0].leads, plain.ranked[0].never], ["Monday", 0, 2, 1]);
  // Five hours west of UTC, 1:30 am on Monday is 8:30 pm on Sunday.
  const moved = coverageGaps(records, { minLeads: 1, offsetMinutes: -300 });
  assert.deepEqual([moved.ranked[0].dayName, moved.ranked[0].startHour, moved.ranked[0].leads], ["Sunday", 20, 2]);
  // Response times are held to the same limits as everywhere else.
  const clamped = coverageGaps([{ when: "2026-03-02 01:30", minutes: 0 }, { when: "2026-03-02 01:31", minutes: 1e12 }], { minLeads: 1 });
  assert.equal(clamped.ranked[0].median, (1 + 525600) / 2);
  // Nothing to place is said plainly.
  assert.match(coverageGaps([{ when: "soon", minutes: 5 }]).message, /No dates in that column could be read/);
  assert.match(coverageGaps([{ when: "2026-03-02 09:00", minutes: NaN }]).message, /nothing to rank/);
  assert.equal(coverageGaps([]).ok, false);
});

test("hostile text in a date cell never becomes a block or a name", () => {
  const records = ["__proto__", "constructor", "<script>alert(1)</script>", '=HYPERLINK("http://evil.example")', "2026-03-02 09:00" + "9".repeat(60), {}, null, undefined, 7].map(
    (when) => ({ when, minutes: 10, never: false }),
  );
  const gaps = coverageGaps(records.concat(gapLeads(2, 14, [30, 30, 30, 30, 30])), { targetMinutes: 5 });
  assert.equal(gaps.badDates, 9);
  assert.equal(gaps.placed, 5);
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  for (const row of gapExport(gaps).slice(1)) {
    assert.ok(days.includes(row[1]));
    for (const cell of row.slice(2)) assert.equal(typeof cell, "number");
  }
});

test("the gap download has every block with a lead, ranked first, and every row has its lead count", () => {
  const records = gapLeads(0, 8, [10, 10, 10, 50, 50], 1).concat(gapLeads(1, 8, [1, 1, 1, 1, 1])).concat(gapLeads(6, 0, [], 2)).concat(gapLeads(2, 16, [7.333]));
  const gaps = coverageGaps(records, { targetMinutes: 30 });
  assert.deepEqual(gapExport(gaps), [
    ["Rank", "Day", "Start hour", "End hour", "Leads", "Answered", "Never answered", "Never answered (%)", "Median wait (minutes)", "Missed target", "Missed target (%)"],
    [1, "Monday", 8, 12, 6, 5, 1, 16.7, 10, 3, 50],
    [2, "Tuesday", 8, 12, 5, 5, 0, 0, 1, 0, 0],
    ["", "Wednesday", 16, 20, 1, 1, 0, 0, 7.33, 0, 0],
    ["", "Sunday", 0, 4, 2, 0, 2, 100, "", 2, 100],
  ]);
  // A result that is not ok gives the header row only.
  assert.equal(gapExport(coverageGaps([])).length, 1);
  assert.equal(gapExport(null).length, 1);
  // The page shows the first ten ranked blocks unless it asks for more.
  const many = [];
  for (let day = 0; day < 7; day++) for (let hour = 0; hour < 24; hour += 4) many.push(...gapLeads(day, hour, [10, 20, 30, 40, 50 + day + hour]));
  const shown = coverageGaps(many, { targetMinutes: 30 });
  assert.equal(MAX_GAPS_SHOWN, 10);
  assert.deepEqual([shown.total, shown.ranked.length, shown.rest], [42, 10, 32]);
  const all = coverageGaps(many, { targetMinutes: 30, limit: 168 });
  assert.deepEqual([all.ranked.length, all.rest], [42, 0]);
  assert.equal(gapExport(all).length, 43);
});

// Business hours that differ by day of the week

// A slow check to compare against: walks every minute between two dates and
// counts the ones inside that day's hours. Day 0 of the running clock is a
// Thursday, so (day + 3) % 7 is the day of the week with Monday as 0.
function slowBusinessMinutes(fromText, toText, hours) {
  const { parseStamp } = require("../calc.js");
  const from = parseStamp(fromText).minutes;
  const to = parseStamp(toText).minutes;
  const open = hours.days || [true, true, true, true, true, !hours.weekdaysOnly, !hours.weekdaysOnly];
  let total = 0;
  for (let minute = Math.floor(from); minute < to; minute++) {
    const day = Math.floor(minute / 1440);
    const weekday = (day + 3) % 7;
    if (!open[weekday] || (hours.holidays || []).includes(day)) continue;
    const own = hours.daily ? hours.daily[weekday] : hours;
    const inDay = minute - day * 1440;
    if (inDay >= own.start * 60 && inDay < own.end * 60) total += 1;
  }
  return total;
}

const sameEveryDay = (start, end) => [0, 1, 2, 3, 4, 5, 6].map(() => ({ start, end }));

test("each work day can have its own hours", () => {
  // Monday to Thursday 9 to 5, Friday 9 to 1.
  const daily = sameEveryDay(9, 17);
  daily[4] = { start: 9, end: 13 };
  const hours = { start: 9, end: 17, weekdaysOnly: true, daily };
  // 2026-03-06 is a Friday. A lead at noon answered Monday at 9:20 waits one Friday hour and 20 Monday minutes.
  assert.equal(minutesBetween("2026-03-06 12:00", "2026-03-09 09:20", { hours }), 80);
  // With one window for every day the same lead waits five Friday hours.
  assert.equal(minutesBetween("2026-03-06 12:00", "2026-03-09 09:20", { hours: { start: 9, end: 17, weekdaysOnly: true } }), 320);
  // Created after the short Friday ends: the clock starts on Monday.
  assert.equal(minutesBetween("2026-03-06 14:00", "2026-03-09 09:20", { hours }), 20);
  // Created and answered after the short Friday ends: no working time at all.
  assert.equal(minutesBetween("2026-03-06 14:00", "2026-03-06 16:30", { hours }), 0);
  // A whole week is 4 days of 8 hours and one of 4.
  assert.equal(minutesBetween("2026-03-02 00:00", "2026-03-09 00:00", { hours }), 4 * 480 + 240);
  // Ten years is counted in one step and is still exact: 522 weeks is 3,654 days.
  assert.equal(minutesBetween("2026-03-02 00:00", "2036-03-03 00:00", { hours }), 522 * (4 * 480 + 240));
  // A late start on one day.
  const lateMonday = sameEveryDay(9, 17);
  lateMonday[0] = { start: 12, end: 20 };
  assert.equal(minutesBetween("2026-03-01 23:00", "2026-03-02 12:45", { hours: { start: 9, end: 17, weekdaysOnly: true, daily: lateMonday } }), 45);
  assert.equal(minutesBetween("2026-03-02 19:00", "2026-03-03 09:30", { hours: { start: 9, end: 17, weekdaysOnly: true, daily: lateMonday } }), 90);
});

test("the same hours on every day, written day by day, give exactly the old result", () => {
  let seed = 20261231;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const two = (value) => String(value).padStart(2, "0");
  const stamp = (time) => {
    const date = new Date(time);
    return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
  };
  const holidays = [20514, 20515, 20520, 20522];
  const sets = [
    { start: 9, end: 17, weekdaysOnly: true },
    { start: 0, end: 24 },
    { start: 8, end: 20, days: [true, false, true, true, false, true, false] },
    { start: 9, end: 17, weekdaysOnly: true, holidays },
    { start: 22, end: 24, days: [false, false, false, false, false, true, true], holidays },
  ];
  for (const hours of sets) {
    const records = [];
    for (let i = 0; i < 400; i++) {
      const created = Date.UTC(2026, 1, 20) + Math.floor(next() * 40 * 86400) * 1000;
      records.push({ created: stamp(created), responded: stamp(created + Math.floor(Math.pow(next(), 3) * 30 * 86400) * 1000) });
    }
    const old = responseTimes(records, { hours });
    const byDay = responseTimes(records, { hours: Object.assign({}, hours, { daily: sameEveryDay(hours.start, hours.end) }) });
    assert.deepEqual(byDay, old);
    // With `daily`, the shared start and end are not read at all.
    const noShared = Object.assign({}, hours, { daily: sameEveryDay(hours.start, hours.end) });
    delete noShared.start;
    delete noShared.end;
    assert.deepEqual(responseTimes(records, { hours: noShared }), old);
    // An absent or null `daily` is the old behavior.
    assert.deepEqual(responseTimes(records, { hours: Object.assign({}, hours, { daily: null }) }), old);
    assert.deepEqual(responseTimes(records, { hours: Object.assign({}, hours, { daily: undefined }) }), old);
  }
});

test("business hours by day match a minute by minute count, holidays included", () => {
  let seed = 4242;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const two = (value) => String(value).padStart(2, "0");
  const stamp = (time) => {
    const date = new Date(time);
    return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
  };
  const day = (text) => parseStamp(text + " 00:00").dayNumber;
  const sets = [
    { weekdaysOnly: true, daily: [{ start: 9, end: 17 }, { start: 8, end: 18 }, { start: 9, end: 17 }, { start: 10, end: 16 }, { start: 9, end: 13 }, { start: 0, end: 24 }, { start: 0, end: 24 }] },
    { days: [true, true, true, true, true, true, false], daily: [{ start: 9, end: 17 }, { start: 9, end: 17 }, { start: 9, end: 17 }, { start: 9, end: 17 }, { start: 9, end: 17 }, { start: 10, end: 14 }, null] },
    { daily: [{ start: 0, end: 24 }, { start: 23, end: 24 }, { start: 0, end: 1 }, { start: 6, end: 7 }, { start: 12, end: 24 }, { start: 0, end: 12 }, { start: 5, end: 22 }] },
    // A holiday on the short Friday, one on a long Tuesday, and one on a day off.
    { weekdaysOnly: true, holidays: [day("2026-03-06"), day("2026-03-10"), day("2026-03-14")], daily: [{ start: 9, end: 17 }, { start: 8, end: 18 }, { start: 9, end: 17 }, { start: 10, end: 16 }, { start: 9, end: 13 }, null, null] },
  ];
  for (const hours of sets) {
    for (let i = 0; i < 150; i++) {
      const created = Date.UTC(2026, 2, 1) + Math.floor(next() * 14 * 1440) * 60000;
      const from = stamp(created);
      const to = stamp(created + Math.floor(Math.pow(next(), 2) * 12 * 1440) * 60000);
      assert.equal(minutesBetween(from, to, { hours }), slowBusinessMinutes(from, to, hours), `${from} to ${to}`);
    }
  }
  // The holiday on the short Friday takes off 4 hours, and the one on the long Tuesday takes off 10.
  const withHolidays = sets[3];
  const without = Object.assign({}, withHolidays, { holidays: [] });
  assert.equal(minutesBetween("2026-03-02 00:00", "2026-03-16 00:00", { hours: without }), 2 * (480 + 600 + 480 + 360 + 240));
  assert.equal(minutesBetween("2026-03-02 00:00", "2026-03-16 00:00", { hours: withHolidays }), 2 * (480 + 600 + 480 + 360 + 240) - 240 - 600);
  assert.equal(responseTimes([{ created: "2026-03-02 00:00", responded: "2026-03-16 00:00" }], { hours: withHolidays }).holidays, 2);
});

test("hours for each day are checked, and a day off is not", () => {
  const good = sameEveryDay(9, 17);
  const check = (daily, extra) => responseTimes([], { hours: Object.assign({ start: 9, end: 17, weekdaysOnly: true, daily }, extra) });
  assert.equal(check(good).ok, true);
  assert.equal(check("9-17").message, "Hours for each day must be a list of seven days, Monday first.");
  assert.equal(check(good.slice(0, 6)).message, "Hours for each day must be a list of seven days, Monday first.");
  const backwards = sameEveryDay(9, 17);
  backwards[2] = { start: 17, end: 9 };
  assert.equal(check(backwards).message, "Wednesday: The end of business hours must be after the start.");
  const empty = sameEveryDay(9, 17);
  empty[3] = { start: 9, end: 9 };
  assert.equal(check(empty).message, "Thursday: The end of business hours must be after the start.");
  const half = sameEveryDay(9, 17);
  half[0] = { start: 9.5, end: 17 };
  assert.equal(check(half).message, "Monday: Business hours must be whole hours.");
  const far = sameEveryDay(9, 17);
  far[4] = { start: 9, end: 25 };
  assert.equal(check(far).message, "Friday: Business hours must fall between 0 and 24.");
  for (const bad of [null, undefined, "9", 9, {}, { start: "9", end: "17" }, { start: NaN, end: 17 }, { start: 9, end: Infinity }, []]) {
    const list = sameEveryDay(9, 17);
    list[1] = bad;
    assert.equal(check(list).message, "Tuesday: Pick a start and an end hour.");
    assert.equal(minutesBetween("2026-03-02 09:00", "2026-03-02 10:00", { hours: { weekdaysOnly: true, daily: list } }), null);
  }
  // The entry of a day off is never read, so anything can sit there.
  const weekend = sameEveryDay(9, 17);
  weekend[5] = { start: 99, end: -1 };
  weekend[6] = "<script>";
  assert.equal(check(weekend).ok, true);
  assert.equal(minutesBetween("2026-03-06 16:00", "2026-03-09 09:30", { hours: { weekdaysOnly: true, daily: weekend } }), 90);
  // Tick Saturday and the same entry is now read and refused.
  assert.equal(check(weekend, { days: [true, true, true, true, true, true, false], weekdaysOnly: false }).message, "Saturday: Business hours must fall between 0 and 24.");
  // No work day at all is still refused first.
  assert.equal(check(good, { days: [false, false, false, false, false, false, false] }).message, "Pick at least one work day.");
  // Without `daily` the shared hours are still required.
  assert.equal(responseTimes([], { hours: { weekdaysOnly: true } }).message, "Pick a start and an end hour.");
  // A crafted list cannot reach a prototype.
  const crafted = JSON.parse('[{"start":9,"end":17,"__proto__":{"polluted":1}},{"start":9,"end":17},{"start":9,"end":17},{"start":9,"end":17},{"start":9,"end":17},null,null]');
  assert.equal(check(crafted).ok, true);
  assert.equal({}.polluted, undefined);
});

// The two group by columns crossed: each rep within each source

const pairLeads = (group, second, minutes, never) =>
  minutes.map((value) => ({ group, second, minutes: value, never: false })).concat(Array.from({ length: never || 0 }, () => ({ group, second, minutes: NaN, never: true })));

test("the cross table has one row for each pair, ranked slowest median first", () => {
  const { groupCross } = require("../calc.js");
  const records = pairLeads("Ana", "Web", [10, 20, 30, 40, 50])
    .concat(pairLeads("Ana", "Event", [5, 5, 5, 5, 600], 1))
    .concat(pairLeads("Ben", "Web", [90, 100, 110, 120, 130, 140]))
    .concat(pairLeads("Ben", "Event", [1, 2]))
    .concat(pairLeads("Cy", "Web", [], 5));
  const cross = groupCross(records, { targetMinutes: 30 });
  assert.equal(cross.ok, true);
  assert.deepEqual([cross.leads, cross.pairs, cross.total, cross.thinTotal, cross.thinLeads, cross.thinNever, cross.minLeads], [24, 5, 4, 1, 2, 0, 5]);
  assert.deepEqual(
    cross.ranked.map((pair) => [pair.rank, pair.first, pair.second, pair.leads, pair.answered, pair.never, pair.median, pair.withinTarget]),
    [
      // Nobody was answered, so this pair comes first, as in the breakdowns.
      [1, "Cy", "Web", 5, 0, 5, null, 0],
      [2, "Ben", "Web", 6, 6, 0, 115, 0],
      [3, "Ana", "Web", 5, 5, 0, 30, 3 / 5],
      // A never answered lead counts in the pair's leads and as a miss.
      [4, "Ana", "Event", 6, 5, 1, 5, 4 / 6],
    ],
  );
  // The thin pair is counted and listed, and has no rank.
  assert.deepEqual(cross.thin, [{ rank: null, first: "Ben", second: "Event", leads: 2, answered: 2, never: 0, median: 1.5, withinTarget: 1 }]);
  // Every lead is in exactly one pair.
  const all = groupCross(records, { minLeads: 1 });
  assert.equal(all.ranked.reduce((sum, pair) => sum + pair.leads, 0), 24);
  assert.equal(all.thinTotal, 0);
  assert.equal(all.ranked[0].withinTarget, null);
  // The pairs of one value add up to that value's row in the plain breakdown.
  const plain = groupBreakdown(records, { targetMinutes: 30 });
  for (const group of plain.groups) {
    const mine = all.ranked.filter((pair) => pair.first === group.label);
    assert.equal(mine.reduce((sum, pair) => sum + pair.leads, 0), group.leads);
    assert.equal(mine.reduce((sum, pair) => sum + pair.never, 0), group.never);
  }
});

test("the minimum leads setting decides what is ranked, and a bad one ranks nothing", () => {
  const { groupCross } = require("../calc.js");
  const records = pairLeads("A", "x", [1, 2, 3]).concat(pairLeads("A", "y", [9])).concat(pairLeads("B", "x", [4, 5], 2));
  assert.deepEqual([groupCross(records).total, groupCross(records).thinTotal], [0, 3]);
  assert.deepEqual(groupCross(records).ranked, []);
  assert.deepEqual([groupCross(records, { minLeads: 3 }).total, groupCross(records, { minLeads: 3 }).thinLeads], [2, 1]);
  assert.deepEqual([groupCross(records, { minLeads: 4 }).total, groupCross(records, { minLeads: 4 }).thinNever], [1, 0]);
  assert.equal(groupCross(records, { minLeads: 200000 }).total, 0);
  for (const bad of [0, -1, 2.5, NaN, Infinity, "5", null, 200001, [5], {}]) {
    const result = groupCross(records, { minLeads: bad });
    assert.equal(result.ok, false, `${String(bad)} was used`);
    assert.equal(result.message, "The fewest leads a pair needs must be a whole number from 1 to 200000.");
    assert.equal(result.ranked, undefined);
  }
  // Ties: the same median goes to the pair with more leads, then A to Z.
  const tied = pairLeads("b", "z", [10, 10]).concat(pairLeads("a", "z", [10, 10])).concat(pairLeads("c", "z", [10, 10, 10])).concat(pairLeads("a", "y", [10, 10]));
  assert.deepEqual(groupCross(tied, { minLeads: 1 }).ranked.map((pair) => pair.first + pair.second), ["cz", "ay", "az", "bz"]);
  // Thin pairs are listed A to Z, not by speed, so the order says nothing about them.
  assert.deepEqual(groupCross(pairLeads("b", "z", [1]).concat(pairLeads("B", "a", [900])).concat(pairLeads("a", "z", [50]))).thin.map((pair) => pair.first + pair.second), ["az", "Ba", "bz"]);
  // The limit caps the rows, never the counts.
  const many = [];
  for (let i = 0; i < 60; i++) many.push(...pairLeads("rep " + (i % 6), "source " + i, [i + 1, i + 2]));
  const shown = groupCross(many, { minLeads: 2 });
  assert.deepEqual([shown.total, shown.ranked.length, shown.pairs], [60, 20, 60]);
  assert.equal(groupCross(many, { minLeads: 2, limit: 1000 }).ranked.length, 60);
  assert.deepEqual([groupCross(many, { minLeads: 3 }).thinTotal, groupCross(many, { minLeads: 3 }).thin.length, groupCross(many, { minLeads: 3 }).thinLeads], [60, 20, 120]);
});

test("the cross table treats values the way the breakdowns do, and hostile values are only labels", () => {
  const { groupCross } = require("../calc.js");
  const records = pairLeads(" Web Form ", "REP A", [10])
    .concat(pairLeads("web form", "Rep a ", [20]))
    .concat(pairLeads("", null, [30]))
    .concat(pairLeads(undefined, "  ", [40]))
    .concat(pairLeads("__proto__", "constructor", [50]))
    .concat(pairLeads("constructor", "__proto__", [60]))
    .concat(pairLeads("toString", "hasOwnProperty", [70]))
    .concat(pairLeads("x".repeat(100), "<img src=x onerror=alert(1)>", [80]))
    // Not a response time and not marked never answered: left out and counted.
    .concat([{ group: "a", second: "b", minutes: NaN }, { group: "a", second: "b", minutes: -5 }, { group: "a", second: "b", minutes: "12" }]);
  const cross = groupCross(records, { minLeads: 1, targetMinutes: 30 });
  assert.equal(cross.skipped, 3);
  assert.equal(cross.pairs, 6);
  const byName = Object.fromEntries(cross.ranked.map((pair) => [pair.first + " / " + pair.second, pair]));
  // Capital letters and outer spaces do not make a new pair, and the first spelling seen is the label.
  assert.deepEqual([byName["Web Form / REP A"].leads, byName["Web Form / REP A"].median], [2, 15]);
  assert.deepEqual([byName["(blank) / (blank)"].leads, byName["(blank) / (blank)"].median], [2, 35]);
  assert.equal(byName["__proto__ / constructor"].leads, 1);
  assert.equal(byName["constructor / __proto__"].leads, 1);
  assert.equal(byName["toString / hasOwnProperty"].leads, 1);
  assert.equal(byName["x".repeat(60) + "... / <img src=x onerror=alert(1)>"].leads, 1);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.leads, undefined);
  // Times are held to the same floor and ceiling as everywhere else.
  const edges = groupCross(pairLeads("a", "b", [0, 0.2, 1e12]), { minLeads: 1 });
  assert.equal(edges.ranked[0].median, 1);
  // Nothing to split.
  assert.equal(groupCross([]).ok, false);
  assert.equal(groupCross(null).ok, false);
  assert.deepEqual([groupCross([{ group: "a", second: "b", minutes: NaN }]).ok, groupCross([{ group: "a", second: "b", minutes: NaN }]).skipped], [false, 1]);
});

test("the cross download has every pair, ranked first, and thin pairs with a blank rank", () => {
  const { groupCross, crossExport } = require("../calc.js");
  const records = pairLeads("Ana", "Web", [10, 20, 30, 40, 50.555]).concat(pairLeads("=Ben", "+Event", [1, 2])).concat(pairLeads("Cy", "Web", [], 5));
  const rows = crossExport(groupCross(records, { targetMinutes: 30 }), "owner", "source");
  assert.deepEqual(rows, [
    ["Rank", "owner", "source", "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"],
    [1, "Cy", "Web", 5, 0, 5, "", 0],
    [2, "Ana", "Web", 5, 5, 0, 30, 60],
    ["", "=Ben", "+Event", 2, 2, 0, 1.5, 100],
  ]);
  // The CSV writer makes the formula-like names safe.
  const back = parse(serialize(rows));
  assert.deepEqual(back.rows[2].slice(0, 3), ["", "'=Ben", "'+Event"]);
  // No target: the last column is blank. Blank or missing headers get the page's own words.
  assert.deepEqual(crossExport(groupCross(records, { minLeads: 1 }), " ", undefined)[0].slice(1, 3), ["Value", "Second value"]);
  assert.equal(crossExport(groupCross(records, { minLeads: 1 }), "a", "b")[1][7], "");
  assert.equal(crossExport(groupCross([]), "a", "b").length, 1);
  assert.equal(crossExport(null).length, 1);
});

// Follow-up cadence: the second and the third touch

test("follow-up counts who got a second and a third touch, and the gaps between them", () => {
  const { followUpCadence } = require("../calc.js");
  const lead = (responded, second, third) => ({ created: "2026-03-02 09:00", responded, second: second || "", third: third || "" });
  const records = [
    lead("2026-03-02 09:10"), // one touch and nothing more
    lead("2026-03-02 09:20", ""),
    lead("2026-03-02 10:00", "2026-03-03 10:00"), // a gap of one day
    lead("2026-03-02 10:00", "2026-03-04 10:00"), // two days
    lead("2026-03-02 10:00", "2026-03-02 10:30", "2026-03-02 12:30"), // 30 minutes, then 2 hours
    lead("2026-03-02 10:00", "2026-03-05 10:00", "2026-03-09 10:00"), // 3 days, then 4 days
    lead(""), // never answered
  ];
  const cadence = followUpCadence(records);
  assert.equal(cadence.ok, true);
  assert.deepEqual(
    [cadence.counted, cadence.second, cadence.third, cadence.oneOnly, cadence.twoOnly, cadence.neverAnswered, cadence.gaps],
    [6, 4, 2, 2, 2, 1, 6],
  );
  assert.deepEqual([cadence.secondShare, cadence.thirdShare, cadence.oneOnlyShare], [4 / 6, 2 / 6, 2 / 6]);
  // First to second: 30, 1440, 2880, 4320. Second to third: 120, 5760. All six together: 30, 120, 1440, 2880, 4320, 5760.
  assert.deepEqual([cadence.medianSecond, cadence.medianThird, cadence.medianGap], [2160, 2940, 2160]);
  assert.deepEqual([cadence.badDates, cadence.backwards, cadence.gapped, cadence.orphans, cadence.unusable], [0, 0, 0, 0, 0]);
  // Rows are only built when asked for, one for each lead counted, in file order.
  assert.deepEqual(cadence.rows, []);
  assert.deepEqual(followUpCadence(records, { limit: 100 }).rows, [
    { row: 2, touches: 1, gapSecond: null, gapThird: null },
    { row: 3, touches: 1, gapSecond: null, gapThird: null },
    { row: 4, touches: 2, gapSecond: 1440, gapThird: null },
    { row: 5, touches: 2, gapSecond: 2880, gapThird: null },
    { row: 6, touches: 3, gapSecond: 30, gapThird: 120 },
    { row: 7, touches: 3, gapSecond: 4320, gapThird: 5760 },
  ]);
  assert.equal(followUpCadence(records, { limit: 2 }).rows.length, 2);
  // With the third touch not in use, its column is not read at all.
  const two = followUpCadence(records, { third: false });
  assert.deepEqual([two.counted, two.second, two.third, two.oneOnly, two.twoOnly, two.medianThird, two.gaps, two.thirdUsed], [6, 4, 0, 2, 4, null, 4, false]);
  assert.equal(two.medianGap, 2160);
});

test("follow-up leaves out and counts what it cannot read, and guesses nothing", () => {
  const { followUpCadence } = require("../calc.js");
  const records = [
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "2026-03-03 09:30", third: "" },
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "tomorrow", third: "" }, // not a date
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "2026-03-03 09:30", third: "2026-02-30 10:00" }, // no such day
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "2026-03-02 09:29", third: "" }, // before the first response
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "2026-03-03 09:30", third: "2026-03-03 09:00" }, // before the second
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "", third: "2026-03-05 09:00" }, // a third with no second
    { created: "2026-03-02 09:00", responded: "", second: "2026-03-03 09:00", third: "" }, // never answered, with a later touch
    { created: "2026-03-02 09:00", responded: "  ", second: "", third: "" }, // never answered
    { created: "not a date", responded: "2026-03-02 09:30", second: "2026-03-03 09:30", third: "" }, // no response time
    { created: "2026-03-02 09:00", responded: "2026-03-01 09:30", second: "2026-03-03 09:30", third: "" }, // answered before created
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "2026-03-02 09:30", third: "2026-03-02 09:30" }, // all at once: gaps of 0
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30" }, // the touch cells are missing
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: 5, third: null }, // not text: read as blank
  ];
  const cadence = followUpCadence(records, { limit: 50 });
  assert.deepEqual(
    [cadence.counted, cadence.second, cadence.third, cadence.oneOnly, cadence.badDates, cadence.backwards, cadence.gapped, cadence.neverAnswered, cadence.orphans, cadence.unusable],
    [4, 2, 1, 2, 2, 2, 1, 2, 1, 2],
  );
  assert.deepEqual(cadence.rows.map((row) => row.row), [2, 12, 13, 14]);
  assert.deepEqual([cadence.medianSecond, cadence.medianThird, cadence.medianGap], [720, 0, 0]);
  // The leads counted and the leads left out add up to the leads with a response time.
  const answered = responseTimes(records).answered;
  assert.equal(cadence.counted + cadence.badDates + cadence.backwards + cadence.gapped, answered);
  // Nothing to count: the reasons are still reported.
  const none = followUpCadence(records.slice(1, 10));
  assert.equal(none.ok, false);
  assert.match(none.message, /no follow-up to count/);
  assert.deepEqual([none.badDates, none.backwards, none.gapped, none.orphans], [2, 2, 1, 1]);
  assert.equal(followUpCadence([]).ok, false);
  assert.equal(followUpCadence(null).ok, false);
  // A date over the length limit is not read, however long it is.
  const long = followUpCadence([{ created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "2026-03-03 09:30" + "0".repeat(100000), third: "" }]);
  assert.deepEqual([long.ok, long.badDates], [false, 1]);
});

test("follow-up gaps are by the clock, follow the time zone setting, and read day first dates", () => {
  const { followUpCadence } = require("../calc.js");
  // Friday afternoon to Monday morning is 2 days and 18 hours on the clock.
  const weekend = followUpCadence([{ created: "2026-03-06 14:00", responded: "2026-03-06 15:00", second: "2026-03-09 09:00", third: "" }]);
  assert.equal(weekend.medianSecond, 66 * 60);
  // A touch written with its own offset lines up once a time zone is picked.
  const zoned = [{ created: "2026-03-02T09:00:00Z", responded: "2026-03-02T09:30:00Z", second: "2026-03-02T12:30:00+02:00", third: "" }];
  assert.equal(followUpCadence(zoned, { offsetMinutes: -300 }).medianSecond, 60);
  // As written, the offset is ignored, the same as for the response time.
  assert.equal(followUpCadence(zoned).medianSecond, 180);
  // Day first is settled by the touch columns too when it is not given.
  const dayFirst = [{ created: "02/03/2026 09:00", responded: "02/03/2026 09:30", second: "13/03/2026 09:30", third: "" }];
  assert.deepEqual([followUpCadence(dayFirst).dayFirst, followUpCadence(dayFirst).medianSecond], [true, 11 * 1440]);
  assert.equal(followUpCadence(dayFirst, { dayFirst: false }).ok, false);
  // Group values ride along for the download, cut and named like everywhere else.
  const grouped = followUpCadence(
    [
      { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "", third: "", group: " Rep A " },
      { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "", third: "", group: "" },
      { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "", third: "", group: "y".repeat(90) },
    ],
    { grouped: true, limit: 10 },
  );
  assert.deepEqual(grouped.rows.map((row) => row.group), ["Rep A", "(blank)", "y".repeat(60) + "..."]);
});

test("the follow-up download has one row for each lead counted, with blank gaps where there was no touch", () => {
  const { followUpCadence, cadenceExport } = require("../calc.js");
  const records = [
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "", third: "", group: "=Rep A" },
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "2026-03-02 10:00:20", third: "", group: "Rep B" },
    { created: "2026-03-02 09:00", responded: "", second: "", third: "", group: "Rep B" },
    { created: "2026-03-02 09:00", responded: "2026-03-02 09:30", second: "2026-03-03 09:30", third: "2026-03-05 09:30", group: "Rep C" },
  ];
  assert.deepEqual(cadenceExport(followUpCadence(records, { limit: 10, grouped: true }), "owner"), [
    ["Row in file", "owner", "Touches", "First to second touch (minutes)", "Second to third touch (minutes)"],
    [2, "=Rep A", 1, "", ""],
    [3, "Rep B", 2, 30.33, ""],
    [5, "Rep C", 3, 1440, 2880],
  ]);
  assert.deepEqual(cadenceExport(followUpCadence(records, { limit: 10 }), "owner")[0], ["Row in file", "Touches", "First to second touch (minutes)", "Second to third touch (minutes)"]);
  assert.equal(cadenceExport(followUpCadence(records, { limit: 10 }))[1].length, 4);
  assert.equal(cadenceExport(followUpCadence([])).length, 1);
  assert.equal(cadenceExport(null).length, 1);
});

test("a second and a third touch column are found by name alone", () => {
  const { guessTouchColumns } = require("../calc.js");
  assert.deepEqual(guessTouchColumns(["lead_id", "created_at", "first_response_at", "owner", "second_touch_at", "third_touch_at"]), { second: 4, third: 5 });
  assert.deepEqual(guessTouchColumns(["Created", "First Touch", "Touch 2 Date", "Touch 3 Date"]), { second: 2, third: 3 });
  assert.deepEqual(guessTouchColumns(["created", "responded", "2nd contact", "3rd contact"]), { second: 2, third: 3 });
  assert.deepEqual(guessTouchColumns(["created", "responded", "follow_up_2", "followup3"]), { second: 2, third: 3 });
  // A year, an id or a count is not a touch.
  assert.deepEqual(guessTouchColumns(["lead_id", "2026 created", "first_response_at", "touch_23", "seconds_to_respond", "rep2", "q3_score"]), { second: -1, third: -1 });
  // A column already in use is never picked, and the first name that fits wins.
  assert.deepEqual(guessTouchColumns(["second_touch", "second_call", "third_touch"], [0]), { second: 1, third: 2 });
  assert.deepEqual(guessTouchColumns(["third touch"]), { second: -1, third: 0 });
  // Only text is read, and a very long name is not read at all.
  assert.deepEqual(guessTouchColumns([null, 2, {}, "second " + "x".repeat(500)]), { second: -1, third: -1 });
  assert.deepEqual(guessTouchColumns("second"), { second: -1, third: -1 });
  assert.deepEqual(guessTouchColumns(undefined), { second: -1, third: -1 });
});

test("a touch column that proves the file is day first settles the date order for every column", () => {
  const { followUpCadence } = require("../calc.js");
  // Nothing in the creation or the first response is over 12. Only the second touch on the 15th shows the order.
  const records = [
    { created: "05/03/2026 09:00", responded: "05/03/2026 10:00", second: "15/03/2026 10:00", third: "" },
    { created: "06/03/2026 09:00", responded: "06/03/2026 10:00", second: "07/03/2026 10:00", third: "" },
  ];
  const times = responseTimes(records);
  assert.equal(times.dayFirst, true);
  assert.deepEqual(times.minutes, [60, 60]);
  // The cadence is handed that one result, as the page hands it over.
  const cadence = followUpCadence(records, { dayFirst: times.dayFirst, limit: 10 });
  assert.equal(cadence.ok, true);
  assert.deepEqual([cadence.counted, cadence.second, cadence.badDates, cadence.backwards], [2, 2, 0, 0]);
  assert.deepEqual(cadence.rows.map((row) => row.gapSecond), [10 * 1440, 1440]);
  // Read month first, the 15th month cannot be read and the other gap runs from June to July.
  const wrong = followUpCadence(records, { dayFirst: false, limit: 10 });
  assert.deepEqual([wrong.counted, wrong.badDates, wrong.rows[0].gapSecond], [1, 1, 43200]);
  // The third touch counts too, and a touch column can also show the file is month first.
  const third = responseTimes([{ created: "05/03/2026 09:00", responded: "05/03/2026 10:00", second: "06/03/2026 10:00", third: "25/03/2026 10:00" }]);
  assert.equal(third.dayFirst, true);
  const month = responseTimes([{ created: "05/03/2026 09:00", responded: "05/03/2026 10:00", second: "05/15/2026 10:00" }]);
  assert.equal(month.dayFirst, false);
  // The touch cells are only looked at for the order. They change no response time and no count.
  const plain = responseTimes(records.map((record) => ({ created: record.created, responded: record.responded })));
  assert.equal(plain.dayFirst, false);
  const same = responseTimes(records, { dayFirst: false });
  assert.deepEqual(Object.assign({}, same), Object.assign({}, plain));
  // A touch cell that is not text, or not a date, is passed over.
  for (const second of [undefined, null, 15, {}, "soon", "__proto__", "15/03/2026"]) assert.equal(responseTimes([{ created: "05/03/2026 09:00", responded: "05/03/2026 10:00", second }]).dayFirst, false);
});
