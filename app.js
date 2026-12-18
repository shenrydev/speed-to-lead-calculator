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

  var money = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });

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
  var shared = fields.concat(["oneTimeCost", "monthlyCost"]);

  function scenarioLink() {
    var params = new URLSearchParams();
    shared.forEach(function (id) {
      var raw = byId(id).value.trim();
      var value = Number(raw);
      // Stored as a normalized number so the reader always accepts what was written.
      if (raw !== "" && isFinite(value) && value >= 0) params.set(id, String(value));
    });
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
    lines.push("");
    lines.push(
      "Based on " + input.leadsPerMonth + " leads a month, a " + input.closeRate + "% close rate, a " +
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

  function render() {
    var result = window.SpeedToLead.calculate(readInputs());
    showProblems(result.ok ? [] : result.problems);
    // While an input is invalid, everything on the results side is out of date.
    byId("results").classList.toggle("stale", !result.ok);
    byId("copy-link").disabled = !result.ok;
    byId("copy-summary").disabled = !result.ok;
    if (!result.ok) {
      lastSummary = "";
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

    lastInput = readInputs();
    drawChart();
    var costs = renderPayback(result.monthlyGap);
    lastSummary = buildSummary(readInputs(), result, costs);

    var body = byId("scenarios");
    body.textContent = "";
    result.scenarios.forEach(function (scenario) {
      var row = document.createElement("tr");
      [duration(scenario.minutes), percent(scenario.conversionRate), money.format(scenario.revenue)].forEach(
        function (text, index) {
          var cell = document.createElement(index === 0 ? "th" : "td");
          if (index === 0) cell.scope = "row";
          cell.textContent = text;
          row.appendChild(cell);
        },
      );
      body.appendChild(row);
    });
  }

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
  readHash();
  render();
})();
