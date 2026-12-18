// Speed-to-lead math. No dependencies. Works in the browser and in Node.
//
// The model: every time response time doubles, a fixed share of lead conversion
// is lost. That share is the "decay" input. It is an assumption the user sets,
// not a universal constant.

(function (root) {
  "use strict";

  var MIN_MINUTES = 1;

  function isNumber(value) {
    return typeof value === "number" && isFinite(value);
  }

  // Returns a list of problems with the inputs. An empty list means they are usable.
  function validate(input) {
    var problems = [];
    function check(key, label, min, max) {
      var value = input[key];
      if (!isNumber(value)) problems.push({ field: key, message: label + " must be a number." });
      else if (value < min) problems.push({ field: key, message: label + " must be at least " + min + "." });
      else if (max !== undefined && value > max)
        problems.push({ field: key, message: label + " must be " + max + " or less." });
    }
    check("leadsPerMonth", "Leads per month", 0);
    check("currentMinutes", "Current response time", MIN_MINUTES);
    check("targetMinutes", "Target response time", MIN_MINUTES);
    check("conversionRate", "Lead to opportunity rate", 0, 100);
    check("closeRate", "Close rate", 0, 100);
    check("dealValue", "Average deal value", 0);
    check("decay", "Conversion lost per doubling", 0, 90);
    return problems;
  }

  // Conversion rate (0 to 100) at a given response time, anchored on the
  // conversion rate the team sees today at its current response time.
  function conversionAt(minutes, input) {
    var doublings = Math.log2(Math.max(minutes, MIN_MINUTES) / input.currentMinutes);
    var rate = input.conversionRate * Math.pow(1 - input.decay / 100, doublings);
    return Math.min(rate, 100);
  }

  function revenueAt(minutes, input) {
    var opportunities = input.leadsPerMonth * (conversionAt(minutes, input) / 100);
    var deals = opportunities * (input.closeRate / 100);
    return { minutes: minutes, conversionRate: conversionAt(minutes, input), deals: deals, revenue: deals * input.dealValue };
  }

  function calculate(input) {
    var problems = validate(input);
    if (problems.length > 0) return { ok: false, problems: problems };

    var current = revenueAt(input.currentMinutes, input);
    var target = revenueAt(input.targetMinutes, input);
    var monthlyGap = target.revenue - current.revenue;

    return {
      ok: true,
      current: current,
      target: target,
      monthlyGap: monthlyGap,
      annualGap: monthlyGap * 12,
      extraDealsPerMonth: target.deals - current.deals,
      scenarios: [5, 30, 60, 240, 1440].map(function (minutes) {
        return revenueAt(minutes, input);
      }),
    };
  }

  var api = { calculate: calculate, validate: validate, conversionAt: conversionAt };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SpeedToLead = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
