// Guards the promises in SECURITY.md so a later change cannot quietly break them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const scripts = ["guard.js", "csv.js", "calc.js", "chart.js", "app.js"];
const html = read("index.html");

test("the page forbids all network requests and unsafe script sinks", () => {
  const policy = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)[1];
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /script-src 'self'(;|$)/);
  assert.match(policy, /require-trusted-types-for 'script'/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|https?:|\*/);
});

test("the page loads nothing from another site", () => {
  const loaded = [...html.matchAll(/<(?:script|link|img|iframe)[^>]*\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(loaded.length > 0);
  for (const url of loaded) assert.doesNotMatch(url, /^(https?:)?\/\//, `${url} is loaded from another site`);
});

test("the page has no inline scripts, handlers, or styles", () => {
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /\sstyle\s*=|<style/i);
});

test("the frame guard runs before every other script", () => {
  const order = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, scripts);
});

test("scripts never build HTML from text, run text as code, store data, or call out", () => {
  const banned =
    /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function|localStorage|sessionStorage|document\.cookie|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|importScripts|\bimport\s*\(/;
  for (const name of scripts) assert.doesNotMatch(read(name), banned, `${name} uses a banned API`);
});

test("scripts never set inline styles, which the policy would block", () => {
  const banned = /\.style\b|cssText|setAttribute\(\s*["']style["']|createElement\(\s*["']style["']\)/;
  for (const name of scripts) assert.doesNotMatch(read(name), banned, `${name} sets a style from script`);
});

test("text from a file is only ever placed on the page as plain text", () => {
  const app = read("app.js");
  // Every node is built by one helper that sets textContent.
  assert.match(app, /node\.textContent = text/);
  assert.doesNotMatch(app, /createContextualFragment|DOMParser|srcdoc|\.setHTML|document\.execCommand\(\s*["']insertHTML/);
});

test("a scenario link only fills the form from parsed numbers and known choices", () => {
  const app = read("app.js");
  const reader = app.slice(app.indexOf("function readHash()"), app.indexOf("function copyText("));
  assert.ok(reader.length > 0);
  // Number fields must pass a strict pattern and are written back from the parsed number.
  assert.match(reader, /\/\^\[0-9\.eE\+-\]\{1,24\}\$\/\.test\(raw\)/);
  assert.match(reader, /byId\(id\)\.value = String\(value\)/);
  // The two choices are checked against fixed lists.
  assert.match(reader, /CURRENCIES\.indexOf\(code\) !== -1/);
  assert.match(reader, /PERIODS\.indexOf\(period\) !== -1 \? period : "month"/);
  // Nothing else in the reader writes to a field.
  assert.equal(reader.match(/\.value = /g).length, 3);
});

test("there are no dependencies to compromise", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
});

test("typing never changes the address, so inputs stay out of browser history", () => {
  const app = read("app.js");
  assert.doesNotMatch(app, /pushState|location\.hash\s*=|location\.assign|location\.replace/);
  // The one allowed use removes a scenario's numbers from the address after reading them.
  assert.equal(app.match(/replaceState/g).length, 1);
  assert.match(app, /replaceState\(null, "", location\.href\.split\("#"\)\[0\]\)/);
});

// A stand-in for the page, with just enough of the DOM to run app.js in Node.
// It records every element the script makes and every attribute it sets, so
// the tests below can check where text from a file ends up.
function openPage() {
  const vm = require("node:vm");
  const made = [];
  class Node {
    constructor(tag) {
      this.tagName = tag;
      this.children = [];
      this.attributes = {};
      this.listeners = {};
      this.text = "";
      this.value = "";
      this.hidden = false;
      this.disabled = false;
      this.classList = { toggle() {}, add() {}, remove() {} };
    }
    set textContent(value) {
      this.children = [];
      this.text = String(value);
    }
    get textContent() {
      return this.text + this.children.map((child) => child.textContent).join("");
    }
    get firstChild() {
      return this.children[0] || null;
    }
    appendChild(child) {
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      this.children = this.children.filter((item) => item !== child);
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    removeAttribute(name) {
      delete this.attributes[name];
    }
    addEventListener(type, handler) {
      (this.listeners[type] = this.listeners[type] || []).push(handler);
    }
    fire(type, event) {
      (this.listeners[type] || []).forEach((handler) => handler(Object.assign({ stopPropagation() {}, preventDefault() {}, target: this }, event)));
    }
    select() {}
  }
  const byId = {};
  const document = {
    body: new Node("body"),
    getElementById(id) {
      if (!byId[id]) byId[id] = new Node("div");
      return byId[id];
    },
    createElement(tag) {
      const node = new Node(String(tag).toLowerCase());
      made.push(node);
      return node;
    },
    execCommand() {
      return false;
    },
  };
  // Form fields start with the values index.html gives them.
  for (const [, id, value] of html.matchAll(/<input\s+id="([^"]+)"[^>]*\svalue="([^"]*)"/g)) document.getElementById(id).value = value;
  for (const [, id, options] of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const first = options.match(/<option value="([^"]*)"/);
    if (first) document.getElementById(id).value = first[1];
  }
  const window = {
    document,
    location: { hash: "", href: "http://localhost/" },
    history: { replaceState() {} },
    navigator: {},
    setTimeout() {},
    Intl,
    URLSearchParams,
    print() {},
    addEventListener() {},
    SpeedToLead: require("../calc.js"),
    SpeedToLeadCsv: require("../csv.js"),
    SpeedToLeadChart: { setCurrency() {}, draw() {} },
    FileReader: class {
      readAsText(file) {
        this.result = file.text;
        this.onload();
      }
    },
  };
  window.window = window;
  vm.runInNewContext(read("app.js"), window);
  return {
    made,
    get: (id) => document.getElementById(id),
    // Loads CSV text the way picking a file does.
    load(text) {
      document.getElementById("real-file").fire("change", { target: { files: [{ size: text.length, text }], value: "" } });
    },
    // Picks a value in a control inside the CSV section.
    pick(id, value) {
      document.getElementById(id).value = String(value);
      document.getElementById("real").fire("input");
    },
  };
}

// Text an attacker might put in a cell or a column name.
const hostile = [
  '<img src=x onerror="alert(1)">',
  "<script>alert(2)</script>",
  '"><svg onload=alert(3)>',
  "javascript:alert(4)",
  "__proto__",
  "constructor",
  "=HYPERLINK(\"http://example.invalid\")",
];

// Checks every element the script made: only harmless tags, and nothing from
// the file in any attribute or property that a browser could act on.
function assertOnlyPlainText(page, marker) {
  const allowed = ["option", "tr", "th", "td", "span", "abbr", "li", "div", "input", "button", "textarea"];
  for (const node of page.made) {
    assert.ok(allowed.includes(node.tagName), `the script made a <${node.tagName}>`);
    const places = Object.values(node.attributes).concat(
      ["title", "className", "id", "href", "src", "type", "placeholder"].map((key) => (typeof node[key] === "string" ? node[key] : "")),
    );
    for (const text of places) {
      assert.doesNotMatch(text, /[<>]|javascript:|onerror|onload/i, `file text reached an attribute: ${text}`);
      if (marker) assert.ok(!text.includes(marker), `file text reached an attribute: ${text}`);
    }
  }
}

test("the made-up sample runs through the page with two timestamps", () => {
  const page = openPage();
  page.get("real-sample").fire("click");
  assert.equal(page.get("real-tools").hidden, false);
  assert.match(page.get("real-result").textContent, /^Made-up sample\. \d+ leads read/);
  page.pick("real-mode", "stamps");
  assert.match(page.get("real-result").textContent, /worked out from the two timestamps/);
  assert.match(page.get("real-result").textContent, /4 leads were never answered/);
  assert.match(page.get("real-result").textContent, /1 lead was left out because the first response is before the creation/);
  assert.equal(page.get("real-heat").hidden, false);
  page.pick("real-hours", "business");
  assert.match(page.get("real-hours-help").textContent, /9 am to 5 pm, Monday to Friday/);
  assert.match(page.get("real-result").textContent, /Only business hours are counted/);
  assertOnlyPlainText(page);
});

test("hostile text in timestamp cells and column names is only ever shown as text", () => {
  const page = openPage();
  const rows = [[hostile[0] + "MARK", hostile[1], "created_at", "first_response_at"]];
  hostile.forEach((text, index) => rows.push([text, text, index % 2 ? text : "2026-03-02 09:00", index % 3 ? text : "2026-03-02 09:30"]));
  rows.push(["a", "b", "2026-03-02 10:00", "2026-03-02 10:20"]);
  page.load(rows.map((row) => row.map((cell) => '"' + cell.replace(/"/g, '""') + '"').join(",")).join("\n"));
  for (const mode of ["column", "stamps"]) {
    page.pick("real-mode", mode);
    for (let column = 0; column < 4; column++) {
      page.pick("real-column", column);
      page.pick("real-when", column);
      page.pick("real-created", column);
      page.pick("real-responded", (column + 1) % 4);
      assertOnlyPlainText(page, "MARK");
    }
  }
  // The column name is on the page, as the plain text of an option.
  const shown = page.made.filter((node) => node.text.includes("MARK"));
  assert.ok(shown.length > 0);
  for (const node of shown) assert.equal(node.tagName, "option");
  assert.equal({}.polluted, undefined);
});

test("hostile values in the group by column are shown as plain text in table cells", () => {
  const page = openPage();
  const rows = [["owner" + hostile[0], "created_at", "first_response_at", "response_minutes"]];
  hostile.forEach((text, index) => {
    rows.push([text + "MARK", "2026-03-02 09:00", "2026-03-02 09:3" + index, String(30 + index)]);
    rows.push([text.toUpperCase() + "mark ", "2026-03-02 09:00", "", ""]);
  });
  rows.push(["y".repeat(50000) + "MARK", "2026-03-02 10:00", "2026-03-02 10:20", "20"]);
  page.load(rows.map((row) => row.map((cell) => '"' + cell.replace(/"/g, '""') + '"').join(",")).join("\n"));
  for (const mode of ["column", "stamps"]) {
    page.pick("real-mode", mode);
    page.pick("real-group", 0);
    assert.equal(page.get("real-groups").hidden, false);
    assertOnlyPlainText(page, "MARK");
    const cells = page.get("real-groups-rows").children.map((row) => row.children[0]);
    assert.equal(cells.length, hostile.length + 1);
    for (const cell of cells) {
      assert.equal(cell.tagName, "th");
      assert.equal(cell.children.length, 0);
      assert.ok(cell.text.length <= 63, "a group name is cut to a sane length");
    }
    // The text is there to read, exactly as it was in the file.
    assert.ok(cells.some((cell) => cell.text === hostile[0] + "MARK"));
    // Upper and lower case versions were counted together: 2 leads each, 1 never answered.
    for (const row of page.get("real-groups-rows").children.slice(0, -1)) {
      assert.equal(row.children[1].text, "2");
      assert.equal(row.children[4].text, "1");
    }
    // The column name in the title is plain text too.
    assert.equal(page.get("real-groups-title").textContent, "Response time by owner" + hostile[0]);
    assert.equal(page.get("real-groups-title").children.length, 0);
  }
  // A column number that is not in the file shows nothing.
  page.pick("real-group", 99);
  assert.equal(page.get("real-groups").hidden, true);
  page.pick("real-group", "<script>");
  assert.equal(page.get("real-groups").hidden, true);
  assert.equal({}.leads, undefined);
});

test("a 200,000 row file split by a column with many values stays responsive and shows 20 rows", () => {
  const page = openPage();
  page.load(bigFile());
  page.pick("real-mode", "stamps");
  const start = Date.now();
  page.pick("real-group", 3);
  const ownerMs = Date.now() - start;
  assert.equal(page.get("real-groups-rows").children.length, 20);
  assert.match(page.get("real-groups-note").textContent, /300 values in this column/);
  assert.match(page.get("real-groups-note").textContent, /280 more values with [\d,]+ leads are not shown/);
  // Every row its own group: 200,000 values, still 20 rows on the page.
  const again = Date.now();
  page.pick("real-group", 0);
  const idMs = Date.now() - again;
  assert.equal(page.get("real-groups-rows").children.length, 20);
  assert.match(page.get("real-groups-note").textContent, /200,000 values in this column/);
  assert.ok(ownerMs < 5000, `splitting by owner took ${ownerMs} ms`);
  assert.ok(idMs < 5000, `splitting by lead id took ${idMs} ms`);
});

test("the staffing by hour table is built from numbers the page worked out", () => {
  const page = openPage();
  // Before a file is loaded it shows nothing and says what it needs.
  assert.equal(page.get("staff-hours-wrap").hidden, true);
  assert.match(page.get("staff-hours-note").textContent, /load a CSV/);
  page.get("real-sample").fire("click");
  assert.equal(page.get("staff-hours-wrap").hidden, false);
  assert.match(page.get("staff-hours-note").textContent, /from 2026-03-02 to 2026-03-29\. That is 28 days, taken as 4 weeks\./);
  assert.match(page.get("staff-hours-peak").textContent, /^The block that needs the most reps is \w+day, \d+ [ap]m to \d+ [ap]m: \d+ reps? on at once/);
  const rows = page.get("staff-hours-rows").children;
  assert.equal(rows.length, 7);
  for (const row of rows) {
    assert.equal(row.children.length, 7);
    assert.equal(row.children[0].tagName, "th");
    // Every cell shows its number as text, so the shading is never the only signal.
    for (const cell of row.children.slice(1)) assert.match(cell.children[0].text, /^\d+$/);
  }
  assert.equal(page.get("staff-hours-head").children[0].children.length, 7);
  // The same in two timestamp mode, from the creation column.
  page.pick("real-mode", "stamps");
  assert.equal(page.get("staff-hours-wrap").hidden, false);
  // With no date column there is no span, so nothing is shown.
  page.pick("real-mode", "column");
  page.pick("real-when", -1);
  assert.equal(page.get("staff-hours-wrap").hidden, true);
  assert.equal(page.get("staff-hours-peak").hidden, true);
  // A column that holds no dates: the span cannot be worked out, and the page says so.
  page.pick("real-when", 4);
  assert.equal(page.get("staff-hours-wrap").hidden, true);
  assert.match(page.get("staff-hours-note").textContent, /cannot be worked out\. Nothing is shown/);
  assertOnlyPlainText(page);
});

test("hostile dates and absurd staffing inputs never reach the staffing by hour table", () => {
  const page = openPage();
  const rows = [["created_at" + hostile[0], "first_response_at"]];
  for (let day = 2; day <= 20; day++) rows.push([`2026-03-${String(day).padStart(2, "0")} 10:00`, `2026-03-${String(day).padStart(2, "0")} 10:30`]);
  hostile.forEach((text) => rows.push([text + "MARK", text]));
  rows.push(["2026-03-02 10:00<b>MARK", ""]);
  page.load(rows.map((row) => row.map((cell) => '"' + cell.replace(/"/g, '""') + '"').join(",")).join("\n"));
  page.pick("real-mode", "stamps");
  assert.equal(page.get("staff-hours-wrap").hidden, false);
  assert.match(page.get("staff-hours-note").textContent, /19 leads were counted/);
  assert.match(page.get("staff-hours-note").textContent, new RegExp(hostile.length + 1 + " leads were left off"));
  assertOnlyPlainText(page, "MARK");
  assert.ok(!page.get("staff-hours").textContent.includes("MARK"));
  assert.ok(!page.get("staff-hours-rows").textContent.includes("<"));
  // Staffing inputs beyond their caps give a message and no table.
  for (const [id, value] of [["handleMinutes", "1e9"], ["handleMinutes", "-5"], ["staffShare", "100"], ["staffShare", "abc"]]) {
    const keep = page.get(id).value;
    page.get(id).value = value;
    page.get("extras").fire("input");
    assert.equal(page.get("staff-hours-wrap").hidden, true, `${id} of ${value} should show no table`);
    assert.match(page.get("staff-hours-note").textContent, /must be/);
    page.get(id).value = keep;
  }
  page.get("extras").fire("input");
  assert.equal(page.get("staff-hours-wrap").hidden, false);
});

test("a 200,000 row file fills the staffing by hour table quickly, and typing does not read it again", () => {
  const page = openPage();
  page.load(bigFile());
  const start = Date.now();
  page.pick("real-mode", "stamps");
  const pickMs = Date.now() - start;
  assert.match(page.get("staff-hours-note").textContent, /200,000 leads were counted/);
  assert.equal(page.get("staff-hours-rows").children.length, 7);
  const again = Date.now();
  for (let i = 0; i < 20; i++) {
    page.get("handleMinutes").value = String(5 + i);
    page.get("extras").fire("input");
  }
  const typeMs = Date.now() - again;
  assert.ok(pickMs < 5000, `reading the dates took ${pickMs} ms`);
  assert.ok(typeMs < 1000, `20 changes to a staffing input took ${typeMs} ms`);
});

test("the two timestamp settings only accept the choices on the page", () => {
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  const before = page.get("real-result").textContent;
  // An hour outside the list, or an end before the start, gives a message and no figures.
  page.pick("real-hours", "business");
  page.pick("real-open", "99");
  assert.match(page.get("real-result").textContent, /Business hours must fall between 0 and 24/);
  assert.equal(page.get("real-apply").disabled, true);
  page.pick("real-open", "18");
  assert.match(page.get("real-result").textContent, /end of business hours must be after the start/);
  page.pick("real-open", "9");
  // The same column twice is refused.
  page.pick("real-responded", page.get("real-created").value);
  assert.match(page.get("real-result").textContent, /two different columns/);
  // An unknown mode or hours choice falls back to the default.
  page.pick("real-responded", "3");
  page.pick("real-hours", "<script>");
  assert.equal(page.get("real-result").textContent, before);
  page.pick("real-mode", "<script>");
  assert.match(page.get("real-result").textContent, /leads read/);
});

test("a timestamp cell longer than a date is never read", () => {
  const { parseStamp, responseTimes } = require("../calc.js");
  assert.equal(parseStamp("2026-03-02 09:00" + " ".repeat(30) + "x"), null);
  assert.equal(parseStamp("2026-03-02 09:00".padEnd(100000, "9")), null);
  const times = responseTimes([{ created: "2026-03-02 09:00", responded: "2026-03-02 09:30" + "0".repeat(5000) }]);
  assert.equal(times.badDates, 1);
});

// A 200,000 row file, the most the page reads.
let bigText = "";
function bigFile() {
  if (bigText) return bigText;
  const lines = ["lead_id,created_at,first_response_at,owner,source,response_minutes"];
  const two = (value) => String(value).padStart(2, "0");
  for (let i = 0; i < 200000; i++) {
    const day = 1 + (i % 28);
    const hour = i % 24;
    const wait = (i * 7) % 600;
    const answered = `2026-03-${two(day + Math.floor((hour * 60 + wait) / 1440))} ${two(Math.floor((hour * 60 + wait) / 60) % 24)}:${two(wait % 60)}`;
    lines.push(`L${i},2026-03-${two(day)} ${two(hour)}:00,${i % 50 === 0 ? "" : answered},Rep ${i % 300},Source ${i % 7},${wait}`);
  }
  bigText = lines.join("\n");
  return bigText;
}

test("a 200,000 row file with two timestamps stays responsive", () => {
  const text = bigFile();
  const page = openPage();
  let start = Date.now();
  page.load(text);
  const loadMs = Date.now() - start;
  start = Date.now();
  page.pick("real-mode", "stamps");
  page.pick("real-hours", "business");
  const pickMs = Date.now() - start;
  assert.match(page.get("real-result").textContent, /196,000 response times worked out/);
  assert.match(page.get("real-result").textContent, /4,000 leads were never answered/);
  // Generous limits, so a slow test machine does not fail. A laptop takes well under a second for each.
  assert.ok(loadMs < 5000, `loading took ${loadMs} ms`);
  assert.ok(pickMs < 5000, `two changes of setting took ${pickMs} ms`);
});
