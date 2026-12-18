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

  function duration(minutes) {
    if (minutes < 60) return minutes + " min";
    if (minutes < 1440) return minutes / 60 + " hr";
    return minutes / 1440 + " day";
  }

  function readInputs() {
    var input = {};
    fields.forEach(function (id) {
      var raw = byId(id).value.trim();
      input[id] = raw === "" ? NaN : Number(raw);
    });
    return input;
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
    byId("result").classList.toggle("stale", !result.ok);
    if (!result.ok) return;

    var slower = result.monthlyGap < 0;
    byId("gap-label").textContent = slower
      ? "Revenue lost each year by responding slower"
      : "Revenue left on the table each year";
    byId("annualGap").textContent = money.format(Math.abs(result.annualGap));
    byId("monthlyGap").textContent = money.format(Math.abs(result.monthlyGap));
    byId("extraDeals").textContent = (Math.round(result.extraDealsPerMonth * 10) / 10).toString();
    byId("currentRate").textContent = percent(result.current.conversionRate);
    byId("targetRate").textContent = percent(result.target.conversionRate);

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

  byId("inputs").addEventListener("input", render);
  byId("inputs").addEventListener("submit", function (event) {
    event.preventDefault();
  });
  render();
})();
