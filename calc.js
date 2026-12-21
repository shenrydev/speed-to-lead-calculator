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

  // Reads a date and time as it is written. No time zone change is applied,
  // so "09:15" is always 9:15 and a trailing "Z" or offset is ignored.
  // Accepts "2026-03-02 09:15", "2026-03-02T09:15:00Z", "3/2/2026 9:15 AM"
  // and "02.03.2026 09:15". Returns the parts as numbers, or null when the
  // text is not a date with a time.
  var ISO_DATE = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?\s*(?:z|utc|gmt|[+-]\d{2}:?\d{2})?$/i;
  var LOCAL_DATE = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?$/i;
  var MAX_DATE_TEXT = 40;
  function readDate(text, dayFirst) {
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
    var date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return {
      year: year,
      month: month,
      day: day,
      hour: hour,
      minute: Number(parts[5]),
      second: second,
      weekday: (date.getUTCDay() + 6) % 7,
      dayNumber: date.getTime() / 86400000,
    };
  }

  // The day of the week and the hour from a date and time. Returns
  // { day, hour } with day 0 for Monday, or null.
  function parseWhen(text, dayFirst) {
    var date = readDate(text, dayFirst);
    return date ? { day: date.weekday, hour: date.hour } : null;
  }

  // A full timestamp, as minutes on one running clock, so that two of them
  // can be subtracted. Takes the same formats as parseWhen. `dayNumber` counts
  // whole days on the same clock, and `date` is the day as "2026-03-02".
  function parseStamp(text, dayFirst) {
    var date = readDate(text, dayFirst);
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

  // Business hours: only time from `start` to `end` o'clock counts, and with
  // `weekdaysOnly` only Monday to Friday. Returns what is wrong, or "".
  function hoursProblem(hours) {
    if (!hours || !isNumber(hours.start) || !isNumber(hours.end)) return "Pick a start and an end hour.";
    if (Math.floor(hours.start) !== hours.start || Math.floor(hours.end) !== hours.end) return "Business hours must be whole hours.";
    if (hours.start < 0 || hours.start > 23 || hours.end < 1 || hours.end > 24) return "Business hours must fall between 0 and 24.";
    if (hours.end <= hours.start) return "The end of business hours must be after the start.";
    return "";
  }

  // Working minutes from the start of the running clock up to `at`. Day 0 of
  // the clock is a Thursday. Whole weeks are counted in one step, so this
  // takes the same time for a gap of an hour or of ten years.
  function workedUntil(at, hours) {
    var perDay = (hours.end - hours.start) * 60;
    var day = Math.floor(at / 1440);
    var days = day;
    if (hours.weekdaysOnly) {
      var weeks = Math.floor(day / 7);
      days = weeks * 5;
      for (var d = weeks * 7; d < day; d++) if ((d + 3) % 7 < 5) days += 1;
    }
    var open = !hours.weekdaysOnly || (day + 3) % 7 < 5;
    var today = open ? Math.min(Math.max(at - day * 1440 - hours.start * 60, 0), perDay) : 0;
    return days * perDay + today;
  }

  // Minutes from one timestamp to a later one. With `hours`, only minutes
  // inside business hours are counted. Returns null when either cannot be
  // read or the hours are not usable, and a negative number when the second
  // is before the first.
  function minutesBetween(from, to, options) {
    var dayFirst = !!(options && options.dayFirst);
    var hours = options && options.hours ? options.hours : null;
    if (hours && hoursProblem(hours)) return null;
    var start = parseStamp(from, dayFirst);
    var end = parseStamp(to, dayFirst);
    if (!start || !end) return null;
    if (end.minutes < start.minutes || !hours) return end.minutes - start.minutes;
    return workedUntil(end.minutes, hours) - workedUntil(start.minutes, hours);
  }

  // Works out a response time for every lead from two timestamps. Each record
  // is { created, responded }. Nothing is guessed: a blank first response is
  // counted as never answered, a date that cannot be read is counted in
  // badDates, and a response before the creation is counted in backwards.
  // `minutes` and `never` line up with the records. A lead with no usable
  // response time has NaN in `minutes`.
  function responseTimes(records, options) {
    var hours = options && options.hours ? options.hours : null;
    if (hours && hoursProblem(hours)) return { ok: false, message: hoursProblem(hours) };
    var dayFirst;
    if (options && typeof options.dayFirst === "boolean") dayFirst = options.dayFirst;
    else {
      var texts = [];
      records.forEach(function (record) {
        texts.push(record.created, record.responded);
      });
      dayFirst = detectDayFirst(texts);
    }
    var minutes = [];
    var never = [];
    var answered = 0;
    var neverAnswered = 0;
    var badDates = 0;
    var backwards = 0;
    records.forEach(function (record) {
      var value = NaN;
      var unanswered = false;
      var start = parseStamp(record.created, dayFirst);
      if (!start) badDates += 1;
      else if (typeof record.responded !== "string" || record.responded.trim() === "") {
        unanswered = true;
        neverAnswered += 1;
      } else {
        var end = parseStamp(record.responded, dayFirst);
        if (!end) badDates += 1;
        else if (end.minutes < start.minutes) backwards += 1;
        else {
          value = hours ? workedUntil(end.minutes, hours) - workedUntil(start.minutes, hours) : end.minutes - start.minutes;
          answered += 1;
        }
      }
      minutes.push(value);
      never.push(unanswered);
    });
    return {
      ok: true,
      minutes: minutes,
      never: never,
      answered: answered,
      neverAnswered: neverAnswered,
      badDates: badDates,
      backwards: backwards,
      dayFirst: dayFirst,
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
  // among blocks with at least `minLeads` leads.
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
    var lists = [];
    for (var i = 0; i < 7 * 24; i++) lists.push([]);
    var used = 0;
    var badDates = 0;
    var skipped = 0;
    records.forEach(function (record) {
      if (!isNumber(record.minutes) || record.minutes < 0) {
        skipped += 1;
        return;
      }
      var when = parseWhen(record.when, dayFirst);
      if (!when) {
        badDates += 1;
        return;
      }
      used += 1;
      lists[when.day * 24 + when.hour].push(Math.min(Math.max(record.minutes, MIN_MINUTES), MAX_MINUTES));
    });
    if (used === 0) {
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
        row.push({ count: list.length, median: median, band: band });
      }
      return row;
    });
    var slowest = null;
    for (var day = 0; day < 7; day++) {
      for (var start = 0; start < 24; start += BLOCK_HOURS) {
        var block = [];
        for (var h = start; h < start + BLOCK_HOURS; h++) block = block.concat(lists[day * 24 + h]);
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
    };
  }

  // Counts leads by the day and hour they were created, and works out how
  // much calendar the file covers from the earliest and latest dates in it.
  // Every lead with a readable date counts, answered or not. `occurrences`
  // is how many times each weekday falls between those two dates, so a count
  // can be turned into leads per week. The span is not guessed: with no
  // readable date, or less than a full week, the result is not ok.
  function arrivalSpan(texts, dayFirst) {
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
      var when = parseStamp(texts[i], dayFirst);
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
    parseWhen: parseWhen,
    parseStamp: parseStamp,
    minutesBetween: minutesBetween,
    responseTimes: responseTimes,
    groupBreakdown: groupBreakdown,
    arrivalSpan: arrivalSpan,
    staffingByBlock: staffingByBlock,
    detectDayFirst: detectDayFirst,
    arrivalGrid: arrivalGrid,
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
