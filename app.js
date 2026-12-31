// Reads the form, runs the model in calc.js, and writes the result to the page.
(function () {
  "use strict";

  var fields = [
    "leadsPerMonth",
    "conversionRate",
    "closeRate",
    "dealValue",
    "currentMinutes",
    "targetMinutes",
    "decay",
  ];

  var CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD"];
  var MAX_SOURCES = 8;
  var MAX_BYTES = 20 * 1024 * 1024;
  var MAX_ROWS = 200000;
  var money;
  var count = new Intl.NumberFormat("en-US");

  // Only the symbol changes. No exchange rates are applied.
  function setCurrency(code) {
    if (CURRENCIES.indexOf(code) === -1) code = "USD";
    money = new Intl.NumberFormat("en-US", { style: "currency", currency: code, maximumFractionDigits: 0 });
    window.SpeedToLeadChart.setCurrency(code);
  }
  setCurrency("USD");

  function byId(id) {
    return document.getElementById(id);
  }

  function percent(value) {
    return (Math.round(value * 10) / 10).toString() + "%";
  }

  // A share of leads answered in time. A queue never reaches a full 100%.
  function share(value) {
    return value > 0.9995 && value < 1 ? "Over 99.9%" : percent(value * 100);
  }

  var duration = window.SpeedToLead.formatDuration;

  function drawChart() {
    window.SpeedToLeadChart.draw(byId("chart"), lastInput, window.SpeedToLead.revenueAt, duration);
  }

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function numberFrom(id) {
    var raw = byId(id).value.trim();
    return raw === "" ? NaN : Number(raw);
  }

  // Lead sources, kept here so typing in one row never rebuilds the others.
  var sources = [
    { name: "Web form", leads: "300", minutes: "240" },
    { name: "Paid search", leads: "150", minutes: "60" },
    { name: "Events", leads: "50", minutes: "2880" },
  ];

  function sourceInput(index, key, label, numeric) {
    var input = make("input");
    input.type = numeric ? "number" : "text";
    if (numeric) {
      input.inputMode = "decimal";
      input.min = key === "minutes" ? "1" : "0";
    } else input.maxLength = 40;
    input.value = sources[index][key];
    input.setAttribute("aria-label", "Source " + (index + 1) + " " + label);
    input.placeholder = label;
    input.addEventListener("input", function () {
      sources[index][key] = input.value;
    });
    return input;
  }

  function drawSources() {
    var box = byId("source-rows");
    box.textContent = "";
    sources.forEach(function (source, index) {
      var row = make("div", "source");
      row.appendChild(sourceInput(index, "name", "name", false));
      row.appendChild(sourceInput(index, "leads", "leads per month", true));
      row.appendChild(sourceInput(index, "minutes", "response time in minutes", true));
      var remove = make("button", "button", "Remove");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove source " + (index + 1));
      remove.disabled = sources.length === 1;
      remove.addEventListener("click", function () {
        sources.splice(index, 1);
        drawSources();
        render();
      });
      row.appendChild(remove);
      box.appendChild(row);
    });
    byId("source-add").hidden = sources.length >= MAX_SOURCES;
  }

  // The groups of leads for the chosen breakdown, or null when there is none.
  function readSegments(input) {
    var mode = byId("breakdown").value;
    if (mode === "hours") {
      var share = numberFrom("afterShare");
      if (!isFinite(share) || share < 0 || share > 100) return { message: "The after hours share must be between 0 and 100." };
      return {
        segments: [
          { name: "Business hours", leads: input.leadsPerMonth * (1 - share / 100), minutes: input.currentMinutes },
          { name: "After hours", leads: input.leadsPerMonth * (share / 100), minutes: numberFrom("afterMinutes") },
        ],
      };
    }
    if (mode === "sources") {
      return {
        segments: sources.map(function (source, index) {
          return {
            name: source.name.trim() || "Source " + (index + 1),
            leads: source.leads.trim() === "" ? NaN : Number(source.leads),
            minutes: source.minutes.trim() === "" ? NaN : Number(source.minutes),
          };
        }),
      };
    }
    return { segments: null };
  }

  function readInputs() {
    var input = {};
    fields.forEach(function (id) {
      var raw = byId(id).value.trim();
      input[id] = raw === "" ? NaN : Number(raw);
    });
    return input;
  }

  function signedMoney(value) {
    return (value < 0 ? "-" : "") + money.format(Math.abs(value));
  }

  function readCost(id) {
    var raw = byId(id).value.trim();
    return raw === "" ? 0 : Number(raw);
  }

  // The "After costs" block only appears once a cost is entered.
  function renderPayback(monthlyGap) {
    var oneTime = readCost("oneTimeCost");
    var monthly = readCost("monthlyCost");
    var result = window.SpeedToLead.payback(monthlyGap, oneTime, monthly);
    var error = byId("cost-error");
    error.hidden = result.ok;
    if (!result.ok) error.textContent = result.message;
    byId("payback").hidden = !result.ok || (oneTime === 0 && monthly === 0);
    if (!result.ok) return result;
    result.oneTime = oneTime;
    result.monthly = monthly;

    var months = result.paybackMonths;
    byId("netMonthly").textContent = signedMoney(result.netMonthly);
    byId("firstYearNet").textContent = signedMoney(result.firstYearNet);
    byId("paybackMonths").textContent =
      months === null
        ? "Does not pay back"
        : months === 0
          ? "Immediate"
          : months < 1
            ? "Under 1 month"
            : Math.round(months * 10) / 10 === 1
              ? "1 month"
              : (Math.round(months * 10) / 10).toString() + " months";
    return result;
  }

  // A scenario link carries the numbers after the "#", which browsers never send
  // to a server. The link is only built when someone asks for it. The address
  // bar is never updated while typing, so the numbers stay out of browser history.
  // A breakdown and a saved scenario are not part of the link.
  var shared = fields.concat(["oneTimeCost", "monthlyCost", "goal", "staffHours", "handleMinutes", "staffShare"]);
  var PERIODS = ["month", "year"];

  function scenarioLink() {
    var params = new URLSearchParams();
    shared.forEach(function (id) {
      var raw = byId(id).value.trim();
      var value = Number(raw);
      // With a breakdown, the link carries the blended total so it gives the same result.
      if (lastInput && byId("breakdown").value !== "none") {
        if (id === "leadsPerMonth") value = Math.round(lastInput.leadsPerMonth);
        if (id === "currentMinutes") value = Math.round(lastInput.currentMinutes * 10) / 10;
        if (id === "leadsPerMonth" || id === "currentMinutes") raw = String(value);
      }
      // Stored as a normalized number so the reader always accepts what was written.
      if (raw !== "" && isFinite(value) && value >= 0) params.set(id, String(value));
    });
    if (byId("currency").value !== "USD") params.set("currency", byId("currency").value);
    if (params.has("goal") && byId("goalPeriod").value !== "month") params.set("goalPeriod", byId("goalPeriod").value);
    return location.href.split("#")[0] + "#" + params.toString();
  }

  // Fills the form from a scenario link, then removes the numbers from the address.
  // The link is applied as it was sent, the same in a tab that is already in
  // use as in a new one: the breakdown is switched off, because a link carries
  // the blended total, and a field the link does not carry goes back to the
  // value the page starts with, so no cost or goal is left over from before.
  // A link with nothing this page can read changes nothing.
  function readHash() {
    if (location.hash.length < 2) return;
    var params = new URLSearchParams(location.hash.slice(1));
    var numbers = {};
    var found = 0;
    shared.forEach(function (id) {
      var raw = params.get(id);
      if (raw === null || !/^[0-9.eE+-]{1,24}$/.test(raw)) return;
      var value = Number(raw);
      if (isFinite(value) && value >= 0) {
        numbers[id] = value;
        found += 1;
      }
    });
    // The currency is only ever one of the codes this page already knows.
    var code = params.get("currency");
    var knownCode = code !== null && CURRENCIES.indexOf(code) !== -1;
    if (knownCode) found += 1;
    if (found > 0) {
      byId("breakdown").value = "none";
      shared.forEach(function (id) {
        var field = byId(id);
        var value = numbers[id];
        // The field is set from the parsed number, never from the link's text.
        if (value !== undefined) byId(id).value = String(value);
        else field.value = typeof field.defaultValue === "string" ? field.defaultValue : "";
      });
      byId("currency").value = knownCode ? code : "USD";
      // The same goes for the goal's period. A link with a goal and no period means per month.
      var period = params.get("goalPeriod");
      byId("goalPeriod").value = PERIODS.indexOf(period) !== -1 ? period : "month";
    }
    try {
      history.replaceState(null, "", location.href.split("#")[0]);
    } catch (error) {
      // Some browsers refuse this for local files. The tool still works.
    }
  }

  function copyText(text, doneMessage) {
    var status = byId("copy-status");
    function done() {
      status.textContent = doneMessage;
      setTimeout(function () {
        status.textContent = "";
      }, 2500);
    }
    function fallback() {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.className = "offscreen";
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (error) {}
      document.body.removeChild(area);
      if (ok) done();
      else status.textContent = "Copy did not work. Copy the address bar instead.";
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
  }

  // The chart is drawn at the real pixel width, so redraw it when that changes.
  var lastInput = null;
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(function () {
      if (lastInput) drawChart();
    }).observe(byId("chart"));
  }

  // A plain-text version of the result, for pasting into chat or email.
  var lastSummary = "";
  function buildSummary(input, result, costs) {
    var slower = result.monthlyGap < 0;
    var lines = [
      "Speed-to-lead estimate",
      "",
      "Response time: " + duration(input.currentMinutes) + " today, " + duration(input.targetMinutes) + " target",
      (slower ? "Revenue lost per year: " : "Revenue gap per year: ") + money.format(Math.abs(result.annualGap)),
      "Per month: " + money.format(Math.abs(result.monthlyGap)),
      "Conversion: " + percent(result.current.conversionRate) + " today, " + percent(result.target.conversionRate) + " at target",
    ];
    if (costs && costs.ok && (costs.oneTime > 0 || costs.monthly > 0)) {
      lines.push("Net gain per month after costs: " + signedMoney(costs.netMonthly));
      lines.push("First-year net: " + signedMoney(costs.firstYearNet));
    }
    if (lastFinder) lines.push(lastFinder);
    if (lastStaffing) lines.push(lastStaffing);
    if (lastSegments) {
      lines.push("");
      lines.push("Where the gap comes from, per year:");
      lastSegments.forEach(function (part) {
        lines.push(
          "- " + part.name + ": " + count.format(Math.round(part.leads)) + " leads at " + duration(part.minutes) + ", " +
            signedMoney(part.monthlyGap * 12),
        );
      });
    }
    lines.push("");
    lines.push(
      "Based on " + count.format(Math.round(input.leadsPerMonth)) + " leads a month, a " + input.closeRate + "% close rate, a " +
        money.format(input.dealValue) + " average deal, and an assumed " + input.decay +
        "% conversion loss each time response time doubles.",
    );
    lines.push("Scenario: " + scenarioLink());
    return lines.join("\n");
  }

  function showProblems(problems) {
    fields.forEach(function (id) {
      var problem = problems.filter(function (item) {
        return item.field === id;
      })[0];
      var error = byId(id + "-error");
      var field = byId(id);
      if (problem) {
        error.textContent = problem.message;
        error.hidden = false;
        field.setAttribute("aria-invalid", "true");
      } else {
        error.hidden = true;
        field.removeAttribute("aria-invalid");
      }
    });
  }

  var lastSegments = null;
  var lastResult = null;
  var lastCosts = null;

  // Target finder: the response time that reaches a revenue goal.
  var lastFinder = "";
  var foundMinutes = null;
  function renderFinder() {
    lastFinder = "";
    foundMinutes = null;
    var year = byId("goalPeriod").value === "year";
    var each = year ? " a year" : " a month";
    var times = year ? 12 : 1;
    var goal = numberFrom("goal");
    var found = lastResult
      ? window.SpeedToLead.solveTarget(lastInput, goal / times)
      : { ok: false, message: "Fix the inputs above first." };
    var time = "";
    var note;
    if (!found.ok) note = found.message;
    else if (!found.reachable) {
      time = "Not reachable";
      note =
        found.maxGain > 0
          ? "Answering every lead in 1 minute, the fastest this model goes, adds " + money.format(found.maxGain * times) + each +
            ". That is " + money.format(found.shortBy * times) + each + " short of the goal. Speed alone will not get there."
          : "At these inputs a faster response adds no revenue in this model, so speed alone cannot reach the goal.";
      lastFinder = "Revenue goal of " + money.format(goal) + each + ": not reachable by response time alone in this model";
    } else {
      // Rounded down to what the page shows (a tenth of a minute, an hour, or
      // a day), so the time shown still reaches the goal.
      var step = found.minutes < 60 ? 0.1 : found.minutes < 1440 ? 6 : 144;
      foundMinutes = Math.max(1, Math.round(Math.floor(found.minutes / step + 1e-9) * step * 10) / 10);
      time = duration(foundMinutes);
      var target = lastInput.targetMinutes;
      note =
        "Answering in " + time + " lifts conversion from " + percent(lastResult.current.conversionRate) + " to " +
        percent(found.conversionRate) + " and adds " + money.format(goal) + each + ". " +
        (target < foundMinutes
          ? "Your target of " + duration(target) + " is faster than this, so it more than covers the goal."
          : target > foundMinutes
            ? "Your target of " + duration(target) + " is slower than this, so it falls short of the goal."
            : "That is your target.");
      lastFinder = "Revenue goal of " + money.format(goal) + each + ": needs a response time of " + time;
    }
    byId("finder-time").textContent = time;
    byId("finder-time").hidden = time === "";
    byId("finder-note").textContent = note;
    byId("finder-apply").disabled = foundMinutes === null;
  }

  function setStale(stale) {
    byId("results").classList.toggle("stale", stale);
    byId("finder").classList.toggle("stale", stale);
    byId("staffing").classList.toggle("stale", stale);
    ["copy-link", "copy-summary", "save-scenario", "print"].forEach(function (id) {
      byId(id).disabled = stale;
    });
    if (stale) {
      lastSummary = "";
      lastResult = null;
    }
  }

  function render() {
    setCurrency(byId("currency").value);
    var mode = byId("breakdown").value;
    byId("hours-fields").hidden = mode !== "hours";
    byId("source-fields").hidden = mode !== "sources";
    byId("leadsPerMonth").disabled = mode === "sources";
    byId("currentMinutes").disabled = mode === "sources";

    var input = readInputs();
    var breakdown = readSegments(input);
    var segments = breakdown.segments || null;
    var breakdownError = breakdown.message || "";
    var note = "";
    if (segments) {
      var mix = window.SpeedToLead.blend(segments, input.decay);
      // In hours mode a bad lead count or response time is reported on its own field.
      var baseBroken =
        !isFinite(input.decay) || (mode === "hours" && (!isFinite(input.leadsPerMonth) || !isFinite(input.currentMinutes)));
      if (mix.ok) {
        input.leadsPerMonth = mix.leads;
        input.currentMinutes = mix.effectiveMinutes;
        note =
          "Blended response time today: " + duration(mix.effectiveMinutes) + " across " + count.format(Math.round(mix.leads)) +
          " leads. This is the one response time that converts the same as your mix of groups.";
      } else if (!baseBroken) breakdownError = mix.message;
      if (!mix.ok) segments = null;
    }
    byId("breakdown-error").textContent = breakdownError;
    byId("breakdown-error").hidden = breakdownError === "";

    var result = window.SpeedToLead.calculate(input);
    var problems = result.ok ? [] : result.problems;
    if (mode === "sources") {
      // These two fields are replaced by the sources, so their own errors do not apply.
      problems = problems.filter(function (item) {
        return item.field !== "leadsPerMonth" && item.field !== "currentMinutes";
      });
    }
    showProblems(problems);
    // While an input is invalid, everything on the results side is out of date.
    var stale = !result.ok || breakdownError !== "";
    setStale(stale);
    if (stale) {
      renderExtras();
      return;
    }

    var slower = result.monthlyGap < 0;
    byId("gap-label").textContent = slower
      ? "Revenue lost each year by responding slower"
      : "Revenue left on the table each year";
    byId("annualGap").textContent = money.format(Math.abs(result.annualGap));
    byId("monthlyGap").textContent = money.format(Math.abs(result.monthlyGap));
    byId("extraDeals").textContent = (Math.round(result.extraDealsPerMonth * 10) / 10).toString();
    byId("currentRate").textContent = percent(result.current.conversionRate);
    byId("targetRate").textContent = percent(result.target.conversionRate);

    byId("blend-note").textContent = note;
    byId("blend-note").hidden = note === "";
    lastSegments = segments ? window.SpeedToLead.segmentGaps(input, segments) : null;
    byId("segments").hidden = !lastSegments;
    var segmentBody = byId("segment-rows");
    segmentBody.textContent = "";
    (lastSegments || []).forEach(function (part) {
      addRow(segmentBody, [part.name, count.format(Math.round(part.leads)), duration(part.minutes), signedMoney(part.monthlyGap * 12)]);
    });

    lastInput = input;
    lastResult = result;
    drawChart();
    renderExtras();
    lastCosts = renderPayback(result.monthlyGap);
    lastSummary = buildSummary(input, result, lastCosts);
    byId("print-basis").textContent = lastSummary.split("\n").filter(function (line) {
      return line.indexOf("Based on ") === 0;
    })[0];
    renderCompare();

    var body = byId("scenarios");
    body.textContent = "";
    result.scenarios.forEach(function (scenario) {
      addRow(body, [duration(scenario.minutes), percent(scenario.conversionRate), money.format(scenario.revenue)]);
    });

    // The file summary below uses the target and the decay from this form, so it
    // is worked out again when either changes.
    if (realFile && realInputs !== numberFrom("targetMinutes") + "|" + numberFrom("decay")) renderReal();
  }

  // The panels under the calculator. They read the last good result, so they
  // run after it is set, and again with nothing when an input is invalid.
  function renderExtras() {
    renderFinder();
    renderStaffing();
    renderStaffHours();
  }

  // Staffing by hour: reps needed in each four hour block of each day, from
  // the creation dates in the loaded file. `realSpan` is set when a file is
  // read, so typing in the form does not read the file again.
  var realSpan = null;
  var lastStaffPlan = null;
  function renderStaffHours() {
    var note = byId("staff-hours-note");
    var peakLine = byId("staff-hours-peak");
    byId("staff-hours-wrap").hidden = true;
    peakLine.hidden = true;
    lastStaffPlan = null;
    byId("staff-hours-save").disabled = true;
    byId("staff-hours-save-status").textContent = "";
    if (!realSpan) {
      note.textContent =
        "To see the reps needed in each four hour block of each day, load a CSV under \"Use real response times from a CSV\" " +
        "and pick the column with the date and time each lead was created.";
      return;
    }
    if (!realSpan.ok) {
      note.textContent = realSpan.message + " Nothing is shown, because the number of weeks would be a guess.";
      return;
    }
    if (!lastResult) {
      note.textContent = "Fix the inputs above first.";
      return;
    }
    var handle = numberFrom("handleMinutes");
    var plan = window.SpeedToLead.staffingByBlock({
      counts: realSpan.counts,
      occurrences: realSpan.occurrences,
      handleMinutes: handle,
      targetMinutes: lastInput.targetMinutes,
      sharePercent: numberFrom("staffShare"),
    });
    if (!plan.ok) {
      note.textContent = plan.message;
      return;
    }
    lastStaffPlan = plan;
    byId("staff-hours-save").disabled = false;
    function people(reps) {
      return count.format(reps) + (reps === 1 ? " rep" : " reps");
    }
    function rate(leadsPerHour) {
      return (leadsPerHour < 0.095 ? Math.round(leadsPerHour * 100) / 100 : Math.round(leadsPerHour * 10) / 10).toString();
    }
    var head = byId("staff-hours-head");
    head.textContent = "";
    var top = make("tr");
    var corner = make("th", "", "Day");
    corner.scope = "col";
    top.appendChild(corner);
    plan.blocks[0].forEach(function (block) {
      var cell = make("th", "", hourName(block.startHour) + " to " + hourName(block.endHour));
      cell.scope = "col";
      top.appendChild(cell);
    });
    head.appendChild(top);
    var body = byId("staff-hours-rows");
    body.textContent = "";
    plan.blocks.forEach(function (blocks, day) {
      var row = make("tr");
      var label = make("th", "", plan.days[day]);
      label.scope = "row";
      row.appendChild(label);
      blocks.forEach(function (block) {
        var cell = make("td", block.reps > 0 ? "heat-" + Math.round((block.reps / plan.peak.reps) * 5) : "heat-none");
        var full =
          plan.days[day] + ", " + hourName(block.startHour) + " to " + hourName(block.endHour) + ": " +
          (block.reps > 0
            ? people(block.reps) + " for about " + rate(block.leadsPerHour) + " leads an hour, " + leadWord(block.leads) + " in the file"
            : "no leads, so no reps");
        var seen = make("span", "", count.format(block.reps));
        seen.setAttribute("aria-hidden", "true");
        cell.appendChild(seen);
        cell.appendChild(make("span", "sr-only", full));
        cell.title = full;
        row.appendChild(cell);
      });
      body.appendChild(row);
    });
    var peak = plan.peak;
    peakLine.textContent = peak
      ? "The block that needs the most reps is " + peak.dayName + ", " + hourName(peak.startHour) + " to " + hourName(peak.endHour) +
        ": " + people(peak.reps) + " on at once for about " + rate(peak.leadsPerHour) + " leads an hour."
      : "No block has any leads, so no reps are needed.";
    peakLine.hidden = false;
    byId("staff-hours-wrap").hidden = false;
    var weeks = (Math.round(realSpan.weeks * 10) / 10).toString();
    note.textContent =
      "The creation dates in the file run from " + realSpan.firstDate + " to " + realSpan.lastDate + ". That is " +
      count.format(realSpan.days) + " days, taken as " + weeks + (weeks === "1" ? " week" : " weeks") + ". " +
      leadWord(realSpan.used, true) + " counted, answered or not." +
      (realSpan.badDates > 0 ? " " + leadWord(realSpan.badDates, true) + " left off because the creation date could not be read." : "") +
      zoneNote() +
      " Each block's leads are divided by the number of times that weekday falls in those dates, then by its four hours, to get " +
      "leads an hour. Each cell is the fewest reps that answer " + percent(numberFrom("staffShare")) + " of that block's leads within " +
      duration(lastInput.targetMinutes) + " at " + handle + " min per lead. A block with no leads shows 0. When blocks tie, the one " +
      "with the most leads is named. This table uses the leads in the file, not \"Leads per month\". A few weeks of data " +
      "gives a rough average, so read it as a guide. Stronger shading means more reps and only repeats the number.";
  }

  // Staffing view: reps needed on at once to answer leads within the target.
  var lastStaffing = "";
  function renderStaffing() {
    lastStaffing = "";
    var plan = lastResult
      ? window.SpeedToLead.staffing({
          leadsPerMonth: lastInput.leadsPerMonth,
          hoursPerWeek: numberFrom("staffHours"),
          handleMinutes: numberFrom("handleMinutes"),
          targetMinutes: lastInput.targetMinutes,
          sharePercent: numberFrom("staffShare"),
        })
      : { ok: false, problems: [], message: "Fix the inputs above first." };
    var bad = {};
    (plan.problems || []).forEach(function (problem) {
      bad[problem.field] = true;
    });
    [["staffHours", "hoursPerWeek"], ["handleMinutes", "handleMinutes"], ["staffShare", "sharePercent"]].forEach(function (pair) {
      if (bad[pair[1]]) byId(pair[0]).setAttribute("aria-invalid", "true");
      else byId(pair[0]).removeAttribute("aria-invalid");
    });
    byId("staffing-error").hidden = plan.ok;
    byId("staffing-result").hidden = !plan.ok;
    if (!plan.ok) {
      byId("staffing-error").textContent = plan.message;
      return;
    }
    var target = duration(lastInput.targetMinutes);
    var people = function (reps) {
      return count.format(reps) + (reps === 1 ? " rep" : " reps");
    };
    var fewer = plan.oneFewer;
    byId("staffReps").textContent = count.format(plan.reps);
    byId("staffAnswered").textContent = share(plan.share);
    byId("staffFewer").textContent = !fewer ? "No one to answer" : fewer.keepsUp ? share(fewer.share) : "Falls behind";
    byId("staffWait").textContent = duration(plan.averageWait);
    byId("staffBusy").textContent = percent(plan.busy * 100);
    byId("staffing-note").textContent =
      count.format(Math.round(lastInput.leadsPerMonth)) + " leads a month over " + numberFrom("staffHours") +
      " staffed hours a week is about " + (Math.round(plan.leadsPerHour * 10) / 10).toString() + " leads an hour. With " +
      people(plan.reps) + " on and " + numberFrom("handleMinutes") + " min spent on each lead, " + share(plan.share).toLowerCase() + " of leads are answered within " + target + ". " +
      (!fewer
        ? "One rep is the least a team can have."
        : fewer.keepsUp
          ? "With " + people(fewer.reps) + ", that drops to " + share(fewer.share) + "."
          : "With " + people(fewer.reps) + ", leads arrive faster than the team can handle them, so the wait keeps growing.");
    lastStaffing =
      "Staffing: " + people(plan.reps) + " on at once to answer " + share(plan.share).toLowerCase() + " of leads within " + target +
      ", at " + numberFrom("staffHours") + " staffed hours a week and " + numberFrom("handleMinutes") + " min per lead";
  }

  function addRow(body, cells) {
    var row = document.createElement("tr");
    cells.forEach(function (text, index) {
      var cell = document.createElement(index === 0 ? "th" : "td");
      if (index === 0) cell.scope = "row";
      cell.textContent = text;
      row.appendChild(cell);
    });
    body.appendChild(row);
  }

  // One scenario can be saved and set beside whatever the form holds now.
  // It lives in this page only and is gone on reload.
  var saved = null;
  function snapshot() {
    var hasCosts = lastCosts && lastCosts.ok && (lastCosts.oneTime > 0 || lastCosts.monthly > 0);
    return {
      today: lastInput.currentMinutes,
      target: lastInput.targetMinutes,
      leads: lastInput.leadsPerMonth,
      annualGap: lastResult.annualGap,
      deals: lastResult.extraDealsPerMonth,
      firstYearNet: hasCosts ? lastCosts.firstYearNet : null,
    };
  }

  function renderCompare() {
    byId("compare").hidden = !saved;
    byId("clear-scenario").hidden = !saved;
    if (!saved || !lastResult) return;
    var now = snapshot();
    var body = byId("compare-rows");
    body.textContent = "";
    function tenth(value) {
      return (Math.round(value * 10) / 10).toString();
    }
    addRow(body, ["Response time today", duration(saved.today), duration(now.today), ""]);
    addRow(body, ["Target response time", duration(saved.target), duration(now.target), ""]);
    addRow(body, ["Leads per month", count.format(Math.round(saved.leads)), count.format(Math.round(now.leads)), ""]);
    addRow(body, ["Gap per year", signedMoney(saved.annualGap), signedMoney(now.annualGap), signedMoney(now.annualGap - saved.annualGap)]);
    addRow(body, ["Extra deals per month", tenth(saved.deals), tenth(now.deals), tenth(now.deals - saved.deals)]);
    if (saved.firstYearNet !== null || now.firstYearNet !== null) {
      var both = saved.firstYearNet !== null && now.firstYearNet !== null;
      addRow(body, [
        "First-year net after costs",
        saved.firstYearNet === null ? "No costs" : signedMoney(saved.firstYearNet),
        now.firstYearNet === null ? "No costs" : signedMoney(now.firstYearNet),
        both ? signedMoney(now.firstYearNet - saved.firstYearNet) : "",
      ]);
    }
  }

  byId("save-scenario").addEventListener("click", function () {
    if (!lastResult) return;
    saved = snapshot();
    renderCompare();
    byId("copy-status").textContent = "Saved. Change any input to compare.";
  });
  byId("clear-scenario").addEventListener("click", function () {
    saved = null;
    renderCompare();
  });
  byId("print").addEventListener("click", function () {
    window.print();
  });
  byId("source-add").addEventListener("click", function () {
    if (sources.length >= MAX_SOURCES) return;
    sources.push({ name: "", leads: "0", minutes: "60" });
    drawSources();
    render();
  });

  // "45m", "1.7h", "2d". Short enough to fit in a grid cell.
  function shortDuration(minutes) {
    function tidy(value) {
      return (value < 10 ? Math.round(value * 10) / 10 : Math.round(value)).toString();
    }
    if (minutes < 59.5) return Math.round(minutes) + "m";
    if (minutes < 1440) return tidy(minutes / 60) + "h";
    return tidy(minutes / 1440) + "d";
  }

  // "12 am", "9 am", "12 pm". Hour 24 is the midnight that ends the day.
  function hourName(hour) {
    return (hour % 12 === 0 ? 12 : hour % 12) + (hour % 24 < 12 ? " am" : " pm");
  }

  // The day by hour grid. Every cell carries its figure as text, so the
  // shading is never the only way to read it. `never` marks the leads that
  // were never answered, which count as a miss in the share within target.
  var lastGrid = null;
  var HEAT_KEY = "Each cell is the hour a lead arrived. m is minutes, h is hours, d is days. An empty cell had no leads. Stronger shading means slower:";
  function renderHeat(values, column, dayFirst, never) {
    lastGrid = null;
    byId("real-heat-save").disabled = true;
    byId("real-heat-save-status").textContent = "";
    var options = { offsetMinutes: realZone, targetMinutes: numberFrom("targetMinutes") };
    // With two timestamps, both columns settle the date order together.
    if (typeof dayFirst === "boolean") options.dayFirst = dayFirst;
    var note = byId("real-heat-note");
    byId("real-heat").hidden = true;
    note.hidden = true;
    byId("real-show").disabled = column < 0;
    if (!realFile || !(column >= 0)) return;
    var grid = window.SpeedToLead.arrivalGrid(
      realFile.rows.map(function (row, index) {
        return { when: String(row[column] === undefined ? "" : row[column]), minutes: values[index], never: !!(never && never[index]) };
      }),
      options,
    );
    note.hidden = false;
    if (!grid.ok) {
      note.textContent = grid.message;
      return;
    }
    // With a target, the cells also hold the leads that were never answered,
    // so the count under the grid has to include them to match the cells.
    var neverOnGrid = grid.target !== null ? grid.neverPlaced : 0;
    var shareView = byId("real-show").value === "share" && grid.target !== null;
    note.textContent =
      (shareView
        ? leadWord(grid.placed) + " placed on the grid" +
          (neverOnGrid > 0 ? ", " + count.format(neverOnGrid) + " of them never answered." : ".")
        : leadWord(grid.used) + " placed on the grid." +
          (neverOnGrid > 0
            ? " " + count.format(neverOnGrid) + " more " + (neverOnGrid === 1 ? "was" : "were") +
              " never answered and " + (neverOnGrid === 1 ? "counts as a miss" : "count as misses") + " in the share within target."
            : "")) +
      (grid.badDates > 0
        ? " " + count.format(grid.badDates) + (grid.badDates === 1 ? " lead was" : " leads were") +
          " left off because the arrival date could not be read."
        : "") +
      (grid.dayFirst ? " Dates were read as day first." : "") +
      zoneNote();
    var slowest = grid.slowest;
    var slowestLine = slowest
      ? "Slowest block with at least " + grid.minLeads + " leads: " + slowest.dayName + ", " + hourName(slowest.startHour) + " to " +
        hourName(slowest.endHour) + ". Median " + duration(slowest.median) + " across " + count.format(slowest.count) + " leads."
      : "No day and four hour block has " + grid.minLeads + " or more leads, so no slowest block is named.";

    var showCount = byId("real-show").value === "count";
    // Both figures in one cell: the median, with the number of leads under it.
    var showBoth = byId("real-show").value === "both";
    // The share within target needs a target. Without one the grid shows medians and says why.
    var askedShare = byId("real-show").value === "share";
    var showShare = askedShare && grid.target !== null;
    var worst = grid.worst;
    byId("real-heat-slowest").textContent = !showShare
      ? slowestLine
      : worst
        ? "Block that missed the " + duration(grid.target) + " target most, with at least " + grid.minLeads + " leads: " + worst.dayName + ", " +
          hourName(worst.startHour) + " to " + hourName(worst.endHour) + ". " + count.format(worst.within) + " of " + leadWord(worst.leads) +
          " answered within the target, which is " + window.SpeedToLead.sharePercent(worst.within, worst.leads, 1) + "%."
        : "No day and four hour block has " + grid.minLeads + " or more leads, so no block is named.";
    byId("real-heat-title").textContent = showCount
      ? "Leads by day and hour"
      : showBoth
        ? "Median response time and leads by day and hour"
      : showShare
        ? "Share answered within target by day and hour"
        : "Median response time by day and hour";
    byId("real-heat-key").textContent = showShare
      ? "Each cell is the hour a lead arrived, and the share of its leads answered within the " + duration(grid.target) +
        " target. A lead that was never answered counts as a miss. An empty cell had no leads. Stronger shading means a lower share:"
      : (askedShare ? "Set a target response time from 1 minute to one year to see the share within target. Medians are shown for now. " : "") +
        (showBoth ? "In each cell the top figure is the median response time and the figure under it is the number of leads. " : "") +
        HEAT_KEY;
    var head = byId("real-heat-head");
    head.textContent = "";
    var top = make("tr");
    var corner = make("th", "", "Hour");
    corner.scope = "col";
    top.appendChild(corner);
    grid.days.forEach(function (day) {
      var cell = make("th");
      cell.scope = "col";
      cell.appendChild(make("abbr", "", day.slice(0, 3)));
      cell.firstChild.title = day;
      top.appendChild(cell);
    });
    head.appendChild(top);

    var body = byId("real-heat-rows");
    body.textContent = "";
    for (var hour = 0; hour < 24; hour++) {
      var row = make("tr");
      var label = make("th", "", hourName(hour));
      label.scope = "row";
      row.appendChild(label);
      for (var day = 0; day < 7; day++) {
        var data = grid.cells[day][hour];
        // With a target, a cell can hold leads that were never answered and so have no median.
        var unanswered = data.never || 0;
        var all = data.count + unanswered;
        var cell = make("td", showShare ? (all > 0 ? "heat-" + data.shareBand : "heat-none") : data.count > 0 ? "heat-" + data.band : "heat-none");
        var full =
          grid.days[day] + ", " + hourName(hour) + " to " + hourName(hour + 1) + ": " +
          (data.count > 0
            ? "median " + duration(data.median) + ", " + count.format(data.count) + (data.count === 1 ? " lead" : " leads")
            : unanswered > 0
              ? "no answered leads"
              : "no leads") +
          (unanswered > 0 ? ", " + count.format(unanswered) + " never answered" : "") +
          (grid.target !== null && all > 0
            ? ", " + count.format(data.within) + " of " + count.format(all) + " within the " + duration(grid.target) + " target"
            : "");
        var seen = make(
          "span",
          "",
          showShare
            ? all === 0
              ? ""
              : window.SpeedToLead.sharePercent(data.within, all) + "%"
            : data.count === 0
              ? ""
              : showCount
                ? count.format(data.count)
                : shortDuration(data.median),
        );
        if (showBoth && data.count > 0) {
          seen.className = "heat-pair";
          seen.textContent = "";
          seen.appendChild(make("span", "", shortDuration(data.median)));
          seen.appendChild(make("span", "", count.format(data.count)));
        }
        seen.setAttribute("aria-hidden", "true");
        cell.appendChild(seen);
        cell.appendChild(make("span", "sr-only", full));
        cell.title = full;
        row.appendChild(cell);
      }
      body.appendChild(row);
    }
    // The same grid for the Markdown summary: one row for each hour that had
    // a lead, and in each cell the median with the number of leads in brackets.
    var summaryRows = [];
    for (var at = 0; at < 24; at++) {
      var line = [hourName(at)];
      var any = false;
      for (var on = 0; on < 7; on++) {
        var one = grid.cells[on][at];
        var missing = one.never || 0;
        if (one.count + missing > 0) any = true;
        line.push(
          one.count + missing === 0
            ? ""
            : (one.count > 0 ? shortDuration(one.median) + " " : "") + "(" + count.format(one.count) +
              (missing > 0 ? ", " + count.format(missing) + " never" : "") + ")",
        );
      }
      if (any) summaryRows.push(line);
    }
    realView.grid = {
      headers: ["Hour"].concat(
        grid.days.map(function (day) {
          return day.slice(0, 3);
        }),
      ),
      rows: summaryRows,
      slowest: slowestLine,
      never: neverOnGrid > 0,
    };

    var legend = byId("real-heat-legend");
    legend.textContent = "";
    (showShare ? grid.shareBands : grid.bands).forEach(function (band, index) {
      var item = make("li");
      var swatch = make("span", "heat-swatch heat-" + index);
      swatch.setAttribute("aria-hidden", "true");
      item.appendChild(swatch);
      item.appendChild(make("span", "", band));
      legend.appendChild(item);
    });
    lastGrid = grid;
    byId("real-heat-save").disabled = false;
    byId("real-heat").hidden = false;
  }

  // The coverage gap finder: the blocks of the week where leads waited
  // longest or were never answered, ranked by a rule the page states. Every
  // row shows its lead count. Blocks under the minimum the user set are not
  // ranked. The table is built from numbers and day names the page worked
  // out, never from the file's text.
  var lastGaps = null;
  function blockName(block) {
    return block.dayName + ", " + hourName(block.startHour) + " to " + hourName(block.endHour);
  }
  function renderGaps(values, column, dayFirst, never, business) {
    var box = byId("real-gaps");
    var body = byId("real-gaps-rows");
    var top = byId("real-gaps-top");
    var rule = byId("real-gaps-rule");
    var note = byId("real-gaps-note");
    lastGaps = null;
    box.hidden = true;
    body.textContent = "";
    byId("real-gaps-save").disabled = true;
    byId("real-gaps-save-status").textContent = "";
    if (!realFile || !(column >= 0)) return;
    box.hidden = false;
    byId("real-gaps-wrap").hidden = true;
    rule.textContent = "";
    note.textContent = "";
    // Both settings are checked here. The block length is one of a fixed list.
    var typed = String(byId("real-gap-min").value).trim();
    var minLeads = /^\d{1,6}$/.test(typed) ? Number(typed) : NaN;
    var hours = Number(byId("real-gap-block").value);
    byId("real-gap-min").setAttribute("aria-invalid", isFinite(minLeads) && minLeads >= 1 ? "false" : "true");
    var options = { offsetMinutes: realZone, targetMinutes: numberFrom("targetMinutes"), minLeads: minLeads, blockHours: hours, limit: 168 };
    if (typeof dayFirst === "boolean") options.dayFirst = dayFirst;
    var gaps = window.SpeedToLead.coverageGaps(
      realFile.rows.map(function (row, index) {
        return { when: cellText(row, column), minutes: values[index], never: !!(never && never[index]) };
      }),
      options,
    );
    if (!gaps.ok) {
      top.textContent = gaps.message;
      return;
    }
    var hasTarget = gaps.target !== null;
    var length = gaps.blockHours === 1 ? "1 hour" : gaps.blockHours + " hours";
    function cellsOf(block) {
      return [
        block.rank === null ? "Not ranked" : count.format(block.rank),
        blockName(block),
        count.format(block.leads),
        count.format(block.never),
        percent(block.neverShare * 100),
        block.median === null ? "None answered" : duration(block.median),
        hasTarget ? count.format(block.missed) + " of " + count.format(block.leads) + ", " + percent(block.missedShare * 100) : "No target",
      ];
    }
    var shown = gaps.ranked.slice(0, window.SpeedToLead.MAX_GAPS_SHOWN).map(cellsOf);
    shown.forEach(function (cells) {
      addRow(body, cells);
    });
    byId("real-gaps-wrap").hidden = shown.length === 0;
    var first = gaps.ranked[0];
    top.textContent = first
      ? "Biggest gap among blocks with at least " + leadWord(gaps.minLeads) + ": " + blockName(first) + ". " +
        leadWord(first.leads) + " arrived, " + count.format(first.never) + (first.never === 1 ? " was" : " were") + " never answered, " +
        (first.median === null ? "and none was answered" : "the median wait was " + duration(first.median)) +
        (hasTarget ? ", and " + count.format(first.missed) + " missed the " + duration(gaps.target) + " target." : ".")
      : "No block of " + length + " has " + leadWord(gaps.minLeads) + " or more, so nothing is ranked. Lower the fewest leads a block needs, or pick longer blocks.";
    // Three parts, kept apart so the Markdown summary can carry each whole.
    var ruleBlocks =
      "Ranking rule: a block is a day of the week and " + length + ", and a lead counts in the block it arrived in. Only blocks with at least " +
      leadWord(gaps.minLeads) + " are ranked.";
    var ruleOrder =
      (hasTarget
        ? "The block with the highest share of leads that missed the " + duration(gaps.target) +
          " target comes first, counting leads answered late and leads never answered. A tie goes to the higher share never answered, then the "
        : "There is no target in the form, so the block with the highest share of leads never answered comes first. A tie goes to the ") +
      "longer median wait, then the block with more leads, then the earlier day and hour.";
    var ruleTarget = "The target is the one you set in the form. This tool has no view of its own on what a good response time is.";
    rule.textContent = ruleBlocks + " " + ruleOrder + " " + ruleTarget;
    var thinBlocks = gaps.thin.length;
    note.textContent =
      leadWord(gaps.placed) + " placed in " + count.format(gaps.total + thinBlocks) + (gaps.total + thinBlocks === 1 ? " block" : " blocks") + ", " +
      count.format(gaps.neverPlaced) + " of them never answered. " +
      count.format(gaps.total) + (gaps.total === 1 ? " block is" : " blocks are") + " ranked" +
      (gaps.total > shown.length ? ", and the first " + count.format(shown.length) + " are shown. The download has every block." : ".") +
      (thinBlocks > 0
        ? " " + count.format(thinBlocks) + (thinBlocks === 1 ? " block has" : " blocks have") + " fewer than " + leadWord(gaps.minLeads) +
          " and " + (thinBlocks === 1 ? "is" : "are") + " not ranked: " + leadWord(gaps.thinLeads) + " in all, " +
          count.format(gaps.thinNever) + " never answered. The download lists each one with its count."
        : "") +
      " Median wait is the median response time of the leads that were answered." +
      (business ? " Waits are in business hours time, so a lead that arrives at night starts its clock when the hours next open. Count every hour to see the wait by the clock." : "") +
      (gaps.badDates > 0 ? " " + leadWord(gaps.badDates, true) + " left off because the arrival date could not be read." : "") +
      (gaps.skipped > 0
        ? " " + leadWord(gaps.skipped, true) + " left out because " + (gaps.skipped === 1 ? "its" : "their") + " response time could not be worked out."
        : "") +
      (gaps.dayFirst ? " Dates were read as day first." : "") +
      zoneNote();
    realView.gaps = {
      top: top.textContent,
      rules: [ruleBlocks, ruleOrder, ruleTarget],
      rows: shown.slice(0, 5),
      total: gaps.total,
      thin:
        thinBlocks > 0
          ? count.format(thinBlocks) + (thinBlocks === 1 ? " block" : " blocks") + " with fewer than " + leadWord(gaps.minLeads) + " not ranked: " +
            leadWord(gaps.thinLeads) + " in all, " + count.format(gaps.thinNever) + " never answered."
          : "",
      business: !!business,
    };
    lastGaps = gaps;
    byId("real-gaps-save").disabled = false;
  }

  // The hour pickers for business hours. Fixed lists, built once: one pair
  // for hours shared by every work day, and one pair for each day of the week.
  ["", "-0", "-1", "-2", "-3", "-4", "-5", "-6"].forEach(function (day) {
    for (var hour = 0; hour <= 24; hour++) {
      if (hour < 24) {
        var open = make("option", "", hourName(hour));
        open.value = String(hour);
        byId("real-open" + day).appendChild(open);
      }
      if (hour > 0) {
        var close = make("option", "", hour === 24 ? "12 am, the end of the day" : hourName(hour));
        close.value = String(hour);
        byId("real-close" + day).appendChild(close);
      }
    }
    byId("real-open" + day).value = "9";
    byId("real-close" + day).value = "17";
  });

  // The time zone picker. A fixed list of offsets, built once.
  window.SpeedToLead.timeZones().forEach(function (zone) {
    var option = make("option", "", zone.label);
    option.value = String(zone.minutes);
    byId("real-zone").appendChild(option);
  });

  // The time zone setting: a fixed offset in minutes, or null for "as written".
  var realZone = null;
  function zoneNote() {
    return realZone === null
      ? ""
      : " Times were moved to " + window.SpeedToLead.offsetLabel(realZone) + ", a fixed offset that does not follow daylight saving changes.";
  }

  function cellText(row, column) {
    return String(row[column] === undefined ? "" : row[column]);
  }

  function leadWord(number, verb) {
    return count.format(number) + (number === 1 ? " lead" : " leads") + (verb ? (number === 1 ? " was" : " were") : "");
  }

  // One column that already holds each lead's response time.
  function readColumn() {
    var column = Number(byId("real-column").value);
    var unit = Number(byId("real-unit").value);
    var never = [];
    return {
      whenColumn: Number(byId("real-when").value),
      minutes: realFile.rows.map(function (row) {
        var text = cellText(row, column).trim().replace(/,/g, "");
        never.push(text === "");
        return text === "" ? NaN : Number(text) * unit;
      }),
      never: never,
    };
  }

  // "Monday to Friday", "every day", or the days by name.
  var DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  function dayList(days) {
    var names = DAY_NAMES.filter(function (name, index) {
      return days[index];
    });
    if (names.length === 7) return "every day";
    if (names.length === 5 && !days[5] && !days[6]) return "Monday to Friday";
    if (names.length === 0) return "no days yet";
    if (names.length === 1) return names[0] + " only";
    return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  // "Monday to Thursday", "Friday", "Monday, Wednesday and Friday".
  function dayRun(places) {
    var names = places.map(function (place) {
      return DAY_NAMES[place];
    });
    if (names.length >= 3 && places[places.length - 1] - places[0] === places.length - 1) return names[0] + " to " + names[names.length - 1];
    if (names.length === 1) return names[0];
    return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  // The hours of each work day in words, with days that share hours named
  // together: "9 am to 5 pm on Monday to Thursday; 9 am to 1 pm on Friday".
  // When every work day has the same hours the words are the same as for
  // shared hours.
  function dailyHours(days, daily) {
    var found = [];
    days.forEach(function (on, place) {
      if (!on) return;
      var words = hourName(daily[place].start) + " to " + hourName(daily[place].end);
      for (var i = 0; i < found.length; i++)
        if (found[i].words === words) {
          found[i].places.push(place);
          return;
        }
      found.push({ words: words, places: [place] });
    });
    if (found.length === 0) return dayList(days);
    if (found.length === 1) return found[0].words + ", " + dayList(days);
    return found
      .map(function (group) {
        return group.words + " on " + dayRun(group.places);
      })
      .join("; ");
  }

  // A touch column picked in a list: the place of a header in the file,
  // written in digits. Anything else is "Not used", which is -1.
  function touchColumn(id) {
    var text = String(byId(id).value);
    var column = /^\d{1,6}$/.test(text) ? Number(text) : -1;
    return realFile && column < realFile.headers.length ? column : -1;
  }

  // Two timestamps: the page works out each response time itself.
  var eachSeeded = false;
  function readStamps() {
    var created = Number(byId("real-created").value);
    var responded = Number(byId("real-responded").value);
    var business = byId("real-hours").value === "business";
    var choice = byId("real-days").value;
    var custom = choice === "custom";
    var days = DAY_NAMES.map(function (name, index) {
      return custom ? byId("real-day-" + index).checked === true : choice === "all" || index < 5;
    });
    var open = Number(byId("real-open").value);
    var close = Number(byId("real-close").value);
    byId("real-hours-fields").hidden = !business;
    byId("real-day-fields").hidden = !business || !custom;
    // Each work day can have its own hours. Only the exact choice "each"
    // turns that on, and the seven pairs start at the shared hours the first
    // time it is picked.
    var each = business && byId("real-hours-each").value === "each";
    if (each && !eachSeeded) {
      eachSeeded = true;
      DAY_NAMES.forEach(function (name, index) {
        byId("real-open-" + index).value = String(byId("real-open").value);
        byId("real-close-" + index).value = String(byId("real-close").value);
      });
    }
    // Only one or two digits are read as an hour. Anything else is not a number.
    function hourFrom(id) {
      var text = String(byId(id).value);
      return /^\d{1,2}$/.test(text) ? Number(text) : NaN;
    }
    var daily = DAY_NAMES.map(function (name, index) {
      return { start: hourFrom("real-open-" + index), end: hourFrom("real-close-" + index) };
    });
    byId("real-hours-same").hidden = each;
    byId("real-hours-each-fields").hidden = !each;
    DAY_NAMES.forEach(function (name, index) {
      byId("real-each-" + index).hidden = !days[index];
    });
    // Holidays are typed dates. Only dates that can be read are used, and the
    // note under the field names any entry that could not be.
    var holidays = window.SpeedToLead.parseHolidays(String(byId("real-holidays").value));
    var holidayNote = "";
    if (!holidays.ok) holidayNote = holidays.message;
    else if (holidays.days.length > 0 || holidays.bad.length > 0) {
      var offDays = holidays.days.filter(function (day) {
        return !days[(day + 3) % 7];
      }).length;
      holidayNote =
        (holidays.days.length > 0
          ? count.format(holidays.days.length) + (holidays.days.length === 1 ? " holiday" : " holidays") + " read: " +
            holidays.dates.slice(0, 12).join(", ") + (holidays.dates.length > 12 ? ", and " + count.format(holidays.dates.length - 12) + " more" : "") + "."
          : "No holiday could be read.") +
        (offDays > 0
          ? " " + count.format(offDays) + (offDays === 1 ? " falls" : " fall") + " on a day off, so " + (offDays === 1 ? "it changes" : "they change") + " nothing."
          : "") +
        (holidays.repeats > 0 ? " " + count.format(holidays.repeats) + (holidays.repeats === 1 ? " repeat was" : " repeats were") + " dropped." : "") +
        (holidays.bad.length > 0 ? " Not read and not used: " + holidays.bad.join(", ") + ". Write each date like 2026-12-25." : "");
    }
    byId("real-holidays-note").textContent = holidayNote;
    byId("real-holidays").setAttribute("aria-invalid", !holidays.ok || holidays.bad.length > 0 ? "true" : "false");
    var skipped = holidays.ok
      ? holidays.days.filter(function (day) {
          return days[(day + 3) % 7];
        }).length
      : 0;
    var counted =
      (each ? dailyHours(days, daily) : hourName(open) + " to " + hourName(close) + ", " + dayList(days)) +
      (skipped > 0 ? ", skipping " + count.format(skipped) + (skipped === 1 ? " holiday" : " holidays") : "");
    byId("real-hours-help").textContent = business
      ? "Only time from " + counted +
        ", counts. A lead that arrives at night starts its clock when those hours next open, so a reply 10 minutes after " +
        "opening counts as 10 minutes, however long the night was. A lead that is created and answered outside those hours " +
        "counts as 1 minute, the shortest time this tool uses."
      : "Every minute between the two timestamps counts, nights and weekends included. A lead that arrives at 11 pm and is " +
        "answered at 9 am the next day has a response time of 10 hours.";
    if (created === responded) return { message: "Pick two different columns for the creation and the first response." };
    var hours = { start: open, end: close, days: days, holidays: holidays.days };
    if (each) hours.daily = daily;
    // The picked touch columns are read along, only to settle whether the
    // file writes dates day first, so every date column of one file is read
    // the same way. A third touch is only used after a second.
    var second = touchColumn("real-second");
    var third = second >= 0 ? touchColumn("real-third") : -1;
    var times = window.SpeedToLead.responseTimes(
      realFile.rows.map(function (row) {
        var record = { created: cellText(row, created), responded: cellText(row, responded) };
        if (second >= 0) record.second = cellText(row, second);
        if (third >= 0) record.third = cellText(row, third);
        return record;
      }),
      business ? { hours: hours, offsetMinutes: realZone } : { offsetMinutes: realZone },
    );
    if (!times.ok) return { message: times.message };
    times.whenColumn = created;
    times.respondedColumn = responded;
    times.business = business;
    times.counted = counted;
    times.holidayDates = business
      ? holidays.dates.filter(function (date, index) {
          return days[(holidays.days[index] + 3) % 7];
        })
      : [];
    return times;
  }

  // What the two timestamp mode left out, said plainly. Nothing is guessed.
  function stampNote(times) {
    return (
      (times.neverAnswered > 0
        ? " " + leadWord(times.neverAnswered, true) + " never answered: the first response is blank. They have their own row in the table above and are not in the figures below."
        : "") +
      (times.badDates > 0 ? " " + leadWord(times.badDates, true) + " left out because a date could not be read." : "") +
      (times.backwards > 0
        ? " " + leadWord(times.backwards, true) + " left out because the first response is before the creation."
        : "") +
      (times.dayFirst ? " Dates were read as day first." : "") +
      (times.business ? " Only business hours are counted." : "") +
      (times.business && times.holidayDates.length > 0
        ? " " + count.format(times.holidayDates.length) + (times.holidayDates.length === 1 ? " holiday is" : " holidays are") + " skipped."
        : "") +
      zoneNote()
    );
  }

  // The breakdown by rep or source. A value from the file is only ever placed
  // in a cell as plain text.
  // There are two of these tables, one for each "group by" list. The first
  // is meant for the rep and the second for the lead source, but either
  // takes any column. `slot` is 0 or 1.
  var GROUP_SLOTS = [
    { pick: "real-group", id: "real-groups" },
    { pick: "real-source", id: "real-sources" },
  ];
  var lastGroups = [null, null];
  function groupRecords(read, column) {
    return realFile.rows.map(function (row, index) {
      return { group: cellText(row, column), minutes: read.minutes[index], never: read.never[index] };
    });
  }

  function renderGroups(read, stamps) {
    renderGroupTable(0, read, stamps);
    renderGroupTable(1, read, stamps);
    renderCross(read, stamps);
  }

  // The two group by columns crossed: each rep within each source. Shown
  // when both lists hold a column and the two differ. A value from the file
  // is only ever placed in a cell as plain text.
  var lastCross = null;
  function crossRecords(read, first, second) {
    return realFile.rows.map(function (row, index) {
      return { group: cellText(row, first), second: cellText(row, second), minutes: read.minutes[index], never: read.never[index] };
    });
  }

  function renderCross(read, stamps) {
    var box = byId("real-cross");
    var body = byId("real-cross-rows");
    var head = byId("real-cross-head");
    var top = byId("real-cross-top");
    var note = byId("real-cross-note");
    lastCross = null;
    box.hidden = true;
    body.textContent = "";
    head.textContent = "";
    byId("real-cross-save").disabled = true;
    byId("real-cross-save-status").textContent = "";
    if (!realFile || !read) return;
    var first = Number(byId(GROUP_SLOTS[0].pick).value);
    var second = Number(byId(GROUP_SLOTS[1].pick).value);
    function usable(column) {
      return column >= 0 && column < realFile.headers.length && Math.floor(column) === column;
    }
    if (!usable(first) || !usable(second) || first === second) return;
    box.hidden = false;
    byId("real-cross-wrap").hidden = true;
    note.textContent = "";
    // The setting is checked here: one to six digits, used as a whole number.
    var typed = String(byId("real-cross-min").value).trim();
    var minLeads = /^\d{1,6}$/.test(typed) ? Number(typed) : NaN;
    byId("real-cross-min").setAttribute("aria-invalid", minLeads >= 1 && minLeads <= 200000 ? "false" : "true");
    function short(header) {
      return header.length > 60 ? header.slice(0, 60) + "..." : header;
    }
    var names = [short(realFile.headers[first]), short(realFile.headers[second])];
    byId("real-cross-title").textContent = "Response time by " + names[0] + " within " + names[1];
    var target = numberFrom("targetMinutes");
    var cross = window.SpeedToLead.groupCross(crossRecords(read, first, second), { targetMinutes: target, minLeads: minLeads });
    if (!cross.ok) {
      top.textContent = cross.message;
      return;
    }
    var titles = ["Pair rank", names[0], names[1], "Leads", "Median", "Within target", "Never answered"];
    var line = make("tr");
    titles.forEach(function (title) {
      var cell = make("th", "", title);
      cell.scope = "col";
      line.appendChild(cell);
    });
    head.appendChild(line);
    var shown = cross.ranked.map(function (pair) {
      return [
        count.format(pair.rank),
        pair.first,
        pair.second,
        count.format(pair.leads),
        pair.median === null ? "None answered" : duration(pair.median),
        pair.withinTarget === null ? "No target" : percent(pair.withinTarget * 100),
        count.format(pair.never),
      ];
    });
    shown.forEach(function (cells) {
      addRow(body, cells);
    });
    byId("real-cross-wrap").hidden = shown.length === 0;
    var slowest = cross.ranked[0];
    top.textContent = slowest
      ? "Slowest pair with at least " + leadWord(cross.minLeads) + ": " + slowest.first + " within " + slowest.second + ". " +
        leadWord(slowest.leads) + ", " +
        (slowest.median === null ? "none answered" : "a median of " + duration(slowest.median)) + ", and " +
        count.format(slowest.never) + " never answered."
      : "No pair has " + leadWord(cross.minLeads) + " or more, so nothing is ranked. Lower the fewest leads a pair needs.";
    var thin =
      cross.thinTotal > 0
        ? count.format(cross.thinTotal) + (cross.thinTotal === 1 ? " pair has" : " pairs have") + " fewer than " + leadWord(cross.minLeads) +
          " and " + (cross.thinTotal === 1 ? "is" : "are") + " not ranked: " + leadWord(cross.thinLeads) + " in all, " +
          count.format(cross.thinNever) + " never answered."
        : "";
    note.textContent =
      count.format(cross.pairs) + (cross.pairs === 1 ? " pair" : " pairs") + " of values hold " + leadWord(cross.leads) + ". " +
      count.format(cross.total) + (cross.total === 1 ? " pair is" : " pairs are") + " ranked, slowest median first" +
      (cross.total > shown.length ? ", and the first " + count.format(shown.length) + " are shown. The download has every pair." : ".") +
      (thin ? " " + thin + " The download lists each one with its count." : "") +
      " Values that differ only in capital letters or outer spaces are counted together." +
      (isFinite(target)
        ? " Within target is the share of all of a pair's leads answered within " + duration(target) +
          ", so a lead that was never answered counts as missed."
        : "") +
      (stamps && read.business ? " Medians are in business hours time." : "") +
      (stamps ? "" : " With one column of response times, a blank response time counts as never answered.") +
      (cross.skipped > 0
        ? " " + leadWord(cross.skipped, true) + " left out because " + (cross.skipped === 1 ? "its" : "their") +
          " response time could not be worked out."
        : "");
    realView.cross = { titles: titles, rows: shown.slice(0, 5), total: cross.total, top: top.textContent, thin: thin, business: !!(stamps && read.business) };
    lastCross = { read: read, first: first, second: second, target: target, minLeads: cross.minLeads };
    byId("real-cross-save").disabled = false;
  }

  // Follow-up cadence: how many leads got a second and a third touch after
  // the first response, and the gaps between touches. Needs two timestamps
  // and at least the second touch column. Built from numbers the page worked
  // out, never from the file's text.
  var lastTouches = null;
  function touchRecords(last) {
    return realFile.rows.map(function (row) {
      return {
        created: cellText(row, last.created),
        responded: cellText(row, last.responded),
        second: cellText(row, last.second),
        third: last.third >= 0 ? cellText(row, last.third) : "",
        group: last.group >= 0 ? cellText(row, last.group) : "",
      };
    });
  }

  function renderTouches(read, stamps) {
    var box = byId("real-touches");
    var body = byId("real-touches-rows");
    var top = byId("real-touches-top");
    var note = byId("real-touches-note");
    lastTouches = null;
    box.hidden = true;
    body.textContent = "";
    byId("real-touches-save").disabled = true;
    byId("real-touches-save-status").textContent = "";
    if (!realFile || !read || !stamps) return;
    var second = touchColumn("real-second");
    var third = touchColumn("real-third");
    if (second < 0 && third < 0) return;
    box.hidden = false;
    byId("real-touches-wrap").hidden = true;
    note.textContent = "";
    if (second < 0) {
      top.textContent = "Pick the second touch column to count follow-up. A third touch is only counted after a second.";
      return;
    }
    var picked = [read.whenColumn, read.respondedColumn, second].concat(third >= 0 ? [third] : []);
    var repeated = picked.some(function (column, index) {
      return picked.indexOf(column) !== index;
    });
    if (repeated) {
      top.textContent = "Pick a different column for the creation, the first response and each touch.";
      return;
    }
    var group = Number(byId("real-group").value);
    if (!(group >= 0) || !(group < realFile.headers.length) || Math.floor(group) !== group) group = -1;
    var last = { created: read.whenColumn, responded: read.respondedColumn, second: second, third: third, group: group, dayFirst: read.dayFirst };
    var cadence = window.SpeedToLead.followUpCadence(touchRecords(last), { third: third >= 0, dayFirst: read.dayFirst, offsetMinutes: realZone });
    var left =
      (cadence.badDates > 0 ? " " + leadWord(cadence.badDates, true) + " left out because a touch date could not be read." : "") +
      (cadence.backwards > 0 ? " " + leadWord(cadence.backwards, true) + " left out because a touch is dated before the one it follows." : "") +
      (cadence.gapped > 0 ? " " + leadWord(cadence.gapped, true) + " left out because a third touch is filled in with no second." : "") +
      (cadence.orphans > 0
        ? " " + leadWord(cadence.orphans) + " with a blank first response " + (cadence.orphans === 1 ? "has" : "have") +
          " a later touch filled in. Never answered leads are not counted here."
        : "");
    if (!cadence.ok) {
      top.textContent = cadence.message;
      note.textContent = left.trim();
      return;
    }
    function gapOf(median) {
      return median === null ? "No gap to measure" : duration(median);
    }
    var shown = [
      ["First response", count.format(cadence.counted), "100%", "Not a gap"],
      ["Second touch", count.format(cadence.second), percent(cadence.secondShare * 100), gapOf(cadence.medianSecond)],
    ];
    if (cadence.thirdUsed) shown.push(["Third touch", count.format(cadence.third), percent(cadence.thirdShare * 100), gapOf(cadence.medianThird)]);
    shown.forEach(function (cells) {
      addRow(body, cells);
    });
    byId("real-touches-wrap").hidden = false;
    top.textContent =
      count.format(cadence.oneOnly) + " of " + count.format(cadence.counted) + " answered leads got one touch and nothing more, which is " +
      percent(cadence.oneOnlyShare * 100) + ". " + count.format(cadence.second) + " got a second touch" +
      (cadence.thirdUsed ? " and " + count.format(cadence.third) + " a third" : "") + "." +
      (cadence.medianGap === null ? "" : " The median gap between touches was " + duration(cadence.medianGap) + ".");
    note.textContent =
      "Counts the " + leadWord(cadence.counted) + " with a response time and readable touch dates. A blank touch means there was none. " +
      "A gap is the time on the clock from one touch to the next, nights and days off included, whatever is picked in \"Time that counts\". " +
      "The median gap between touches is of " + count.format(cadence.gaps) + (cadence.gaps === 1 ? " gap" : " gaps") + ", both kinds together." +
      left +
      " This table says what happened. The tool has no view of its own on how many touches is right." +
      (cadence.dayFirst ? " Dates were read as day first." : "") +
      zoneNote();
    realView.touches = { top: top.textContent, rows: shown };
    lastTouches = last;
    byId("real-touches-save").disabled = false;
  }

  function renderGroupTable(slot, read, stamps) {
    var names = GROUP_SLOTS[slot];
    var column = Number(byId(names.pick).value);
    var box = byId(names.id);
    box.hidden = true;
    lastGroups[slot] = null;
    byId(names.id + "-save").disabled = true;
    byId(names.id + "-save-status").textContent = "";
    if (!realFile || !read || !(column >= 0) || !(column < realFile.headers.length) || Math.floor(column) !== column) return;
    // The same column in both lists is shown once, in the first table.
    if (slot === 1 && column === Number(byId(GROUP_SLOTS[0].pick).value)) return;
    var target = numberFrom("targetMinutes");
    var split = window.SpeedToLead.groupBreakdown(groupRecords(read, column), { targetMinutes: target });
    var note = byId(names.id + "-note");
    var body = byId(names.id + "-rows");
    body.textContent = "";
    box.hidden = false;
    var header = realFile.headers[column];
    byId(names.id + "-title").textContent = "Response time by " + (header.length > 60 ? header.slice(0, 60) + "..." : header);
    byId(names.id + "-table").hidden = !split.ok;
    if (!split.ok) {
      note.textContent = split.message;
      return;
    }
    lastGroups[slot] = { read: read, column: column, target: target };
    byId(names.id + "-save").disabled = false;
    var shown = split.groups.map(function (group) {
      return [
        group.label,
        count.format(group.leads),
        group.median === null ? "None answered" : duration(group.median),
        group.withinTarget === null ? "No target" : percent(group.withinTarget * 100),
        count.format(group.never),
      ];
    });
    shown.forEach(function (cells) {
      addRow(body, cells);
    });
    if (!realView.groups) realView.groups = [];
    realView.groups.push({ header: header, rows: shown, total: split.total });
    note.textContent =
      count.format(split.total) + (split.total === 1 ? " value" : " values") + " in this column, slowest median first." +
      (split.rest.groups > 0
        ? " The " + count.format(split.groups.length) + " slowest are shown. " + count.format(split.rest.groups) +
          (split.rest.groups === 1 ? " more value" : " more values") + " with " + leadWord(split.rest.leads) +
          (split.rest.groups === 1 ? " is" : " are") + " not shown. The download has every value."
        : "") +
      " Values that differ only in capital letters or outer spaces are counted together." +
      (isFinite(target)
        ? " Within target is the share of all of a group's leads answered within " + duration(target) +
          ", so a lead that was never answered counts as missed."
        : "") +
      (stamps ? "" : " With one column of response times, a blank response time counts as never answered.") +
      (split.skipped > 0
        ? " " + leadWord(split.skipped, true) + " left out because " + (split.skipped === 1 ? "its" : "their") +
          " response time could not be worked out."
        : "");
  }

  // With business hours on, the same leads measured both ways, side by side.
  function renderClock(read, stats, target, decay) {
    var box = byId("real-clock");
    var body = byId("real-clock-rows");
    body.textContent = "";
    box.hidden = true;
    if (!read || !read.business || !stats || !read.clock) return;
    var clock = window.SpeedToLead.responseStats(read.clock, target, decay);
    if (!clock.ok) return;
    var shown = [
      ["Median", duration(stats.median), duration(clock.median)],
      ["Average", duration(stats.mean), duration(clock.mean)],
      ["Slowest tenth start at", duration(stats.p90), duration(clock.p90)],
    ];
    if (isFinite(target))
      shown.push(["Answered within " + duration(target), percent(stats.withinTarget * 100), percent(clock.withinTarget * 100)]);
    shown.forEach(function (cells) {
      addRow(body, cells);
    });
    realView.clock = shown;
    byId("real-clock-note").textContent =
      "Both columns cover the same " + leadWord(stats.count) + ", every one with a first response. Business hours counts only " +
      read.counted + ". By the clock counts every minute between the two timestamps, nights and days off included. " +
      "The summary above and the tables below use business hours time.";
    box.hidden = false;
  }

  // Every lead that missed the target, slowest first. The page shows the top
  // 20 and the download has them all. A value from the file is only ever
  // placed in a cell as plain text.
  //
  // "Sort the list by" is a fixed list of choices. The download follows it.
  // The Markdown summary always has the slowest leads.
  var MISSED_ORDER = {
    slowest: "Slowest first. A lead that was never answered has no response time, so those come first, in the order of the file.",
    fastest: "Fastest first, so the leads that only just missed are at the top. A lead that was never answered has no response time, so those come last.",
    row: "In the order of the file, first row first.",
    "row-desc": "In the order of the file, last row first.",
    group: "By the group value, A to Z. Leads with the same value are slowest first.",
    "group-desc": "By the group value, Z to A. Leads with the same value are slowest first.",
  };
  var lastMissed = null;
  function missedRecords(read, column) {
    return realFile.rows.map(function (row, index) {
      return { minutes: read.minutes[index], never: read.never[index], group: column >= 0 ? cellText(row, column) : "" };
    });
  }

  function renderMissed(read, stamps) {
    var box = byId("real-missed");
    var body = byId("real-missed-rows");
    var head = byId("real-missed-head");
    lastMissed = null;
    box.hidden = true;
    body.textContent = "";
    head.textContent = "";
    byId("real-missed-save").disabled = true;
    byId("real-missed-save-status").textContent = "";
    if (!realFile || !read) return;
    var column = Number(byId("real-group").value);
    if (!(column >= 0) || !(column < realFile.headers.length) || Math.floor(column) !== column) column = -1;
    var target = numberFrom("targetMinutes");
    // The two orders by group value need a group by column. Without one they are switched off.
    var picker = byId("real-missed-sort");
    byId("real-missed-sort-group").disabled = column < 0;
    byId("real-missed-sort-group-desc").disabled = column < 0;
    if (!Object.prototype.hasOwnProperty.call(MISSED_ORDER, picker.value) || (column < 0 && /^group/.test(picker.value))) picker.value = "slowest";
    var records = missedRecords(read, column);
    var list = window.SpeedToLead.missedTarget(records, { targetMinutes: target, grouped: column >= 0, sort: picker.value });
    var line = byId("real-missed-count");
    var note = byId("real-missed-note");
    box.hidden = false;
    byId("real-missed-wrap").hidden = !list.ok || list.missed === 0;
    byId("real-missed-sort-field").hidden = !list.ok || list.missed === 0;
    if (!list.ok) {
      line.textContent = list.message;
      note.textContent = "";
      return;
    }
    var business = !!(stamps && read.business);
    line.textContent =
      list.missed === 0
        ? "No lead missed the " + duration(target) + " target, out of " + leadWord(list.counted) + " checked."
        : count.format(list.missed) + " of " + leadWord(list.counted) + " missed the " + duration(target) + " target, which is " +
          percent(list.share * 100) + ": " + count.format(list.late) + " answered late and " + count.format(list.never) + " never answered.";
    realView.missed = { line: line.textContent, never: count.format(list.never), missed: list.missed, business: business, titles: [], rows: [] };
    note.textContent =
      (list.missed === 0
        ? ""
        : MISSED_ORDER[list.sort] +
          (list.rest > 0
            ? " The first " + count.format(list.rows.length) + " are shown. The download has all " + count.format(list.missed) + "."
            : "") +
          " Row is the row in the file, counting the header as row 1, as a spreadsheet shows it. Blank lines in the file are not counted." +
          (business ? " Response times and minutes late are in business hours time." : "") +
          (stamps ? "" : " With one column of response times, a blank response time counts as never answered.")) +
      (list.skipped > 0
        ? " " + leadWord(list.skipped, true) + " left out because " + (list.skipped === 1 ? "its" : "their") +
          " response time could not be worked out."
        : "");
    if (list.missed === 0) return;
    var titles = ["Row"];
    if (list.grouped) {
      var header = realFile.headers[column];
      titles.push(header.length > 60 ? header.slice(0, 60) + "..." : header);
    }
    // The column the list is sorted by says so, for a screen reader.
    var sortedColumn = /^row/.test(list.sort) ? 0 : /^group/.test(list.sort) ? 1 : titles.length;
    var sortedWay = list.sort === "fastest" || list.sort === "row" || list.sort === "group" ? "ascending" : "descending";
    var top = make("tr");
    titles.concat(["Response time", "Late by"]).forEach(function (title, index) {
      var cell = make("th", "", title);
      cell.scope = "col";
      if (index === sortedColumn) cell.setAttribute("aria-sort", sortedWay);
      top.appendChild(cell);
    });
    head.appendChild(top);
    realView.missed.titles = titles.concat(["Response time", "Late by"]);
    function cellsOf(item) {
      var cells = [count.format(item.row)];
      if (list.grouped) cells.push(item.group);
      return cells.concat(item.never ? ["Never answered", "Not known"] : [duration(item.minutes), duration(item.late)]);
    }
    list.rows.forEach(function (item) {
      addRow(body, cellsOf(item));
    });
    // The summary keeps the slowest leads, whatever order the page shows.
    var slowestFirst =
      list.sort === "slowest" ? list : window.SpeedToLead.missedTarget(records, { targetMinutes: target, grouped: column >= 0, limit: 5 });
    realView.missed.rows = slowestFirst.rows.map(cellsOf);
    lastMissed = { read: read, column: column, target: target, business: business, sort: list.sort };
    byId("real-missed-save").disabled = false;
  }

  // Response times week by week, by the week each lead arrived.
  var lastTrend = null;
  function trendRecords(read, column) {
    return realFile.rows.map(function (row, index) {
      return { when: cellText(row, column), minutes: read.minutes[index], never: read.never[index] };
    });
  }

  function renderTrend(read, column, dayFirst) {
    var box = byId("real-trend");
    var body = byId("real-trend-rows");
    lastTrend = null;
    box.hidden = true;
    body.textContent = "";
    byId("real-trend-save").disabled = true;
    byId("real-trend-save-status").textContent = "";
    if (!realFile || !read || !(column >= 0) || !(column < realFile.headers.length)) return;
    var target = numberFrom("targetMinutes");
    var options = { targetMinutes: target, offsetMinutes: realZone };
    if (typeof dayFirst === "boolean") options.dayFirst = dayFirst;
    var trend = window.SpeedToLead.weeklyTrend(trendRecords(read, column), options);
    var line = byId("real-trend-change");
    var note = byId("real-trend-note");
    box.hidden = false;
    byId("real-trend-wrap").hidden = !trend.ok;
    if (!trend.ok) {
      line.textContent = trend.message;
      note.textContent = "";
      return;
    }
    var shown = trend.weeks.map(function (week) {
      return [
        week.start,
        count.format(week.leads),
        week.median === null ? (week.leads === 0 ? "No leads" : "None answered") : duration(week.median),
        week.withinTarget === null ? (week.leads === 0 ? "No leads" : "No target") : percent(week.withinTarget * 100),
        count.format(week.never),
      ];
    });
    shown.forEach(function (cells) {
      addRow(body, cells);
    });
    var answered = trend.weeks.filter(function (week) {
      return week.median !== null;
    });
    var from = answered[0];
    var to = answered[answered.length - 1];
    line.textContent =
      answered.length < 2
        ? "The file has answered leads in fewer than two weeks, so there is no change to read yet."
        : "The median went from " + duration(from.median) + " in the week of " + from.start + " to " + duration(to.median) +
          " in the week of " + to.start + ".";
    note.textContent =
      count.format(trend.total) + (trend.total === 1 ? " week" : " weeks") + ", oldest first. A week runs Monday to Sunday and a lead " +
      "counts in the week it arrived. The first and the last week may not be full weeks." +
      (trend.total > trend.weeks.length
        ? " The latest " + count.format(trend.weeks.length) + " weeks are shown. The download has every week."
        : "") +
      (isFinite(target)
        ? " Within target is the share of all of a week's leads answered within " + duration(target) +
          ", so a lead that was never answered counts as missed."
        : "") +
      (read.business ? " Medians are in business hours time." : "") +
      (trend.badDates > 0 ? " " + leadWord(trend.badDates, true) + " left off because the arrival date could not be read." : "") +
      (trend.dayFirst ? " Dates were read as day first." : "") +
      zoneNote();
    realView.trend = { rows: shown, total: trend.total, line: line.textContent, business: !!read.business };
    lastTrend = { read: read, column: column, options: options };
    byId("real-trend-save").disabled = false;
  }

  // Leads in each response time bucket, as a table and as bars. `never` is
  // the number of leads never answered, or null when that is not known.
  var lastBuckets = null;
  function renderBuckets(values, never) {
    lastBuckets = null;
    var body = byId("real-buckets");
    body.textContent = "";
    byId("real-buckets-save-status").textContent = "";
    var buckets = values ? window.SpeedToLead.responseBuckets(values, never) : { ok: false };
    byId("real-buckets-box").hidden = !buckets.ok;
    if (!buckets.ok) return;
    lastBuckets = buckets;
    var said = [];
    var bars = buckets.rows.map(function (row) {
      var portion = percent(row.share * 100);
      addRow(body, [row.label, count.format(row.count), portion]);
      said.push(row.label + ": " + leadWord(row.count) + ", " + portion);
      return { label: row.label, value: portion, share: row.count / buckets.largest, never: row.key === "never" };
    });
    window.SpeedToLeadChart.drawBuckets(
      byId("real-bucket-chart"),
      bars,
      "Bar chart of leads by response time. " + said.join(". ") + ". The table above has the same figures.",
    );
    byId("real-buckets-note").textContent =
      "Each share is of the " + leadWord(buckets.total) + " counted" +
      (buckets.never === null
        ? ", every lead with a response time."
        : ": " + count.format(buckets.answered) + " answered and " + count.format(buckets.never) + " never answered.") +
      " Each bucket includes its upper limit, so a lead answered in exactly 5 minutes is in the first one. " +
      "The bars are scaled to the largest bucket and only repeat the table.";
  }

  // Real response times from a file. The file is read here and goes nowhere.
  var realFile = null;
  var realStats = null;
  var realInputs = "";
  // What the file tools last showed, kept as the text on the page so the
  // Markdown summary repeats the page exactly.
  var realView = {};
  function renderReal() {
    realStats = null;
    realView = {};
    realInputs = numberFrom("targetMinutes") + "|" + numberFrom("decay");
    byId("real-apply").disabled = true;
    byId("real-tools").hidden = !realFile;
    var stamps = byId("real-mode").value === "stamps";
    byId("real-column-fields").hidden = stamps;
    byId("real-stamp-fields").hidden = !stamps;
    realSpan = null;
    realZone = window.SpeedToLead.readOffset(String(byId("real-zone").value));
    if (!realFile) {
      renderHeat([], -1);
      renderGaps([], -1);
      renderGroups(null);
      renderBuckets(null);
      renderClock(null);
      renderMissed(null);
      renderTrend(null, -1);
      renderTouches(null);
      renderStaffHours();
      return;
    }
    var read = stamps ? readStamps() : readColumn();
    // The creation date column also feeds the staffing by hour table.
    var arrived = Number(byId(stamps ? "real-created" : "real-when").value);
    if (arrived >= 0 && arrived < realFile.headers.length)
      realSpan = window.SpeedToLead.arrivalSpan(
        realFile.rows.map(function (row) {
          return cellText(row, arrived);
        }),
        stamps && typeof read.dayFirst === "boolean" ? read.dayFirst : undefined,
        realZone,
      );
    renderStaffHours();
    if (read.message) {
      renderHeat([], -1);
      renderGaps([], -1);
      renderGroups(null);
      renderBuckets(null);
      renderClock(null);
      renderMissed(null);
      renderTrend(null, -1);
      renderTouches(null);
      byId("real-result").textContent = read.message;
      return;
    }
    var values = read.minutes;
    renderHeat(values, read.whenColumn, stamps ? read.dayFirst : undefined, read.never);
    renderGaps(values, read.whenColumn, stamps ? read.dayFirst : undefined, read.never, !!(stamps && read.business));
    renderGroups(read, stamps);
    renderBuckets(values, stamps ? read.neverAnswered : null);
    renderMissed(read, stamps);
    renderTrend(read, read.whenColumn, stamps ? read.dayFirst : undefined);
    renderTouches(read, stamps);
    var target = numberFrom("targetMinutes");
    var stats = window.SpeedToLead.responseStats(values, target, numberFrom("decay"));
    renderClock(stamps ? read : null, stats.ok ? stats : null, target, numberFrom("decay"));
    if (!stats.ok) {
      byId("real-result").textContent = stamps
        ? "No response times could be worked out from those two columns." + stampNote(read)
        : stats.message;
      return;
    }
    realStats = stats;
    realView.stats = {
      sample: !!realFile.sample,
      rows: count.format(realFile.rows.length),
      counted: count.format(stats.count),
      skipped: !stamps && stats.skipped > 0 ? count.format(stats.skipped) : "",
      never: stamps ? count.format(read.neverAnswered) : "",
      median: duration(stats.median),
      mean: duration(stats.mean),
      p90: duration(stats.p90),
      target: isFinite(target) ? duration(target) : "",
      within: isFinite(target) ? percent(stats.withinTarget * 100) : "",
      stamps: stamps,
      business: !!(stamps && read.business),
      hours: stamps && read.business ? read.counted : "",
      holidays:
        stamps && read.business && read.holidayDates.length > 0
          ? read.holidayDates.slice(0, 12).join(", ") +
            (read.holidayDates.length > 12 ? ", and " + count.format(read.holidayDates.length - 12) + " more" : "")
          : "",
      zone: realZone === null ? "" : window.SpeedToLead.offsetLabel(realZone),
    };
    byId("real-apply").disabled = false;
    byId("real-result").textContent =
      (realFile.sample ? "Made-up sample. " : "") +
      (stamps
        ? count.format(stats.count) + (stats.count === 1 ? " response time" : " response times") + " worked out from the two timestamps"
        : count.format(stats.count) + " leads read" +
          (stats.skipped > 0 ? ", " + count.format(stats.skipped) + " skipped as blank or not a number" : "")) +
      (realFile.truncated ? ", first " + count.format(MAX_ROWS) + " rows only" : "") +
      "." + (stamps ? stampNote(read) : "") +
      " Median " + duration(stats.median) + ". Average " + duration(stats.mean) + ". Slowest tenth start at " + duration(stats.p90) +
      (isFinite(target) ? ". " + percent(stats.withinTarget * 100) + " " + (stamps ? "of answered leads " : "") + "were answered within your target" : "") +
      ". The one response time that converts the same as this mix: " + duration(stats.effectiveMinutes) + "." +
      (stamps && read.business ? " These figures are in business hours time. The table below sets them beside clock time." : "");
  }

  // Reads CSV text into the response time tools and guesses the columns.
  function loadCsv(text, sample) {
    realFile = null;
    var parsed = window.SpeedToLeadCsv.parse(text, { maxRows: MAX_ROWS });
    if (!parsed.ok) {
      renderReal();
      byId("real-result").textContent = parsed.message;
      return;
    }
    realFile = parsed;
    realFile.sample = sample;
    if (sample) byId("real-unit").value = "1"; // the sample is in minutes
    var select = byId("real-column");
    var when = byId("real-when");
    var created = byId("real-created");
    var responded = byId("real-responded");
    var group = byId("real-group");
    var second = byId("real-source");
    var touchTwo = byId("real-second");
    var touchThree = byId("real-third");
    [select, when, created, responded, group, second, touchTwo, touchThree].forEach(function (list) {
      list.textContent = "";
    });
    [when, group, second, touchTwo, touchThree].forEach(function (list) {
      var none = make("option", "", "Not used");
      none.value = "-1";
      list.appendChild(none);
    });
    var stampLike = /(^|[^a-z])(at|on|date|datetime|timestamp)$/i;
    var guess = -1;
    var whenGuess = -1;
    var respondedGuess = -1;
    parsed.headers.forEach(function (header, index) {
      [select, when, created, responded, group, second, touchTwo, touchThree].forEach(function (list) {
        var option = make("option", "", header);
        option.value = String(index);
        list.appendChild(option);
      });
      if (guess === -1 && /response|first.?touch|time.?to|speed|minutes|mins/i.test(header) && !stampLike.test(header)) guess = index;
    });
    var timeColumn = guess; // -1 when no column is named like a response time
    if (guess === -1) guess = 0;
    parsed.headers.forEach(function (header, index) {
      if (whenGuess === -1 && index !== guess && /arriv|creat|receiv|submit|inbound|date|timestamp/i.test(header)) whenGuess = index;
    });
    parsed.headers.forEach(function (header, index) {
      if (respondedGuess === -1 && index !== guess && index !== whenGuess && /respon|first.?touch|contact|repl|answer/i.test(header))
        respondedGuess = index;
    });
    select.value = String(guess);
    // The rep and the lead source are found by column name alone. A column
    // already used for a response time or a date is never picked.
    var grouped = window.SpeedToLead.guessGroupColumns(parsed.headers, [timeColumn, whenGuess, respondedGuess]);
    group.value = String(grouped.owner);
    second.value = String(grouped.source);
    // A second and a third touch are found the same way, by name alone.
    var touches = window.SpeedToLead.guessTouchColumns(parsed.headers, [timeColumn, whenGuess, respondedGuess, grouped.owner, grouped.source]);
    touchTwo.value = String(touches.second);
    touchThree.value = String(touches.third);
    when.value = String(whenGuess);
    created.value = String(whenGuess === -1 ? 0 : whenGuess);
    responded.value = String(respondedGuess === -1 ? Math.min(1, parsed.headers.length - 1) : respondedGuess);
    renderReal();
  }

  // A small made-up file, so the tools can be tried without real data. Four
  // weeks of leads: fast in working hours, slow at night and on weekends,
  // with a made-up owner and source on each, and a made-up second and third
  // touch on some. The numbers come from fixed sequences, so the sample is
  // the same each time.
  function sampleCsv() {
    function sequence(seed) {
      return function () {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
    }
    var next = sequence(20260302);
    var extra = sequence(20260329);
    var later = sequence(20260405);
    function two(value) {
      return (value < 10 ? "0" : "") + value;
    }
    function stamp(time) {
      var date = new Date(time);
      return (
        date.getUTCFullYear() + "-" + two(date.getUTCMonth() + 1) + "-" + two(date.getUTCDate()) + " " +
        two(date.getUTCHours()) + ":" + two(date.getUTCMinutes())
      );
    }
    // Each owner answers at a different pace in working hours.
    var owners = [["Rep A", 0.5], ["Rep B", 0.8], ["Rep C", 1], ["Rep D", 1.6], ["Rep E", 2.6]];
    var sourceNames = ["Web form", "Paid search", "Referral", "Event"];
    var rows = [["lead_id", "email", "created_at", "first_response_at", "owner", "source", "response_minutes", "second_touch_at", "third_touch_at"]];
    for (var day = 0; day < 28; day++) {
      var weekday = day % 7; // the sample starts on Monday 2 March 2026
      var leads = weekday < 5 ? 14 + Math.floor(next() * 5) : 5 + Math.floor(next() * 3);
      for (var i = 0; i < leads; i++) {
        var hour = weekday < 5 && next() < 0.7 ? 8 + Math.floor(next() * 10) : Math.floor(next() * 24);
        var minute = Math.floor(next() * 60);
        var staffed = weekday < 5 && hour >= 9 && hour < 17;
        var owner = owners[Math.floor(extra() * owners.length)];
        var source = sourceNames[Math.floor(Math.pow(extra(), 1.6) * sourceNames.length)];
        // Outside working hours a lead waits for 9 am on the next working day.
        var daysToOpen = hour < 9 && weekday < 5 ? 0 : weekday === 4 ? 3 : weekday === 5 ? 2 : 1;
        var wait = Math.round(
          staffed ? (3 + next() * 40) * owner[1] : daysToOpen * 1440 + (9 - hour) * 60 - minute + next() * 90 * owner[1],
        );
        var created = Date.UTC(2026, 2, 2 + day, hour, minute);
        var id = rows.length;
        // Some leads get a second touch one to three days after the first
        // response, and some of those a third, two to five days after that.
        var second = later() < 0.6 ? created + wait * 60000 + Math.round(1440 + later() * 2880) * 60000 : null;
        var third = second !== null && later() < 0.45 ? second + Math.round(2880 + later() * 4320) * 60000 : null;
        rows.push([
          "L-" + (1000 + id), "lead" + id + "@sample.example", stamp(created), stamp(created + wait * 60000), owner[0], source, wait,
          second === null ? "" : stamp(second), third === null ? "" : stamp(third),
        ]);
      }
    }
    // Rows with gaps and slips, as a real export would have.
    rows[20][2] = "not recorded";
    rows[130][2] = "";
    [75, 160, 245, 301].forEach(function (index) {
      rows[index][3] = ""; // never answered
      rows[index][6] = "";
      if (index !== 245) rows[index][7] = rows[index][8] = ""; // one keeps a later touch with no first response
    });
    rows[245][7] = stamp(Date.UTC(2026, 2, 21, 10, 0));
    rows[245][8] = "";
    rows[60][7] = "not logged"; // a touch date that cannot be read
    rows[60][8] = "";
    rows[100][7] = stamp(Date.UTC(2026, 2, 1, 9, 0)); // a second touch dated before the first response
    rows[100][8] = "";
    rows[140][7] = ""; // a third touch with no second
    rows[140][8] = stamp(Date.UTC(2026, 3, 2, 11, 0));
    rows[200][3] = stamp(Date.UTC(2026, 2, 1, 8, 0)); // a first response dated before the lead was created
    rows[200][6] = "";
    rows[50][5] = "web form ";
    rows[90][5] = "PAID SEARCH";
    rows[110][5] = "";
    rows[180][5] = "";
    return window.SpeedToLeadCsv.serialize(rows);
  }
  byId("real-sample").addEventListener("click", function () {
    loadCsv(sampleCsv(), true);
  });

  byId("real-file").addEventListener("change", function (event) {
    var file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    realFile = null;
    if (file.size > MAX_BYTES) {
      renderReal();
      byId("real-result").textContent = "That file is over 20 MB. Export only the response time column and try again.";
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      loadCsv(String(reader.result), false);
    };
    reader.onerror = function () {
      byId("real-result").textContent = "That file could not be read.";
    };
    reader.readAsText(file);
  });
  byId("real").addEventListener("input", function (event) {
    event.stopPropagation(); // nothing here feeds the result until "Use" is pressed
    renderReal();
  });
  byId("real-apply").addEventListener("click", function () {
    if (!realStats) return;
    byId("currentMinutes").value = String(Math.round(realStats.effectiveMinutes * 10) / 10);
    byId("breakdown").value = "none";
    render();
  });

  // Every download is built in the browser, written by the CSV writer that
  // makes formula-like cells safe, and saved straight to the device. The file
  // name is always one of the fixed names below, never text from a file.
  function saveCsv(rows, fileName, statusId) {
    var status = byId(statusId);
    try {
      var blob = new Blob(["\ufeff" + window.SpeedToLeadCsv.serialize(rows)], { type: "text/csv;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var link = make("a", "offscreen");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
      status.textContent = "Saved " + fileName + " with " + count.format(rows.length - 1) + (rows.length === 2 ? " row." : " rows.");
    } catch (error) {
      status.textContent = "The download did not work in this browser.";
    }
  }
  byId("real-buckets-save").addEventListener("click", function () {
    if (!lastBuckets) return;
    saveCsv(window.SpeedToLead.bucketExport(lastBuckets), "response-time-buckets.csv", "real-buckets-save-status");
  });
  // The page shows the slowest 20 values of a breakdown. The file has them all.
  function groupRows(slot) {
    var last = lastGroups[slot];
    if (!last || !realFile) return null;
    var split = window.SpeedToLead.groupBreakdown(groupRecords(last.read, last.column), { targetMinutes: last.target, limit: MAX_ROWS });
    return split.ok ? window.SpeedToLead.groupExport(split, realFile.headers[last.column]) : null;
  }
  byId("real-groups-save").addEventListener("click", function () {
    var rows = groupRows(0);
    if (rows) saveCsv(rows, "response-time-by-group.csv", "real-groups-save-status");
  });
  byId("real-sources-save").addEventListener("click", function () {
    var rows = groupRows(1);
    if (rows) saveCsv(rows, "response-time-by-second-group.csv", "real-sources-save-status");
  });
  byId("real-cross-save").addEventListener("click", function () {
    if (!lastCross || !realFile) return;
    // The page shows the first 20 ranked pairs. The file has every pair.
    var cross = window.SpeedToLead.groupCross(crossRecords(lastCross.read, lastCross.first, lastCross.second), {
      targetMinutes: lastCross.target,
      minLeads: lastCross.minLeads,
      limit: MAX_ROWS,
    });
    if (!cross.ok) return;
    var rows = window.SpeedToLead.crossExport(cross, realFile.headers[lastCross.first], realFile.headers[lastCross.second]);
    saveCsv(rows, "response-time-by-both-groups.csv", "real-cross-save-status");
  });
  byId("real-touches-save").addEventListener("click", function () {
    if (!lastTouches || !realFile) return;
    // One row for each lead counted, in the order of the file.
    var cadence = window.SpeedToLead.followUpCadence(touchRecords(lastTouches), {
      third: lastTouches.third >= 0,
      dayFirst: lastTouches.dayFirst,
      offsetMinutes: realZone,
      grouped: lastTouches.group >= 0,
      limit: MAX_ROWS,
    });
    if (!cadence.ok) return;
    var rows = window.SpeedToLead.cadenceExport(cadence, lastTouches.group >= 0 ? realFile.headers[lastTouches.group] : "");
    saveCsv(rows, "follow-up-touches.csv", "real-touches-save-status");
  });
  byId("staff-hours-save").addEventListener("click", function () {
    if (!lastStaffPlan) return;
    saveCsv(window.SpeedToLead.staffingExport(lastStaffPlan), "staffing-by-hour.csv", "staff-hours-save-status");
  });
  byId("real-missed-save").addEventListener("click", function () {
    if (!lastMissed || !realFile) return;
    // The page shows the first 20 leads. The file has them all, in the order picked on the page.
    var list = window.SpeedToLead.missedTarget(missedRecords(lastMissed.read, lastMissed.column), {
      targetMinutes: lastMissed.target,
      grouped: lastMissed.column >= 0,
      sort: lastMissed.sort,
      limit: MAX_ROWS,
    });
    if (!list.ok) return;
    var rows = window.SpeedToLead.missedExport(list, lastMissed.column >= 0 ? realFile.headers[lastMissed.column] : "", lastMissed.business);
    saveCsv(rows, "leads-that-missed-target.csv", "real-missed-save-status");
  });
  byId("real-heat-save").addEventListener("click", function () {
    if (!lastGrid) return;
    saveCsv(window.SpeedToLead.gridExport(lastGrid), "response-time-by-day-and-hour.csv", "real-heat-save-status");
  });
  byId("real-gaps-save").addEventListener("click", function () {
    if (!lastGaps) return;
    saveCsv(window.SpeedToLead.gapExport(lastGaps), "coverage-gaps.csv", "real-gaps-save-status");
  });
  byId("real-trend-save").addEventListener("click", function () {
    if (!lastTrend || !realFile) return;
    // The page shows the latest 26 weeks. The file has them all.
    var options = { limit: MAX_ROWS };
    Object.keys(lastTrend.options).forEach(function (key) {
      options[key] = lastTrend.options[key];
    });
    var trend = window.SpeedToLead.weeklyTrend(trendRecords(lastTrend.read, lastTrend.column), options);
    if (!trend.ok) return;
    saveCsv(window.SpeedToLead.trendExport(trend), "response-time-by-week.csv", "real-trend-save-status");
  });

  // "Work it out from your own data": derive the decay figure from two lead groups.
  var derived = null;
  function renderDerived() {
    var sample = {};
    ["fastMinutes", "fastRate", "slowMinutes", "slowRate"].forEach(function (id) {
      var raw = byId(id).value.trim();
      sample[id] = raw === "" ? NaN : Number(raw);
    });
    var result = window.SpeedToLead.deriveDecay(sample);
    derived = result.ok ? Math.round(result.decay * 10) / 10 : null;
    byId("derive-apply").disabled = derived === null;
    byId("derive-result").textContent = result.ok
      ? "Your data shows a " + derived + "% loss each time response time doubles."
      : result.message;
  }
  byId("derive").addEventListener("input", function (event) {
    event.stopPropagation(); // these fields do not feed the main result directly
    renderDerived();
  });
  byId("derive-apply").addEventListener("click", function () {
    if (derived === null) return;
    byId("decay").value = String(derived);
    render();
  });

  byId("copy-link").addEventListener("click", function () {
    copyText(scenarioLink(), "Link copied.");
  });

  byId("copy-summary").addEventListener("click", function () {
    if (lastSummary) copyText(lastSummary, "Summary copied.");
  });

  // The Markdown summary repeats what is on the page: the calculator's
  // figures when the form is valid, and the lead file's figures when a file
  // or the sample is loaded. summary.js escapes every value.
  function markdownModel() {
    var sections = [];
    if (lastInput && lastResult) {
      var slower = lastResult.monthlyGap < 0;
      var items = [
        ["Response time today", duration(lastInput.currentMinutes)],
        ["Target response time", duration(lastInput.targetMinutes)],
        [slower ? "Revenue lost per year" : "Revenue gap per year", money.format(Math.abs(lastResult.annualGap))],
        ["Per month", money.format(Math.abs(lastResult.monthlyGap))],
        ["Extra deals per month", (Math.round(lastResult.extraDealsPerMonth * 10) / 10).toString()],
        ["Conversion today", percent(lastResult.current.conversionRate)],
        ["Conversion at target", percent(lastResult.target.conversionRate)],
      ];
      if (lastCosts && lastCosts.ok && (lastCosts.oneTime > 0 || lastCosts.monthly > 0)) {
        items.push(["Net gain per month after costs", signedMoney(lastCosts.netMonthly)]);
        items.push(["First-year net", signedMoney(lastCosts.firstYearNet)]);
        items.push(["Payback", byId("paybackMonths").textContent]);
      }
      var notes = [];
      if (lastFinder) notes.push(lastFinder + ".");
      if (lastStaffing) notes.push(lastStaffing + ".");
      notes.push(
        "Based on " + count.format(Math.round(lastInput.leadsPerMonth)) + " leads a month, a " + lastInput.closeRate + "% close rate, a " +
          money.format(lastInput.dealValue) + " average deal, and an assumed " + lastInput.decay +
          "% conversion loss each time response time doubles.",
      );
      sections.push({
        heading: "Revenue estimate",
        items: items,
        tables: lastSegments
          ? [
              {
                caption: "Where the gap comes from, per year",
                headers: ["Group", "Leads", "Response time", "Gap per year"],
                rows: lastSegments.map(function (part) {
                  return [part.name, count.format(Math.round(part.leads)), duration(part.minutes), signedMoney(part.monthlyGap * 12)];
                }),
              },
            ]
          : [],
        notes: notes,
      });
    }
    var stats = realView.stats;
    if (realFile && stats) {
      var facts = [];
      if (stats.target) facts.push(["Target", stats.target]);
      if (stats.stamps) facts.push(["Time counted", stats.business ? "business hours, " + stats.hours : "by the clock, every minute"]);
      if (stats.holidays) facts.push(["Holidays skipped", stats.holidays]);
      if (stats.zone) facts.push(["Times moved to", stats.zone]);
      facts.push(["Leads read", stats.rows]);
      facts.push([stats.stamps ? "Response times worked out" : "Leads with a response time", stats.counted]);
      if (stats.skipped) facts.push(["Skipped as blank or not a number", stats.skipped]);
      facts.push(["Median response time", stats.median]);
      facts.push(["Average response time", stats.mean]);
      facts.push(["Slowest tenth start at", stats.p90]);
      if (stats.within) facts.push([(stats.stamps ? "Answered leads within " : "Leads answered within ") + stats.target, stats.within]);
      if (stats.never) facts.push(["Never answered", stats.never]);
      else if (realView.missed) facts.push(["Never answered", realView.missed.never]);
      var tables = [];
      var fileNotes = [];
      if (realView.clock)
        tables.push({
          caption: "Business hours time beside clock time",
          headers: ["Measure", "Business hours", "By the clock"],
          rows: realView.clock,
        });
      if (realView.missed) {
        facts.push(["Missed the target", realView.missed.line]);
        var slowest = realView.missed.rows.slice(0, 5);
        if (slowest.length)
          tables.push({
            caption: "Leads that missed the target, slowest first" + (realView.missed.business ? ", in business hours time" : ""),
            headers: realView.missed.titles,
            rows: slowest,
            more:
              realView.missed.missed > slowest.length
                ? "Showing " + slowest.length + " of " + count.format(realView.missed.missed) + " leads that missed the target. Row is the row in the file."
                : "",
          });
      }
      (realView.groups || []).forEach(function (view) {
        var groups = view.rows.slice(0, 10);
        var header = view.header;
        tables.push({
          caption: "Response time by " + (header.length > 60 ? header.slice(0, 60) + "..." : header) + ", slowest median first",
          headers: ["Value", "Leads", "Median", "Within target", "Never answered"],
          rows: groups,
          more: view.total > groups.length ? "Showing " + groups.length + " of " + count.format(view.total) + " values." : "",
        });
      });
      if (realView.cross) {
        if (realView.cross.rows.length)
          tables.push({
            caption:
              "Response time by " + realView.cross.titles[1] + " within " + realView.cross.titles[2] + ", slowest median first" +
              (realView.cross.business ? ", in business hours time" : ""),
            headers: realView.cross.titles,
            rows: realView.cross.rows,
            more:
              realView.cross.total > realView.cross.rows.length
                ? "Showing " + realView.cross.rows.length + " of " + count.format(realView.cross.total) + " ranked pairs."
                : "",
          });
        fileNotes.push(realView.cross.top, realView.cross.thin);
      }
      if (realView.grid && realView.grid.rows.length) {
        tables.push({
          caption: "Response time by day and hour of arrival" + (stats.business ? ", in business hours time" : ""),
          headers: realView.grid.headers,
          rows: realView.grid.rows,
          more:
            "Each cell is the median response time for leads that arrived in that hour, then the number of those leads in brackets" +
            (realView.grid.never ? ", with any never answered" : "") +
            ". m is minutes, h is hours, d is days. An hour with no leads has no row.",
        });
        fileNotes.push(realView.grid.slowest);
      }
      if (realView.gaps) {
        if (realView.gaps.rows.length)
          tables.push({
            caption: "Coverage gaps, biggest first" + (realView.gaps.business ? ", waits in business hours time" : ""),
            headers: ["Rank", "When leads arrived", "Leads", "Never answered", "Share never answered", "Median wait", "Missed target"],
            rows: realView.gaps.rows,
            more:
              realView.gaps.total > realView.gaps.rows.length
                ? "Showing " + realView.gaps.rows.length + " of " + count.format(realView.gaps.total) + " ranked blocks."
                : "",
          });
        fileNotes = fileNotes.concat([realView.gaps.top], realView.gaps.rules, [realView.gaps.thin]);
      }
      if (realView.trend) {
        tables.push({
          caption: "Week by week" + (realView.trend.business ? ", medians in business hours time" : ""),
          headers: ["Week starting", "Leads", "Median", "Within target", "Never answered"],
          rows: realView.trend.rows,
          more:
            realView.trend.total > realView.trend.rows.length
              ? "Showing the latest " + realView.trend.rows.length + " of " + count.format(realView.trend.total) + " weeks."
              : "",
        });
        fileNotes.push(realView.trend.line);
      }
      if (realView.touches) {
        tables.push({
          caption: "Follow-up after the first response, gaps by the clock",
          headers: ["Touch", "Leads", "Share of answered leads", "Median gap from the touch before"],
          rows: realView.touches.rows,
        });
        fileNotes.push(realView.touches.top);
      }
      sections.push({ heading: stats.sample ? "Lead file (made-up sample)" : "Lead file", items: facts, tables: tables, notes: fileNotes });
    }
    return sections.length ? { title: "Speed-to-lead summary", sections: sections } : null;
  }

  // Puts the Markdown on the clipboard. When the browser has no clipboard, or
  // refuses, the text is shown in a read-only box, selected, to copy by hand.
  function copyMarkdown(statusId, boxId) {
    var status = byId(statusId);
    var box = byId(boxId);
    var area = byId(boxId + "-text");
    var model = markdownModel();
    box.hidden = true;
    area.value = "";
    if (!model) {
      status.textContent = "Nothing to copy yet. Fix the inputs marked above, or load a lead file.";
      return;
    }
    var text = window.SpeedToLeadSummary.buildMarkdown(model);
    function done() {
      status.textContent = "Copied. The Markdown summary is on the clipboard.";
    }
    function fallback() {
      area.value = text;
      box.hidden = false;
      status.textContent = "Not copied. The clipboard is not available, so the summary is in the box below.";
      try {
        area.focus();
        area.select();
      } catch (error) {}
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(text).then(done, fallback);
      } catch (error) {
        fallback();
      }
    } else fallback();
  }
  byId("copy-markdown").addEventListener("click", function () {
    copyMarkdown("copy-markdown-status", "copy-markdown-box");
  });
  byId("real-markdown").addEventListener("click", function () {
    copyMarkdown("real-markdown-status", "real-markdown-box");
  });

  byId("inputs").addEventListener("input", render);
  byId("extras").addEventListener("input", render);
  byId("finder-apply").addEventListener("click", function () {
    if (foundMinutes === null) return;
    byId("targetMinutes").value = String(foundMinutes);
    render();
  });
  byId("inputs").addEventListener("submit", function (event) {
    event.preventDefault();
  });
  // A scenario link pasted into a tab that already has the tool open.
  window.addEventListener("hashchange", function () {
    readHash();
    render();
  });
  drawSources();
  readHash();
  render();
})();
