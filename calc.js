// Speed-to-lead math. No dependencies. Works in the browser and in Node.
//
// The model: every time response time doubles, a fixed share of lead conversion
// is lost. That share is the "decay" input. It is an assumption the user sets,
// not a universal constant.

(function (root) {
  "use strict";

  var MIN_MINUTES = 1;
  var MAX_MINUTES = 525600; // one year. Upper limits keep every result a finite number.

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
    check("leadsPerMonth", "Leads per month", 0, 1e9);
    check("currentMinutes", "Current response time", MIN_MINUTES, MAX_MINUTES);
    check("targetMinutes", "Target response time", MIN_MINUTES, MAX_MINUTES);
    check("conversionRate", "Lead to opportunity rate", 0, 100);
    check("closeRate", "Close rate", 0, 100);
    check("dealValue", "Average deal value", 0, 1e12);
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

  // Works out the "conversion lost per doubling" figure from two groups of
  // leads: ones answered fast and ones answered slow.
  function deriveDecay(sample) {
    var keys = ["fastMinutes", "fastRate", "slowMinutes", "slowRate"];
    for (var i = 0; i < keys.length; i++) {
      if (!isNumber(sample[keys[i]])) return { ok: false, message: "Fill in all four numbers." };
    }
    if (sample.fastMinutes < MIN_MINUTES) return { ok: false, message: "Fast response time must be at least 1 minute." };
    if (sample.slowMinutes <= sample.fastMinutes)
      return { ok: false, message: "The slow response time must be longer than the fast one." };
    if (sample.fastRate <= 0 || sample.fastRate > 100 || sample.slowRate < 0 || sample.slowRate > 100)
      return { ok: false, message: "Conversion rates must be between 0 and 100." };
    if (sample.slowRate >= sample.fastRate)
      return { ok: false, message: "Your slow leads convert as well as your fast ones. This data shows no loss from waiting." };

    var doublings = Math.log2(sample.slowMinutes / sample.fastMinutes);
    var decay = (1 - Math.pow(sample.slowRate / sample.fastRate, 1 / doublings)) * 100;
    if (decay > 90) return { ok: false, message: "That is a loss of over 90% per doubling. Check the numbers." };
    return { ok: true, decay: decay };
  }

  // What the faster response time costs, set against what it earns.
  // Payback is the months of net gain needed to cover the one-time cost.
  function payback(monthlyGap, oneTimeCost, monthlyCost) {
    if (!isNumber(oneTimeCost) || oneTimeCost < 0 || !isNumber(monthlyCost) || monthlyCost < 0)
      return { ok: false, message: "Costs must be zero or more." };
    if (oneTimeCost > 1e15 || monthlyCost > 1e15) return { ok: false, message: "That cost is too large." };
    var netMonthly = monthlyGap - monthlyCost;
    return {
      ok: true,
      netMonthly: netMonthly,
      firstYearNet: netMonthly * 12 - oneTimeCost,
      // null means it never pays back at these numbers.
      paybackMonths: netMonthly > 0 ? oneTimeCost / netMonthly : null,
    };
  }

  // The weight a response time carries in the model: 1 at one minute, falling
  // by the decay share each time the response time doubles.
  function weight(minutes, decay) {
    return Math.pow(1 - decay / 100, Math.log2(Math.max(minutes, MIN_MINUTES)));
  }

  // Folds groups of leads with different response times into one response time
  // that loses the same conversion as the mix does. Each segment is
  // { name, leads, minutes }. The result is at or below the plain average,
  // because conversion falls fastest in the first minutes.
  function blend(segments, decay) {
    if (!isNumber(decay) || decay < 0 || decay > 90) return { ok: false, message: "Set the conversion loss first." };
    if (!segments || segments.length === 0) return { ok: false, message: "Add at least one group of leads." };
    var leads = 0;
    var weighted = 0;
    for (var i = 0; i < segments.length; i++) {
      var segment = segments[i];
      if (!isNumber(segment.leads) || segment.leads < 0 || segment.leads > 1e9)
        return { ok: false, message: "Each group needs a lead count of zero or more." };
      if (!isNumber(segment.minutes) || segment.minutes < MIN_MINUTES || segment.minutes > MAX_MINUTES)
        return { ok: false, message: "Each group needs a response time of at least 1 minute." };
      leads += segment.leads;
      weighted += segment.leads * weight(segment.minutes, decay);
    }
    if (leads === 0) return { ok: false, message: "The groups have no leads." };
    var effective;
    if (decay === 0) {
      effective = segments.reduce(function (sum, segment) {
        return sum + segment.leads * segment.minutes;
      }, 0) / leads;
    } else {
      effective = Math.pow(2, Math.log(weighted / leads) / Math.log(1 - decay / 100));
    }
    return { ok: true, leads: leads, effectiveMinutes: Math.min(Math.max(effective, MIN_MINUTES), MAX_MINUTES) };
  }

  // How much of the monthly gap each group of leads accounts for. The input
  // must already carry the blended lead count and response time from blend().
  // The parts add up to the monthly gap.
  function segmentGaps(input, segments) {
    var atOneMinute = input.conversionRate / weight(input.currentMinutes, input.decay);
    return segments.map(function (segment) {
      var change = weight(input.targetMinutes, input.decay) - weight(segment.minutes, input.decay);
      var deals = segment.leads * ((atOneMinute * change) / 100) * (input.closeRate / 100);
      return { name: segment.name, leads: segment.leads, minutes: segment.minutes, monthlyGap: deals * input.dealValue };
    });
  }

  // Summarizes a list of real response times, in minutes. Times under one
  // minute count as one minute. The effective time is what blend() gives when
  // every lead is its own group.
  var BUCKETS = [
    { label: "5 min or less", upTo: 5 },
    { label: "5 to 30 min", upTo: 30 },
    { label: "30 to 60 min", upTo: 60 },
    { label: "1 to 4 hr", upTo: 240 },
    { label: "4 to 24 hr", upTo: 1440 },
    { label: "Over 24 hr", upTo: Infinity },
  ];
  function responseStats(values, targetMinutes, decay) {
    var times = values
      .filter(function (value) {
        return isNumber(value) && value >= 0;
      })
      .map(function (value) {
        return Math.min(Math.max(value, MIN_MINUTES), MAX_MINUTES);
      })
      .sort(function (a, b) {
        return a - b;
      });
    if (times.length === 0) return { ok: false, message: "No usable response times were found in that column." };
    function at(share) {
      return times[Math.min(times.length - 1, Math.floor(share * times.length))];
    }
    var middle = times.length / 2;
    var median = times.length % 2 === 1 ? times[Math.floor(middle)] : (times[middle - 1] + times[middle]) / 2;
    var sum = 0;
    var weighted = 0;
    var within = 0;
    var usableDecay = isNumber(decay) && decay >= 0 && decay <= 90 ? decay : 0;
    var buckets = BUCKETS.map(function (bucket) {
      return { label: bucket.label, count: 0 };
    });
    times.forEach(function (minutes) {
      sum += minutes;
      weighted += weight(minutes, usableDecay);
      if (isNumber(targetMinutes) && minutes <= targetMinutes) within += 1;
      for (var i = 0; i < BUCKETS.length; i++) {
        if (minutes <= BUCKETS[i].upTo) {
          buckets[i].count += 1;
          break;
        }
      }
    });
    var mean = sum / times.length;
    var effective =
      usableDecay === 0 ? mean : Math.pow(2, Math.log(weighted / times.length) / Math.log(1 - usableDecay / 100));
    return {
      ok: true,
      count: times.length,
      skipped: values.length - times.length,
      median: median,
      mean: mean,
      p90: at(0.9),
      withinTarget: within / times.length,
      effectiveMinutes: Math.min(Math.max(effective, MIN_MINUTES), MAX_MINUTES),
      buckets: buckets,
    };
  }

  // "45 min", "1.7 hr", "2 days". Shared by the page, the chart, and the summary.
  function formatDuration(minutes) {
    function tidy(value) {
      return (Math.round(value * 10) / 10).toString();
    }
    if (minutes < 60) return tidy(minutes) + " min";
    if (minutes < 1440) return tidy(minutes / 60) + " hr";
    var days = tidy(minutes / 1440);
    return days + (days === "1" ? " day" : " days");
  }

  var api = {
    formatDuration: formatDuration,
    blend: blend,
    segmentGaps: segmentGaps,
    responseStats: responseStats,
    payback: payback,
    revenueAt: revenueAt,
    calculate: calculate,
    validate: validate,
    conversionAt: conversionAt,
    deriveDecay: deriveDecay,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SpeedToLead = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
