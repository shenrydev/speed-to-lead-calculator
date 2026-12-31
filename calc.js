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

  // Runs the model backwards: the response time that adds `monthlyGoal` of
  // revenue a month on top of today's. One minute is the fastest the model
  // goes, so a goal above the gain at one minute cannot be reached.
  function solveTarget(input, monthlyGoal) {
    if (validate(input).length > 0) return { ok: false, message: "Fix the inputs above first." };
    if (!isNumber(monthlyGoal) || monthlyGoal <= 0) return { ok: false, message: "Enter a revenue goal above zero." };
    if (monthlyGoal > 1e15) return { ok: false, message: "That goal is too large." };
    var today = revenueAt(input.currentMinutes, input).revenue;
    var maxGain = revenueAt(MIN_MINUTES, input).revenue - today;
    if (monthlyGoal > maxGain)
      return { ok: true, reachable: false, maxGain: Math.max(maxGain, 0), shortBy: monthlyGoal - Math.max(maxGain, 0) };
    // Reaching here means today's revenue and the decay are both above zero.
    var doublings = Math.log((today + monthlyGoal) / today) / Math.log(1 - input.decay / 100);
    var minutes = Math.min(Math.max(input.currentMinutes * Math.pow(2, doublings), MIN_MINUTES), input.currentMinutes);
    return {
      ok: true,
      reachable: true,
      minutes: minutes,
      conversionRate: conversionAt(minutes, input),
      revenue: today + monthlyGoal,
      maxGain: maxGain,
    };
  }

  // Erlang C: the chance that a lead has to wait for a free rep. `load` is the
  // work arriving, in reps: leads per minute times minutes spent on one lead.
  // Built up one rep at a time from the Erlang B formula, which stays accurate
  // for large teams where factorials would overflow.
  function erlangC(reps, load) {
    if (!isNumber(reps) || !isNumber(load) || reps < 1 || Math.floor(reps) !== reps || load < 0) return NaN;
    if (load === 0) return 0;
    if (load >= reps) return 1;
    var blocked = 1;
    for (var n = 1; n <= reps; n++) blocked = (load * blocked) / (n + load * blocked);
    return blocked / (1 - (load / reps) * (1 - blocked));
  }

  // The share of leads (0 to 1) that reach a rep within the target wait.
  // When the load is as large as the team, the queue grows without end.
  function answeredWithin(reps, load, targetMinutes, handleMinutes) {
    if (load >= reps) return 0;
    return 1 - erlangC(reps, load) * Math.exp((-(reps - load) * targetMinutes) / handleMinutes);
  }

  // How many reps must be on at once so that enough leads are answered within
  // the target. Assumes leads arrive at random through the staffed hours and
  // each rep handles one lead at a time.
  var WEEKS_PER_MONTH = 52 / 12;
  var MAX_LOAD = 2000;

  // The smallest team that answers the `goal` share (0 to 1) of leads within
  // the target, for a given load. Erlang B is carried from one team size to
  // the next, so the search is one pass. `met` is false when no team size
  // tried reaches the goal.
  function smallestTeam(load, targetMinutes, handleMinutes, goal) {
    function shareAt(reps, blocked) {
      if (load >= reps) return 0;
      var waits = blocked / (1 - (load / reps) * (1 - blocked));
      return 1 - waits * Math.exp((-(reps - load) * targetMinutes) / handleMinutes);
    }
    var blocked = 1;
    var reps = 0;
    var share = 0;
    var before = 0;
    while (share < goal && reps < 2 * MAX_LOAD + 100) {
      reps += 1;
      before = share;
      blocked = (load * blocked) / (reps + load * blocked);
      share = shareAt(reps, blocked);
    }
    return { met: share >= goal, reps: reps, share: share, before: before, blocked: blocked };
  }

  function staffing(input) {
    var problems = [];
    function check(key, label, min, max) {
      var value = input[key];
      if (!isNumber(value)) problems.push({ field: key, message: label + " must be a number." });
      else if (value < min) problems.push({ field: key, message: label + " must be at least " + min + "." });
      else if (value > max) problems.push({ field: key, message: label + " must be " + max + " or less." });
    }
    check("leadsPerMonth", "Leads per month", 0, 1e9);
    check("hoursPerWeek", "Hours staffed per week", 1, 168);
    check("handleMinutes", "Minutes to handle one lead", 0.1, 1440);
    check("targetMinutes", "Target response time", 0, MAX_MINUTES);
    check("sharePercent", "The share answered in time", 1, 99.9);
    if (problems.length > 0) return { ok: false, problems: problems, message: problems[0].message };
    if (input.leadsPerMonth === 0) return { ok: false, problems: [], message: "With no leads there is nothing to staff." };

    var leadsPerHour = input.leadsPerMonth / (input.hoursPerWeek * WEEKS_PER_MONTH);
    var load = (leadsPerHour / 60) * input.handleMinutes;
    if (load > MAX_LOAD)
      return {
        ok: false,
        problems: [],
        message: "That is over " + MAX_LOAD + " reps' worth of work at the same time. This view stops there. Check the numbers.",
      };

    var team = smallestTeam(load, input.targetMinutes, input.handleMinutes, input.sharePercent / 100);
    var reps = team.reps;
    var share = team.share;
    var before = team.before;
    var blocked = team.blocked;
    if (!team.met) return { ok: false, problems: [], message: "No team size under " + reps + " reaches that. Check the numbers." };
    var waits = blocked / (1 - (load / reps) * (1 - blocked));
    return {
      ok: true,
      reps: reps,
      share: share,
      leadsPerHour: leadsPerHour,
      load: load,
      busy: load / reps,
      averageWait: (waits * input.handleMinutes) / (reps - load),
      // With one fewer rep. `keepsUp` is false when leads arrive faster than
      // that team can handle them, so the queue never clears.
      oneFewer: reps > 1 ? { reps: reps - 1, keepsUp: load < reps - 1, share: before } : null,
    };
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
  var NEVER_LABEL = "Never answered";

  // The place in BUCKETS of a response time in minutes.
  function bucketIndex(minutes) {
    for (var i = 0; i < BUCKETS.length - 1; i++) if (minutes <= BUCKETS[i].upTo) return i;
    return BUCKETS.length - 1;
  }

  // Counts leads in each response time bucket. `values` are response times in
  // minutes, cleaned the same way as in responseStats(). `never` is the
  // number of leads that were never answered. Leave it out, as with one
  // column of response times, and there is no such row. Each share is of all
  // the leads counted here, the never answered ones included, so the shares
  // add up to 1. `largest` is the biggest count, for scaling a bar chart.
  function responseBuckets(values, never) {
    var rows = BUCKETS.map(function (bucket, index) {
      return { key: "bucket-" + index, label: bucket.label, count: 0, share: 0 };
    });
    var answered = 0;
    (values || []).forEach(function (value) {
      if (!isNumber(value) || value < 0) return;
      rows[bucketIndex(Math.min(Math.max(value, MIN_MINUTES), MAX_MINUTES))].count += 1;
      answered += 1;
    });
    var hasNever = isNumber(never) && never >= 0;
    if (hasNever) rows.push({ key: "never", label: NEVER_LABEL, count: Math.floor(never), share: 0 });
    var total = answered + (hasNever ? Math.floor(never) : 0);
    if (total === 0) return { ok: false, message: "No leads with a response time were found to count." };
    var largest = 0;
    rows.forEach(function (row) {
      row.share = row.count / total;
      if (row.count > largest) largest = row.count;
    });
    return { ok: true, total: total, answered: answered, never: hasNever ? Math.floor(never) : null, largest: largest, rows: rows };
  }

  // The middle value of a list that is already sorted from low to high.
  function medianOf(sorted) {
    var middle = sorted.length / 2;
    return sorted.length % 2 === 1 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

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
    var median = medianOf(times);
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
      buckets[bucketIndex(minutes)].count += 1;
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

  // A time zone setting is a fixed offset from UTC in minutes, in whole or
  // half hours from UTC-12:00 to UTC+14:00. It never follows daylight saving
  // changes. Anything else, null included, means "as written".
  var MIN_OFFSET = -720;
  var MAX_OFFSET = 840;
  function usableOffset(value) {
    return isNumber(value) && value >= MIN_OFFSET && value <= MAX_OFFSET && value % 30 === 0;
  }

  // "UTC+05:30", "UTC-08:00", "UTC+00:00".
  function offsetLabel(minutes) {
    var size = Math.abs(minutes);
    var hours = Math.floor(size / 60);
    return "UTC" + (minutes < 0 ? "-" : "+") + (hours < 10 ? "0" : "") + hours + ":" + (size % 60 === 0 ? "00" : "30");
  }

  // Every offset the time zone picker offers, lowest first.
  function timeZones() {
    var list = [];
    for (var minutes = MIN_OFFSET; minutes <= MAX_OFFSET; minutes += 30) list.push({ minutes: minutes, label: offsetLabel(minutes) });
    return list;
  }

  // Turns the picker's value into an offset in minutes. Returns null, which
  // means "as written", for anything that is not one of the offered offsets.
  function readOffset(value) {
    if (typeof value !== "string" || !/^-?\d{1,3}$/.test(value)) return null;
    var minutes = Number(value);
    // Only the exact text of an offered value: "-0" and "060" are not on the list.
    return usableOffset(minutes) && String(minutes) === value ? minutes : null;
  }

  // Reads a date and time. With no offset it is read as it is written: no
  // time zone change is applied, so "09:15" is always 9:15 and a trailing "Z"
  // or offset is ignored. With `offsetMinutes`, a time with no zone, or one
  // marked Z, UTC or GMT, is taken as UTC and moved by that fixed offset. A
  // time that carries its own offset, like "+02:00", is turned into UTC first.
  // Accepts "2026-03-02 09:15", "2026-03-02T09:15:00Z", "3/2/2026 9:15 AM"
  // and "02.03.2026 09:15". Returns the parts as numbers, or null when the
  // text is not a date with a time.
  var ISO_DATE = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?\s*(z|utc|gmt|[+-]\d{2}:?\d{2})?$/i;
  var LOCAL_DATE = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?$/i;
  var MAX_DATE_TEXT = 40;
  function readDate(text, dayFirst, offsetMinutes) {
    if (typeof text !== "string") return null;
    text = text.trim();
    if (text === "" || text.length > MAX_DATE_TEXT) return null;
    var year, month, day;
    var parts = ISO_DATE.exec(text);
    if (parts) {
      year = Number(parts[1]);
      month = Number(parts[2]);
      day = Number(parts[3]);
    } else {
      parts = LOCAL_DATE.exec(text);
      if (!parts) return null;
      year = Number(parts[3]);
      month = Number(parts[dayFirst ? 2 : 1]);
      day = Number(parts[dayFirst ? 1 : 2]);
    }
    var hour = Number(parts[4]);
    var second = parts[6] ? Number(parts[6]) : 0;
    var half = parts[7] ? parts[7].toLowerCase() : "";
    if (half) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (half === "pm" ? 12 : 0);
    }
    if (hour > 23 || Number(parts[5]) > 59 || second > 59 || year < 1970 || year > 2200) return null;
    // Building the date and reading it back rejects days like February 30.
    var date = new Date(Date.UTC(year, month - 1, day, hour, Number(parts[5]), second));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    if (usableOffset(offsetMinutes)) {
      var own = 0;
      var zone = parts[8] || "";
      if (zone[0] === "+" || zone[0] === "-") {
        var digits = zone.replace(":", "");
        var zoneHours = Number(digits.slice(1, 3));
        var zoneMinutes = Number(digits.slice(3, 5));
        if (zoneHours > 14 || zoneMinutes > 59) return null;
        own = (zone[0] === "-" ? -1 : 1) * (zoneHours * 60 + zoneMinutes);
      }
      date = new Date(date.getTime() + (offsetMinutes - own) * 60000);
      if (date.getUTCFullYear() < 1970 || date.getUTCFullYear() > 2200) return null;
    }
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
      weekday: (date.getUTCDay() + 6) % 7,
      dayNumber: Math.floor(date.getTime() / 86400000),
    };
  }

  // The day of the week and the hour from a date and time. Returns
  // { day, hour } with day 0 for Monday, or null.
  function parseWhen(text, dayFirst, offsetMinutes) {
    var date = readDate(text, dayFirst, offsetMinutes);
    return date ? { day: date.weekday, hour: date.hour } : null;
  }

  // A full timestamp, as minutes on one running clock, so that two of them
  // can be subtracted. Takes the same formats as parseWhen. `dayNumber` counts
  // whole days on the same clock, and `date` is the day as "2026-03-02".
  // `offsetMinutes` is the time zone setting, as in readDate().
  function parseStamp(text, dayFirst, offsetMinutes) {
    var date = readDate(text, dayFirst, offsetMinutes);
    if (!date) return null;
    function two(value) {
      return (value < 10 ? "0" : "") + value;
    }
    return {
      minutes: date.dayNumber * 1440 + date.hour * 60 + date.minute + date.second / 60,
      day: date.weekday,
      hour: date.hour,
      dayNumber: date.dayNumber,
      date: date.year + "-" + two(date.month) + "-" + two(date.day),
    };
  }

  // Business hours: only time from `start` to `end` o'clock counts. The work
  // days are set one of two ways. `days` is a list of seven true or false
  // values, Monday first, one for each day of the week. Without it,
  // `weekdaysOnly` means Monday to Friday, and otherwise every day counts.
  //
  // `daily` is optional: a list of seven { start, end } pairs, Monday first,
  // that gives each work day its own hours. Without it every work day runs
  // from `start` to `end`, as it always has. With it, `start` and `end` are
  // not read, and the entry of a day off is not read either.
  // Returns what is wrong, or "".
  function windowProblem(own) {
    if (!own || !isNumber(own.start) || !isNumber(own.end)) return "Pick a start and an end hour.";
    if (Math.floor(own.start) !== own.start || Math.floor(own.end) !== own.end) return "Business hours must be whole hours.";
    if (own.start < 0 || own.start > 23 || own.end < 1 || own.end > 24) return "Business hours must fall between 0 and 24.";
    if (own.end <= own.start) return "The end of business hours must be after the start.";
    return "";
  }

  function hoursProblem(hours) {
    if (!hours) return "Pick a start and an end hour.";
    var each = hours.daily !== undefined && hours.daily !== null;
    if (!each) {
      var shared = windowProblem(hours);
      if (shared) return shared;
    }
    if (hours.days !== undefined && hours.days !== null) {
      if (!Array.isArray(hours.days) || hours.days.length !== 7) return "Work days must be a list of seven days, Monday first.";
      for (var i = 0; i < 7; i++) if (typeof hours.days[i] !== "boolean") return "Each work day must be on or off.";
      if (hours.days.indexOf(true) === -1) return "Pick at least one work day.";
    }
    if (each) {
      if (!Array.isArray(hours.daily) || hours.daily.length !== 7) return "Hours for each day must be a list of seven days, Monday first.";
      var open = workDays(hours);
      for (var d = 0; d < 7; d++) {
        if (!open[d]) continue;
        var wrong = windowProblem(hours.daily[d]);
        if (wrong) return DAYS[d] + ": " + wrong;
      }
    }
    if (hours.holidays !== undefined && hours.holidays !== null) {
      if (!Array.isArray(hours.holidays) || hours.holidays.length > MAX_HOLIDAYS) return "Holidays must be a list of up to " + MAX_HOLIDAYS + " days.";
      for (var h = 0; h < hours.holidays.length; h++)
        if (!isNumber(hours.holidays[h]) || Math.floor(hours.holidays[h]) !== hours.holidays[h]) return "Each holiday must be a whole day.";
    }
    return "";
  }

  // Holidays are dates that business hours skip: no minute of such a day
  // counts, the same as a day off. They are typed as text, one date each, as
  // "2026-12-25", split by commas, semicolons, spaces or line breaks. Only
  // that one way of writing a date is read, so a date is never guessed.
  // Returns the days as whole day numbers on the running clock, oldest first
  // with repeats removed, the same days as text in `dates`, the entries that
  // could not be read in `bad`, and how many repeats were dropped.
  var MAX_HOLIDAYS = 400;
  var MAX_HOLIDAY_TEXT = 8000;
  function parseHolidays(text) {
    var empty = { ok: true, days: [], dates: [], bad: [], repeats: 0 };
    if (typeof text !== "string" || text.trim() === "") return empty;
    if (text.length > MAX_HOLIDAY_TEXT) return { ok: false, days: [], dates: [], bad: [], repeats: 0, message: "The holiday list is too long. Keep it under " + MAX_HOLIDAY_TEXT + " characters." };
    var seen = Object.create(null);
    var days = [];
    var bad = [];
    var repeats = 0;
    text.split(/[\s,;]+/).forEach(function (entry) {
      if (entry === "") return;
      var parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry);
      var day = null;
      if (parts) {
        var year = Number(parts[1]);
        var month = Number(parts[2]);
        var date = new Date(Date.UTC(year, month - 1, Number(parts[3])));
        // Building the date and reading it back rejects days like February 30.
        if (year >= 1970 && year <= 2200 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === Number(parts[3]))
          day = Math.floor(date.getTime() / 86400000);
      }
      if (day === null) {
        // Only a short, fixed number of unreadable entries is kept to show.
        if (bad.length < 5) bad.push(entry.length > 20 ? entry.slice(0, 20) + "..." : entry);
        else if (bad.length === 5) bad.push("and more");
        return;
      }
      if (seen[day]) {
        repeats += 1;
        return;
      }
      seen[day] = true;
      days.push(day);
    });
    if (days.length > MAX_HOLIDAYS) return { ok: false, days: [], dates: [], bad: bad, repeats: repeats, message: "That is more than " + MAX_HOLIDAYS + " holidays. Keep only the ones inside the dates in your file." };
    days.sort(function (a, b) {
      return a - b;
    });
    return { ok: true, days: days, dates: days.map(dateOfDay), bad: bad, repeats: repeats };
  }

  // The holidays that change anything: the ones that fall on a work day,
  // oldest first with repeats removed. A holiday on a day off is already
  // not counted.
  function closedDays(hours, open) {
    if (!Array.isArray(hours.holidays) || hours.holidays.length === 0) return null;
    if (!open) open = workDays(hours);
    var days = hours.holidays
      .filter(function (day) {
        return open[(((day + 3) % 7) + 7) % 7];
      })
      .sort(function (a, b) {
        return a - b;
      })
      .filter(function (day, index, list) {
        return index === 0 || list[index - 1] !== day;
      });
    return days.length ? days : null;
  }

  // The seven work days of usable business hours, Monday first.
  function workDays(hours) {
    if (Array.isArray(hours.days)) return hours.days;
    var weekdays = !!hours.weekdaysOnly;
    return [true, true, true, true, true, !weekdays, !weekdays];
  }

  // Usable business hours, worked out once for a whole file. For each day of
  // the week, Monday first: the minute of the day the hours open, and how
  // many minutes they run. A day off runs for 0 minutes. `perWeek` is the
  // working minutes in a full week. `closed` is the list from closedDays(),
  // and `lost[n]` is the working minutes taken off by its first n holidays,
  // which differ when the days have different hours.
  function hoursPlan(hours) {
    var open = workDays(hours);
    var each = Array.isArray(hours.daily);
    var starts = [];
    var lengths = [];
    var perWeek = 0;
    for (var d = 0; d < 7; d++) {
      var own = each ? hours.daily[d] : hours;
      starts.push(open[d] ? own.start * 60 : 0);
      lengths.push(open[d] ? (own.end - own.start) * 60 : 0);
      perWeek += lengths[d];
    }
    var closed = closedDays(hours, open);
    var lost = null;
    if (closed) {
      lost = [0];
      for (var h = 0; h < closed.length; h++) lost.push(lost[h] + lengths[(((closed[h] + 3) % 7) + 7) % 7]);
    }
    return { starts: starts, lengths: lengths, perWeek: perWeek, closed: closed, lost: lost };
  }

  // Working minutes from the start of the running clock up to `at`. Day 0 of
  // the clock is a Thursday. Whole weeks are counted in one step, so this
  // takes the same time for a gap of an hour or of ten years. `plan` is from
  // hoursPlan(): each holiday before `at` takes its own work day off the
  // count, and on a holiday itself nothing counts.
  function workedUntil(at, plan) {
    var day = Math.floor(at / 1440);
    var weeks = Math.floor(day / 7);
    var total = weeks * plan.perWeek;
    for (var d = weeks * 7; d < day; d++) total += plan.lengths[(d + 3) % 7];
    var weekday = (day + 3) % 7;
    var today = Math.min(Math.max(at - day * 1440 - plan.starts[weekday], 0), plan.lengths[weekday]);
    var closed = plan.closed;
    if (closed) {
      // How many holidays fall before today, found by halving the list.
      var low = 0;
      var high = closed.length;
      while (low < high) {
        var middle = (low + high) >> 1;
        if (closed[middle] < day) low = middle + 1;
        else high = middle;
      }
      total -= plan.lost[low];
      if (low < closed.length && closed[low] === day) today = 0;
    }
    return total + today;
  }

  // Minutes from one timestamp to a later one. With `hours`, only minutes
  // inside business hours are counted. Returns null when either cannot be
  // read or the hours are not usable, and a negative number when the second
  // is before the first. `offsetMinutes` is the time zone setting.
  function minutesBetween(from, to, options) {
    var dayFirst = !!(options && options.dayFirst);
    var hours = options && options.hours ? options.hours : null;
    if (hours && hoursProblem(hours)) return null;
    var offset = options ? options.offsetMinutes : null;
    var start = parseStamp(from, dayFirst, offset);
    var end = parseStamp(to, dayFirst, offset);
    if (!start || !end) return null;
    if (end.minutes < start.minutes || !hours) return end.minutes - start.minutes;
    var plan = hoursPlan(hours);
    return workedUntil(end.minutes, plan) - workedUntil(start.minutes, plan);
  }

  // Works out a response time for every lead from two timestamps. Each record
  // is { created, responded }. Nothing is guessed: a blank first response is
  // counted as never answered, a date that cannot be read is counted in
  // badDates, and a response before the creation is counted in backwards.
  // `minutes` and `never` line up with the records. A lead with no usable
  // response time has NaN in `minutes`. `offsetMinutes` is the time zone
  // setting, and business hours are then counted in that zone. `clock` lines
  // up with `minutes` and always holds the plain time on the clock, nights
  // and weekends included, so the two can be set side by side.
  //
  // A record may also carry `second` and `third`, the date and time of its
  // later touches. They are looked at for one thing only: whether the file
  // writes dates day first. A touch on the 15th settles that for the whole
  // file, so the creation, the first response and the touches of one file are
  // all read the same way. Hand the `dayFirst` this returns to
  // followUpCadence and the other tables. The touch cells change no response
  // time and no count here.
  function responseTimes(records, options) {
    var hours = options && options.hours ? options.hours : null;
    var offset = options ? options.offsetMinutes : null;
    if (hours && hoursProblem(hours)) return { ok: false, message: hoursProblem(hours) };
    var dayFirst;
    if (options && typeof options.dayFirst === "boolean") dayFirst = options.dayFirst;
    else {
      var texts = [];
      records.forEach(function (record) {
        texts.push(record.created, record.responded);
        if (typeof record.second === "string") texts.push(record.second);
        if (typeof record.third === "string") texts.push(record.third);
      });
      dayFirst = detectDayFirst(texts);
    }
    var plan = hours ? hoursPlan(hours) : null;
    var closed = plan ? plan.closed : null;
    var minutes = [];
    var clock = [];
    var never = [];
    var answered = 0;
    var neverAnswered = 0;
    var badDates = 0;
    var backwards = 0;
    records.forEach(function (record) {
      var value = NaN;
      var plain = NaN;
      var unanswered = false;
      var start = parseStamp(record.created, dayFirst, offset);
      if (!start) badDates += 1;
      else if (typeof record.responded !== "string" || record.responded.trim() === "") {
        unanswered = true;
        neverAnswered += 1;
      } else {
        var end = parseStamp(record.responded, dayFirst, offset);
        if (!end) badDates += 1;
        else if (end.minutes < start.minutes) backwards += 1;
        else {
          plain = end.minutes - start.minutes;
          value = plan ? workedUntil(end.minutes, plan) - workedUntil(start.minutes, plan) : plain;
          answered += 1;
        }
      }
      minutes.push(value);
      clock.push(plain);
      never.push(unanswered);
    });
    return {
      ok: true,
      minutes: minutes,
      clock: clock,
      never: never,
      answered: answered,
      neverAnswered: neverAnswered,
      badDates: badDates,
      backwards: backwards,
      dayFirst: dayFirst,
      holidays: closed ? closed.length : 0,
    };
  }

  // Dates like 3/4/2026 can be month first or day first. This looks through
  // the file for a number over 12 in either place. It returns true for day
  // first, and false for month first or when the file does not settle it.
  function detectDayFirst(texts) {
    var firstOver = false;
    var secondOver = false;
    for (var i = 0; i < texts.length; i++) {
      var parts = LOCAL_DATE.exec(String(texts[i] === undefined || texts[i] === null ? "" : texts[i]).trim());
      if (!parts) continue;
      if (Number(parts[1]) > 12) firstOver = true;
      if (Number(parts[2]) > 12) secondOver = true;
      if (firstOver && secondOver) return false;
    }
    return firstOver && !secondOver;
  }

  // Sorts leads into a grid of 7 days by 24 hours, by when each lead arrived,
  // and gives the median response time and lead count for each cell. Each
  // record is { when, minutes }. Records with no usable response time are
  // skipped. Records with a date that cannot be read are counted in badDates.
  // The slowest block is the day and four hour block with the highest median
  // among blocks with at least `minLeads` leads. `offsetMinutes` is the time
  // zone setting, so a lead lands in the hour it arrived in that zone.
  //
  // With a `targetMinutes` from 1 minute to one year, each cell also says how
  // many of its leads were answered within the target. A record marked
  // `never` (never answered) with a readable date counts as a miss in its
  // cell, the same way the list of leads that missed the target counts it.
  // `share` is within / (count + never), `shareBand` is its place in
  // SHARE_BANDS, and `worst` is the day and four hour block with the lowest
  // share among blocks with at least `minLeads` leads. With no target a cell
  // has none of those fields and the grid is the same as before.
  var SHARE_BANDS = [
    { atLeast: 0.9, label: "90% or more" },
    { atLeast: 0.75, label: "75% to 90%" },
    { atLeast: 0.5, label: "50% to 75%" },
    { atLeast: 0.25, label: "25% to 50%" },
    { atLeast: 0.1, label: "10% to 25%" },
    { atLeast: 0, label: "Under 10%" },
  ];
  var DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  var BLOCK_HOURS = 4;
  var MIN_BLOCK_LEADS = 5;
  function arrivalGrid(records, options) {
    var minLeads = options && isNumber(options.minLeads) && options.minLeads >= 1 ? options.minLeads : MIN_BLOCK_LEADS;
    var dayFirst =
      options && typeof options.dayFirst === "boolean"
        ? options.dayFirst
        : detectDayFirst(
            records.map(function (record) {
              return record.when;
            }),
          );
    var offset = options ? options.offsetMinutes : null;
    var target = options ? options.targetMinutes : NaN;
    if (!isNumber(target) || target < MIN_MINUTES || target > MAX_MINUTES) target = null;
    var lists = [];
    var nevers = [];
    for (var i = 0; i < 7 * 24; i++) {
      lists.push([]);
      nevers.push(0);
    }
    var used = 0;
    var badDates = 0;
    var skipped = 0;
    var neverPlaced = 0;
    records.forEach(function (record) {
      if (!isNumber(record.minutes) || record.minutes < 0) {
        skipped += 1;
        if (record.never === true) {
          var asked = parseWhen(record.when, dayFirst, offset);
          if (asked) {
            nevers[asked.day * 24 + asked.hour] += 1;
            neverPlaced += 1;
          }
        }
        return;
      }
      var when = parseWhen(record.when, dayFirst, offset);
      if (!when) {
        badDates += 1;
        return;
      }
      used += 1;
      lists[when.day * 24 + when.hour].push(Math.min(Math.max(record.minutes, MIN_MINUTES), MAX_MINUTES));
    });
    // With a target, leads that were never answered still fill cells, at a share of zero.
    if (used === 0 && !(target !== null && neverPlaced > 0)) {
      return {
        ok: false,
        badDates: badDates,
        skipped: skipped,
        message:
          badDates > 0
            ? "No dates in that column could be read. Use a date with a time, like 2026-03-02 09:15 or 3/2/2026 9:15 AM."
            : "No usable response times were found, so there is nothing to place on the grid.",
      };
    }
    function byNumber(a, b) {
      return a - b;
    }
    var cells = DAYS.map(function (name, day) {
      var row = [];
      for (var hour = 0; hour < 24; hour++) {
        var list = lists[day * 24 + hour].sort(byNumber);
        var median = list.length > 0 ? medianOf(list) : null;
        var band = null;
        for (var b = 0; median !== null && b < BUCKETS.length; b++) {
          if (median <= BUCKETS[b].upTo) {
            band = b;
            break;
          }
        }
        var never = nevers[day * 24 + hour];
        var within = null;
        var share = null;
        var shareBand = null;
        if (target !== null) {
          within = withinTarget(list, target);
          if (list.length + never > 0) {
            share = within / (list.length + never);
            shareBand = shareBandOf(share);
          }
        }
        var cell = { count: list.length, median: median, band: band };
        if (target !== null) {
          cell.never = never;
          cell.within = within;
          cell.share = share;
          cell.shareBand = shareBand;
        }
        row.push(cell);
      }
      return row;
    });
    var slowest = null;
    var worst = null;
    for (var day = 0; day < 7; day++) {
      for (var start = 0; start < 24; start += BLOCK_HOURS) {
        var block = [];
        var blockNever = 0;
        for (var h = start; h < start + BLOCK_HOURS; h++) {
          block = block.concat(lists[day * 24 + h]);
          blockNever += nevers[day * 24 + h];
        }
        var blockLeads = block.length + blockNever;
        if (target !== null && blockLeads >= minLeads) {
          var blockWithin = withinTarget(block, target);
          var blockShare = blockWithin / blockLeads;
          // The lowest share wins. On a tie, the block with more leads.
          if (!worst || blockShare < worst.share || (blockShare === worst.share && blockLeads > worst.leads))
            worst = { day: day, dayName: DAYS[day], startHour: start, endHour: start + BLOCK_HOURS, share: blockShare, within: blockWithin, leads: blockLeads };
        }
        if (block.length < minLeads) continue;
        var blockMedian = medianOf(block.sort(byNumber));
        if (!slowest || blockMedian > slowest.median)
          slowest = { day: day, dayName: DAYS[day], startHour: start, endHour: start + BLOCK_HOURS, median: blockMedian, count: block.length };
      }
    }
    return {
      ok: true,
      used: used,
      badDates: badDates,
      skipped: skipped,
      dayFirst: dayFirst,
      minLeads: minLeads,
      days: DAYS.slice(),
      bands: BUCKETS.map(function (bucket) {
        return bucket.label;
      }),
      cells: cells,
      slowest: slowest,
      target: target,
      neverPlaced: neverPlaced,
      // Every lead in the cells: the answered ones and, with a target, the never answered ones.
      placed: used + (target !== null ? neverPlaced : 0),
      shareBands: SHARE_BANDS.map(function (band) {
        return band.label;
      }),
      worst: worst,
    };
  }

  // How many of these response times are at or under the target.
  function withinTarget(list, target) {
    var within = 0;
    for (var i = 0; i < list.length; i++) if (list[i] <= target) within += 1;
    return within;
  }

  function shareBandOf(share) {
    for (var b = 0; b < SHARE_BANDS.length; b++) if (share >= SHARE_BANDS[b].atLeast) return b;
    return SHARE_BANDS.length - 1;
  }

  // The share within target as the percent to show, with `places` decimals.
  // Rounding must not move a share up into the next band or call it 100%
  // while a lead missed: 26 of 29 is 89.66%, which is in the 75% to 90% band,
  // so it is written as 89% and not 90%. Where plain rounding would do that,
  // the percent is cut short instead. Null when there are no leads.
  function sharePercent(within, leads, places) {
    if (!isNumber(within) || !isNumber(leads) || leads <= 0 || within < 0 || within > leads) return null;
    var scale = Math.pow(10, places === 1 ? 1 : 0);
    var exact = (within * 100 * scale) / leads;
    var shown = Math.round(exact);
    if (shown > exact && shareBandOf(shown / (100 * scale)) !== shareBandOf(within / leads)) shown = Math.floor(exact);
    if (shown >= 100 * scale && within < leads) shown = Math.floor(exact);
    return shown / scale;
  }

  // The coverage gap finder. It sorts leads into blocks of the week by when
  // each one arrived, a day and a run of 1, 2 or 4 hours, and ranks the
  // blocks where leads waited longest or were never answered. Each record is
  // { when, minutes, never }, the same as for arrivalGrid(). A lead with a
  // response time counts as answered. A lead marked `never` counts as never
  // answered. Any other lead has no usable response time and is left out and
  // counted in `skipped`. A lead whose arrival date cannot be read has no
  // block to go in and is counted in `badDates`.
  //
  // Each block with a lead has: leads, answered, never, neverShare, the
  // median wait of its answered leads (null when none was answered), and,
  // with a `targetMinutes` from 1 minute to one year, how many missed the
  // target (answered late, or never answered) and that share. The target is
  // the caller's own. Nothing here says what a good response time is.
  //
  // The ranking rule. Only blocks with at least `minLeads` leads are ranked,
  // so a block with one or two leads is not over-read. With a target, the
  // order is: the highest share that missed the target first. A tie goes to
  // the higher share never answered, then the longer median wait, then the
  // block with more leads, then the earlier day and hour. With no target the
  // share that missed is not known, so the order starts at the share never
  // answered. `ranked` holds every ranked block, or the first `limit` of
  // them. `thin` holds the blocks under the minimum, in the order of the
  // week, with their counts, and `thinLeads` and `thinNever` add them up.
  var GAP_BLOCKS = [1, 2, 4];
  var MAX_GAPS_SHOWN = 10;
  var MAX_GAP_MIN_LEADS = 200000;
  function coverageGaps(records, options) {
    var minLeads = options && options.minLeads !== undefined ? options.minLeads : MIN_BLOCK_LEADS;
    if (!isNumber(minLeads) || minLeads < 1 || minLeads > MAX_GAP_MIN_LEADS || Math.floor(minLeads) !== minLeads)
      return { ok: false, message: "The fewest leads a block needs must be a whole number from 1 to " + MAX_GAP_MIN_LEADS + "." };
    var blockHours = options && GAP_BLOCKS.indexOf(options.blockHours) !== -1 ? options.blockHours : BLOCK_HOURS;
    var limit = options && isNumber(options.limit) && options.limit >= 1 ? Math.floor(options.limit) : MAX_GAPS_SHOWN;
    var dayFirst =
      options && typeof options.dayFirst === "boolean"
        ? options.dayFirst
        : detectDayFirst(
            records.map(function (record) {
              return record.when;
            }),
          );
    var offset = options ? options.offsetMinutes : null;
    var target = options ? options.targetMinutes : NaN;
    if (!isNumber(target) || target < MIN_MINUTES || target > MAX_MINUTES) target = null;
    var perDay = 24 / blockHours;
    var lists = [];
    var nevers = [];
    for (var i = 0; i < 7 * perDay; i++) {
      lists.push([]);
      nevers.push(0);
    }
    var placed = 0;
    var neverPlaced = 0;
    var badDates = 0;
    var skipped = 0;
    records.forEach(function (record) {
      var answered = isNumber(record.minutes) && record.minutes >= 0;
      if (!answered && record.never !== true) {
        skipped += 1;
        return;
      }
      var when = parseWhen(record.when, dayFirst, offset);
      if (!when) {
        badDates += 1;
        return;
      }
      var index = when.day * perDay + Math.floor(when.hour / blockHours);
      placed += 1;
      if (answered) lists[index].push(Math.min(Math.max(record.minutes, MIN_MINUTES), MAX_MINUTES));
      else {
        nevers[index] += 1;
        neverPlaced += 1;
      }
    });
    if (placed === 0) {
      return {
        ok: false,
        badDates: badDates,
        skipped: skipped,
        message:
          badDates > 0
            ? "No dates in that column could be read. Use a date with a time, like 2026-03-02 09:15 or 3/2/2026 9:15 AM."
            : "No lead has a response time or a blank response, so there is nothing to rank.",
      };
    }
    var ranked = [];
    var thin = [];
    var thinLeads = 0;
    var thinNever = 0;
    lists.forEach(function (list, index) {
      var never = nevers[index];
      var leads = list.length + never;
      if (leads === 0) return;
      list.sort(function (a, b) {
        return a - b;
      });
      var day = Math.floor(index / perDay);
      var startHour = (index % perDay) * blockHours;
      var late = target === null ? null : list.length - withinTarget(list, target);
      var block = {
        rank: null,
        day: day,
        dayName: DAYS[day],
        startHour: startHour,
        endHour: startHour + blockHours,
        leads: leads,
        answered: list.length,
        never: never,
        neverShare: never / leads,
        median: list.length > 0 ? medianOf(list) : null,
        late: late,
        missed: late === null ? null : late + never,
        missedShare: late === null ? null : (late + never) / leads,
      };
      if (leads >= minLeads) ranked.push(block);
      else {
        thin.push(block);
        thinLeads += leads;
        thinNever += never;
      }
    });
    // A block where nobody was answered has no median. It waits longest of all.
    function wait(block) {
      return block.median === null ? Infinity : block.median;
    }
    ranked.sort(function (a, b) {
      if (target !== null && a.missedShare !== b.missedShare) return b.missedShare - a.missedShare;
      if (a.neverShare !== b.neverShare) return b.neverShare - a.neverShare;
      if (wait(a) !== wait(b)) return wait(a) > wait(b) ? -1 : 1;
      if (a.leads !== b.leads) return b.leads - a.leads;
      return a.day !== b.day ? a.day - b.day : a.startHour - b.startHour;
    });
    ranked.forEach(function (block, index) {
      block.rank = index + 1;
    });
    return {
      ok: true,
      blockHours: blockHours,
      minLeads: minLeads,
      target: target,
      dayFirst: dayFirst,
      placed: placed,
      neverPlaced: neverPlaced,
      badDates: badDates,
      skipped: skipped,
      total: ranked.length,
      ranked: ranked.slice(0, limit),
      rest: Math.max(0, ranked.length - limit),
      thin: thin,
      thinLeads: thinLeads,
      thinNever: thinNever,
    };
  }

  // Counts leads by the day and hour they were created, and works out how
  // much calendar the file covers from the earliest and latest dates in it.
  // Every lead with a readable date counts, answered or not. `occurrences`
  // is how many times each weekday falls between those two dates, so a count
  // can be turned into leads per week. The span is not guessed: with no
  // readable date, or less than a full week, the result is not ok.
  // `offsetMinutes` is the time zone setting.
  function arrivalSpan(texts, dayFirst, offsetMinutes) {
    if (typeof dayFirst !== "boolean") dayFirst = detectDayFirst(texts);
    var counts = DAYS.map(function () {
      var row = [];
      for (var hour = 0; hour < 24; hour++) row.push(0);
      return row;
    });
    var used = 0;
    var badDates = 0;
    var first = null;
    var last = null;
    for (var i = 0; i < texts.length; i++) {
      var when = parseStamp(texts[i], dayFirst, offsetMinutes);
      if (!when) {
        badDates += 1;
        continue;
      }
      used += 1;
      counts[when.day][when.hour] += 1;
      if (!first || when.dayNumber < first.dayNumber) first = when;
      if (!last || when.dayNumber > last.dayNumber) last = when;
    }
    if (used === 0)
      return {
        ok: false,
        used: 0,
        badDates: badDates,
        message: "No creation dates could be read, so the number of weeks the file covers cannot be worked out.",
      };
    var days = last.dayNumber - first.dayNumber + 1;
    if (days < 7)
      return {
        ok: false,
        used: used,
        badDates: badDates,
        days: days,
        message:
          "The creation dates cover " + days + (days === 1 ? " day" : " days") +
          ". A file needs at least one full week before leads per week can be worked out.",
      };
    var occurrences = DAYS.map(function () {
      return Math.floor(days / 7);
    });
    for (var extra = 0; extra < days % 7; extra++) occurrences[(first.day + extra) % 7] += 1;
    return {
      ok: true,
      used: used,
      badDates: badDates,
      dayFirst: dayFirst,
      counts: counts,
      firstDate: first.date,
      lastDate: last.date,
      days: days,
      weeks: days / 7,
      occurrences: occurrences,
    };
  }

  // Reps needed in each four hour block of each day of the week. `counts` is
  // the grid of leads by day and hour and `occurrences` is how many times
  // each weekday falls in the file, both from arrivalSpan(). Each block's
  // average leads per hour goes through the same Erlang C search as
  // staffing(). A block with no leads needs no reps.
  function staffingByBlock(input) {
    var problems = [];
    function check(key, label, min, max) {
      var value = input[key];
      if (!isNumber(value)) problems.push(label + " must be a number.");
      else if (value < min) problems.push(label + " must be at least " + min + ".");
      else if (value > max) problems.push(label + " must be " + max + " or less.");
    }
    check("handleMinutes", "Minutes to handle one lead", 0.1, 1440);
    check("targetMinutes", "Target response time", 0, MAX_MINUTES);
    check("sharePercent", "The share answered in time", 1, 99.9);
    if (problems.length > 0) return { ok: false, message: problems[0] };
    var counts = input.counts;
    var occurrences = input.occurrences;
    if (!counts || counts.length !== 7 || !occurrences || occurrences.length !== 7)
      return { ok: false, message: "The leads by day and hour are missing." };
    var blocks = [];
    var peak = null;
    for (var day = 0; day < 7; day++) {
      var row = [];
      for (var start = 0; start < 24; start += BLOCK_HOURS) {
        var leads = 0;
        for (var hour = start; hour < start + BLOCK_HOURS; hour++) {
          var value = counts[day] ? counts[day][hour] : NaN;
          if (!isNumber(value) || value < 0) return { ok: false, message: "The leads by day and hour are missing." };
          leads += value;
        }
        var times = occurrences[day];
        if (leads > 0 && !(isNumber(times) && times >= 1)) return { ok: false, message: "The number of weeks in the file is missing." };
        var leadsPerHour = leads === 0 ? 0 : leads / times / BLOCK_HOURS;
        var load = (leadsPerHour / 60) * input.handleMinutes;
        if (load > MAX_LOAD)
          return { ok: false, message: "One block has over " + MAX_LOAD + " reps' worth of work at the same time. This view stops there." };
        var block = { startHour: start, endHour: start + BLOCK_HOURS, leads: leads, leadsPerHour: leadsPerHour, load: load, reps: 0, share: null };
        if (load > 0) {
          var team = smallestTeam(load, input.targetMinutes, input.handleMinutes, input.sharePercent / 100);
          if (!team.met) return { ok: false, message: "No team size under " + team.reps + " reaches that. Check the numbers." };
          block.reps = team.reps;
          block.share = team.share;
        }
        row.push(block);
        // The busiest block. Between blocks that need the same team, the one with more leads.
        if (block.reps > 0 && (!peak || block.reps > peak.reps || (block.reps === peak.reps && block.leadsPerHour > peak.leadsPerHour)))
          peak = { day: day, dayName: DAYS[day], startHour: block.startHour, endHour: block.endHour, reps: block.reps, leadsPerHour: leadsPerHour, share: block.share };
      }
      blocks.push(row);
    }
    return { ok: true, days: DAYS.slice(), blockHours: BLOCK_HOURS, blocks: blocks, peak: peak };
  }

  // Splits leads by the value in one column, such as the rep or the source.
  // Each record is { group, minutes, never }. `never` marks a lead that was
  // never answered. A record with no usable response time that is not marked
  // that way is left out and counted in `skipped`. Values are compared with
  // outer spaces and letter case ignored, and a blank value is one group
  // named "(blank)". Groups are sorted slowest median first, with a group
  // where nobody was answered at the top. The share within target is of all
  // the group's leads, so a lead that was never answered counts as missed.
  var MAX_GROUPS_SHOWN = 20;
  var MAX_GROUP_LABEL = 60;
  var BLANK_GROUP = "(blank)";
  function groupBreakdown(records, options) {
    var target = options && isNumber(options.targetMinutes) ? options.targetMinutes : null;
    var limit = options && isNumber(options.limit) && options.limit >= 1 ? Math.floor(options.limit) : MAX_GROUPS_SHOWN;
    // No prototype, so a value like "constructor" is only ever a plain key.
    var found = Object.create(null);
    var groups = [];
    var skipped = 0;
    records.forEach(function (record) {
      var usable = isNumber(record.minutes) && record.minutes >= 0;
      if (!usable && !record.never) {
        skipped += 1;
        return;
      }
      var name = record.group === undefined || record.group === null ? "" : String(record.group).trim();
      var key = name.toLowerCase();
      var group = found[key];
      if (!group) {
        var label = name === "" ? BLANK_GROUP : name.length > MAX_GROUP_LABEL ? name.slice(0, MAX_GROUP_LABEL) + "..." : name;
        group = found[key] = { label: label, leads: 0, never: 0, within: 0, times: [] };
        groups.push(group);
      }
      group.leads += 1;
      if (!usable) {
        group.never += 1;
        return;
      }
      var minutes = Math.min(Math.max(record.minutes, MIN_MINUTES), MAX_MINUTES);
      group.times.push(minutes);
      if (target !== null && minutes <= target) group.within += 1;
    });
    if (groups.length === 0) return { ok: false, skipped: skipped, message: "No leads with a usable response time were found to split." };
    var rows = groups.map(function (group) {
      group.times.sort(function (a, b) {
        return a - b;
      });
      return {
        label: group.label,
        leads: group.leads,
        answered: group.times.length,
        never: group.never,
        median: group.times.length > 0 ? medianOf(group.times) : null,
        withinTarget: target === null ? null : group.within / group.leads,
      };
    });
    rows.sort(function (a, b) {
      if (a.median !== b.median) {
        if (a.median === null) return -1;
        if (b.median === null) return 1;
        return b.median - a.median;
      }
      if (a.leads !== b.leads) return b.leads - a.leads;
      return a.label < b.label ? -1 : a.label > b.label ? 1 : 0;
    });
    var rest = rows.slice(limit);
    return {
      ok: true,
      total: rows.length,
      groups: rows.slice(0, limit),
      rest: {
        groups: rest.length,
        leads: rest.reduce(function (sum, row) {
          return sum + row.leads;
        }, 0),
      },
      skipped: skipped,
    };
  }

  // The two group by columns crossed: one row for each pair of values, such
  // as each rep within each source. Each record is { group, second, minutes,
  // never }. Values are trimmed, compared and cut the same way as in
  // groupBreakdown(), and the same leads are counted, so the pairs add up to
  // the leads in either breakdown. Each pair has its leads, answered, never
  // answered, median and, with a target, the share of all its leads answered
  // within it.
  //
  // Only pairs with at least `minLeads` leads are ranked, slowest median
  // first, with a pair where nobody was answered at the top, the same order
  // as the breakdowns. A pair under the minimum is not ranked, so one slow
  // lead does not top the list, and it is not dropped either: `thin` holds
  // those pairs, A to Z, and `thinLeads` and `thinNever` add them up.
  // `limit` caps the rows in `ranked` and in `thin`. `total` and `thinTotal`
  // are always the full counts.
  var MIN_PAIR_LEADS = 5;
  function groupCross(records, options) {
    var minLeads = options && options.minLeads !== undefined ? options.minLeads : MIN_PAIR_LEADS;
    if (!isNumber(minLeads) || minLeads < 1 || minLeads > MAX_GAP_MIN_LEADS || Math.floor(minLeads) !== minLeads)
      return { ok: false, message: "The fewest leads a pair needs must be a whole number from 1 to " + MAX_GAP_MIN_LEADS + "." };
    var target = options && isNumber(options.targetMinutes) ? options.targetMinutes : null;
    var limit = options && isNumber(options.limit) && options.limit >= 1 ? Math.floor(options.limit) : MAX_GROUPS_SHOWN;
    function nameOf(value) {
      return value === undefined || value === null ? "" : String(value).trim();
    }
    function labelOf(name) {
      return name === "" ? BLANK_GROUP : name.length > MAX_GROUP_LABEL ? name.slice(0, MAX_GROUP_LABEL) + "..." : name;
    }
    // No prototype at either level, so a value like "constructor" is only ever a plain key.
    var found = Object.create(null);
    var pairs = [];
    var counted = 0;
    var skipped = 0;
    (records || []).forEach(function (record) {
      var usable = isNumber(record.minutes) && record.minutes >= 0;
      if (!usable && !record.never) {
        skipped += 1;
        return;
      }
      counted += 1;
      var first = nameOf(record.group);
      var second = nameOf(record.second);
      var inner = found[first.toLowerCase()];
      if (!inner) inner = found[first.toLowerCase()] = Object.create(null);
      var pair = inner[second.toLowerCase()];
      if (!pair) {
        pair = inner[second.toLowerCase()] = { first: labelOf(first), second: labelOf(second), leads: 0, never: 0, within: 0, times: [] };
        pairs.push(pair);
      }
      pair.leads += 1;
      if (!usable) {
        pair.never += 1;
        return;
      }
      var minutes = Math.min(Math.max(record.minutes, MIN_MINUTES), MAX_MINUTES);
      pair.times.push(minutes);
      if (target !== null && minutes <= target) pair.within += 1;
    });
    if (pairs.length === 0) return { ok: false, skipped: skipped, message: "No leads with a usable response time were found to split." };
    function byName(a, b) {
      var one = a.first.toLowerCase();
      var two = b.first.toLowerCase();
      if (one !== two) return one < two ? -1 : 1;
      one = a.second.toLowerCase();
      two = b.second.toLowerCase();
      return one < two ? -1 : one > two ? 1 : 0;
    }
    var ranked = [];
    var thin = [];
    var thinLeads = 0;
    var thinNever = 0;
    pairs.forEach(function (pair) {
      pair.times.sort(function (a, b) {
        return a - b;
      });
      var row = {
        rank: null,
        first: pair.first,
        second: pair.second,
        leads: pair.leads,
        answered: pair.times.length,
        never: pair.never,
        median: pair.times.length > 0 ? medianOf(pair.times) : null,
        withinTarget: target === null ? null : pair.within / pair.leads,
      };
      if (pair.leads >= minLeads) ranked.push(row);
      else {
        thin.push(row);
        thinLeads += pair.leads;
        thinNever += pair.never;
      }
    });
    ranked.sort(function (a, b) {
      if (a.median !== b.median) {
        if (a.median === null) return -1;
        if (b.median === null) return 1;
        return b.median - a.median;
      }
      if (a.leads !== b.leads) return b.leads - a.leads;
      return byName(a, b);
    });
    ranked.forEach(function (row, index) {
      row.rank = index + 1;
    });
    thin.sort(byName);
    return {
      ok: true,
      minLeads: minLeads,
      target: target,
      leads: counted,
      pairs: pairs.length,
      total: ranked.length,
      ranked: ranked.slice(0, limit),
      thinTotal: thin.length,
      thin: thin.slice(0, limit),
      thinLeads: thinLeads,
      thinNever: thinNever,
      skipped: skipped,
    };
  }

  // Follow-up cadence: what happened after the first response. Each record is
  // { created, responded, second, third }: the two timestamps the response
  // time is worked out from, then the date and time of the second and the
  // third touch, each blank when there was none. With `third` set to false
  // the third touch is not read at all.
  //
  // The leads counted are the ones with a response time: a readable creation
  // and a first response that is not before it. Of those, `second` got a
  // second touch, `third` a third, and `oneOnly` got the first response and
  // nothing more. A gap is the time on the clock from one touch to the next,
  // nights and days off included, and the medians are of those gaps.
  //
  // Nothing is guessed. A lead is left out, and counted, when a touch date
  // cannot be read (badDates), when a touch is dated before the one it
  // follows (backwards), or when it has a third touch and no second (gapped).
  // A lead that was never answered is not counted, and `orphans` says how
  // many of those have a later touch filled in all the same. `rows` has one
  // entry for each lead counted, in file order, up to `limit`, with its row
  // in the file counting the header as row 1.
  //
  // This says what happened. It has no view on how many touches is right.
  function followUpCadence(records, options) {
    var useThird = !(options && options.third === false);
    var limit = options && isNumber(options.limit) && options.limit >= 1 ? Math.floor(options.limit) : 0;
    var offset = options ? options.offsetMinutes : null;
    var list = records || [];
    var dayFirst;
    if (options && typeof options.dayFirst === "boolean") dayFirst = options.dayFirst;
    else {
      var texts = [];
      list.forEach(function (record) {
        texts.push(record.created, record.responded, record.second);
        if (useThird) texts.push(record.third);
      });
      dayFirst = detectDayFirst(texts);
    }
    function blank(text) {
      return typeof text !== "string" || text.trim() === "";
    }
    var counts = [0, 0, 0, 0];
    var gapsSecond = [];
    var gapsThird = [];
    var rows = [];
    var neverAnswered = 0;
    var orphans = 0;
    var unusable = 0;
    var badDates = 0;
    var backwards = 0;
    var gapped = 0;
    list.forEach(function (record, index) {
      var hasSecond = !blank(record.second);
      var hasThird = useThird && !blank(record.third);
      var start = parseStamp(record.created, dayFirst, offset);
      if (start && blank(record.responded)) {
        neverAnswered += 1;
        if (hasSecond || hasThird) orphans += 1;
        return;
      }
      var first = start ? parseStamp(record.responded, dayFirst, offset) : null;
      if (!first || first.minutes < start.minutes) {
        unusable += 1;
        return;
      }
      var touches = 1;
      var gapSecond = null;
      var gapThird = null;
      if (!hasSecond && hasThird) {
        gapped += 1;
        return;
      }
      if (hasSecond) {
        var second = parseStamp(record.second, dayFirst, offset);
        if (!second) {
          badDates += 1;
          return;
        }
        if (second.minutes < first.minutes) {
          backwards += 1;
          return;
        }
        touches = 2;
        gapSecond = second.minutes - first.minutes;
        if (hasThird) {
          var third = parseStamp(record.third, dayFirst, offset);
          if (!third) {
            badDates += 1;
            return;
          }
          if (third.minutes < second.minutes) {
            backwards += 1;
            return;
          }
          touches = 3;
          gapThird = third.minutes - second.minutes;
        }
      }
      counts[touches] += 1;
      if (gapSecond !== null) gapsSecond.push(gapSecond);
      if (gapThird !== null) gapsThird.push(gapThird);
      if (rows.length < limit) {
        var row = { row: index + 2, touches: touches, gapSecond: gapSecond, gapThird: gapThird };
        if (options && options.grouped) {
          var name = record.group === undefined || record.group === null ? "" : String(record.group).trim();
          row.group = name === "" ? BLANK_GROUP : name.length > MAX_GROUP_LABEL ? name.slice(0, MAX_GROUP_LABEL) + "..." : name;
        }
        rows.push(row);
      }
    });
    var counted = counts[1] + counts[2] + counts[3];
    var left = { neverAnswered: neverAnswered, orphans: orphans, unusable: unusable, badDates: badDates, backwards: backwards, gapped: gapped };
    if (counted === 0) {
      left.ok = false;
      left.message = "No lead with a response time and readable touch dates was found, so there is no follow-up to count.";
      return left;
    }
    function sorted(values) {
      return values.slice().sort(function (a, b) {
        return a - b;
      });
    }
    var every = sorted(gapsSecond.concat(gapsThird));
    gapsSecond = sorted(gapsSecond);
    gapsThird = sorted(gapsThird);
    return {
      ok: true,
      thirdUsed: useThird,
      grouped: !!(options && options.grouped),
      counted: counted,
      second: counts[2] + counts[3],
      third: counts[3],
      oneOnly: counts[1],
      twoOnly: counts[2],
      secondShare: (counts[2] + counts[3]) / counted,
      thirdShare: counts[3] / counted,
      oneOnlyShare: counts[1] / counted,
      medianSecond: gapsSecond.length > 0 ? medianOf(gapsSecond) : null,
      medianThird: gapsThird.length > 0 ? medianOf(gapsThird) : null,
      medianGap: every.length > 0 ? medianOf(every) : null,
      gaps: every.length,
      neverAnswered: neverAnswered,
      orphans: orphans,
      unusable: unusable,
      badDates: badDates,
      backwards: backwards,
      gapped: gapped,
      dayFirst: dayFirst,
      rows: rows,
    };
  }

  // Looks at the column names for a second and a third touch, such as
  // "second_touch_at" or "Touch 3 date". Only the names are read, never the
  // cells. `skip` lists columns already used for something else. Returns the
  // two places in the list, or -1 where no name fits.
  var SECOND_NAME = /(^|[^a-z0-9])(second|2nd)([^a-z0-9]|$)|(touch|follow.?up|attempt|contact|call|email)[^a-z0-9]{0,2}2([^0-9]|$)/i;
  var THIRD_NAME = /(^|[^a-z0-9])(third|3rd)([^a-z0-9]|$)|(touch|follow.?up|attempt|contact|call|email)[^a-z0-9]{0,2}3([^0-9]|$)/i;
  function guessTouchColumns(headers, skip) {
    var second = -1;
    var third = -1;
    if (!Array.isArray(headers)) return { second: second, third: third };
    var used = Array.isArray(skip) ? skip : [];
    headers.forEach(function (header, index) {
      if (typeof header !== "string" || header.length > 200 || used.indexOf(index) !== -1) return;
      if (second === -1 && SECOND_NAME.test(header)) second = index;
      else if (third === -1 && THIRD_NAME.test(header)) third = index;
    });
    return { second: second, third: third };
  }

  // Looks at the column names for the one that holds the rep and the one
  // that holds the lead source, so both breakdowns can show without any
  // picking. Only the names are read, never the cells. A name like
  // "response_minutes" is not a rep column: "rep" must stand as its own
  // word. `skip` lists columns already used for something else. Returns the
  // two places in the list, or -1 where no name fits.
  var OWNER_NAME = /owner|assign|sales.?rep|account.?exec|(^|[^a-z])(rep|reps|sdr|bdr|ae|agent|seller)([^a-z]|$)/i;
  var SOURCE_NAME = /source|channel|campaign|(^|[^a-z])(medium|origin)([^a-z]|$)/i;
  function guessGroupColumns(headers, skip) {
    var owner = -1;
    var source = -1;
    if (!Array.isArray(headers)) return { owner: owner, source: source };
    var used = Array.isArray(skip) ? skip : [];
    headers.forEach(function (header, index) {
      if (typeof header !== "string" || used.indexOf(index) !== -1) return;
      if (owner === -1 && OWNER_NAME.test(header)) owner = index;
      else if (source === -1 && SOURCE_NAME.test(header)) source = index;
    });
    return { owner: owner, source: source };
  }

  // Every lead that missed the target, slowest first. Each record is
  // { minutes, never, group }, in the order of the file. `never` marks a lead
  // that was never answered. Those come first, in file order, because they
  // have waited longest and have no response time to sort by. After them
  // come the leads answered late, the longest wait first, and leads with the
  // same wait in file order. `row` is the place in the file, counting the
  // header as row 1, as a spreadsheet does. `late` is the minutes past the
  // target. A record with no usable response time that is not marked as
  // never answered is left out and counted in `skipped`. With `grouped`, each
  // row carries its group value as text, cut the same way as in
  // groupBreakdown(). `limit` caps the rows returned, and `missed` is always
  // the full count.
  //
  // `sort` picks another order, and only a name on the MISSED_SORTS list is
  // used. Anything else means slowest first. "fastest" is the answered leads
  // from the shortest wait, with the never answered leads last. "row" and
  // "row-desc" are the order of the file. "group" and "group-desc" order by
  // the group value, compared without capital letters, and leads with the
  // same value stay slowest first. Without `grouped` those two mean slowest
  // first. `sort` in the result is the order that was used.
  var MISSED_SORTS = ["slowest", "fastest", "row", "row-desc", "group", "group-desc"];
  var MAX_MISSED_SHOWN = 20;
  function missedTarget(records, options) {
    var target = options ? options.targetMinutes : NaN;
    if (!isNumber(target) || target < MIN_MINUTES || target > MAX_MINUTES)
      return { ok: false, message: "Set a target response time from 1 minute to one year to list the leads that missed it." };
    var limit = options && isNumber(options.limit) && options.limit >= 1 ? Math.floor(options.limit) : MAX_MISSED_SHOWN;
    var grouped = !!(options && options.grouped);
    var sort = options && typeof options.sort === "string" && MISSED_SORTS.indexOf(options.sort) >= 0 ? options.sort : "slowest";
    if (!grouped && (sort === "group" || sort === "group-desc")) sort = "slowest";
    var unanswered = [];
    var late = [];
    var counted = 0;
    var skipped = 0;
    (records || []).forEach(function (record, index) {
      var usable = isNumber(record.minutes) && record.minutes >= 0;
      if (!usable && !record.never) {
        skipped += 1;
        return;
      }
      counted += 1;
      if (!usable) {
        unanswered.push({ index: index, never: true, minutes: null, late: null });
        return;
      }
      var minutes = Math.min(Math.max(record.minutes, MIN_MINUTES), MAX_MINUTES);
      if (minutes > target) late.push({ index: index, never: false, minutes: minutes, late: minutes - target });
    });
    if (counted === 0) return { ok: false, skipped: skipped, message: "No leads with a usable response time were found to check against the target." };
    late.sort(function (a, b) {
      return b.minutes - a.minutes || a.index - b.index;
    });
    var all = unanswered.concat(late);
    function labelOf(item) {
      var value = records[item.index].group;
      var name = value === undefined || value === null ? "" : String(value).trim();
      return name === "" ? BLANK_GROUP : name.length > MAX_GROUP_LABEL ? name.slice(0, MAX_GROUP_LABEL) + "..." : name;
    }
    if (sort === "fastest") {
      // Leads with the same wait stay in file order.
      all.sort(function (a, b) {
        return (a.never ? 1 : 0) - (b.never ? 1 : 0) || a.minutes - b.minutes || a.index - b.index;
      });
    } else if (sort === "row" || sort === "row-desc") {
      var way = sort === "row" ? 1 : -1;
      all.sort(function (a, b) {
        return (a.index - b.index) * way;
      });
    } else if (sort === "group" || sort === "group-desc") {
      var turn = sort === "group" ? 1 : -1;
      // Keys are worked out once, and a tie keeps the slowest first order.
      all.forEach(function (item, place) {
        item.place = place;
        item.key = labelOf(item).toLowerCase();
      });
      all.sort(function (a, b) {
        return a.key < b.key ? -turn : a.key > b.key ? turn : a.place - b.place;
      });
    }
    var rows = all.slice(0, limit).map(function (item) {
      var row = { row: item.index + 2, never: item.never, minutes: item.minutes, late: item.late };
      if (grouped) row.group = labelOf(item);
      return row;
    });
    return {
      ok: true,
      target: target,
      counted: counted,
      missed: all.length,
      never: unanswered.length,
      late: late.length,
      share: all.length / counted,
      grouped: grouped,
      sort: sort,
      rows: rows,
      rest: all.length - rows.length,
      skipped: skipped,
    };
  }

  // "2026-03-02" from a count of whole days on the running clock.
  function dateOfDay(dayNumber) {
    return new Date(dayNumber * 86400000).toISOString().slice(0, 10);
  }

  // Response times week by week, to show whether follow-up is getting faster
  // or slower. Each record is { when, minutes, never }. A week runs Monday to
  // Sunday and is named by the date of its Monday. A lead counts in the week
  // it arrived. Every week from the first to the last in the file is listed,
  // a week with no leads included, oldest first. The share within target is
  // of all the week's leads, so a lead that was never answered counts as
  // missed. A record with a date that cannot be read is counted in badDates,
  // and one with no usable response time that is not marked never answered
  // in skipped. `limit` keeps only the most recent weeks, and `total` is the
  // full count. `offsetMinutes` is the time zone setting.
  var MAX_WEEKS_SHOWN = 26;
  function weeklyTrend(records, options) {
    var target = options && isNumber(options.targetMinutes) ? options.targetMinutes : null;
    var limit = options && isNumber(options.limit) && options.limit >= 1 ? Math.floor(options.limit) : MAX_WEEKS_SHOWN;
    var dayFirst =
      options && typeof options.dayFirst === "boolean"
        ? options.dayFirst
        : detectDayFirst(
            (records || []).map(function (record) {
              return record.when;
            }),
          );
    var offset = options ? options.offsetMinutes : null;
    var found = Object.create(null);
    var first = null;
    var last = null;
    var used = 0;
    var badDates = 0;
    var skipped = 0;
    (records || []).forEach(function (record) {
      var usable = isNumber(record.minutes) && record.minutes >= 0;
      if (!usable && !record.never) {
        skipped += 1;
        return;
      }
      var when = parseStamp(record.when, dayFirst, offset);
      if (!when) {
        badDates += 1;
        return;
      }
      used += 1;
      var monday = when.dayNumber - when.day;
      var week = found[monday];
      if (!week) week = found[monday] = { leads: 0, never: 0, within: 0, times: [] };
      if (first === null || monday < first) first = monday;
      if (last === null || monday > last) last = monday;
      week.leads += 1;
      if (!usable) {
        week.never += 1;
        return;
      }
      var minutes = Math.min(Math.max(record.minutes, MIN_MINUTES), MAX_MINUTES);
      week.times.push(minutes);
      if (target !== null && minutes <= target) week.within += 1;
    });
    if (used === 0)
      return {
        ok: false,
        badDates: badDates,
        skipped: skipped,
        message:
          badDates > 0
            ? "No dates in that column could be read, so the leads cannot be split by week."
            : "No leads with a usable response time were found to split by week.",
      };
    var weeks = [];
    for (var monday = first; monday <= last; monday += 7) {
      var week = found[monday];
      var times = week
        ? week.times.sort(function (a, b) {
            return a - b;
          })
        : [];
      weeks.push({
        start: dateOfDay(monday),
        leads: week ? week.leads : 0,
        answered: times.length,
        never: week ? week.never : 0,
        median: times.length > 0 ? medianOf(times) : null,
        withinTarget: target === null || !week ? null : week.within / week.leads,
      });
    }
    return {
      ok: true,
      used: used,
      badDates: badDates,
      skipped: skipped,
      dayFirst: dayFirst,
      total: weeks.length,
      weeks: weeks.slice(Math.max(weeks.length - limit, 0)),
    };
  }

  // Rows for the CSV downloads: a header row, then one row for each line of
  // the table. Figures are written as numbers and names as text. The CSV
  // writer in csv.js makes any text that could run as a formula safe.
  function rounded(value, places) {
    var scale = Math.pow(10, places);
    return Math.round(value * scale) / scale;
  }

  // The breakdown from groupBreakdown(). `columnName` is the header of the
  // column the leads were grouped by.
  function groupExport(split, columnName) {
    var name = typeof columnName === "string" && columnName.trim() !== "" ? columnName : "Value";
    var rows = [[name, "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"]];
    if (!split || !split.ok) return rows;
    split.groups.forEach(function (group) {
      rows.push([
        String(group.label),
        group.leads,
        group.answered,
        group.never,
        group.median === null ? "" : rounded(group.median, 2),
        group.withinTarget === null ? "" : rounded(group.withinTarget * 100, 1),
      ]);
    });
    return rows;
  }

  // The pairs from groupCross(): the ranked pairs in rank order, then the
  // pairs under the minimum lead count with a blank rank. `firstName` and
  // `secondName` are the headers of the two columns the leads were grouped by.
  function crossExport(cross, firstName, secondName) {
    function nameOf(text, spare) {
      return typeof text === "string" && text.trim() !== "" ? text : spare;
    }
    var rows = [
      ["Rank", nameOf(firstName, "Value"), nameOf(secondName, "Second value"), "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"],
    ];
    if (!cross || !cross.ok) return rows;
    cross.ranked.concat(cross.thin).forEach(function (pair) {
      rows.push([
        pair.rank === null ? "" : pair.rank,
        String(pair.first),
        String(pair.second),
        pair.leads,
        pair.answered,
        pair.never,
        pair.median === null ? "" : rounded(pair.median, 2),
        pair.withinTarget === null ? "" : rounded(pair.withinTarget * 100, 1),
      ]);
    });
    return rows;
  }

  // The leads from followUpCadence(), one row for each lead counted, in file
  // order. A gap is blank when the lead had no such touch. `columnName` is
  // the header of the group column, used only when the rows carry groups.
  function cadenceExport(cadence, columnName) {
    var grouped = !!(cadence && cadence.ok && cadence.grouped);
    var name = typeof columnName === "string" && columnName.trim() !== "" ? columnName : "Value";
    var head = ["Row in file"];
    if (grouped) head.push(name);
    var rows = [head.concat(["Touches", "First to second touch (minutes)", "Second to third touch (minutes)"])];
    if (!cadence || !cadence.ok) return rows;
    cadence.rows.forEach(function (item) {
      var row = [item.row];
      if (grouped) row.push(String(item.group));
      rows.push(row.concat([item.touches, item.gapSecond === null ? "" : rounded(item.gapSecond, 2), item.gapThird === null ? "" : rounded(item.gapThird, 2)]));
    });
    return rows;
  }

  // The buckets from responseBuckets().
  function bucketExport(buckets) {
    var rows = [["Answered in", "Leads", "Share (%)"]];
    if (!buckets || !buckets.ok) return rows;
    buckets.rows.forEach(function (row) {
      rows.push([row.label, row.count, rounded(row.share * 100, 1)]);
    });
    return rows;
  }

  // The plan from staffingByBlock(), one row for each day and block. Hours
  // run from 0 to 24.
  function staffingExport(plan) {
    var rows = [["Day", "Block start (hour)", "Block end (hour)", "Leads in the file", "Leads per hour", "Reps needed"]];
    if (!plan || !plan.ok) return rows;
    plan.blocks.forEach(function (blocks, day) {
      blocks.forEach(function (block) {
        rows.push([plan.days[day], block.startHour, block.endHour, block.leads, rounded(block.leadsPerHour, 2), block.reps]);
      });
    });
    return rows;
  }

  // The list from missedTarget(). `columnName` is the header of the group
  // column, used only when the list carries groups. With `business`, the
  // headers say the minutes are business hours minutes.
  function missedExport(list, columnName, business) {
    var grouped = !!(list && list.ok && list.grouped);
    var name = typeof columnName === "string" && columnName.trim() !== "" ? columnName : "Value";
    var kind = business ? "business minutes" : "minutes";
    var head = ["Row in file"];
    if (grouped) head.push(name);
    var rows = [head.concat(["Status", "Response time (" + kind + ")", "Late by (" + kind + ")"])];
    if (!list || !list.ok) return rows;
    list.rows.forEach(function (item) {
      var row = [item.row];
      if (grouped) row.push(String(item.group));
      rows.push(
        row.concat([
          item.never ? "Never answered" : "Answered late",
          item.never ? "" : rounded(item.minutes, 2),
          item.never ? "" : rounded(item.late, 2),
        ]),
      );
    });
    return rows;
  }

  // The grid from arrivalGrid(), one row for each day and hour. Hours run
  // from 0 to 23. An hour with no leads has a blank median. "Leads" is the
  // leads with a response time. A grid worked out with a target gets three
  // more columns at the end, so a file from a grid with no target is the same
  // as it always was.
  function gridExport(grid) {
    var shares = !!(grid && grid.ok && isNumber(grid.target));
    var rows = [["Day", "Hour", "Leads", "Median (minutes)"].concat(shares ? ["Never answered", "Within target", "Within target (%)"] : [])];
    if (!grid || !grid.ok) return rows;
    grid.cells.forEach(function (cells, day) {
      cells.forEach(function (cell, hour) {
        var row = [grid.days[day], hour, cell.count, cell.median === null ? "" : rounded(cell.median, 2)];
        if (shares) row.push(cell.never, cell.within, cell.share === null ? "" : sharePercent(cell.within, cell.count + cell.never, 1));
        rows.push(row);
      });
    });
    return rows;
  }

  // The blocks from coverageGaps(), one row for each block that had a lead:
  // the ranked blocks in rank order, then the blocks under the minimum lead
  // count with a blank rank, in the order of the week. Every row has its lead
  // count. Hours run from 0 to 24. A block where nobody was answered has a
  // blank median. With a target there are two more columns at the end.
  function gapExport(gaps) {
    var shares = !!(gaps && gaps.ok && isNumber(gaps.target));
    var rows = [
      ["Rank", "Day", "Start hour", "End hour", "Leads", "Answered", "Never answered", "Never answered (%)", "Median wait (minutes)"].concat(
        shares ? ["Missed target", "Missed target (%)"] : [],
      ),
    ];
    if (!gaps || !gaps.ok) return rows;
    gaps.ranked.concat(gaps.thin).forEach(function (block) {
      var row = [
        block.rank === null ? "" : block.rank,
        block.dayName,
        block.startHour,
        block.endHour,
        block.leads,
        block.answered,
        block.never,
        rounded(block.neverShare * 100, 1),
        block.median === null ? "" : rounded(block.median, 2),
      ];
      if (shares) row.push(block.missed, rounded(block.missedShare * 100, 1));
      rows.push(row);
    });
    return rows;
  }

  // The weeks from weeklyTrend().
  function trendExport(trend) {
    var rows = [["Week starting (Monday)", "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"]];
    if (!trend || !trend.ok) return rows;
    trend.weeks.forEach(function (week) {
      rows.push([
        week.start,
        week.leads,
        week.answered,
        week.never,
        week.median === null ? "" : rounded(week.median, 2),
        week.withinTarget === null ? "" : rounded(week.withinTarget * 100, 1),
      ]);
    });
    return rows;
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
    responseBuckets: responseBuckets,
    groupExport: groupExport,
    groupCross: groupCross,
    crossExport: crossExport,
    followUpCadence: followUpCadence,
    cadenceExport: cadenceExport,
    guessTouchColumns: guessTouchColumns,
    bucketExport: bucketExport,
    staffingExport: staffingExport,
    missedTarget: missedTarget,
    missedExport: missedExport,
    weeklyTrend: weeklyTrend,
    trendExport: trendExport,
    gridExport: gridExport,
    coverageGaps: coverageGaps,
    gapExport: gapExport,
    GAP_BLOCKS: GAP_BLOCKS,
    MAX_GAPS_SHOWN: MAX_GAPS_SHOWN,
    timeZones: timeZones,
    readOffset: readOffset,
    offsetLabel: offsetLabel,
    parseWhen: parseWhen,
    parseStamp: parseStamp,
    minutesBetween: minutesBetween,
    parseHolidays: parseHolidays,
    MAX_HOLIDAYS: MAX_HOLIDAYS,
    responseTimes: responseTimes,
    groupBreakdown: groupBreakdown,
    guessGroupColumns: guessGroupColumns,
    arrivalSpan: arrivalSpan,
    staffingByBlock: staffingByBlock,
    detectDayFirst: detectDayFirst,
    arrivalGrid: arrivalGrid,
    sharePercent: sharePercent,
    payback: payback,
    solveTarget: solveTarget,
    erlangC: erlangC,
    answeredWithin: answeredWithin,
    staffing: staffing,
    revenueAt: revenueAt,
    calculate: calculate,
    validate: validate,
    conversionAt: conversionAt,
    deriveDecay: deriveDecay,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SpeedToLead = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
