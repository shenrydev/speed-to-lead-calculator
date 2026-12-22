// Draws monthly revenue against response time as an SVG line chart, and the
// response time buckets as bars. No library. Colors come from classes in style.css.
(function (root) {
  "use strict";

  var SVG = "http://www.w3.org/2000/svg";
  var HEIGHT = 250;
  var PAD = { top: 26, right: 16, bottom: 34, left: 52 };
  var TICKS = [1, 5, 30, 60, 240, 1440];

  var compact;
  var full;
  function setCurrency(code) {
    compact = new Intl.NumberFormat("en-US", { style: "currency", currency: code, notation: "compact", maximumFractionDigits: 1 });
    full = new Intl.NumberFormat("en-US", { style: "currency", currency: code, maximumFractionDigits: 0 });
  }
  setCurrency("USD");

  function el(name, attrs, text) {
    var node = document.createElementNS(SVG, name);
    Object.keys(attrs || {}).forEach(function (key) {
      node.setAttribute(key, attrs[key]);
    });
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // "Nice" upper bound for the revenue axis: 1, 2, or 5 times a power of ten.
  function niceMax(value) {
    if (value <= 0) return 1;
    var power = Math.pow(10, Math.floor(Math.log10(value)));
    var scaled = value / power;
    return (scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10) * power;
  }

  function draw(container, input, revenueAt, duration) {
    var width = Math.max(container.clientWidth, 200);
    var plotW = width - PAD.left - PAD.right;
    var plotH = HEIGHT - PAD.top - PAD.bottom;
    var maxMinutes = Math.max(1440, input.currentMinutes, input.targetMinutes);
    var logMax = Math.log(maxMinutes);
    var yMax = niceMax(revenueAt(1, input).revenue);

    function x(minutes) {
      return PAD.left + (Math.log(Math.max(minutes, 1)) / logMax) * plotW;
    }
    function y(revenue) {
      return PAD.top + plotH - (revenue / yMax) * plotH;
    }
    function minutesAt(px) {
      return Math.exp(((px - PAD.left) / plotW) * logMax);
    }

    var svg = el("svg", {
      width: width,
      height: HEIGHT,
      viewBox: "0 0 " + width + " " + HEIGHT,
      role: "img",
      "aria-label":
        "Line chart of monthly revenue against response time. Revenue falls as response time grows. " +
        "Today, at " + duration(input.currentMinutes) + ", is " + full.format(revenueAt(input.currentMinutes, input).revenue) +
        " a month. The target, at " + duration(input.targetMinutes) + ", is " +
        full.format(revenueAt(input.targetMinutes, input).revenue) + " a month. The table below has the same figures.",
    });

    // Revenue gridlines and labels.
    [0, 0.5, 1].forEach(function (share) {
      var value = yMax * share;
      svg.appendChild(el("line", { class: "chart-grid", x1: PAD.left, x2: width - PAD.right, y1: y(value), y2: y(value) }));
      svg.appendChild(el("text", { class: "chart-text", x: PAD.left - 8, y: y(value) + 4, "text-anchor": "end" }, compact.format(value)));
    });

    // Response-time labels. Skip any that would crowd the previous one.
    var lastLabelX = -Infinity;
    TICKS.forEach(function (minutes) {
      if (minutes > maxMinutes || x(minutes) - lastLabelX < 46) return;
      lastLabelX = x(minutes);
      svg.appendChild(el("text", { class: "chart-text", x: x(minutes), y: HEIGHT - 10, "text-anchor": "middle" }, duration(minutes)));
    });

    // The curve, sampled evenly along the log scale.
    var points = [];
    for (var i = 0; i <= 80; i++) {
      var minutes = Math.exp((i / 80) * logMax);
      points.push(x(minutes).toFixed(1) + "," + y(revenueAt(minutes, input).revenue).toFixed(1));
    }
    svg.appendChild(el("polyline", { class: "chart-line", points: points.join(" ") }));

    // Today and target markers, labelled directly.
    function marker(minutes, label, kind, above) {
      var px = x(minutes);
      var py = y(revenueAt(minutes, input).revenue);
      var anchor = px < PAD.left + 40 ? "start" : px > width - PAD.right - 40 ? "end" : "middle";
      svg.appendChild(el("circle", { class: "chart-marker chart-marker-" + kind, cx: px, cy: py, r: 5 }));
      svg.appendChild(el("text", { class: "chart-label", x: px, y: above ? py - 12 : py + 20, "text-anchor": anchor }, label));
    }
    var targetIsFaster = input.targetMinutes <= input.currentMinutes;
    marker(input.currentMinutes, "Today", "today", !targetIsFaster);
    if (input.targetMinutes !== input.currentMinutes) marker(input.targetMinutes, "Target", "target", targetIsFaster);

    // Hover layer: a crosshair, a dot on the curve, and a readout.
    var hover = el("g", { class: "chart-hover", visibility: "hidden" });
    var cross = el("line", { class: "chart-cross", y1: PAD.top, y2: PAD.top + plotH });
    var dot = el("circle", { class: "chart-marker chart-marker-target", r: 4 });
    var tip = el("g");
    var tipBox = el("rect", { class: "chart-tip", width: 132, height: 42, rx: 6 });
    var tipTime = el("text", { class: "chart-text", x: 10, y: 17 });
    var tipValue = el("text", { class: "chart-label", x: 10, y: 34 });
    tip.appendChild(tipBox);
    tip.appendChild(tipTime);
    tip.appendChild(tipValue);
    hover.appendChild(cross);
    hover.appendChild(dot);
    hover.appendChild(tip);
    svg.appendChild(hover);

    function show(px) {
      px = Math.min(Math.max(px, PAD.left), width - PAD.right);
      var minutes = minutesAt(px);
      var point = revenueAt(minutes, input);
      cross.setAttribute("x1", px);
      cross.setAttribute("x2", px);
      dot.setAttribute("cx", px);
      dot.setAttribute("cy", y(point.revenue));
      tipTime.textContent = "Answer in " + duration(minutes);
      tipValue.textContent = full.format(point.revenue) + " / mo";
      var tipX = px + 12 + 132 > width - PAD.right ? px - 12 - 132 : px + 12;
      tip.setAttribute("transform", "translate(" + tipX + "," + PAD.top + ")");
      hover.setAttribute("visibility", "visible");
    }
    var hit = el("rect", { class: "chart-hit", x: PAD.left, y: PAD.top, width: plotW, height: plotH });
    hit.addEventListener("pointermove", function (event) {
      show(event.clientX - svg.getBoundingClientRect().left);
    });
    hit.addEventListener("pointerdown", function (event) {
      show(event.clientX - svg.getBoundingClientRect().left);
    });
    hit.addEventListener("pointerleave", function () {
      hover.setAttribute("visibility", "hidden");
    });
    svg.appendChild(hit);

    container.textContent = "";
    container.appendChild(svg);
  }

  // A bar for each response time bucket. Each row is { label, value, share,
  // never }: the bucket's name, the text shown beside its bar, its length from
  // 0 to 1, and whether it is the "never answered" row. The container is one
  // image to a screen reader, and `summary` says what the bars show. Every
  // length is a number set as an SVG attribute, never a style.
  var BAR_WIDTH = 100;
  var BAR_HEIGHT = 10;
  function drawBuckets(container, rows, summary) {
    container.textContent = "";
    container.setAttribute("aria-label", summary);
    rows.forEach(function (row) {
      var line = document.createElement("div");
      line.className = "bucket-row";
      var name = document.createElement("span");
      name.className = "bucket-name";
      name.textContent = row.label;
      var length = Number(row.share);
      length = isFinite(length) ? Math.min(Math.max(length, 0), 1) * BAR_WIDTH : 0;
      // A bucket with any leads always shows a sliver.
      if (length > 0 && length < 1) length = 1;
      var bar = el("svg", {
        class: "bucket-bar",
        viewBox: "0 0 " + BAR_WIDTH + " " + BAR_HEIGHT,
        preserveAspectRatio: "none",
        "aria-hidden": "true",
        focusable: "false",
      });
      bar.appendChild(el("rect", { class: "bucket-track", x: 0, y: 0, width: BAR_WIDTH, height: BAR_HEIGHT }));
      bar.appendChild(
        el("rect", { class: row.never ? "bucket-fill bucket-fill-never" : "bucket-fill", x: 0, y: 0, width: Math.round(length * 10) / 10, height: BAR_HEIGHT }),
      );
      var value = document.createElement("span");
      value.className = "bucket-value";
      value.textContent = row.value;
      line.appendChild(name);
      line.appendChild(bar);
      line.appendChild(value);
      container.appendChild(line);
    });
  }

  root.SpeedToLeadChart = { draw: draw, drawBuckets: drawBuckets, setCurrency: setCurrency };
})(typeof globalThis !== "undefined" ? globalThis : this);
