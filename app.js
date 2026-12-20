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
            : (Math.round(months * 10) / 10).toString() + " months";
    return result;
  }

  // A scenario link carries the numbers after the "#", which browsers never send
  // to a server. The link is only built when someone asks for it. The address
  // bar is never updated while typing, so the numbers stay out of browser history.
  // A breakdown and a saved scenario are not part of the link.
  var shared = fields.concat(["oneTimeCost", "monthlyCost"]);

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
    return location.href.split("#")[0] + "#" + params.toString();
  }

  // Fills the form from a scenario link, then removes the numbers from the address.
  function readHash() {
    if (location.hash.length < 2) return;
    var params = new URLSearchParams(location.hash.slice(1));
    shared.forEach(function (id) {
      var raw = params.get(id);
      if (raw === null || !/^[0-9.eE+-]{1,24}$/.test(raw)) return;
      var value = Number(raw);
      // The field is set from the parsed number, never from the link's text.
      if (isFinite(value) && value >= 0) byId(id).value = String(value);
    });
    // The currency is only ever one of the codes this page already knows.
    var code = params.get("currency");
    if (code !== null && CURRENCIES.indexOf(code) !== -1) byId("currency").value = code;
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

  function setStale(stale) {
    byId("results").classList.toggle("stale", stale);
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
    if (stale) return;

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

  // Real response times from a file. The file is read here and goes nowhere.
  var realFile = null;
  var realStats = null;
  function renderReal() {
    realStats = null;
    byId("real-apply").disabled = true;
    byId("real-tools").hidden = !realFile;
    if (!realFile) return;
    var column = Number(byId("real-column").value);
    var unit = Number(byId("real-unit").value);
    var values = realFile.rows.map(function (row) {
      var text = String(row[column] === undefined ? "" : row[column]).trim().replace(/,/g, "");
      return text === "" ? NaN : Number(text) * unit;
    });
    var target = numberFrom("targetMinutes");
    var stats = window.SpeedToLead.responseStats(values, target, numberFrom("decay"));
    var body = byId("real-buckets");
    body.textContent = "";
    byId("real-table").hidden = !stats.ok;
    if (!stats.ok) {
      byId("real-result").textContent = stats.message;
      return;
    }
    stats.buckets.forEach(function (bucket) {
      addRow(body, [bucket.label, count.format(bucket.count), percent((bucket.count / stats.count) * 100)]);
    });
    realStats = stats;
    byId("real-apply").disabled = false;
    byId("real-result").textContent =
      count.format(stats.count) + " leads read" +
      (stats.skipped > 0 ? ", " + count.format(stats.skipped) + " skipped as blank or not a number" : "") +
      (realFile.truncated ? ", first " + count.format(MAX_ROWS) + " rows only" : "") +
      ". Median " + duration(stats.median) + ". Average " + duration(stats.mean) + ". Slowest tenth start at " + duration(stats.p90) +
      (isFinite(target) ? ". " + percent(stats.withinTarget * 100) + " were answered within your target" : "") +
      ". The one response time that converts the same as this mix: " + duration(stats.effectiveMinutes) + ".";
  }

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
      var parsed = window.SpeedToLeadCsv.parse(String(reader.result), { maxRows: MAX_ROWS });
      if (!parsed.ok) {
        renderReal();
        byId("real-result").textContent = parsed.message;
        return;
      }
      realFile = parsed;
      var select = byId("real-column");
      select.textContent = "";
      var guess = 0;
      parsed.headers.forEach(function (header, index) {
        var option = make("option", "", header);
        option.value = String(index);
        select.appendChild(option);
        if (guess === 0 && /response|first.?touch|time.?to|speed|minutes|mins/i.test(header)) guess = index;
      });
      select.value = String(guess);
      renderReal();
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

  byId("inputs").addEventListener("input", render);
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
