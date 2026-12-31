// Guards the promises in SECURITY.md so a later change cannot quietly break them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const scripts = ["guard.js", "csv.js", "calc.js", "summary.js", "chart.js", "app.js"];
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
  // A link is applied as sent, so the reader also switches the breakdown off and puts a
  // field the link does not carry back to the value the page starts with. Both are fixed
  // values of the page's own, never text from the link.
  assert.match(reader, /byId\("breakdown"\)\.value = "none"/);
  assert.match(reader, /field\.value = typeof field\.defaultValue === "string" \? field\.defaultValue : ""/);
  assert.match(reader, /byId\("currency"\)\.value = knownCode \? code : "USD"/);
  // Nothing else in the reader writes to a field.
  assert.equal(reader.match(/\.value = /g).length, 5);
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
function openPage(options) {
  const vm = require("node:vm");
  // Handlers the script puts on the window, such as the one for a pasted scenario link.
  const windowListeners = {};
  const made = [];
  // Every file the page saves: its name, its text, and the link that saved it.
  const downloads = [];
  const blobs = new Map();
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
    // A click on a download link saves the file it points at.
    click() {
      if (this.tagName === "a") downloads.push({ name: this.download, text: blobs.get(this.href), link: this });
    }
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
    createElementNS(space, tag) {
      assert.equal(space, "http://www.w3.org/2000/svg");
      const node = new Node(String(tag).toLowerCase());
      made.push(node);
      return node;
    },
    execCommand() {
      return false;
    },
  };
  // Form fields start with the values index.html gives them.
  for (const [, id, value] of html.matchAll(/<input\s+id="([^"]+)"[^>]*\svalue="([^"]*)"/g)) {
    document.getElementById(id).value = value;
    document.getElementById(id).defaultValue = value;
  }
  for (const [, id, options] of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const first = options.match(/<option value="([^"]*)"/);
    if (first) document.getElementById(id).value = first[1];
  }
  const window = {
    document,
    location: { hash: (options && options.hash) || "", href: "http://localhost/" },
    history: { replaceState() {} },
    navigator: {},
    setTimeout() {},
    Intl,
    URLSearchParams,
    print() {},
    addEventListener(type, handler) {
      (windowListeners[type] = windowListeners[type] || []).push(handler);
    },
    SpeedToLead: require("../calc.js"),
    SpeedToLeadCsv: require("../csv.js"),
    SpeedToLeadSummary: require("../summary.js"),
    // A download is kept in memory here. Nothing is written to disk.
    Blob: class {
      constructor(parts, options) {
        this.text = parts.join("");
        this.type = options && options.type;
      }
    },
    URL: {
      createObjectURL(blob) {
        const url = "blob:http://localhost/" + (blobs.size + 1);
        blobs.set(url, blob.text);
        return url;
      },
      revokeObjectURL() {},
    },
    FileReader: class {
      readAsText(file) {
        this.result = file.text;
        this.onload();
      }
    },
  };
  window.window = window;
  // The real chart script draws the bucket bars. The line chart needs a real
  // layout to measure, so it stays switched off here.
  const context = vm.createContext(window);
  vm.runInContext(read("chart.js"), context);
  window.SpeedToLeadChart = { setCurrency() {}, draw() {}, drawBuckets: window.SpeedToLeadChart.drawBuckets };
  vm.runInContext(read("app.js"), context);
  return {
    made,
    downloads,
    get: (id) => document.getElementById(id),
    // Types a value into a field of the main form.
    type(id, value) {
      document.getElementById(id).value = String(value);
      document.getElementById("inputs").fire("input");
    },
    // Pastes a scenario link into the address bar of the open tab.
    paste(hash) {
      window.location.hash = hash;
      (windowListeners.hashchange || []).forEach((handler) => handler());
    },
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
  const allowed = ["option", "tr", "th", "td", "span", "abbr", "li", "div", "input", "button", "textarea", "svg", "rect", "a"];
  for (const node of page.made) {
    assert.ok(allowed.includes(node.tagName), `the script made a <${node.tagName}>`);
    // The only link the script makes is a download of a file it built itself, under a fixed name.
    if (node.tagName === "a") {
      assert.match(node.href, /^blob:/);
      assert.match(node.download, /^[a-z-]+\.csv$/);
      assert.equal(node.text, "");
    }
    // A bar is drawn from numbers only.
    if (node.tagName === "rect") for (const key of ["x", "y", "width", "height"]) assert.match(node.attributes[key], /^\d+(\.\d+)?$/);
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

// Time zone setting, response time buckets, and CSV downloads

test("every control on the page has a label, and every button has words on it", () => {
  const ids = [...html.matchAll(/<(?:input|select)\s+id="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(ids.includes("real-zone"));
  for (const id of ids) assert.ok(html.includes(`<label for="${id}">`), `${id} has no label`);
  // Each input and select opens with its id, so the list above misses none.
  assert.equal(ids.length, [...html.matchAll(/<(?:input|select)\b/g)].length);
  const buttons = [...html.matchAll(/<button\b[^>]*>([^<]*)<\/button>/g)];
  assert.equal(buttons.length, [...html.matchAll(/<button\b/g)].length);
  for (const [tag, words] of buttons) {
    assert.match(tag, /type="button"/);
    assert.ok(words.trim().length > 3, `${tag} has no words`);
  }
  for (const id of ["real-buckets-save", "real-groups-save", "staff-hours-save"]) assert.match(html, new RegExp(`<button type="button" id="${id}" class="button"`));
});

test("the time zone help says it is a fixed offset that ignores daylight saving", () => {
  const help = html.match(/<p class="help" id="real-zone-help">([\s\S]*?)<\/p>/)[1].replace(/\s+/g, " ");
  assert.match(help, /This is a fixed offset\. It does not follow daylight saving changes\./);
  assert.match(html, /<select id="real-zone" aria-describedby="real-zone-help">\s*<option value="written">As written in the file<\/option>\s*<\/select>/);
});

test("the time zone picker moves business hours, the grid, and staffing by hour", () => {
  const page = openPage();
  const zones = page.get("real-zone").children;
  assert.equal(zones.length, 53);
  for (const option of zones) {
    assert.equal(option.tagName, "option");
    assert.match(option.text, /^UTC[+-]\d\d:(00|30)$/);
    assert.match(option.value, /^-?\d{1,3}$/);
  }
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  page.pick("real-hours", "business");
  const written = {
    result: page.get("real-result").textContent,
    peak: page.get("staff-hours-peak").textContent,
    slowest: page.get("real-heat-slowest").textContent,
    grid: page.get("real-heat-rows").textContent,
    staff: page.get("staff-hours-rows").textContent,
    buckets: page.get("real-buckets").textContent,
  };
  assert.match(written.result, /Median 29 min/);
  assert.match(written.peak, /Friday, 8 am to 12 pm/);
  assert.doesNotMatch(written.result + page.get("staff-hours-note").textContent + page.get("real-heat-note").textContent, /UTC/);

  page.pick("real-zone", "-300");
  assert.match(page.get("real-result").textContent, /Times were moved to UTC-05:00, a fixed offset that does not follow daylight saving changes\./);
  assert.doesNotMatch(page.get("real-result").textContent, /Median 29 min/);
  // The same leads, five hours earlier on the clock.
  assert.match(page.get("staff-hours-peak").textContent, /Friday, 4 am to 8 am/);
  assert.match(page.get("staff-hours-note").textContent, /from 2026-03-01 to 2026-03-29/);
  assert.match(page.get("staff-hours-note").textContent, /Times were moved to UTC-05:00/);
  assert.match(page.get("real-heat-note").textContent, /Times were moved to UTC-05:00/);
  assert.notEqual(page.get("real-heat-rows").textContent, written.grid);
  assert.notEqual(page.get("staff-hours-rows").textContent, written.staff);
  assert.notEqual(page.get("real-buckets").textContent, written.buckets);
  // No lead is lost or gained by the move.
  assert.match(page.get("real-result").textContent, /^Made-up sample\. 359 response times/);
  assert.match(page.get("staff-hours-note").textContent, /364 leads were counted/);

  // With every hour counted, the response times do not depend on the zone.
  page.pick("real-hours", "all");
  const moved = page.get("real-buckets").textContent;
  page.pick("real-zone", "written");
  assert.equal(page.get("real-buckets").textContent, moved);

  // Back to "as written", and anything that is not on the list, gives the first result again.
  page.pick("real-hours", "business");
  for (const value of ["written", "<script>", "15", "99999", "-0", "", "javascript:alert(1)", "__proto__"]) {
    page.pick("real-zone", "-300");
    page.pick("real-zone", value);
    assert.equal(page.get("real-result").textContent, written.result, `${value} should mean as written`);
    assert.equal(page.get("staff-hours-peak").textContent, written.peak);
    assert.equal(page.get("real-heat-slowest").textContent, written.slowest);
    assert.equal(page.get("real-heat-rows").textContent, written.grid);
  }
  // One column of response times: the arrival column moves too.
  page.pick("real-mode", "column");
  const columnGrid = page.get("real-heat-rows").textContent;
  page.pick("real-zone", "330");
  assert.notEqual(page.get("real-heat-rows").textContent, columnGrid);
  assert.match(page.get("staff-hours-peak").textContent, /Thursday, 4 pm to 8 pm/);
  assertOnlyPlainText(page);
});

test("the buckets show as a table and as bars, with never answered leads when two timestamps are used", () => {
  const page = openPage();
  // The buckets sit inside the file tools, which index.html keeps hidden until a file is loaded.
  assert.match(html, /<div id="real-tools" hidden>[\s\S]*<div id="real-buckets-box">[\s\S]*<p id="real-result"/);
  page.get("real-sample").fire("click");
  assert.equal(page.get("real-buckets-box").hidden, false);
  const table = () => page.get("real-buckets").children.map((row) => row.children.map((cell) => cell.text));
  // One column of response times: six buckets, and no never answered row.
  let rows = table();
  assert.deepEqual(rows.map((row) => row[0]), ["5 min or less", "5 to 30 min", "30 to 60 min", "1 to 4 hr", "4 to 24 hr", "Over 24 hr"]);
  assert.equal(rows.reduce((sum, row) => sum + Number(row[1]), 0), 361);
  assert.match(page.get("real-buckets-note").textContent, /^Each share is of the 361 leads counted, every lead with a response time\./);

  page.pick("real-mode", "stamps");
  rows = table();
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[6], ["Never answered", "4", "1.1%"]);
  assert.equal(rows.reduce((sum, row) => sum + Number(row[1]), 0), 363);
  assert.match(page.get("real-buckets-note").textContent, /^Each share is of the 363 leads counted: 359 answered and 4 never answered\./);
  for (const row of rows) assert.match(row[2], /^\d+(\.\d)?%$/);
  for (const row of page.get("real-buckets").children) assert.equal(row.children[0].tagName, "th");

  // The bars: one line for each row of the table, the same words, and a length that is only a number.
  const chart = page.get("real-bucket-chart");
  assert.match(html, /<div id="real-bucket-chart" class="bucket-chart" role="img"><\/div>/);
  assert.equal(chart.children.length, 7);
  const label = chart.attributes["aria-label"];
  assert.match(label, /^Bar chart of leads by response time\. 5 min or less: \d+ leads, [\d.]+%\./);
  assert.match(label, /Never answered: 4 leads, 1\.1%\. The table above has the same figures\.$/);
  chart.children.forEach((line, index) => {
    const [name, bar, value] = line.children;
    assert.equal(name.text, rows[index][0]);
    assert.equal(value.text, rows[index][2]);
    assert.equal(bar.tagName, "svg");
    assert.equal(bar.attributes["aria-hidden"], "true");
    assert.equal(bar.attributes.viewBox, "0 0 100 10");
    const [track, fill] = bar.children;
    assert.equal(track.attributes.width, "100");
    const width = Number(fill.attributes.width);
    assert.ok(width >= 0 && width <= 100);
    // A bucket with leads always shows something, and an empty one shows nothing.
    assert.equal(width > 0, Number(rows[index][1]) > 0);
    assert.equal(fill.attributes.class, index === 6 ? "bucket-fill bucket-fill-never" : "bucket-fill");
    for (const node of [line, name, bar, track, fill, value]) assert.equal(node.attributes.style, undefined);
  });
  // The largest bucket fills the bar.
  const largest = rows.reduce((best, row) => Math.max(best, Number(row[1])), 0);
  const full = chart.children.filter((line) => line.children[1].children[1].attributes.width === "100");
  assert.equal(full.length, 1);
  assert.equal(full[0].children[0].text, rows.find((row) => Number(row[1]) === largest)[0]);

  // Settings that give no response times hide the table, the bars, and the download.
  page.pick("real-responded", page.get("real-created").value);
  assert.equal(page.get("real-buckets-box").hidden, true);
  assert.equal(page.get("real-buckets").children.length, 0);
  assertOnlyPlainText(page);
});

test("a file where nobody was answered still shows its never answered leads", () => {
  const page = openPage();
  page.load("created_at,first_response_at\n2026-03-02 09:00,\n2026-03-03 09:00,\n2026-03-04 09:00,\n");
  page.pick("real-mode", "stamps");
  assert.equal(page.get("real-buckets-box").hidden, false);
  const rows = page.get("real-buckets").children.map((row) => row.children.map((cell) => cell.text));
  assert.deepEqual(rows[6], ["Never answered", "3", "100%"]);
  assert.deepEqual(rows[0], ["5 min or less", "0", "0%"]);
  assert.equal(page.get("real-apply").disabled, true);
});

test("the bar drawing takes its length from a number and its words as plain text", () => {
  const page = openPage();
  const vm = require("node:vm");
  const made = [];
  const node = (tag) => {
    const item = { tagName: tag, attributes: {}, children: [], text: "", className: "" };
    item.setAttribute = (name, value) => (item.attributes[name] = String(value));
    item.appendChild = (child) => item.children.push(child);
    Object.defineProperty(item, "textContent", { set: (value) => ((item.children = []), (item.text = String(value))) });
    made.push(item);
    return item;
  };
  const context = { document: { createElement: node, createElementNS: (space, tag) => node(tag) }, Intl };
  vm.runInNewContext(read("chart.js"), context);
  const box = node("div");
  const rows = hostile.map((text, index) => ({ label: text, value: text, share: [0.5, -3, 99, NaN, "0.25<b>", Infinity, 0.004][index], never: index === 1 }));
  context.SpeedToLeadChart.drawBuckets(box, rows, hostile.join(" "));
  assert.equal(box.children.length, hostile.length);
  const widths = box.children.map((line) => line.children[1].children[1].attributes.width);
  assert.deepEqual(widths, ["50", "0", "100", "0", "0", "0", "1"]);
  for (const item of made) {
    assert.ok(["div", "span", "svg", "rect"].includes(item.tagName));
    // Hostile words are only ever text, or the label a screen reader speaks.
    for (const [name, value] of Object.entries(item.attributes)) if (name !== "aria-label") assert.doesNotMatch(value, /[<>]|javascript:|=HYPERLINK/);
    assert.doesNotMatch(item.className, /[<>]/);
  }
  assert.equal(box.children[0].children[0].text, hostile[0]);
  assert.equal(box.children[0].children[0].children.length, 0);
  assert.ok(page.made.length > 0);
});

test("the three downloads are built by the page, under fixed names, from what the tables show", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  // Nothing to save before a file is loaded.
  for (const id of ["real-buckets-save", "real-groups-save", "staff-hours-save"]) page.get(id).fire("click");
  assert.equal(page.downloads.length, 0);
  assert.equal(page.get("staff-hours-save").disabled, true);

  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  page.pick("real-group", 4);
  assert.equal(page.get("staff-hours-save").disabled, false);
  assert.equal(page.get("real-groups-save").disabled, false);
  page.get("real-buckets-save").fire("click");
  page.get("real-groups-save").fire("click");
  page.get("staff-hours-save").fire("click");
  assert.deepEqual(page.downloads.map((file) => file.name), ["response-time-buckets.csv", "response-time-by-group.csv", "staffing-by-hour.csv"]);
  for (const file of page.downloads) {
    assert.match(file.link.href, /^blob:/);
    assert.equal(file.text.charCodeAt(0), 0xfeff);
    assert.equal(parse(file.text).ok, true);
  }
  assert.equal(page.get("real-buckets-save-status").textContent, "Saved response-time-buckets.csv with 7 rows.");
  assert.equal(page.get("real-groups-save-status").textContent, "Saved response-time-by-group.csv with 5 rows.");
  assert.equal(page.get("staff-hours-save-status").textContent, "Saved staffing-by-hour.csv with 42 rows.");

  // Each file holds the figures its table shows.
  const buckets = parse(page.downloads[0].text);
  assert.deepEqual(buckets.headers, ["Answered in", "Leads", "Share (%)"]);
  page.get("real-buckets").children.forEach((row, index) => {
    assert.equal(buckets.rows[index][0], row.children[0].text);
    assert.equal(buckets.rows[index][1], row.children[1].text);
    assert.equal(buckets.rows[index][2] + "%", row.children[2].text);
  });
  const groups = parse(page.downloads[1].text);
  assert.deepEqual(groups.headers, ["owner", "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"]);
  page.get("real-groups-rows").children.forEach((row, index) => {
    assert.equal(groups.rows[index][0], row.children[0].text);
    assert.equal(groups.rows[index][1], row.children[1].text);
    assert.equal(groups.rows[index][3], row.children[4].text);
  });
  const staff = parse(page.downloads[2].text);
  const shown = page.get("staff-hours-rows").children.flatMap((row) => row.children.slice(1).map((cell) => cell.children[0].text));
  assert.deepEqual(staff.rows.map((row) => row[5]), shown);
  assert.deepEqual(staff.rows[0].slice(0, 3), ["Monday", "0", "4"]);

  // A saved line is cleared when the table changes, and a table that is not shown cannot be saved.
  page.pick("real-group", -1);
  assert.equal(page.get("real-groups-save-status").textContent, "");
  page.get("real-groups-save").fire("click");
  page.pick("real-mode", "column");
  page.pick("real-when", -1);
  assert.equal(page.get("staff-hours-save").disabled, true);
  page.get("staff-hours-save").fire("click");
  assert.equal(page.downloads.length, 3);
  assertOnlyPlainText(page);
});

test("a download keeps hostile and formula-like file text as plain text", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  const formulas = hostile.concat(["+1+1", "-2+3", "@SUM(A1)", "\t=1+1", "=cmd|' /C calc'!A0"]);
  const rows = [["=owner" + hostile[0], "created_at", "first_response_at"]];
  for (let day = 2; day <= 15; day++) rows.push(["ok", `2026-03-${String(day).padStart(2, "0")} 10:00`, `2026-03-${String(day).padStart(2, "0")} 10:30`]);
  formulas.forEach((text, index) => rows.push([text, "2026-03-02 09:00", "2026-03-02 09:3" + (index % 10)]));
  page.load(rows.map((row) => row.map((cell) => '"' + cell.replace(/"/g, '""') + '"').join(",")).join("\n"));
  page.pick("real-mode", "stamps");
  page.pick("real-group", 0);
  page.get("real-groups-save").fire("click");
  page.get("real-buckets-save").fire("click");
  page.get("staff-hours-save").fire("click");
  assert.equal(page.downloads.length, 3);
  for (const file of page.downloads) {
    // The name is one of three fixed names, whatever the file's columns are called.
    assert.match(file.name, /^(response-time-by-group|response-time-buckets|staffing-by-hour)\.csv$/);
    const back = parse(file.text);
    assert.equal(back.ok, true);
    for (const row of [back.headers].concat(back.rows)) {
      for (const cell of row) assert.doesNotMatch(cell, /^[=+\-@\t\r]/, `${JSON.stringify(cell)} could run as a formula`);
    }
  }
  const groups = parse(page.downloads[0].text);
  assert.equal(groups.headers[0], "'=owner" + hostile[0]);
  const names = groups.rows.map((row) => row[0]);
  assert.equal(names.length, formulas.length + 1);
  assert.ok(names.includes("'=HYPERLINK(\"http://example.invalid\")"));
  assert.ok(names.includes("'+1+1"));
  assert.ok(names.includes("'@SUM(A1)"));
  assert.ok(names.includes("'=cmd|' /C calc'!A0"));
  assert.ok(names.includes("__proto__"));
  // Only the breakdown holds text from the file. The other two are the page's own words and numbers.
  for (const file of page.downloads.slice(1)) for (const text of formulas.concat(["owner"])) assert.ok(!file.text.includes(text));
  assertOnlyPlainText(page, "MARK");
  assert.equal({}.polluted, undefined);
});

test("every download goes through the safe CSV writer and one save function", () => {
  const app = read("app.js");
  const blobs = [...app.matchAll(/new Blob\(([^\n]*)/g)].map((m) => m[1]);
  assert.equal(blobs.length, 1);
  assert.match(blobs[0], /SpeedToLeadCsv\.serialize\(rows\)/);
  assert.equal([...app.matchAll(/\.download = /g)].length, 1);
  assert.equal([...app.matchAll(/createObjectURL\(/g)].length, 1);
  assert.match(app, /revokeObjectURL\(url\)/);
  // The ten calls, each with a fixed file name.
  const saves = [...app.matchAll(/saveCsv\((?!rows, fileName)[^\n]*?, "([^"]+)", "[a-z-]+"\);/g)].map((m) => m[1]);
  assert.deepEqual(saves, [
    "response-time-buckets.csv",
    "response-time-by-group.csv",
    "response-time-by-second-group.csv",
    "response-time-by-both-groups.csv",
    "follow-up-touches.csv",
    "staffing-by-hour.csv",
    "leads-that-missed-target.csv",
    "response-time-by-day-and-hour.csv",
    "coverage-gaps.csv",
    "response-time-by-week.csv",
  ]);
  assert.equal([...app.matchAll(/saveCsv\(/g)].length, 11);
  assert.doesNotMatch(app, /data:text|encodeURIComponent/);
  for (const name of scripts) assert.doesNotMatch(read(name), /window\.open|\.open\(|document\.domain|postMessage|showSaveFilePicker/, `${name} opens a window or talks to one`);
});

test("the full breakdown of a 200,000 row file downloads quickly", () => {
  const page = openPage();
  page.load(bigFile());
  page.pick("real-mode", "stamps");
  page.pick("real-zone", "-480");
  page.pick("real-group", 0);
  const start = Date.now();
  page.get("real-groups-save").fire("click");
  page.get("real-buckets-save").fire("click");
  page.get("staff-hours-save").fire("click");
  const saveMs = Date.now() - start;
  // The page shows 20 rows. The file has every value.
  assert.equal(page.get("real-groups-rows").children.length, 20);
  assert.equal(page.downloads[0].text.split("\r\n").length, 200001);
  assert.match(page.get("real-groups-note").textContent, /The download has every value\./);
  assert.match(page.get("real-groups-save-status").textContent, /with 200,000 rows\./);
  assert.ok(saveMs < 5000, `three downloads took ${saveMs} ms`);
});

test("no file in the project has a long dash, and the styles for the new parts set no fixed pixel widths", () => {
  for (const name of scripts.concat(["index.html", "style.css", "README.md", "SECURITY.md", "test/calc.test.js", "test/csv.test.js", "test/security.test.js", "test/summary.test.js"])) {
    assert.ok(!read(name).includes(String.fromCharCode(0x2014)), `${name} has a long dash`);
  }
  const css = read("style.css");
  const part = css.slice(css.indexOf("/* Response time buckets"), css.indexOf("/* Breakdown by rep or source"));
  assert.ok(part.length > 0);
  assert.match(part, /\.bucket-row\s*\{[^}]*grid-template-columns: [^;]*minmax\(/);
  assert.match(part, /\.downloads\s*\{[^}]*flex-wrap: wrap/);
  assert.doesNotMatch(part, /\d{3,}px|min-width/);
});

// Picked work days, clock time beside business hours time, the leads that
// missed the target, the grid download, and the weeks

test("work days can be picked one by one, and business hours time is set beside clock time", () => {
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  // With every hour counted there is nothing to set side by side.
  assert.equal(page.get("real-clock").hidden, true);
  page.pick("real-hours", "business");
  assert.equal(page.get("real-clock").hidden, false);
  assert.equal(page.get("real-day-fields").hidden, true);
  const rows = () => page.get("real-clock-rows").children.map((row) => row.children.map((cell) => cell.text));
  assert.deepEqual(rows(), [
    ["Median", "29 min", "47 min"],
    ["Average", "40 min", "8.6 hr"],
    ["Slowest tenth start at", "1.5 hr", "1.3 days"],
    ["Answered within 5 min", "7.8%", "3.6%"],
  ]);
  assert.match(page.get("real-clock-note").textContent, /the same 359 leads/);
  assert.match(page.get("real-clock-note").textContent, /9 am to 5 pm, Monday to Friday/);
  assert.match(page.get("real-result").textContent, /Median 29 min.*These figures are in business hours time\./);

  // Picking the days: Monday to Saturday counts Saturday mornings too.
  for (let day = 0; day < 7; day++) page.get("real-day-" + day).checked = day < 6;
  page.pick("real-days", "custom");
  assert.equal(page.get("real-day-fields").hidden, false);
  assert.match(page.get("real-hours-help").textContent, /9 am to 5 pm, Monday, Tuesday, Wednesday, Thursday, Friday and Saturday, counts/);
  assert.deepEqual(rows()[0], ["Median", "31 min", "47 min"]);
  // The clock column does not move with the days.
  assert.deepEqual(rows().map((row) => row[2]), ["47 min", "8.6 hr", "1.3 days", "3.6%"]);
  // The same five days picked by hand give the same figures as the ready-made choice.
  for (let day = 0; day < 7; day++) page.get("real-day-" + day).checked = day < 5;
  page.pick("real-days", "custom");
  assert.deepEqual(rows()[0], ["Median", "29 min", "47 min"]);
  // One day, and then none.
  for (let day = 0; day < 7; day++) page.get("real-day-" + day).checked = day === 2;
  page.pick("real-days", "custom");
  assert.match(page.get("real-hours-help").textContent, /Wednesday only, counts/);
  assert.equal(page.get("real-apply").disabled, false);
  for (let day = 0; day < 7; day++) page.get("real-day-" + day).checked = false;
  page.pick("real-days", "custom");
  assert.equal(page.get("real-result").textContent, "Pick at least one work day.");
  assert.equal(page.get("real-apply").disabled, true);
  assert.equal(page.get("real-clock").hidden, true);
  assert.equal(page.get("real-missed").hidden, true);
  // A tick box holding anything but a plain yes is a day off, and an unknown choice of days is Monday to Friday.
  for (let day = 0; day < 7; day++) page.get("real-day-" + day).checked = "<script>";
  page.pick("real-days", "custom");
  assert.equal(page.get("real-result").textContent, "Pick at least one work day.");
  page.pick("real-days", "<script>");
  assert.deepEqual(rows()[0], ["Median", "29 min", "47 min"]);
  // Back to every hour, and the table goes away.
  page.pick("real-hours", "all");
  assert.equal(page.get("real-clock").hidden, true);
  assert.equal(page.get("real-clock-rows").children.length, 0);
  assertOnlyPlainText(page);
});

test("the page has a tick box for each day of the week, Monday to Friday ticked", () => {
  const boxes = [...html.matchAll(/<input id="real-day-(\d)" type="checkbox"( checked)? \/>\s*<label for="real-day-\d">([A-Za-z]+)<\/label>/g)];
  assert.deepEqual(boxes.map((m) => m[3]), ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
  assert.deepEqual(boxes.map((m) => m[1]), ["0", "1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(boxes.map((m) => !!m[2]), [true, true, true, true, true, false, false]);
  assert.match(html, /<div class="checks" role="group" aria-labelledby="real-day-title">/);
  for (const id of ["real-missed-save", "real-heat-save", "real-trend-save"]) assert.match(html, new RegExp(`<button type="button" id="${id}" class="button" disabled>`));
  // The new tables are named and sit in a box that can scroll on its own.
  for (const id of ["real-clock", "real-missed", "real-trend"]) {
    assert.match(html, new RegExp(`<table id="${id}-table"[^>]* aria-labelledby="${id}-title" aria-describedby="${id}-note">`));
    assert.match(html, new RegExp(`class="table-wrap" tabindex="0" role="region" aria-labelledby="${id}-title"`));
  }
});

test("the leads that missed the target are listed slowest first, 20 on the page and all in the download", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  // Nothing to show or save before a file is loaded.
  page.get("real-missed-save").fire("click");
  assert.equal(page.downloads.length, 0);
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  // The sample's owner column is picked by name. Turn it off to see the plain list first.
  assert.equal(page.get("real-group").value, "4");
  page.pick("real-group", -1);
  assert.equal(page.get("real-missed").hidden, false);
  assert.equal(page.get("real-missed-count").textContent, "350 of 363 leads missed the 5 min target, which is 96.4%: 346 answered late and 4 never answered.");
  const shown = () => page.get("real-missed-rows").children.map((row) => row.children.map((cell) => cell.text));
  const titles = () => page.get("real-missed-head").children[0].children.map((cell) => cell.text);
  assert.deepEqual(titles(), ["Row", "Response time", "Late by"]);
  assert.equal(shown().length, 20);
  // The four leads the sample leaves unanswered come first, by their row in the file.
  assert.deepEqual(shown().slice(0, 4), [
    ["76", "Never answered", "Not known"],
    ["161", "Never answered", "Not known"],
    ["246", "Never answered", "Not known"],
    ["302", "Never answered", "Not known"],
  ]);
  assert.match(page.get("real-missed-note").textContent, /The first 20 are shown\. The download has all 350\./);
  assert.match(page.get("real-missed-note").textContent, /counting the header as row 1/);

  // With a group column, each lead carries its value.
  page.pick("real-group", 4);
  assert.deepEqual(titles(), ["Row", "owner", "Response time", "Late by"]);
  assert.match(shown()[0][1], /^Rep [A-E]$/);
  page.get("real-missed-save").fire("click");
  assert.equal(page.downloads.length, 1);
  assert.equal(page.downloads[0].name, "leads-that-missed-target.csv");
  assert.equal(page.get("real-missed-save-status").textContent, "Saved leads-that-missed-target.csv with 350 rows.");
  const file = parse(page.downloads[0].text);
  assert.deepEqual(file.headers, ["Row in file", "owner", "Status", "Response time (minutes)", "Late by (minutes)"]);
  assert.equal(file.rows.length, 350);
  // The page shows the top of the file, in the same order.
  shown().forEach((row, index) => {
    assert.equal(file.rows[index][0], row[0]);
    assert.equal(file.rows[index][1], row[1]);
  });
  const waits = file.rows.filter((row) => row[2] === "Answered late").map((row) => Number(row[3]));
  assert.equal(waits.length, 346);
  for (let i = 1; i < waits.length; i++) assert.ok(waits[i - 1] >= waits[i]);
  for (const row of file.rows.filter((line) => line[2] === "Answered late")) {
    assert.ok(Number(row[3]) > 5);
    assert.equal(Number(row[4]), Math.round((Number(row[3]) - 5) * 100) / 100);
  }
  // Each row number points at that lead in the sample: its own response time column agrees.
  const sample = parse(sampleText());
  for (const row of file.rows.filter((line) => line[2] === "Answered late")) assert.equal(sample.rows[Number(row[0]) - 2][6], row[3]);
  for (const row of file.rows.filter((line) => line[2] === "Never answered")) assert.equal(sample.rows[Number(row[0]) - 2][3], "");

  // The list follows the target and the business hours setting.
  page.get("targetMinutes").value = "60";
  page.get("inputs").fire("input");
  assert.match(page.get("real-missed-count").textContent, /missed the 1 hr target/);
  assert.equal(page.get("real-missed-save-status").textContent, "");
  page.pick("real-hours", "business");
  assert.match(page.get("real-missed-note").textContent, /in business hours time/);
  page.get("real-missed-save").fire("click");
  assert.deepEqual(parse(page.downloads[1].text).headers.slice(3), ["Response time (business minutes)", "Late by (business minutes)"]);
  // With no target there is no list, and nothing to save.
  page.get("targetMinutes").value = "";
  page.pick("real-hours", "all");
  assert.match(page.get("real-missed-count").textContent, /Set a target response time/);
  assert.equal(page.get("real-missed-save").disabled, true);
  page.get("real-missed-save").fire("click");
  assert.equal(page.downloads.length, 2);
  assertOnlyPlainText(page);
});

// The text of the made-up sample. The page builds it in one function, which
// is run here on its own to get the same rows.
function sampleText() {
  const { serialize } = require("../csv.js");
  const vm = require("node:vm");
  const source = read("app.js");
  const start = source.indexOf("  function sampleCsv() {");
  const end = source.indexOf('  byId("real-sample")', start);
  assert.ok(start > 0 && end > start);
  const build = vm.runInNewContext("(function () {" + source.slice(start, end) + "return sampleCsv; })()", { window: { SpeedToLeadCsv: { serialize } }, Date, Math });
  return build();
}

test("a file where every lead met the target says so and has nothing to download", () => {
  const page = openPage();
  page.load("created_at,first_response_at\n2026-03-02 09:00,2026-03-02 09:03\n2026-03-03 09:00,2026-03-03 09:05\n");
  page.pick("real-mode", "stamps");
  assert.equal(page.get("real-missed-count").textContent, "No lead missed the 5 min target, out of 2 leads checked.");
  assert.equal(page.get("real-missed-wrap").hidden, true);
  assert.equal(page.get("real-missed-rows").children.length, 0);
  assert.equal(page.get("real-missed-save").disabled, true);
  page.get("real-missed-save").fire("click");
  assert.equal(page.downloads.length, 0);
});

test("the day by hour grid shades with class names only and downloads what it shows", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  page.get("real-heat-save").fire("click");
  assert.equal(page.downloads.length, 0);
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  assert.equal(page.get("real-heat-save").disabled, false);
  const cells = page.get("real-heat-rows").children.flatMap((row) => row.children.slice(1));
  assert.equal(cells.length, 168);
  for (const cell of cells) {
    // Shading is a class from a fixed list. No cell carries a style or a color of its own.
    assert.match(cell.className, /^heat-(none|[0-5])$/);
    assert.equal(cell.style, undefined);
    assert.equal(cell.attributes.style, undefined);
    assert.equal(cell.children.length, 2);
    assert.equal(cell.children[1].className, "sr-only");
    assert.ok(cell.children[1].text.length > 0);
  }
  page.get("real-heat-save").fire("click");
  assert.equal(page.downloads[0].name, "response-time-by-day-and-hour.csv");
  assert.equal(page.get("real-heat-save-status").textContent, "Saved response-time-by-day-and-hour.csv with 168 rows.");
  const file = parse(page.downloads[0].text);
  // The form has a target, so the file also says how each hour did against it.
  assert.deepEqual(file.headers, ["Day", "Hour", "Leads", "Median (minutes)", "Never answered", "Within target", "Within target (%)"]);
  assert.equal(file.rows.length, 168);
  // Each row of the file is the cell at that day and hour: an empty cell has no median.
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  let leads = 0;
  file.rows.forEach((row, index) => {
    const day = Math.floor(index / 24);
    const hour = index % 24;
    assert.equal(row[0], days[day]);
    assert.equal(row[1], String(hour));
    const cell = page.get("real-heat-rows").children[hour].children[day + 1];
    assert.equal(row[2] === "0", cell.className === "heat-none");
    assert.equal(row[3] === "", cell.className === "heat-none");
    leads += Number(row[2]);
  });
  assert.match(page.get("real-heat-note").textContent, new RegExp("^" + leads + " leads placed on the grid"));
  // The file follows the time zone setting, and is gone when the grid is.
  page.pick("real-zone", "-300");
  assert.equal(page.get("real-heat-save-status").textContent, "");
  page.get("real-heat-save").fire("click");
  assert.notEqual(page.downloads[1].text, page.downloads[0].text);
  page.pick("real-mode", "column");
  page.pick("real-when", -1);
  assert.equal(page.get("real-heat-save").disabled, true);
  page.get("real-heat-save").fire("click");
  assert.equal(page.downloads.length, 2);
  const css = read("style.css");
  for (let band = 0; band <= 5; band++) assert.match(css, new RegExp(`\\.heat-${band}\\s*\\{`));
  assertOnlyPlainText(page);
});

test("the weeks show as a table with a line on the change, and download as shown", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  page.get("real-trend-save").fire("click");
  assert.equal(page.downloads.length, 0);
  page.get("real-sample").fire("click");
  // One column of response times, with the arrival column the page picked.
  assert.equal(page.get("real-trend").hidden, false);
  page.pick("real-mode", "stamps");
  const shown = () => page.get("real-trend-rows").children.map((row) => row.children.map((cell) => cell.text));
  assert.deepEqual(shown().map((row) => row[0]), ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23"]);
  assert.equal(shown().reduce((sum, row) => sum + Number(row[1]), 0), 363);
  assert.deepEqual(shown().map((row) => row[4]), ["1", "1", "1", "1"]);
  assert.match(page.get("real-trend-change").textContent, /^The median went from .+ in the week of 2026-03-02 to .+ in the week of 2026-03-23\.$/);
  assert.match(page.get("real-trend-note").textContent, /^4 weeks, oldest first\. A week runs Monday to Sunday/);
  page.get("real-trend-save").fire("click");
  assert.equal(page.downloads[0].name, "response-time-by-week.csv");
  assert.equal(page.get("real-trend-save-status").textContent, "Saved response-time-by-week.csv with 4 rows.");
  const file = parse(page.downloads[0].text);
  assert.deepEqual(file.headers, ["Week starting (Monday)", "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"]);
  shown().forEach((row, index) => {
    assert.equal(file.rows[index][0], row[0]);
    assert.equal(file.rows[index][1], row[1]);
    assert.equal(file.rows[index][3], row[4]);
    assert.equal(file.rows[index][5] + "%", row[3]);
  });
  // Business hours change the medians, and the note says so.
  const before = shown().map((row) => row[2]);
  page.pick("real-hours", "business");
  assert.notDeepEqual(shown().map((row) => row[2]), before);
  assert.match(page.get("real-trend-note").textContent, /Medians are in business hours time\./);
  // With no arrival column there are no weeks and nothing to save.
  page.pick("real-mode", "column");
  page.pick("real-when", -1);
  assert.equal(page.get("real-trend").hidden, true);
  assert.equal(page.get("real-trend-save").disabled, true);
  page.get("real-trend-save").fire("click");
  assert.equal(page.downloads.length, 1);
  // A column that holds no dates gives a plain message.
  page.pick("real-when", 0);
  assert.equal(page.get("real-trend").hidden, false);
  assert.match(page.get("real-trend-change").textContent, /No dates in that column could be read/);
  assert.equal(page.get("real-trend-save").disabled, true);
  assertOnlyPlainText(page);
});

test("hostile file text in the new tables and downloads stays plain text", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  const formulas = hostile.concat(["+1+1", "-2+3", "@SUM(A1)", "\t=1+1", "=cmd|' /C calc'!A0"]);
  const rows = [["=owner" + hostile[0] + "MARK", "created_at" + hostile[2], "first_response_at"]];
  for (let day = 2; day <= 15; day++) rows.push(["okMARK", `2026-03-${String(day).padStart(2, "0")} 10:00`, `2026-03-${String(day).padStart(2, "0")} 10:30`]);
  formulas.forEach((text, index) => rows.push([text + "MARK", "2026-03-02 09:00", "2026-03-02 09:3" + (index % 10)]));
  hostile.forEach((text) => rows.push(["okMARK", text, text]));
  rows.push(["=never()MARK", "2026-03-03 09:00", ""]);
  page.load(rows.map((row) => row.map((cell) => '"' + cell.replace(/"/g, '""') + '"').join(",")).join("\n"));
  page.pick("real-mode", "stamps");
  page.pick("real-group", 0);
  page.pick("real-hours", "business");
  for (let day = 0; day < 7; day++) page.get("real-day-" + day).checked = true;
  page.pick("real-days", "custom");
  assert.equal(page.get("real-missed").hidden, false);
  // The group values are on the page only as the text of table cells.
  const cells = page.get("real-missed-rows").children.map((row) => row.children[1]);
  assert.ok(cells.length > 0);
  for (const cell of cells) {
    assert.equal(cell.tagName, "td");
    assert.equal(cell.children.length, 0);
  }
  assert.equal(page.get("real-missed-head").children[0].children[1].text, "=owner" + hostile[0] + "MARK");
  page.pick("real-days", "all");
  for (const id of ["real-missed-save", "real-heat-save", "real-trend-save"]) page.get(id).fire("click");
  assert.equal(page.downloads.length, 3);
  for (const file of page.downloads) {
    assert.match(file.name, /^(leads-that-missed-target|response-time-by-day-and-hour|response-time-by-week)\.csv$/);
    assert.match(file.link.href, /^blob:/);
    assert.equal(file.text.charCodeAt(0), 0xfeff);
    const back = parse(file.text);
    assert.equal(back.ok, true);
    for (const row of [back.headers].concat(back.rows)) {
      for (const cell of row) assert.doesNotMatch(cell, /^[=+\-@\t\r]/, `${JSON.stringify(cell)} could run as a formula`);
    }
  }
  const missed = parse(page.downloads[0].text);
  assert.equal(missed.headers[1], "'=owner" + hostile[0] + "MARK");
  const names = missed.rows.map((row) => row[1]);
  assert.ok(names.includes("'=HYPERLINK(\"http://example.invalid\")MARK"));
  assert.ok(names.includes("'+1+1MARK"));
  assert.ok(names.includes("'@SUM(A1)MARK"));
  assert.ok(names.includes("'=never()MARK"));
  assert.ok(names.includes("__proto__MARK"));
  // Only the missed list holds text from the file. The grid and the weeks are the page's own words, dates, and numbers.
  for (const file of page.downloads.slice(1)) assert.ok(!file.text.includes("MARK"));
  assertOnlyPlainText(page, "MARK");
  assert.equal({}.polluted, undefined);
});

test("a 200,000 row file fills the missed list and the weeks quickly, and the downloads have every row", () => {
  const page = openPage();
  page.load(bigFile());
  const start = Date.now();
  page.pick("real-mode", "stamps");
  page.pick("real-group", 3);
  page.pick("real-hours", "business");
  const pickMs = Date.now() - start;
  assert.equal(page.get("real-missed-rows").children.length, 20);
  assert.equal(page.get("real-trend-rows").children.length, 5);
  assert.equal(page.get("real-clock-rows").children.length, 4);
  const again = Date.now();
  for (const id of ["real-missed-save", "real-heat-save", "real-trend-save"]) page.get(id).fire("click");
  const saveMs = Date.now() - again;
  const missed = Number(page.get("real-missed-count").textContent.split(" ")[0].replace(/,/g, ""));
  assert.ok(missed > 20);
  assert.equal(page.downloads[0].text.split("\r\n").length, missed + 1);
  assert.equal(page.downloads[1].text.split("\r\n").length, 169);
  assert.equal(page.downloads[2].text.split("\r\n").length, 6);
  assert.ok(pickMs < 15000, `three changes took ${pickMs} ms`);
  assert.ok(saveMs < 5000, `three downloads took ${saveMs} ms`);
});

// The Markdown summary

test("the Markdown summary is built by summary.js, and the page only ever copies it or shows it in a read-only box", () => {
  const app = read("app.js");
  const copier = app.slice(app.indexOf("function copyMarkdown("), app.indexOf('byId("inputs").addEventListener("input", render)'));
  assert.ok(copier.length > 0);
  // The text comes from the one builder that escapes every value.
  assert.equal(app.match(/SpeedToLeadSummary\.buildMarkdown\(/g).length, 1);
  assert.match(copier, /var text = window\.SpeedToLeadSummary\.buildMarkdown\(model\)/);
  assert.match(copier, /navigator\.clipboard\.writeText\(text\)\.then\(done, fallback\)/);
  // The page writes to the clipboard and never reads from it.
  assert.doesNotMatch(app, /clipboard\.read|readText|addEventListener\(\s*["']paste/);
  // The fallback boxes are read-only fields in the page, filled through .value.
  for (const id of ["copy-markdown-box-text", "real-markdown-box-text"]) {
    assert.match(html, new RegExp('<textarea id="' + id + '"[^>]*\\sreadonly'));
  }
  for (const id of ["copy-markdown-status", "real-markdown-status"]) {
    assert.match(html, new RegExp('<span id="' + id + '"[^>]*role="status"'));
  }
});

test("with no clipboard the sample summary is shown in the read-only box, with the figures the page shows", () => {
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  page.pick("real-hours", "business");
  page.pick("real-group", 4);
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  assert.equal(page.get("real-markdown-box").hidden, false);
  assert.match(page.get("real-markdown-status").textContent, /^Not copied\./);
  assert.match(text, /^## Speed-to-lead summary\n/);
  assert.match(text, /### Revenue estimate/);
  assert.match(text, /### Lead file \(made-up sample\)/);
  assert.match(text, /\| Measure \| Business hours \| By the clock \|/);
  assert.match(text, /\| Week starting \| Leads \| Median \| Within target \| Never answered \|/);
  // The missed line is the sentence on the page, word for word.
  const line = page.get("real-missed-count").textContent;
  assert.ok(line.length > 0 && text.includes(line));
  // Every week on the page is a row in the summary.
  for (const row of page.get("real-trend-rows").children) {
    assert.ok(text.includes("| " + row.children.map((cell) => cell.textContent).join(" | ") + " |"));
  }
  // The other button gives the same text.
  page.get("copy-markdown").fire("click");
  assert.equal(page.get("copy-markdown-box-text").value, text);
  assertOnlyPlainText(page);
});

test("hostile file text in the Markdown summary is escaped and cut short", () => {
  const long = "N".repeat(5000);
  const names = ['<img src=x onerror="alert(1)">', "a|b`c*d_e[f](g)", '=HYPERLINK("http://evil.example","x")', "https://evil.example/x www.evil.example", long];
  const rows = [["created_at", "first_response_at", "owner|<b>`x`"]];
  names.forEach((name, index) => {
    for (let i = 0; i < 3; i++) rows.push(["2026-03-0" + (2 + index) + " 09:00", i === 0 ? "" : "2026-03-0" + (2 + index) + " 1" + i + ":00", name]);
  });
  const page = openPage();
  page.load(require("../csv.js").serialize(rows));
  page.pick("real-mode", "stamps");
  page.pick("real-group", 2);
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  assert.match(text, /### Lead file\n/);
  assert.doesNotMatch(text, /[<>]/);
  assert.doesNotMatch(text, /(^|[^\\])`/);
  assert.doesNotMatch(text, /https?:\/\/|[^\\]www\./);
  assert.ok(text.includes("&lt;img src=x onerror=\"alert(1)\"&gt;"));
  assert.ok(text.includes("a\\|b\\`c\\*d\\_e\\[f\\](g)"));
  assert.ok(text.includes('=HYPERLINK("http\\://evil.example","x")'));
  assert.ok(text.includes("owner\\|&lt;b&gt;\\`x\\`"));
  // No line is longer than a table of cut values can be, and every table row has the same number of cells.
  for (const lineText of text.split("\n")) assert.ok(lineText.length < 700, `a line is ${lineText.length} characters long`);
  assert.ok(!text.includes("N".repeat(81)));
  const tableRows = text.split("\n").filter((lineText) => lineText.startsWith("| Value") || /^\| .*(None answered|\d+%)/.test(lineText));
  assert.ok(tableRows.length > 0);
  assertOnlyPlainText(page, "evil.example");
});

// Holidays that business hours skip
test("the holidays field is a labelled text box with a note under it", () => {
  assert.match(html, /<label for="real-holidays">[^<]+<\/label>\s*<textarea id="real-holidays"[^>]*aria-describedby="real-holidays-help real-holidays-note"/);
  assert.match(html, /<p class="help" id="real-holidays-note" aria-live="polite"><\/p>/);
  const css = read("style.css");
  const part = css.slice(css.indexOf("/* The holidays to skip"), css.indexOf("/* Business hours beside clock time"));
  assert.ok(part.length > 0);
  assert.doesNotMatch(part, /\d{3,}px/);
});

test("a holiday in the sample changes business hours time and nothing else", () => {
  const page = openPage();
  const rows = (id) => page.get(id).children.map((row) => row.children.map((cell) => cell.text));
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  // With every hour counted the field is not read, so a holiday changes nothing.
  const byClock = page.get("real-result").textContent;
  page.pick("real-holidays", "2026-03-06");
  assert.equal(page.get("real-result").textContent, byClock);
  page.pick("real-holidays", "");
  page.pick("real-hours", "business");
  assert.equal(page.get("real-holidays-note").textContent, "");
  assert.match(page.get("real-result").textContent, /Median 29 min\. Average 40 min\./);
  assert.doesNotMatch(page.get("real-result").textContent, /holiday/);
  const clockBefore = rows("real-clock-rows").map((row) => row[2]);
  const weeksBefore = rows("real-trend-rows");

  // 2026-03-06 is a Friday in the sample's first week.
  page.pick("real-holidays", "2026-03-06");
  assert.equal(page.get("real-holidays-note").textContent, "1 holiday read: 2026-03-06.");
  assert.equal(page.get("real-holidays").attributes["aria-invalid"], "false");
  assert.match(page.get("real-hours-help").textContent, /9 am to 5 pm, Monday to Friday, skipping 1 holiday, counts/);
  assert.match(page.get("real-result").textContent, /Only business hours are counted\. 1 holiday is skipped\. Median 28 min\. Average 38\.9 min\./);
  assert.match(page.get("real-result").textContent, /^Made-up sample\. 359 response times/);
  assert.match(page.get("real-clock-note").textContent, /Business hours counts only 9 am to 5 pm, Monday to Friday, skipping 1 holiday\./);
  // Clock time is the same as before. Business hours time is not.
  assert.deepEqual(rows("real-clock-rows").map((row) => row[2]), clockBefore);
  assert.deepEqual(rows("real-clock-rows")[0], ["Median", "28 min", "47 min"]);
  // Only the week with the holiday in it moves.
  const weeksAfter = rows("real-trend-rows");
  assert.deepEqual(weeksAfter[0], ["2026-03-02", "89", "17 min", "24.7%", "1"]);
  assert.deepEqual(weeksAfter.slice(1), weeksBefore.slice(1));
  assert.equal(page.get("real-missed-count").textContent, "321 of 363 leads missed the 5 min target, which is 88.4%: 317 answered late and 4 never answered.");

  // A holiday on a day off, a repeat, and two entries that are not dates.
  page.pick("real-holidays", "2026-03-06, 2026-03-07 2026-03-06\n2026-02-30 xmas");
  assert.equal(
    page.get("real-holidays-note").textContent,
    "2 holidays read: 2026-03-06, 2026-03-07. 1 falls on a day off, so it changes nothing. 1 repeat was dropped. " +
      "Not read and not used: 2026-02-30, xmas. Write each date like 2026-12-25.",
  );
  assert.equal(page.get("real-holidays").attributes["aria-invalid"], "true");
  assert.match(page.get("real-result").textContent, /1 holiday is skipped\. Median 28 min\./);
  // With Saturday ticked as a work day, the Saturday holiday counts too.
  page.pick("real-days", "all");
  assert.match(page.get("real-hours-help").textContent, /every day, skipping 2 holidays, counts/);

  // The Markdown summary names the holidays.
  page.pick("real-days", "weekdays");
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  assert.ok(text.includes("- **Time counted:** business hours, 9 am to 5 pm, Monday to Friday, skipping 1 holiday\n"));
  assert.ok(text.includes("- **Holidays skipped:** 2026-03-06\n"));
  // Back to every hour: no holiday is mentioned anywhere.
  page.pick("real-hours", "all");
  assert.equal(page.get("real-result").textContent, byClock);
  page.get("real-markdown").fire("click");
  assert.doesNotMatch(page.get("real-markdown-box-text").value, /[Hh]oliday/);
  assertOnlyPlainText(page);
});

test("hostile or huge text in the holidays field is never used and never reaches an attribute", () => {
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  page.pick("real-hours", "business");
  const clean = page.get("real-result").textContent;
  page.pick("real-holidays", hostile.join(" "));
  assert.equal(page.get("real-result").textContent, clean);
  assert.match(page.get("real-holidays-note").textContent, /^No holiday could be read\. Not read and not used: /);
  assert.equal(page.get("real-holidays-note").children.length, 0);
  assertOnlyPlainText(page);
  // A long entry is cut before it is shown, and at most five are named.
  page.pick("real-holidays", ("y".repeat(300) + " ").repeat(20));
  assert.ok(page.get("real-holidays-note").textContent.length < 300);
  assert.equal(page.get("real-result").textContent, clean);
  // Too much text, or too many dates, is refused whole and no holiday is skipped.
  page.pick("real-holidays", "2026-03-06 ".repeat(1000));
  assert.match(page.get("real-holidays-note").textContent, /too long/);
  assert.equal(page.get("real-result").textContent, clean);
  const dates = [];
  for (let i = 0; i < 401; i++) dates.push(new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
  page.pick("real-holidays", dates.join(","));
  assert.match(page.get("real-holidays-note").textContent, /more than 400 holidays/);
  assert.equal(page.get("real-result").textContent, clean);
  assert.equal(page.get("real-holidays").attributes["aria-invalid"], "true");
  // 400 holidays on a 200,000 row file still finishes quickly.
  const lines = ["created_at,first_response_at"];
  for (let i = 0; i < 200000; i++) {
    const day = String(1 + (i % 28)).padStart(2, "0");
    lines.push(`2026-03-${day} 09:00,2026-04-${day} 10:00`);
  }
  page.load(lines.join("\n"));
  page.pick("real-mode", "stamps");
  page.pick("real-hours", "business");
  const started = Date.now();
  page.pick("real-holidays", dates.slice(0, 400).join(","));
  assert.ok(Date.now() - started < 5000, "400 holidays took too long");
  assert.match(page.get("real-result").textContent, /holidays are skipped/);
});

// The rep table and the source table side by side
test("the second breakdown has its own list, table and button, and no id is used twice", () => {
  assert.match(html, /<label for="real-source">[^<]+<\/label>\s*<select id="real-source"/);
  assert.match(html, /<button type="button" id="real-sources-save" class="button">[^<]{4,}<\/button>/);
  assert.match(html, /<span id="real-sources-save-status" class="help" role="status">/);
  assert.match(html, /<table id="real-sources-table" class="groups" aria-labelledby="real-sources-title" aria-describedby="real-sources-note">/);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test("the sample shows the rep table and the source table together, each with its own download", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  const rows = (id) => page.get(id).children.map((row) => row.children.map((cell) => cell.text));
  // Before a file is loaded neither button saves anything.
  page.get("real-sources-save").fire("click");
  assert.equal(page.downloads.length, 0);
  page.get("real-sample").fire("click");
  // The two columns are picked by name.
  assert.equal(page.get("real-group").value, "4");
  assert.equal(page.get("real-source").value, "5");
  page.pick("real-mode", "stamps");
  assert.equal(page.get("real-groups").hidden, false);
  assert.equal(page.get("real-sources").hidden, false);
  assert.equal(page.get("real-groups-title").textContent, "Response time by owner");
  assert.equal(page.get("real-sources-title").textContent, "Response time by source");
  assert.deepEqual(rows("real-groups-rows"), [
    ["Rep E", "80", "1.6 hr", "0%", "3"],
    ["Rep D", "68", "49 min", "0%", "1"],
    ["Rep C", "91", "34 min", "3.3%", "0"],
    ["Rep B", "65", "33 min", "4.6%", "0"],
    ["Rep A", "59", "20 min", "11.9%", "0"],
  ]);
  assert.deepEqual(rows("real-sources-rows"), [
    ["(blank)", "2", "1.1 days", "0%", "0"],
    ["Web form", "143", "1.3 hr", "2.8%", "0"],
    ["Paid search", "90", "42 min", "4.4%", "2"],
    ["Event", "56", "36.5 min", "1.8%", "0"],
    ["Referral", "72", "36 min", "5.6%", "2"],
  ]);
  // Both tables count the same leads.
  const total = (id) => rows(id).reduce((sum, row) => sum + Number(row[1]), 0);
  assert.equal(total("real-groups-rows"), 363);
  assert.equal(total("real-sources-rows"), 363);

  page.get("real-groups-save").fire("click");
  page.get("real-sources-save").fire("click");
  assert.deepEqual(page.downloads.map((file) => file.name), ["response-time-by-group.csv", "response-time-by-second-group.csv"]);
  assert.equal(page.get("real-sources-save-status").textContent, "Saved response-time-by-second-group.csv with 5 rows.");
  const file = parse(page.downloads[1].text.replace(/^\ufeff/, ""));
  assert.deepEqual(file.headers, ["source", "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"]);
  assert.deepEqual(file.rows.map((row) => row[0]), ["(blank)", "Web form", "Paid search", "Event", "Referral"]);
  assert.deepEqual(file.rows[2], ["Paid search", "90", "88", "2", "42", "4.4"]);

  // Both tables are in the Markdown summary, the rep table first.
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  const first = text.indexOf("**Response time by owner, slowest median first**");
  const second = text.indexOf("**Response time by source, slowest median first**");
  assert.ok(first > 0 && second > first);
  assert.ok(text.includes("| Rep E | 80 | 1.6 hr | 0% | 3 |"));
  assert.ok(text.includes("| Paid search | 90 | 42 min | 4.4% | 2 |"));

  // The same column in both lists is shown once. "Not used" hides a table.
  page.pick("real-source", 4);
  assert.equal(page.get("real-sources").hidden, true);
  assert.equal(page.get("real-groups").hidden, false);
  page.pick("real-source", 5);
  page.pick("real-group", -1);
  assert.equal(page.get("real-groups").hidden, true);
  assert.equal(page.get("real-sources").hidden, false);
  page.pick("real-source", -1);
  assert.equal(page.get("real-sources").hidden, true);
  const before = page.downloads.length;
  page.get("real-sources-save").fire("click");
  assert.equal(page.downloads.length, before);
  for (const value of [99, "<script>", "1e3", ""]) {
    page.pick("real-source", value);
    if (value !== "") assert.equal(page.get("real-sources").hidden, true);
  }
  assertOnlyPlainText(page);
});

test("a file with no rep or source column picks nothing, and hostile values in the second table stay plain text", () => {
  const page = openPage();
  page.load("created_at,first_response_at,response_minutes\n2026-03-02 09:00,2026-03-02 09:10,10\n");
  assert.equal(page.get("real-group").value, "-1");
  assert.equal(page.get("real-source").value, "-1");
  assert.equal(page.get("real-groups").hidden, true);
  assert.equal(page.get("real-sources").hidden, true);

  const lines = [["minutes", "owner", "channel" + hostile[0]]];
  hostile.forEach((value, index) => lines.push([String(10 + index), "Rep " + index, value]));
  // Written by hand, so the cells reach the page exactly as an attacker wrote them.
  page.load(lines.map((row) => row.map((cell) => '"' + cell.replace(/"/g, '""') + '"').join(",")).join("\n"));
  assert.equal(page.get("real-group").value, "1");
  assert.equal(page.get("real-source").value, "2");
  assert.equal(page.get("real-sources").hidden, false);
  assert.equal(page.get("real-sources-title").textContent, "Response time by channel" + hostile[0]);
  assert.equal(page.get("real-sources-title").children.length, 0);
  const cells = page.get("real-sources-rows").children.map((row) => row.children[0]);
  assert.deepEqual(cells.map((cell) => cell.text).sort(), hostile.slice().sort());
  for (const cell of cells) assert.equal(cell.children.length, 0);
  // The download keeps the same text, with the formula-like cell made safe.
  page.get("real-sources-save").fire("click");
  const saved = page.downloads[0].text;
  assert.ok(saved.includes("'=HYPERLINK"));
  assert.doesNotMatch(saved, /(^|[\n,])=/);
  assert.match(page.downloads[0].link.download, /^response-time-by-second-group\.csv$/);
  assertOnlyPlainText(page);
});

// The share within target on the day by hour grid, and the order of the
// list of leads that missed the target

test("the two new choices are fixed lists with labels, and nothing on the page is sorted by a click on file text", () => {
  const show = html.match(/<select id="real-show">([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...show.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]), ["median", "count", "share", "both"]);
  const sort = html.match(/<select id="real-missed-sort"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...sort.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]), ["slowest", "fastest", "row", "row-desc", "group", "group-desc"]);
  assert.ok(html.includes('<label for="real-missed-sort">Sort the list by</label>'));
  // The two orders by group value can be switched off by id.
  assert.ok(html.includes('<option value="group" id="real-missed-sort-group">'));
  assert.ok(html.includes('<option value="group-desc" id="real-missed-sort-group-desc">'));
  // The script never adds a choice to either list.
  const app = read("app.js");
  assert.doesNotMatch(app, /byId\("real-(show|missed-sort)"\)\.appendChild/);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test("the grid can show the share answered within target, as text in every cell, and the download carries it", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  const cells = () => page.get("real-heat-rows").children.flatMap((row) => row.children.slice(1));
  const medians = cells().map((cell) => cell.className + "|" + cell.children[0].text);
  assert.equal(page.get("real-heat-title").textContent, "Median response time by day and hour");
  assert.match(page.get("real-heat-slowest").textContent, /^Slowest block with at least 5 leads: /);
  // The words for a screen reader name the target in every view.
  assert.equal(page.get("real-heat-rows").children[9].children[2].children[1].text, "Tuesday, 9 am to 10 am: median 22.5 min, 8 leads, 1 of 8 within the 5 min target");

  page.pick("real-show", "share");
  assert.equal(page.get("real-heat-title").textContent, "Share answered within target by day and hour");
  assert.equal(
    page.get("real-heat-slowest").textContent,
    "Block that missed the 5 min target most, with at least 5 leads: Tuesday, 12 pm to 4 pm. 0 of 21 leads answered within the target, which is 0%.",
  );
  assert.match(page.get("real-heat-key").textContent, /share of its leads answered within the 5 min target\. A lead that was never answered counts as a miss\./);
  assert.match(page.get("real-heat-key").textContent, /Stronger shading means a lower share:$/);
  assert.deepEqual(
    page.get("real-heat-legend").children.map((item) => item.textContent),
    ["90% or more", "75% to 90%", "50% to 75%", "25% to 50%", "10% to 25%", "Under 10%"],
  );
  assert.equal(cells().length, 168);
  page.get("real-heat-save").fire("click");
  const file = parse(page.downloads[0].text);
  assert.deepEqual(file.headers, ["Day", "Hour", "Leads", "Median (minutes)", "Never answered", "Within target", "Within target (%)"]);
  let leads = 0;
  let never = 0;
  let within = 0;
  file.rows.forEach((row, index) => {
    const cell = page.get("real-heat-rows").children[index % 24].children[Math.floor(index / 24) + 1];
    const all = Number(row[2]) + Number(row[4]);
    // The figure is text in the cell. The shading is a class from the fixed list and only repeats it.
    assert.match(cell.className, /^heat-(none|[0-5])$/);
    assert.equal(cell.children.length, 2);
    assert.equal(cell.children[0].attributes["aria-hidden"], "true");
    assert.equal(cell.children[1].className, "sr-only");
    assert.equal(cell.title, cell.children[1].text);
    if (all === 0) {
      assert.equal(cell.className, "heat-none");
      assert.equal(cell.children[0].text, "");
      assert.equal(row[6], "");
      assert.match(cell.children[1].text, /: no leads$/);
    } else {
      const share = Number(row[5]) / all;
      assert.equal(cell.children[0].text, Math.round(share * 100) + "%");
      assert.equal(Number(row[6]), Math.round(share * 1000) / 10);
      assert.equal(cell.className, "heat-" + (share >= 0.9 ? 0 : share >= 0.75 ? 1 : share >= 0.5 ? 2 : share >= 0.25 ? 3 : share >= 0.1 ? 4 : 5));
      assert.ok(cell.children[1].text.endsWith(`, ${row[5]} of ${all} within the 5 min target`));
    }
    leads += Number(row[2]);
    never += Number(row[4]);
    within += Number(row[5]);
  });
  // The grid agrees with the list of leads that missed the target: 363 leads, 350 missed.
  assert.deepEqual([leads, never, within], [359, 4, 13]);
  assert.equal(page.get("real-missed-count").textContent, "350 of 363 leads missed the 5 min target, which is 96.4%: 346 answered late and 4 never answered.");
  // An hour where a lead was never answered says so in words.
  assert.equal(page.get("real-heat-rows").children[14].children[2].children[1].text, "Tuesday, 2 pm to 3 pm: median 28 min, 5 leads, 1 never answered, 0 of 6 within the 5 min target");

  // The view follows the target, business hours, and the time zone.
  page.get("targetMinutes").value = "60";
  page.get("inputs").fire("input");
  assert.equal(
    page.get("real-heat-slowest").textContent,
    "Block that missed the 1 hr target most, with at least 5 leads: Sunday, 8 pm to 12 am. 0 of 7 leads answered within the target, which is 0%.",
  );
  page.pick("real-hours", "business");
  assert.match(page.get("real-heat-slowest").textContent, /Wednesday, 8 pm to 12 am\. 1 of 5 leads answered within the target, which is 20%\.$/);
  page.pick("real-hours", "all");
  const written = cells().map((cell) => cell.children[1].text).join("\n");
  page.pick("real-zone", "-300");
  assert.notEqual(cells().map((cell) => cell.children[1].text).join("\n"), written);
  assert.match(page.get("real-heat-note").textContent, /Times were moved to UTC-05:00/);
  page.pick("real-zone", "");

  // With no target there is no share to show: the grid goes back to medians and says why.
  page.get("targetMinutes").value = "";
  page.pick("real-show", "share");
  assert.equal(page.get("real-heat-title").textContent, "Median response time by day and hour");
  assert.match(page.get("real-heat-key").textContent, /^Set a target response time from 1 minute to one year to see the share within target\. Medians are shown for now\. /);
  assert.match(page.get("real-heat-slowest").textContent, /^Slowest block/);
  assert.deepEqual(cells().map((cell) => cell.className + "|" + cell.children[0].text), medians);
  page.downloads.length = 0;
  page.get("real-heat-save").fire("click");
  assert.deepEqual(parse(page.downloads[0].text).headers, ["Day", "Hour", "Leads", "Median (minutes)"]);
  // A choice that is not on the list shows medians.
  page.get("targetMinutes").value = "5";
  page.pick("real-show", "<img src=x onerror=alert(1)>");
  assert.equal(page.get("real-heat-title").textContent, "Median response time by day and hour");
  assert.deepEqual(cells().map((cell) => cell.className + "|" + cell.children[0].text), medians);
  assertOnlyPlainText(page);
});

test("the missed list can be sorted six ways, the page says which, and the download follows", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  assert.equal(page.get("real-group").value, "4");
  const shown = () => page.get("real-missed-rows").children.map((row) => row.children.map((cell) => cell.text));
  const sorted = () => page.get("real-missed-head").children[0].children.map((cell) => cell.attributes["aria-sort"] || "");
  const save = () => {
    page.downloads.length = 0;
    page.get("real-missed-save").fire("click");
    return parse(page.downloads[0].text);
  };
  assert.equal(page.get("real-missed-sort").value, "slowest");
  assert.equal(page.get("real-missed-sort-field").hidden, false);
  assert.deepEqual(sorted(), ["", "", "descending", ""]);
  const slowest = shown();
  const slowestFile = save();

  page.pick("real-missed-sort", "fastest");
  assert.deepEqual(shown().slice(0, 5), [
    ["27", "Rep B", "6 min", "1 min"],
    ["252", "Rep A", "6 min", "1 min"],
    ["306", "Rep A", "6 min", "1 min"],
    ["350", "Rep B", "6 min", "1 min"],
    ["40", "Rep C", "7 min", "2 min"],
  ]);
  assert.equal(shown().length, 20);
  assert.deepEqual(sorted(), ["", "", "ascending", ""]);
  assert.match(page.get("real-missed-note").textContent, /^Fastest first, so the leads that only just missed are at the top\./);
  assert.match(page.get("real-missed-note").textContent, /The first 20 are shown\. The download has all 350\./);
  // The count line does not change with the order.
  assert.equal(page.get("real-missed-count").textContent, "350 of 363 leads missed the 5 min target, which is 96.4%: 346 answered late and 4 never answered.");
  assert.equal(page.get("real-missed-save-status").textContent, "");
  let file = save();
  assert.equal(file.rows.length, 350);
  shown().forEach((row, index) => assert.equal(file.rows[index][0], row[0]));
  const waits = file.rows.slice(0, 346).map((row) => Number(row[3]));
  for (let i = 1; i < waits.length; i++) assert.ok(waits[i - 1] <= waits[i]);
  // The four never answered leads are the last rows of the file, in file order.
  assert.deepEqual(file.rows.slice(346).map((row) => [row[0], row[2]]), [["76", "Never answered"], ["161", "Never answered"], ["246", "Never answered"], ["302", "Never answered"]]);
  // The same leads as slowest first, in another order.
  assert.deepEqual(file.rows.map((row) => row.join(",")).sort(), slowestFile.rows.map((row) => row.join(",")).sort());

  page.pick("real-missed-sort", "row");
  assert.deepEqual(shown().slice(0, 3).map((row) => row[0]), ["2", "3", "4"]);
  assert.deepEqual(sorted(), ["ascending", "", "", ""]);
  assert.match(page.get("real-missed-note").textContent, /^In the order of the file, first row first\./);
  file = save();
  for (let i = 1; i < file.rows.length; i++) assert.ok(Number(file.rows[i - 1][0]) < Number(file.rows[i][0]));

  page.pick("real-missed-sort", "row-desc");
  assert.deepEqual(shown().slice(0, 3).map((row) => row[0]), ["367", "366", "365"]);
  assert.deepEqual(sorted(), ["descending", "", "", ""]);

  page.pick("real-missed-sort", "group");
  assert.deepEqual(shown().slice(0, 2), [["169", "Rep A", "2.7 days", "2.7 days"], ["257", "Rep A", "2.7 days", "2.7 days"]]);
  assert.deepEqual(sorted(), ["", "ascending", "", ""]);
  assert.match(page.get("real-missed-note").textContent, /^By the group value, A to Z\. Leads with the same value are slowest first\./);
  file = save();
  const owners = file.rows.map((row) => row[1]);
  assert.deepEqual(owners, owners.slice().sort());
  assert.deepEqual([...new Set(owners)], ["Rep A", "Rep B", "Rep C", "Rep D", "Rep E"]);

  page.pick("real-missed-sort", "group-desc");
  assert.deepEqual(shown()[0], ["76", "Rep E", "Never answered", "Not known"]);
  assert.deepEqual(sorted(), ["", "descending", "", ""]);

  // The Markdown summary keeps the five slowest leads, whatever order the page shows.
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  assert.match(text, /Leads that missed the target, slowest first/);
  for (const row of slowest.slice(0, 5)) assert.ok(text.includes("| " + row.join(" | ") + " |"));
  assert.ok(!text.includes("| " + slowest[5].join(" | ") + " |"));

  // With no group by column the two group orders are switched off, and the list goes back to slowest first.
  assert.equal(page.get("real-missed-sort-group").disabled, false);
  page.pick("real-group", -1);
  assert.equal(page.get("real-missed-sort-group").disabled, true);
  assert.equal(page.get("real-missed-sort-group-desc").disabled, true);
  assert.equal(page.get("real-missed-sort").value, "slowest");
  assert.deepEqual(sorted(), ["", "descending", ""]);
  assert.deepEqual(shown().slice(0, 4).map((row) => row[0]), ["76", "161", "246", "302"]);
  // A choice that is not on the list is not used and never reaches the page.
  for (const value of ["<img src=x onerror=alert(1)>", "__proto__", "constructor", "group"]) {
    page.pick("real-missed-sort", value);
    assert.equal(page.get("real-missed-sort").value, "slowest");
    assert.match(page.get("real-missed-note").textContent, /^Slowest first\./);
  }
  // The order stays picked when the target changes.
  page.pick("real-missed-sort", "fastest");
  page.get("targetMinutes").value = "60";
  page.get("inputs").fire("input");
  assert.equal(page.get("real-missed-sort").value, "fastest");
  assert.match(page.get("real-missed-count").textContent, /^168 of 363 leads missed the 1 hr target/);
  // No group column now, so the response time is the third cell.
  const nearest = save().rows[0];
  assert.equal(nearest[1], "Answered late");
  assert.ok(Number(nearest[2]) > 60 && Number(nearest[2]) < 70);
  assertOnlyPlainText(page);
});

test("when nobody missed the target there is nothing to sort, and hostile group values stay plain text in every order", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  page.load("minutes\n2\n5\n");
  assert.equal(page.get("real-missed-sort-field").hidden, true);
  const names = hostile.concat(["=1+1", "+cmd", "@x", "zed", "Abe"]);
  page.load("owner,minutes\n" + names.map((name, index) => '"' + (name + "MARK").replace(/"/g, '""') + '",' + (30 + index)).join("\n"));
  page.pick("real-group", 0);
  assert.equal(page.get("real-missed-sort-field").hidden, false);
  for (const sort of ["slowest", "fastest", "row", "row-desc", "group", "group-desc"]) {
    page.pick("real-missed-sort", sort);
    const cells = page.get("real-missed-rows").children.map((row) => row.children[1]);
    assert.equal(cells.length, names.length);
    for (const cell of cells) {
      assert.equal(cell.tagName, "td");
      assert.equal(cell.children.length, 0);
      assert.ok(cell.text.endsWith("MARK"));
    }
    assert.deepEqual(cells.map((cell) => cell.text).sort(), names.map((name) => name + "MARK").sort());
    page.downloads.length = 0;
    page.get("real-missed-save").fire("click");
    for (const row of parse(page.downloads[0].text).rows) assert.doesNotMatch(row[1], /^[=+\-@\t\r]/);
  }
  assertOnlyPlainText(page, "MARK");
});

test("a 200,000 row file sorts the missed list and fills the share grid quickly", () => {
  const page = openPage();
  page.load(bigFile());
  page.pick("real-mode", "stamps");
  page.pick("real-group", 3);
  const start = Date.now();
  page.pick("real-show", "share");
  page.pick("real-missed-sort", "group");
  const pickMs = Date.now() - start;
  assert.equal(page.get("real-missed-rows").children.length, 20);
  assert.equal(page.get("real-heat-title").textContent, "Share answered within target by day and hour");
  const again = Date.now();
  page.get("real-missed-save").fire("click");
  const saveMs = Date.now() - again;
  const missed = Number(page.get("real-missed-count").textContent.split(" ")[0].replace(/,/g, ""));
  assert.ok(missed > 20);
  assert.equal(page.downloads[0].text.split("\r\n").length, missed + 1);
  assert.ok(pickMs < 15000, `two changes took ${pickMs} ms`);
  assert.ok(saveMs < 5000, `the download took ${saveMs} ms`);
});

// Review fixes: a scenario link in a tab that is already in use, and the payback wording

const LINK = "#leadsPerMonth=800&conversionRate=12&closeRate=25&dealValue=9000&currentMinutes=120&targetMinutes=10&decay=8";

test("a scenario link pasted into a tab that has a breakdown, costs and a goal is applied as sent", () => {
  const fresh = openPage({ hash: LINK });
  const page = openPage();
  // The tab is already in use: a breakdown by source, costs, a goal per year, and euros.
  page.type("breakdown", "sources");
  page.type("oneTimeCost", "5000");
  page.type("monthlyCost", "200");
  page.type("goal", "90000");
  page.type("goalPeriod", "year");
  page.type("currency", "EUR");
  page.type("staffHours", "12");
  assert.equal(page.get("leadsPerMonth").disabled, true);
  assert.equal(page.get("payback").hidden, false);
  page.paste(LINK);
  // The breakdown is off, so the two fields it replaces can be typed in again.
  assert.equal(page.get("breakdown").value, "none");
  assert.equal(page.get("leadsPerMonth").disabled, false);
  assert.equal(page.get("currentMinutes").disabled, false);
  assert.equal(page.get("source-fields").hidden, true);
  assert.equal(page.get("segments").hidden, true);
  // What the link does not carry is back to how a new tab has it.
  assert.equal(page.get("oneTimeCost").value, "");
  assert.equal(page.get("monthlyCost").value, "");
  assert.equal(page.get("goal").value, fresh.get("goal").value);
  assert.equal(page.get("goalPeriod").value, "month");
  assert.equal(page.get("currency").value, "USD");
  assert.equal(page.get("payback").hidden, true);
  // Every figure is the one a new tab shows for the same link.
  const ids = ["leadsPerMonth", "conversionRate", "closeRate", "dealValue", "currentMinutes", "targetMinutes", "decay", "staffHours", "handleMinutes", "staffShare", "goal"];
  for (const id of ids) assert.equal(page.get(id).value, fresh.get(id).value, id);
  assert.equal(page.get("leadsPerMonth").value, "800");
  for (const id of ["annualGap", "monthlyGap", "extraDeals", "currentRate", "targetRate", "staffReps", "finder-note"]) {
    assert.ok(fresh.get(id).textContent.length > 0, id);
    assert.equal(page.get(id).textContent, fresh.get(id).textContent, id);
  }
});

test("an old link with no staffing fields keeps the page's own staffing values, and a link with none of the known fields changes nothing", () => {
  const page = openPage({ hash: LINK });
  // The staffing fields were added after the first links were shared. They keep the values the page starts with.
  for (const id of ["staffHours", "handleMinutes", "staffShare"]) {
    assert.match(page.get(id).value, /^\d+(\.\d+)?$/, id);
    assert.equal(page.get(id).value, page.get(id).defaultValue, id);
  }
  assert.equal(page.get("staffing-error").hidden, true);
  // A link that carries costs, a goal per year and a currency still fills them.
  const full = openPage({ hash: LINK + "&oneTimeCost=5000&monthlyCost=200&goal=90000&goalPeriod=year&currency=GBP&staffHours=30" });
  assert.equal(full.get("oneTimeCost").value, "5000");
  assert.equal(full.get("monthlyCost").value, "200");
  assert.equal(full.get("goal").value, "90000");
  assert.equal(full.get("goalPeriod").value, "year");
  assert.equal(full.get("currency").value, "GBP");
  assert.equal(full.get("staffHours").value, "30");
  // Text after the # that is not a scenario leaves a tab in use alone.
  const used = openPage();
  used.type("breakdown", "hours");
  used.type("oneTimeCost", "5000");
  used.type("currency", "EUR");
  used.paste("#real");
  used.paste("#leadsPerMonth=%3Cscript%3E&currency=XXX&goalPeriod=never");
  assert.equal(used.get("breakdown").value, "hours");
  assert.equal(used.get("oneTimeCost").value, "5000");
  assert.equal(used.get("currency").value, "EUR");
});

test("a payback that rounds to one month is written as 1 month", () => {
  const calc = require("../calc.js");
  const page = openPage();
  const input = {};
  for (const id of ["leadsPerMonth", "conversionRate", "closeRate", "dealValue", "currentMinutes", "targetMinutes", "decay"]) input[id] = Number(page.get(id).value);
  const gap = calc.calculate(input).monthlyGap;
  assert.ok(gap > 0);
  const shown = () => page.get("paybackMonths").textContent;
  page.type("oneTimeCost", String(Math.round(gap * 1.02)));
  assert.equal(shown(), "1 month");
  page.type("oneTimeCost", String(Math.round(gap * 0.98)));
  assert.equal(shown(), "Under 1 month");
  page.type("oneTimeCost", String(Math.round(gap * 1.1)));
  assert.equal(shown(), "1.1 months");
  page.type("oneTimeCost", String(Math.round(gap * 2)));
  assert.equal(shown(), "2 months");
  // The Markdown summary repeats the page.
  page.type("oneTimeCost", String(Math.round(gap * 1.04)));
  page.get("copy-markdown").fire("click");
  assert.match(page.get("copy-markdown-box-text").value, /\*\*Payback:\*\* 1 month\n/);
});

// The day by hour grid with both figures in a cell and in the Markdown
// summary, and the coverage gap finder

test("the grid can show the median and the lead count together in every cell, as text", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  const cellsOf = () => page.get("real-heat-rows").children.flatMap((row) => row.children.slice(1));
  const medians = cellsOf().map((cell) => cell.children[0].textContent);
  page.pick("real-show", "count");
  const counts = cellsOf().map((cell) => cell.children[0].textContent);
  page.pick("real-show", "both");
  assert.equal(page.get("real-heat-title").textContent, "Median response time and leads by day and hour");
  assert.match(page.get("real-heat-key").textContent, /^In each cell the top figure is the median response time and the figure under it is the number of leads\./);
  const cells = cellsOf();
  assert.equal(cells.length, 168);
  let filled = 0;
  cells.forEach((cell, index) => {
    assert.match(cell.className, /^heat-(none|[0-5])$/);
    assert.equal(cell.children.length, 2);
    const seen = cell.children[0];
    assert.equal(seen.attributes["aria-hidden"], "true");
    assert.equal(cell.children[1].className, "sr-only");
    if (medians[index] === "") {
      assert.equal(seen.textContent, "");
      return;
    }
    filled += 1;
    // Two pieces of text, the median and then the leads, the same figures the other two views show.
    assert.equal(seen.className, "heat-pair");
    assert.deepEqual(seen.children.map((part) => part.textContent), [medians[index], counts[index]]);
    // A screen reader hears both, with the day and the hour.
    assert.match(cell.children[1].textContent, /^[A-Z][a-z]+day, \d+ [ap]m to \d+ [ap]m: median .+, [\d,]+ leads?/);
    assert.equal(cell.title, cell.children[1].textContent);
  });
  assert.ok(filled > 50);
  // The download does not change with the view.
  page.get("real-heat-save").fire("click");
  const file = parse(page.downloads[0].text);
  assert.equal(file.rows.length, 168);
  file.rows.forEach((row, index) => {
    const cell = page.get("real-heat-rows").children[index % 24].children[Math.floor(index / 24) + 1];
    assert.equal(row[2], cell.children[0].children.length ? cell.children[0].children[1].textContent : "0");
  });
  assert.match(read("style.css"), /\.heat-pair span\s*\{[^}]*display: block/);
  assertOnlyPlainText(page);
});

test("the Markdown summary carries the day by hour grid with the median and the lead count in each cell", () => {
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  const lines = text.split("\n");
  const head = lines.indexOf("| Hour | Mon | Tue | Wed | Thu | Fri | Sat | Sun |");
  assert.ok(head > 0);
  assert.equal(lines[head - 2], "**Response time by day and hour of arrival**");
  const table = [];
  for (let i = head + 2; lines[i].startsWith("| "); i++) table.push(lines[i].split("|").slice(1, -1).map((cell) => cell.trim()));
  // One row for each hour that had a lead, and each cell is the page's own cell.
  const rows = page.get("real-heat-rows").children;
  const withLeads = rows.filter((row) => row.children.slice(1).some((cell) => cell.className !== "heat-none"));
  assert.equal(table.length, withLeads.length);
  let leads = 0;
  table.forEach((cells, index) => {
    const row = withLeads[index];
    assert.equal(cells.length, 8);
    assert.equal(cells[0], row.children[0].textContent);
    cells.slice(1).forEach((cell, day) => {
      const onPage = row.children[day + 1];
      if (onPage.className === "heat-none") return assert.equal(cell, "");
      const parts = cell.match(/^(?:(\S+) )?\((\d+)(?:, (\d+) never)?\)$/);
      assert.ok(parts, cell);
      if (parts[1]) assert.equal(parts[1], onPage.children[0].textContent);
      leads += Number(parts[2]) + Number(parts[3] || 0);
    });
  });
  // Every lead on the grid is in the table once.
  assert.match(page.get("real-heat-note").textContent, new RegExp("^" + (leads - 4) + " leads placed on the grid\\. 4 more were never answered"));
  assert.ok(text.includes("\n" + page.get("real-heat-slowest").textContent + "\n"));
  assert.match(text, /Each cell is the median response time for leads that arrived in that hour, then the number of those leads in brackets, with any never answered\. m is minutes, h is hours, d is days\. An hour with no leads has no row\.\n/);
  // With business hours on the caption says which time the medians are in.
  page.pick("real-hours", "business");
  page.get("real-markdown").fire("click");
  assert.ok(page.get("real-markdown-box-text").value.includes("**Response time by day and hour of arrival, in business hours time**"));
  // With no arrival column there is no grid and no table for it.
  page.pick("real-mode", "column");
  page.pick("real-when", -1);
  page.get("real-markdown").fire("click");
  assert.ok(!page.get("real-markdown-box-text").value.includes("| Hour | Mon |"));
  assert.ok(!page.get("real-markdown-box-text").value.includes("Coverage gaps"));
});

test("the coverage gap finder ranks blocks by a stated rule and shows the lead count on every row", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  // Nothing to rank and nothing to save before a file is loaded.
  page.get("real-gaps-save").fire("click");
  assert.equal(page.downloads.length, 0);
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  assert.equal(page.get("real-gaps").hidden, false);
  const rowsOf = () => page.get("real-gaps-rows").children.map((row) => row.children.map((cell) => cell.textContent));
  const titles = [...html.match(/<table id="real-gaps-table"[\s\S]*?<\/thead>/)[0].matchAll(/<th scope="col">([^<]+)<\/th>/g)].map((m) => m[1]);
  assert.deepEqual(titles, ["Rank", "When leads arrived", "Leads", "Never answered", "Share never answered", "Median wait", "Missed target"]);
  let rows = rowsOf();
  assert.equal(rows.length, 10);
  rows.forEach((cells, index) => {
    assert.equal(cells.length, 7);
    assert.equal(cells[0], String(index + 1));
    assert.match(cells[1], /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d+ [ap]m to \d+ [ap]m$/);
    // The count is always there, and no ranked block is under the minimum of 5.
    assert.match(cells[2], /^\d+$/);
    assert.ok(Number(cells[2]) >= 5);
    assert.match(cells[3], /^\d+$/);
    assert.match(cells[4], /^\d+(\.\d)?%$/);
    assert.match(cells[6], new RegExp("^\\d+ of " + cells[2] + ", \\d+(\\.\\d)?%$"));
  });
  // The rule is on the page in words, with the minimum and the target it used.
  const rule = () => page.get("real-gaps-rule").textContent;
  assert.match(rule(), /^Ranking rule: a block is a day of the week and 4 hours, and a lead counts in the block it arrived in\. Only blocks with at least 5 leads are ranked\. /);
  assert.match(rule(), /The block with the highest share of leads that missed the 5 min target comes first, counting leads answered late and leads never answered\. A tie goes to the higher share never answered, then the longer median wait, then the block with more leads, then the earlier day and hour\./);
  assert.match(rule(), /The target is the one you set in the form\. This tool has no view of its own on what a good response time is\.$/);
  assert.match(html, /<table id="real-gaps-table"[^>]*aria-describedby="real-gaps-rule"/);
  const note = () => page.get("real-gaps-note").textContent;
  assert.match(note(), /^363 leads placed in 40 blocks, 4 of them never answered\. 20 blocks are ranked, and the first 10 are shown\. The download has every block\. 20 blocks have fewer than 5 leads and are not ranked: 54 leads in all, 0 never answered\./);
  // The sentence above the table names the first row.
  assert.ok(page.get("real-gaps-top").textContent.startsWith("Biggest gap among blocks with at least 5 leads: " + rows[0][1] + ". " + rows[0][2] + " leads arrived, "));

  // The download has every block with a lead: the ranked ones in order, then the thin ones with no rank.
  page.get("real-gaps-save").fire("click");
  assert.equal(page.downloads[0].name, "coverage-gaps.csv");
  assert.equal(page.get("real-gaps-save-status").textContent, "Saved coverage-gaps.csv with 40 rows.");
  const file = parse(page.downloads[0].text);
  assert.deepEqual(file.headers, ["Rank", "Day", "Start hour", "End hour", "Leads", "Answered", "Never answered", "Never answered (%)", "Median wait (minutes)", "Missed target", "Missed target (%)"]);
  assert.deepEqual(file.rows.map((row) => row[0]), Array.from({ length: 20 }, (unused, index) => String(index + 1)).concat(Array(20).fill("")));
  rows.forEach((cells, index) => {
    assert.ok(cells[1].startsWith(file.rows[index][1] + ", "));
    assert.equal(cells[2], file.rows[index][4]);
    assert.equal(cells[3], file.rows[index][6]);
  });
  const sum = (column, from, to) => file.rows.slice(from, to).reduce((total, row) => total + Number(row[column]), 0);
  assert.equal(sum(4, 0), 363);
  assert.equal(sum(6, 0), 4);
  assert.equal(sum(4, 20), 54);
  for (const row of file.rows) {
    assert.equal(Number(row[5]) + Number(row[6]), Number(row[4]));
    if (row[0] === "") assert.ok(Number(row[4]) < 5);
    else assert.ok(Number(row[4]) >= 5);
  }
  // The ranked rows are in the order the rule gives: share missed, then share never answered, then median.
  for (let i = 1; i < 20; i++) {
    const a = file.rows[i - 1];
    const b = file.rows[i];
    const missedA = Number(a[9]) / Number(a[4]);
    const missedB = Number(b[9]) / Number(b[4]);
    assert.ok(missedA >= missedB, `row ${i}`);
    if (missedA === missedB) assert.ok(Number(a[6]) / Number(a[4]) >= Number(b[6]) / Number(b[4]), `row ${i}`);
  }

  // A higher minimum ranks fewer blocks, and the leads it sets aside are still counted.
  page.pick("real-gap-min", "20");
  rows = rowsOf();
  assert.equal(rows.length, 7);
  for (const cells of rows) assert.ok(Number(cells[2]) >= 20);
  assert.match(rule(), /Only blocks with at least 20 leads are ranked\./);
  assert.match(note(), /7 blocks are ranked\. 33 blocks have fewer than 20 leads and are not ranked: 197 leads in all, 2 never answered\./);
  assert.equal(page.get("real-gaps-save-status").textContent, "");
  page.get("real-gaps-save").fire("click");
  assert.equal(parse(page.downloads[1].text).rows.length, 40);
  // So high that nothing is ranked: the page says so and the counts are still in the note and the file.
  page.pick("real-gap-min", "500");
  assert.equal(rowsOf().length, 0);
  assert.equal(page.get("real-gaps-wrap").hidden, true);
  assert.match(page.get("real-gaps-top").textContent, /^No block of 4 hours has 500 leads or more, so nothing is ranked\./);
  assert.match(note(), /0 blocks are ranked\. 40 blocks have fewer than 500 leads and are not ranked: 363 leads in all, 4 never answered\./);
  assert.equal(page.get("real-gaps-save").disabled, false);

  // Shorter blocks.
  page.pick("real-gap-min", "5");
  page.pick("real-gap-block", "1");
  assert.match(rule(), /a block is a day of the week and 1 hour, /);
  assert.match(rowsOf()[0][1], /^[A-Z][a-z]+day, (\d+) ([ap]m) to \d+ [ap]m$/);
  assert.match(note(), /^363 leads placed in 108 blocks/);
  page.pick("real-gap-block", "2");
  assert.match(rule(), /a block is a day of the week and 2 hours, /);
  page.pick("real-gap-block", "4");

  // With no target in the form the rule changes and says so. Nothing is assumed in its place.
  // Like the rest of the file tools, the finder is worked out again at the next change in the CSV section.
  page.type("targetMinutes", "");
  page.pick("real-gap-block", "4");
  assert.match(rule(), /There is no target in the form, so the block with the highest share of leads never answered comes first\. A tie goes to the longer median wait, then the block with more leads, then the earlier day and hour\./);
  for (const cells of rowsOf()) assert.equal(cells[6], "No target");
  assert.ok(Number(rowsOf()[0][3]) > 0);
  page.type("targetMinutes", "60");
  assert.match(rule(), /missed the 1 hr target/);

  // The time zone setting moves the blocks, and business hours time is named.
  const before = rowsOf();
  page.pick("real-zone", "-300");
  assert.notDeepEqual(rowsOf(), before);
  assert.match(note(), /Times were moved to UTC-05:00/);
  page.pick("real-zone", "");
  page.pick("real-hours", "business");
  assert.match(note(), /Waits are in business hours time, so a lead that arrives at night starts its clock when the hours next open\./);
  page.pick("real-hours", "all");
  assert.doesNotMatch(note(), /business hours time/);

  // With no arrival column the finder is gone, and so is its download.
  page.pick("real-mode", "column");
  page.pick("real-when", -1);
  assert.equal(page.get("real-gaps").hidden, true);
  assert.equal(page.get("real-gaps-save").disabled, true);
  const saved = page.downloads.length;
  page.get("real-gaps-save").fire("click");
  assert.equal(page.downloads.length, saved);
  assertOnlyPlainText(page);
});

test("the two gap finder settings only accept a whole number and the lengths on the list", () => {
  const options = html.match(/<select id="real-gap-block">([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...options.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]), ["4", "2", "1"]);
  assert.ok(html.includes('<label for="real-gap-min">Fewest leads a block needs to be ranked</label>'));
  assert.ok(html.includes('<label for="real-gap-block">Length of each block</label>'));
  assert.match(html, /<input id="real-gap-min" type="number"[^>]*min="1"[^>]*value="5"[^>]*aria-describedby="real-gap-min-help"/);
  assert.match(html, /<button type="button" id="real-gaps-save" class="button" disabled>Download coverage gaps as CSV<\/button>/);
  assert.match(html, /<span id="real-gaps-save-status" class="help" role="status">/);
  // The script adds no choice to the list and writes neither setting to the page.
  assert.doesNotMatch(read("app.js"), /byId\("real-gap-(block|min)"\)\.(appendChild|textContent)/);
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  const good = page.get("real-gaps-rows").children.length;
  assert.equal(good, 10);
  for (const bad of ["0", "", "-3", "2.5", "1e2", "five", "<img src=x onerror=alert(1)>", "9".repeat(40), "__proto__", " "]) {
    page.pick("real-gap-min", bad);
    assert.equal(page.get("real-gaps-rows").children.length, 0, bad);
    assert.equal(page.get("real-gaps-wrap").hidden, true);
    assert.equal(page.get("real-gaps-top").textContent, "The fewest leads a block needs must be a whole number from 1 to 200000.");
    assert.equal(page.get("real-gaps-rule").textContent, "");
    assert.equal(page.get("real-gaps-note").textContent, "");
    assert.equal(page.get("real-gap-min").attributes["aria-invalid"], "true");
    assert.equal(page.get("real-gaps-save").disabled, true);
    // The rest of the page is not held up by it.
    assert.equal(page.get("real-heat").hidden, false);
    assert.match(page.get("real-result").textContent, /Median 47 min/);
  }
  page.pick("real-gap-min", " 5 ");
  assert.equal(page.get("real-gaps-rows").children.length, good);
  assert.equal(page.get("real-gap-min").attributes["aria-invalid"], "false");
  // A length that is not on the list means 4 hours.
  const four = page.get("real-gaps-rule").textContent;
  for (const bad of ["3", "24", "0", "-1", "1.5", "<b>", "constructor", ""]) {
    page.pick("real-gap-block", bad);
    assert.equal(page.get("real-gaps-rule").textContent, four, bad);
  }
  assertOnlyPlainText(page);
});

test("the Markdown summary has the five biggest gaps and the whole ranking rule", () => {
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  page.type("targetMinutes", "60");
  page.get("real-markdown").fire("click");
  let text = page.get("real-markdown-box-text").value;
  assert.ok(text.includes("**Coverage gaps, biggest first**\n\n| Rank | When leads arrived | Leads | Never answered | Share never answered | Median wait | Missed target |\n"));
  // The five rows are the first five on the page, word for word.
  const rows = page.get("real-gaps-rows").children;
  rows.slice(0, 5).forEach((row) => assert.ok(text.includes("| " + row.children.map((cell) => cell.textContent).join(" | ") + " |\n")));
  assert.ok(!text.includes("| " + rows[5].children.map((cell) => cell.textContent).join(" | ") + " |"));
  assert.ok(text.includes("\nShowing 5 of 20 ranked blocks.\n"));
  // The rule is carried whole, in the page's own sentences, and none of it is cut short.
  const rule = page.get("real-gaps-rule").textContent;
  const parts = text.split("\n").filter((line) => line !== "" && rule.includes(line));
  assert.equal(parts.join(" "), rule);
  assert.equal(parts.length, 3);
  assert.ok(text.includes("\n" + page.get("real-gaps-top").textContent + "\n"));
  assert.ok(text.includes("\n20 blocks with fewer than 5 leads not ranked: 54 leads in all, 0 never answered.\n"));
  assert.doesNotMatch(text, /\.\.\.\n/);
  // With business hours on, the caption says which time the waits are in.
  page.pick("real-hours", "business");
  page.get("real-markdown").fire("click");
  assert.ok(page.get("real-markdown-box-text").value.includes("**Coverage gaps, biggest first, waits in business hours time**"));
  page.pick("real-hours", "all");
  // When nothing is ranked there is no table, and the sentence and the counts are still there.
  page.pick("real-gap-min", "500");
  page.get("real-markdown").fire("click");
  text = page.get("real-markdown-box-text").value;
  assert.ok(!text.includes("| Rank |"));
  assert.ok(text.includes("\nNo block of 4 hours has 500 leads or more, so nothing is ranked."));
  assert.ok(text.includes("\n40 blocks with fewer than 500 leads not ranked: 363 leads in all, 4 never answered.\n"));
});

test("hostile file text never reaches the gap table, its download, or the grid in the summary", () => {
  const { serialize, parse } = require("../csv.js");
  const rows = [["created_at", "first_response_at", "owner"]];
  hostile.forEach((text, index) => {
    // Hostile dates, hostile response cells, and hostile names beside good dates.
    rows.push([text, "2026-03-02 10:00", text]);
    rows.push(["2026-03-0" + (2 + (index % 5)) + " 09:1" + index, text, text]);
    for (let i = 0; i < 6; i++) rows.push(["2026-03-0" + (2 + (index % 5)) + " 09:0" + i, i === 0 ? "" : "2026-03-0" + (2 + (index % 5)) + " 1" + i + ":00", text]);
  });
  const page = openPage();
  page.load(serialize(rows));
  page.pick("real-mode", "stamps");
  assert.equal(page.get("real-gaps").hidden, false);
  const cells = page.get("real-gaps-rows").children.flatMap((row) => row.children.map((cell) => cell.textContent));
  assert.ok(cells.length >= 7);
  for (const text of cells) assert.match(text, /^[A-Za-z0-9 ,.%]+$/);
  for (const id of ["real-gaps-top", "real-gaps-rule", "real-gaps-note"]) {
    for (const text of hostile) assert.ok(!page.get(id).textContent.includes(text), id);
  }
  page.get("real-gaps-save").fire("click");
  const file = parse(page.downloads[0].text);
  for (const row of file.rows) {
    assert.match(row[1], /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$/);
    row.forEach((cell, index) => index === 1 || assert.match(cell, /^(\d+(\.\d+)?)?$/));
  }
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  const from = text.indexOf("**Response time by day and hour of arrival**");
  const to = text.indexOf("**Week by week**");
  assert.ok(from > 0 && to > from);
  const part = text.slice(from, to);
  assert.ok(part.includes("**Coverage gaps, biggest first**"));
  assert.match(part.replace(/\*\*[^*]+\*\*/g, ""), /^[A-Za-z0-9 ,.%|()\n-]+$/);
  assertOnlyPlainText(page);
});

test("a 200,000 row file fills the gap finder quickly and its download stays small", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  page.load(bigFile());
  page.pick("real-mode", "stamps");
  const start = Date.now();
  page.pick("real-gap-block", "1");
  const pickMs = Date.now() - start;
  assert.equal(page.get("real-gaps-rows").children.length, 10);
  assert.match(page.get("real-gaps-note").textContent, /^200,000 leads placed in 168 blocks, 4,000 of them never answered\. 168 blocks are ranked, and the first 10 are shown\./);
  page.get("real-gaps-save").fire("click");
  const file = parse(page.downloads[0].text);
  assert.equal(file.rows.length, 168);
  assert.equal(file.rows.reduce((total, row) => total + Number(row[4]), 0), 200000);
  assert.ok(pickMs < 10000, `changing the block length took ${pickMs} ms`);
});

test("a shared link is the same as before: it carries none of the new settings", () => {
  const app = read("app.js");
  assert.match(app, /var shared = fields\.concat\(\["oneTimeCost", "monthlyCost", "goal", "staffHours", "handleMinutes", "staffShare"\]\);/);
  const link = app.slice(app.indexOf("function scenarioLink()"), app.indexOf("function readHash()"));
  assert.doesNotMatch(link, /real-|gap/);
});

// Hours for each day of the week, each rep within each source, and follow-up touches

const tableRows = (page, id) => page.get(id).children.map((row) => row.children.map((cell) => cell.textContent));

test("the page has a start and an end for each day of the week, and a fixed choice that turns them on", () => {
  const names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  names.forEach((name, index) => {
    assert.ok(html.includes(`<label for="real-open-${index}">${name} start</label>`));
    assert.ok(html.includes(`<label for="real-close-${index}">${name} end</label>`));
    assert.match(html, new RegExp(`<div class="pair" id="real-each-${index}">`));
  });
  const choice = html.match(/<select id="real-hours-each"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...choice.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]), ["same", "each"]);
  // The script fills each list with the same fixed hours and adds no other choice.
  const page = openPage();
  for (let day = 0; day < 7; day++) {
    assert.deepEqual(page.get("real-open-" + day).children.map((option) => option.value), page.get("real-open").children.map((option) => option.value));
    assert.equal(page.get("real-open-" + day).children.length, 24);
    assert.equal(page.get("real-close-" + day).children.length, 24);
    assert.deepEqual([page.get("real-open-" + day).value, page.get("real-close-" + day).value], ["9", "17"]);
  }
  assert.equal(page.get("real-hours-each").children.length, 0);
  // On a wide screen a pair is laid out as a grid, which would show a pair that is switched off. This rule keeps it hidden.
  assert.match(read("style.css"), /\.pair\[hidden\]\s*\{\s*display: none;\s*\}/);
});

test("with the default choice, and with each day set to the same hours, business hours give the figures they always did", () => {
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  page.pick("real-hours", "business");
  const before = {
    result: page.get("real-result").textContent,
    help: page.get("real-hours-help").textContent,
    clock: tableRows(page, "real-clock-rows"),
    note: page.get("real-clock-note").textContent,
    missed: page.get("real-missed-count").textContent,
    weeks: tableRows(page, "real-trend-rows"),
    owners: tableRows(page, "real-groups-rows"),
  };
  // The figures the README has carried since business hours were added.
  assert.deepEqual(before.clock[0], ["Median", "29 min", "47 min"]);
  assert.deepEqual(before.clock[1], ["Average", "40 min", "8.6 hr"]);
  assert.match(before.help, /^Only time from 9 am to 5 pm, Monday to Friday, counts\./);
  assert.equal(page.get("real-hours-same").hidden, false);
  assert.equal(page.get("real-hours-each-fields").hidden, true);
  const now = () => ({
    result: page.get("real-result").textContent,
    help: page.get("real-hours-help").textContent,
    clock: tableRows(page, "real-clock-rows"),
    note: page.get("real-clock-note").textContent,
    missed: page.get("real-missed-count").textContent,
    weeks: tableRows(page, "real-trend-rows"),
    owners: tableRows(page, "real-groups-rows"),
  });
  // Turning the choice on changes nothing until a day is changed: every word and figure is the same.
  page.pick("real-hours-each", "each");
  assert.equal(page.get("real-hours-same").hidden, true);
  assert.equal(page.get("real-hours-each-fields").hidden, false);
  assert.deepEqual(now(), before);
  // Days off have no row to fill in.
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((day) => page.get("real-each-" + day).hidden), [false, false, false, false, false, true, true]);
  // A choice that is not on the list means the same hours on every day.
  page.pick("real-close-4", "13");
  assert.notDeepEqual(now(), before);
  for (const bad of ["<script>", "EACH", "each ", "", "1", "true"]) {
    page.pick("real-hours-each", bad);
    assert.deepEqual(now(), before, `${bad} turned hours by day on`);
    assert.equal(page.get("real-hours-each-fields").hidden, true);
  }
  // With every hour counted the choice does nothing.
  page.pick("real-hours-each", "each");
  page.pick("real-hours", "all");
  assert.equal(page.get("real-hours-fields").hidden, true);
  assert.match(page.get("real-result").textContent, /Median 47 min/);
  assertOnlyPlainText(page);
});

test("a short Friday and a Saturday morning change business hours time, and the page says which hours it counted", () => {
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  page.pick("real-hours", "business");
  // The seven pairs start at the shared hours the first time the choice is made.
  page.pick("real-open", "8");
  page.pick("real-close", "18");
  const shared = tableRows(page, "real-clock-rows");
  page.pick("real-hours-each", "each");
  assert.deepEqual(tableRows(page, "real-clock-rows"), shared);
  for (let day = 0; day < 7; day++) assert.deepEqual([page.get("real-open-" + day).value, page.get("real-close-" + day).value], ["8", "18"]);
  assert.match(page.get("real-hours-help").textContent, /^Only time from 8 am to 6 pm, Monday to Friday, counts\./);
  for (let day = 0; day < 7; day++) {
    page.get("real-open-" + day).value = "9";
    page.get("real-close-" + day).value = "17";
  }
  page.pick("real-close-4", "13");
  assert.match(page.get("real-hours-help").textContent, /^Only time from 9 am to 5 pm on Monday to Thursday; 9 am to 1 pm on Friday, counts\./);
  assert.deepEqual(tableRows(page, "real-clock-rows"), [
    ["Median", "28 min", "47 min"],
    ["Average", "39 min", "8.6 hr"],
    ["Slowest tenth start at", "1.5 hr", "1.3 days"],
    ["Answered within 5 min", "11.7%", "3.6%"],
  ]);
  assert.match(page.get("real-clock-note").textContent, /Business hours counts only 9 am to 5 pm on Monday to Thursday; 9 am to 1 pm on Friday\./);
  // Going back to shared hours and on again keeps the days as they were set.
  page.pick("real-hours-each", "same");
  assert.deepEqual(tableRows(page, "real-clock-rows"), shared);
  page.pick("real-hours-each", "each");
  assert.equal(page.get("real-close-4").value, "13");
  assert.deepEqual(tableRows(page, "real-clock-rows")[0], ["Median", "28 min", "47 min"]);
  // Saturday as a short sixth day.
  for (let day = 0; day < 7; day++) page.get("real-day-" + day).checked = day < 6;
  page.pick("real-days", "custom");
  assert.equal(page.get("real-each-5").hidden, false);
  assert.equal(page.get("real-each-6").hidden, true);
  page.pick("real-open-5", "10");
  page.pick("real-close-5", "14");
  assert.match(page.get("real-hours-help").textContent, /9 am to 5 pm on Monday to Thursday; 9 am to 1 pm on Friday; 10 am to 2 pm on Saturday, counts/);
  assert.deepEqual(tableRows(page, "real-clock-rows")[0], ["Median", "29 min", "47 min"]);
  // The Markdown summary says which hours were counted.
  page.get("real-markdown").fire("click");
  assert.ok(page.get("real-markdown-box-text").value.includes("- **Time counted:** business hours, 9 am to 5 pm on Monday to Thursday; 9 am to 1 pm on Friday; 10 am to 2 pm on Saturday\n"));
  // A holiday on the short Friday is still a whole day off.
  page.pick("real-holidays", "2026-03-06");
  assert.match(page.get("real-hours-help").textContent, /10 am to 2 pm on Saturday, skipping 1 holiday, counts/);
  page.pick("real-holidays", "");
  // An end at or before the start names the day and shows no figures.
  page.pick("real-close-5", "10");
  assert.equal(page.get("real-result").textContent, "Saturday: The end of business hours must be after the start.");
  assert.equal(page.get("real-apply").disabled, true);
  assert.equal(page.get("real-clock").hidden, true);
  // An hour that is not on the list is refused the same way, and is never shown as typed in an attribute.
  page.pick("real-close-5", "14");
  for (const bad of ["99", "-1", "9.5", "<script>", "", "1e1x"]) {
    page.pick("real-open-2", bad);
    assert.match(page.get("real-result").textContent, /^Wednesday: (Pick a start and an end hour|Business hours must)/, `${bad} was used`);
    assert.equal(page.get("real-apply").disabled, true);
  }
  page.pick("real-open-2", "9");
  assert.equal(page.get("real-apply").disabled, false);
  // The hidden shared hours are not read while each day has its own.
  page.pick("real-open", "99");
  assert.equal(page.get("real-apply").disabled, false);
  assert.deepEqual(tableRows(page, "real-clock-rows")[0], ["Median", "29 min", "47 min"]);
  assertOnlyPlainText(page);
});

test("a shared link is the same as before, and an old link still fills the form with the same figures", () => {
  const app = read("app.js");
  const link = app.slice(app.indexOf("function scenarioLink()"), app.indexOf("function readHash()"));
  assert.doesNotMatch(link, /real-|cross|touch|each|daily/);
  const reader = app.slice(app.indexOf("function readHash()"), app.indexOf("function copyText("));
  assert.doesNotMatch(reader, /real-|cross|touch|each|daily/);
  // A link made before this change, opened now.
  const page = openPage({ hash: LINK });
  assert.equal(page.get("leadsPerMonth").value, "800");
  assert.equal(page.get("targetMinutes").value, "10");
  assert.equal(page.get("annualGap").textContent, "$903,057");
  assert.equal(page.get("monthlyGap").textContent, "$75,255");
  // A link that tries to set the new choices sets nothing.
  const crafted = openPage({ hash: LINK + "&real-hours-each=each&real-cross-min=1&real-second=1&daily=9-13" });
  assert.equal(crafted.get("annualGap").textContent, "$903,057");
  assert.equal(crafted.get("real-hours-each").value, "same");
  assert.equal(crafted.get("real-cross-min").value, "5");
});

test("the sample shows each rep within each source, ranked, with thin pairs counted and not ranked", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  assert.equal(page.get("real-cross-save").disabled, false === true);
  page.get("real-cross-save").fire("click");
  assert.equal(page.downloads.length, 0);
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  assert.equal(page.get("real-cross").hidden, false);
  assert.equal(page.get("real-cross-title").textContent, "Response time by owner within source");
  assert.deepEqual(tableRows(page, "real-cross-head"), [["Pair rank", "owner", "source", "Leads", "Median", "Within target", "Never answered"]]);
  for (const cell of page.get("real-cross-head").children[0].children) assert.equal(cell.scope, "col");
  const rows = tableRows(page, "real-cross-rows");
  assert.equal(rows.length, 20);
  assert.deepEqual(rows[0], ["1", "Rep B", "Event", "10", "6.6 hr", "0%", "0"]);
  assert.deepEqual(rows[1], ["2", "Rep C", "Web form", "36", "3 hr", "2.8%", "0"]);
  assert.deepEqual(rows[4], ["5", "Rep E", "Referral", "14", "1.4 hr", "0%", "2"]);
  assert.deepEqual(rows[19], ["20", "Rep A", "Referral", "11", "19 min", "18.2%", "0"]);
  assert.equal(page.get("real-cross-top").textContent, "Slowest pair with at least 5 leads: Rep B within Event. 10 leads, a median of 6.6 hr, and 0 never answered.");
  const note = page.get("real-cross-note").textContent;
  assert.match(note, /^22 pairs of values hold 363 leads\. 20 pairs are ranked, slowest median first\. 2 pairs have fewer than 5 leads and are not ranked: 2 leads in all, 0 never answered\. The download lists each one with its count\./);
  assert.match(note, /Within target is the share of all of a pair's leads answered within 5 min, so a lead that was never answered counts as missed\./);
  // The pairs hold the same leads as either breakdown.
  const sum = (id, column) => tableRows(page, id).reduce((total, row) => total + Number(row[column]), 0);
  assert.equal(sum("real-groups-rows", 1), 363);
  assert.equal(sum("real-sources-rows", 1), 363);
  assert.equal(sum("real-cross-rows", 3) + 2, 363);
  assert.equal(sum("real-cross-rows", 6), sum("real-groups-rows", 4));

  // The download has every pair: the ranked ones, then the thin ones with a blank rank.
  page.get("real-cross-save").fire("click");
  assert.equal(page.downloads[0].name, "response-time-by-both-groups.csv");
  assert.equal(page.get("real-cross-save-status").textContent, "Saved response-time-by-both-groups.csv with 22 rows.");
  const file = parse(page.downloads[0].text);
  assert.deepEqual(file.headers, ["Rank", "owner", "source", "Leads", "Answered", "Never answered", "Median (minutes)", "Within target (%)"]);
  assert.deepEqual(file.rows[0], ["1", "Rep B", "Event", "10", "10", "0", "393.5", "0"]);
  assert.deepEqual(file.rows.slice(20).map((row) => [row[0], row[2], row[3]]), [["", "(blank)", "1"], ["", "(blank)", "1"]]);
  assert.equal(file.rows.reduce((total, row) => total + Number(row[3]), 0), 363);
  rows.forEach((row, index) => assert.deepEqual(file.rows[index].slice(0, 4), row.slice(0, 4)));

  // A higher minimum ranks fewer pairs and says how many leads were set aside.
  page.pick("real-cross-min", "20");
  assert.equal(page.get("real-cross-save-status").textContent, "");
  assert.equal(tableRows(page, "real-cross-rows").length, 7);
  assert.equal(page.get("real-cross-top").textContent, "Slowest pair with at least 20 leads: Rep C within Web form. 36 leads, a median of 3 hr, and 0 never answered.");
  assert.match(page.get("real-cross-note").textContent, /7 pairs are ranked, slowest median first\. 15 pairs have fewer than 20 leads and are not ranked: 171 leads in all, 3 never answered\./);
  page.get("real-cross-save").fire("click");
  const fewer = parse(page.downloads[1].text);
  assert.equal(fewer.rows.length, 22);
  assert.equal(fewer.rows.filter((row) => row[0] === "").length, 15);
  // A minimum nothing reaches ranks nothing and still counts every lead.
  page.pick("real-cross-min", "500");
  assert.equal(page.get("real-cross-wrap").hidden, true);
  assert.equal(page.get("real-cross-top").textContent, "No pair has 500 leads or more, so nothing is ranked. Lower the fewest leads a pair needs.");
  assert.match(page.get("real-cross-note").textContent, /0 pairs are ranked, slowest median first\. 22 pairs have fewer than 500 leads and are not ranked: 363 leads in all, 4 never answered\./);
  page.pick("real-cross-min", "5");

  // The target and business hours move the table the same way they move the breakdowns.
  page.type("targetMinutes", "60");
  assert.deepEqual(tableRows(page, "real-cross-rows")[1], ["2", "Rep C", "Web form", "36", "3 hr", "50%", "0"]);
  page.type("targetMinutes", "5");
  page.pick("real-hours", "business");
  assert.deepEqual(tableRows(page, "real-cross-rows")[0], ["1", "Rep E", "Web form", "38", "1.4 hr", "0%", "0"]);
  assert.match(page.get("real-cross-note").textContent, /Medians are in business hours time\./);
  page.pick("real-hours", "all");

  // The table needs both lists, and two different columns.
  page.pick("real-source", -1);
  assert.equal(page.get("real-cross").hidden, true);
  assert.equal(page.get("real-cross-save").disabled, true);
  page.get("real-cross-save").fire("click");
  page.pick("real-source", 4);
  assert.equal(page.get("real-cross").hidden, true);
  page.pick("real-source", 5);
  page.pick("real-group", -1);
  assert.equal(page.get("real-cross").hidden, true);
  page.pick("real-group", "<script>");
  assert.equal(page.get("real-cross").hidden, true);
  page.pick("real-group", "4.5");
  assert.equal(page.get("real-cross").hidden, true);
  page.pick("real-group", 99);
  assert.equal(page.get("real-cross").hidden, true);
  assert.equal(page.downloads.length, 2);
  // Either order of the two columns works.
  page.pick("real-group", 5);
  page.pick("real-source", 4);
  assert.equal(page.get("real-cross-title").textContent, "Response time by source within owner");
  assert.equal(tableRows(page, "real-cross-rows")[0].slice(1, 3).join(" / "), "Event / Rep B");
  // With one column of response times the table is still there.
  page.pick("real-mode", "column");
  assert.equal(page.get("real-cross").hidden, false);
  assert.match(page.get("real-cross-note").textContent, /^22 pairs of values hold 366 leads\./);
  assertOnlyPlainText(page);
});

test("the fewest leads a pair needs only accepts a whole number, and nothing is guessed from anything else", () => {
  assert.match(html, /<input id="real-cross-min" type="number" inputmode="numeric" min="1" max="200000" step="1" value="5" aria-describedby="real-cross-min-help" \/>/);
  const page = openPage();
  page.get("real-sample").fire("click");
  for (const bad of ["", " ", "0", "-3", "2.5", "1e2", "five", "0x10", "200001", "9999999", "<script>alert(1)</script>", "5; DROP", "٥"]) {
    page.pick("real-cross-min", bad);
    assert.equal(page.get("real-cross-top").textContent, "The fewest leads a pair needs must be a whole number from 1 to 200000.", `${bad} was used`);
    assert.equal(page.get("real-cross-min").attributes["aria-invalid"], "true");
    assert.equal(page.get("real-cross-rows").children.length, 0);
    assert.equal(page.get("real-cross-wrap").hidden, true);
    assert.equal(page.get("real-cross-save").disabled, true);
    page.get("real-cross-save").fire("click");
    page.get("real-markdown").fire("click");
    assert.ok(!page.get("real-markdown-box-text").value.includes("Pair rank"));
  }
  assert.equal(page.downloads.length, 0);
  for (const good of ["1", " 7 ", "007", "200000"]) {
    page.pick("real-cross-min", good);
    assert.equal(page.get("real-cross-min").attributes["aria-invalid"], "false");
    assert.match(page.get("real-cross-note").textContent, /^22 pairs of values hold 366 leads\./);
  }
  // The typed text is never written to the page.
  assertOnlyPlainText(page);
  const app = read("app.js");
  const part = app.slice(app.indexOf("function renderCross("), app.indexOf("var lastTouches"));
  assert.match(part, /\/\^\\d\{1,6\}\$\/\.test\(typed\)/);
  assert.doesNotMatch(part, /textContent = [^;]*typed/);
});

test("hostile values in both group columns stay plain text in the cross table, its download and the summary", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  const formulas = hostile.concat(["+1+1", "-2+3", "@SUM(A1)", "\t=1+1", "=cmd|' /C calc'!A0"]);
  const rows = [["=owner" + hostile[0] + "MARK", "@source" + hostile[1] + "MARK", "created_at", "first_response_at"]];
  formulas.forEach((first, index) => {
    for (let i = 0; i < 6; i++) rows.push([first + "MARK", formulas[(index + 1) % formulas.length] + "MARK", "2026-03-02 09:00", "2026-03-02 09:3" + i]);
  });
  rows.push(["x".repeat(500) + "MARK", "y".repeat(500) + "MARK", "2026-03-02 09:00", ""]);
  page.load(rows.map((row) => row.map((cell) => '"' + cell.replace(/"/g, '""') + '"').join(",")).join("\n"));
  page.pick("real-mode", "stamps");
  page.pick("real-created", 2);
  page.pick("real-responded", 3);
  page.pick("real-group", 0);
  page.pick("real-source", 1);
  assert.equal(page.get("real-cross").hidden, false);
  assert.equal(page.get("real-cross-title").textContent, "Response time by =owner" + hostile[0] + "MARK within @source" + hostile[1] + "MARK");
  const body = page.get("real-cross-rows").children;
  assert.equal(body.length, formulas.length);
  for (const row of body) {
    assert.equal(row.children.length, 7);
    for (const cell of row.children) {
      assert.ok(["th", "td"].includes(cell.tagName));
      assert.equal(cell.children.length, 0);
    }
    assert.ok(formulas.map((text) => text.trim()).includes(row.children[1].text.replace(/MARK$/, "")));
  }
  // A long value is cut on the page.
  page.pick("real-cross-min", "1");
  const long = tableRows(page, "real-cross-rows").find((row) => row[1].startsWith("xxx"));
  assert.deepEqual([long[1], long[2]], ["x".repeat(60) + "...", "y".repeat(60) + "..."]);
  page.get("real-cross-save").fire("click");
  const file = page.downloads[0];
  assert.equal(file.name, "response-time-by-both-groups.csv");
  const back = parse(file.text);
  assert.equal(back.ok, true);
  for (const row of [back.headers].concat(back.rows)) for (const cell of row) assert.doesNotMatch(cell, /^[=+\-@\t\r]/, `${JSON.stringify(cell)} could run as a formula`);
  assert.equal(back.headers[1], "'=owner" + hostile[0] + "MARK");
  assert.equal(back.headers[2], "'@source" + hostile[1] + "MARK");
  assert.ok(back.rows.some((row) => row[1] === "'=HYPERLINK(\"http://example.invalid\")MARK" && row[2] === "'+1+1MARK"));
  assert.ok(back.rows.some((row) => row[1] === "__proto__MARK" && row[2] === "constructorMARK"));
  // The summary escapes every value and header.
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  assert.ok(text.includes("| Pair rank | =owner&lt;img src=x onerror="));
  assert.doesNotMatch(text, /<(?!!-- -->)/);
  assert.doesNotMatch(text, /[^\\]\]\(|javascript:alert\(4\)\]/);
  assert.doesNotMatch(text, /@(?!<!-- -->)[A-Za-z0-9]/);
  assertOnlyPlainText(page, "MARK");
  assert.equal({}.polluted, undefined);
});

test("the sample shows who got a second and a third touch, the gaps, and who got one touch and nothing more", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  page.get("real-touches-save").fire("click");
  assert.equal(page.downloads.length, 0);
  page.get("real-sample").fire("click");
  // The two columns are found by name. With one column of response times there is no first response date to count from.
  assert.deepEqual([page.get("real-second").value, page.get("real-third").value], ["7", "8"]);
  assert.deepEqual(page.get("real-second").children.map((option) => option.text).slice(0, 2), ["Not used", "lead_id"]);
  assert.equal(page.get("real-touches").hidden, true);
  page.pick("real-mode", "stamps");
  assert.equal(page.get("real-touches").hidden, false);
  assert.equal(
    page.get("real-touches-top").textContent,
    "131 of 356 answered leads got one touch and nothing more, which is 36.8%. 225 got a second touch and 103 a third. The median gap between touches was 2.3 days.",
  );
  assert.deepEqual(tableRows(page, "real-touches-rows"), [
    ["First response", "356", "100%", "Not a gap"],
    ["Second touch", "225", "63.2%", "1.9 days"],
    ["Third touch", "103", "28.9%", "3.6 days"],
  ]);
  const note = page.get("real-touches-note").textContent;
  assert.match(note, /^Counts the 356 leads with a response time and readable touch dates\./);
  assert.match(note, /The median gap between touches is of 328 gaps, both kinds together\./);
  assert.match(note, /1 lead was left out because a touch date could not be read\. 1 lead was left out because a touch is dated before the one it follows\. 1 lead was left out because a third touch is filled in with no second\./);
  assert.match(note, /1 lead with a blank first response has a later touch filled in\. Never answered leads are not counted here\./);
  // It reports and does not judge.
  assert.match(note, /This table says what happened\. The tool has no view of its own on how many touches is right\./);
  assert.doesNotMatch(note + page.get("real-touches-top").textContent, /should|benchmark|typical|best practice|industry|recommended|too few|not enough/i);
  // The leads counted and the leads left out are the 359 with a response time.
  assert.match(page.get("real-result").textContent, /359 response times worked out/);
  assert.equal(356 + 1 + 1 + 1, 359);

  // Business hours change the response times and never the gaps.
  const top = page.get("real-touches-top").textContent;
  page.pick("real-hours", "business");
  assert.equal(page.get("real-touches-top").textContent, top);
  page.pick("real-hours", "all");
  // The time zone moves every date by the same amount, so the gaps hold.
  page.pick("real-zone", "-300");
  assert.equal(page.get("real-touches-top").textContent, top);
  assert.match(page.get("real-touches-note").textContent, /Times were moved to UTC-05:00/);
  page.pick("real-zone", "written");

  // The download has one row for each lead counted, with the rep when one is picked.
  page.get("real-touches-save").fire("click");
  assert.equal(page.downloads[0].name, "follow-up-touches.csv");
  assert.equal(page.get("real-touches-save-status").textContent, "Saved follow-up-touches.csv with 356 rows.");
  const file = parse(page.downloads[0].text);
  assert.deepEqual(file.headers, ["Row in file", "owner", "Touches", "First to second touch (minutes)", "Second to third touch (minutes)"]);
  assert.deepEqual(file.rows[0], ["2", "Rep C", "2", "3918", ""]);
  assert.equal(file.rows.filter((row) => row[2] === "1").length, 131);
  assert.equal(file.rows.filter((row) => row[2] === "2").length, 225 - 103);
  assert.equal(file.rows.filter((row) => row[2] === "3").length, 103);
  for (const row of file.rows) {
    assert.equal(row[3] === "", row[2] === "1");
    assert.equal(row[4] === "", row[2] !== "3");
  }
  // The four never answered leads and the three left out are not in the file.
  const listed = new Set(file.rows.map((row) => row[0]));
  for (const row of ["76", "161", "246", "302", "61", "101", "141"]) assert.ok(!listed.has(row), `row ${row} is in the file`);
  page.pick("real-group", -1);
  page.get("real-touches-save").fire("click");
  assert.deepEqual(parse(page.downloads[1].text).headers, ["Row in file", "Touches", "First to second touch (minutes)", "Second to third touch (minutes)"]);
  page.pick("real-group", 4);

  // Without the third touch the table has two rows and the third column is not read.
  page.pick("real-third", -1);
  assert.deepEqual(tableRows(page, "real-touches-rows"), [
    ["First response", "357", "100%", "Not a gap"],
    ["Second touch", "225", "63%", "1.9 days"],
  ]);
  // The lead with a third touch and no second is now a lead with one touch.
  assert.equal(page.get("real-touches-top").textContent, "132 of 357 answered leads got one touch and nothing more, which is 37%. 225 got a second touch. The median gap between touches was 1.9 days.");
  // A third touch needs a second.
  page.pick("real-second", -1);
  assert.equal(page.get("real-touches").hidden, true);
  page.pick("real-third", 8);
  assert.equal(page.get("real-touches").hidden, false);
  assert.equal(page.get("real-touches-top").textContent, "Pick the second touch column to count follow-up. A third touch is only counted after a second.");
  assert.equal(page.get("real-touches-wrap").hidden, true);
  assert.equal(page.get("real-touches-save").disabled, true);
  // The same column twice is refused.
  for (const [second, third] of [[2, -1], [3, -1], [7, 7], [8, 8], [7, 3]]) {
    page.pick("real-second", second);
    page.pick("real-third", third);
    assert.equal(page.get("real-touches-top").textContent, "Pick a different column for the creation, the first response and each touch.");
    assert.equal(page.get("real-touches-rows").children.length, 0);
    assert.equal(page.get("real-touches-save").disabled, true);
  }
  // A choice that is not a column is not used.
  for (const bad of ["<script>", "7.5", "99", "-2", "", "NaN"]) {
    page.pick("real-second", bad);
    page.pick("real-third", bad);
    assert.equal(page.get("real-touches").hidden, true, `${bad} was used`);
  }
  // A column with no dates in it counts nothing and says why.
  page.pick("real-second", 4);
  page.pick("real-third", -1);
  assert.equal(page.get("real-touches-top").textContent, "No lead with a response time and readable touch dates was found, so there is no follow-up to count.");
  assert.equal(page.get("real-touches-note").textContent, "359 leads were left out because a touch date could not be read. 4 leads with a blank first response have a later touch filled in. Never answered leads are not counted here.");
  assert.equal(page.downloads.length, 2);
  assertOnlyPlainText(page);
});

test("the follow-up table is in the Markdown summary, and both new tables are named and can scroll on their own", () => {
  for (const id of ["real-cross", "real-touches"]) {
    assert.match(html, new RegExp(`<table id="${id}-table" class="groups" aria-labelledby="${id}-title" aria-describedby="${id}-note">`));
    assert.match(html, new RegExp(`<div id="${id}-wrap" class="table-wrap" tabindex="0" role="region" aria-labelledby="${id}-title">`));
    assert.match(html, new RegExp(`<button type="button" id="${id}-save" class="button" disabled>[^<]{4,}</button>`));
    assert.match(html, new RegExp(`<span id="${id}-save-status" class="help" role="status"></span>`));
  }
  assert.match(html, /<label for="real-second">[^<]+<\/label>\s*<select id="real-second" aria-describedby="real-touch-help"><\/select>/);
  assert.match(html, /<label for="real-third">[^<]+<\/label>\s*<select id="real-third" aria-describedby="real-touch-help"><\/select>/);
  const page = openPage();
  page.get("real-sample").fire("click");
  page.pick("real-mode", "stamps");
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  assert.ok(
    text.includes(
      "**Follow-up after the first response, gaps by the clock**\n\n" +
        "| Touch | Leads | Share of answered leads | Median gap from the touch before |\n| --- | --- | --- | --- |\n" +
        "| First response | 356 | 100% | Not a gap |\n| Second touch | 225 | 63.2% | 1.9 days |\n| Third touch | 103 | 28.9% | 3.6 days |\n",
    ),
  );
  assert.ok(text.includes("\n" + page.get("real-touches-top").textContent + "\n"));
  assert.ok(
    text.includes(
      "**Response time by owner within source, slowest median first**\n\n| Pair rank | owner | source | Leads | Median | Within target | Never answered |\n| --- | --- | --- | --- | --- | --- | --- |\n| 1 | Rep B | Event | 10 | 6.6 hr | 0% | 0 |\n",
    ),
  );
  assert.ok(text.includes("\nShowing 5 of 20 ranked pairs.\n"));
  assert.ok(text.includes("\n" + page.get("real-cross-top").textContent + "\n"));
  assert.ok(text.includes("\n2 pairs have fewer than 5 leads and are not ranked: 2 leads in all, 0 never answered.\n"));
  assert.doesNotMatch(text, /\.\.\.\n/);
  // With the tables off, the summary has neither.
  page.pick("real-second", -1);
  page.pick("real-third", -1);
  page.pick("real-source", -1);
  page.get("real-markdown").fire("click");
  const without = page.get("real-markdown-box-text").value;
  assert.ok(!without.includes("Follow-up") && !without.includes("Pair rank") && !without.includes("got one touch"));
});

test("hostile text in the touch columns and their names never reaches the page as anything but text", () => {
  const { parse } = require("../csv.js");
  const page = openPage();
  const rows = [["=owner" + hostile[0] + "MARK", "created_at", "first_response_at", "second" + hostile[2] + "MARK", "third" + hostile[1] + "MARK"]];
  for (let day = 2; day <= 15; day++) {
    const date = `2026-03-${String(day).padStart(2, "0")}`;
    rows.push(["=cmd()MARK", date + " 10:00", date + " 10:30", date + " 16:00", day % 2 ? "2026-03-20 09:00" : ""]);
  }
  hostile.forEach((text) => rows.push(["okMARK", "2026-03-02 09:00", "2026-03-02 09:30", text + "MARK", text + "MARK"]));
  rows.push(["okMARK", "2026-03-02 09:00", "", "=1+1MARK", ""]);
  rows.push(["okMARK", "2026-03-02 09:00", "2026-03-02 09:30", "2026-03-02 10:00" + "9".repeat(5000), ""]);
  page.load(rows.map((row) => row.map((cell) => '"' + cell.replace(/"/g, '""') + '"').join(",")).join("\n"));
  page.pick("real-mode", "stamps");
  page.pick("real-created", 1);
  page.pick("real-responded", 2);
  page.pick("real-group", 0);
  // The hostile names still name a second and a third touch, so they are picked. They are only option text.
  assert.deepEqual([page.get("real-second").value, page.get("real-third").value], ["3", "4"]);
  assert.equal(page.get("real-touches").hidden, false);
  assert.deepEqual(tableRows(page, "real-touches-rows"), [
    ["First response", "14", "100%", "Not a gap"],
    ["Second touch", "14", "100%", "5.5 hr"],
    ["Third touch", "7", "50%", "10.7 days"],
  ]);
  assert.match(page.get("real-touches-note").textContent, /8 leads were left out because a touch date could not be read\./);
  assert.match(page.get("real-touches-note").textContent, /1 lead with a blank first response has a later touch filled in\./);
  // Nothing the table, the sentence or the note says came from the file.
  for (const id of ["real-touches-top", "real-touches-note", "real-touches-rows", "real-touches-title"]) {
    assert.ok(!page.get(id).textContent.includes("MARK"));
    assert.doesNotMatch(page.get(id).textContent, /[<>]|alert|HYPERLINK/);
  }
  page.get("real-touches-save").fire("click");
  const back = parse(page.downloads[0].text);
  assert.equal(back.rows.length, 14);
  for (const row of [back.headers].concat(back.rows)) for (const cell of row) assert.doesNotMatch(cell, /^[=+\-@\t\r]/, `${JSON.stringify(cell)} could run as a formula`);
  assert.equal(back.headers[1], "'=owner" + hostile[0] + "MARK");
  assert.equal(back.rows[0][1], "'=cmd()MARK");
  // Only the rep column holds text from the file.
  for (const row of back.rows) for (const cell of [row[0], row[2], row[3], row[4]]) assert.match(cell, /^[0-9.]*$/);
  page.get("real-markdown").fire("click");
  const text = page.get("real-markdown-box-text").value;
  const part = text.slice(text.indexOf("**Follow-up after"));
  assert.ok(part.length > 0 && !part.includes("MARK"));
  assertOnlyPlainText(page, "MARK");
  assert.equal({}.polluted, undefined);
});

test("a 200,000 row file fills the cross table and the follow-up table quickly, and the downloads have every row", () => {
  const { parse } = require("../csv.js");
  const lines = ["lead_id,created_at,first_response_at,owner,source,second_touch_at,third_touch_at"];
  const two = (value) => String(value).padStart(2, "0");
  for (let i = 0; i < 200000; i++) {
    const day = 1 + (i % 20);
    const hour = i % 24;
    const first = `2026-03-${two(day)} ${two(hour)}:${two(i % 60)}`;
    const second = i % 3 === 0 ? "" : `2026-03-${two(day + 2)} ${two(hour)}:${two(i % 60)}`;
    const third = i % 3 === 2 ? `2026-03-${two(day + 6)} ${two(hour)}:${two(i % 60)}` : "";
    lines.push(`L${i},2026-03-${two(day)} ${two(hour)}:00,${i % 50 === 0 ? "" : first},Rep ${i % 300},Source ${i % 7},${second},${third}`);
  }
  const page = openPage();
  page.load(lines.join("\n"));
  let start = Date.now();
  page.pick("real-mode", "stamps");
  const pickMs = Date.now() - start;
  assert.deepEqual([page.get("real-group").value, page.get("real-source").value, page.get("real-second").value, page.get("real-third").value], ["3", "4", "5", "6"]);
  assert.equal(page.get("real-cross-rows").children.length, 20);
  assert.match(page.get("real-cross-note").textContent, /^2,100 pairs of values hold 200,000 leads\. 2,100 pairs are ranked, slowest median first, and the first 20 are shown\. The download has every pair\./);
  assert.match(page.get("real-touches-top").textContent, /^65,333 of 196,000 answered leads got one touch and nothing more, which is 33\.3%\. 130,667 got a second touch and 65,333 a third\. The median gap between touches was 2 days\.$/);
  assert.match(page.get("real-touches-note").textContent, /2,666 leads with a blank first response have a later touch filled in\./);
  start = Date.now();
  page.get("real-cross-save").fire("click");
  page.get("real-touches-save").fire("click");
  const saveMs = Date.now() - start;
  const pairs = parse(page.downloads[0].text);
  assert.equal(pairs.rows.length, 2100);
  assert.equal(pairs.rows.reduce((total, row) => total + Number(row[3]), 0), 200000);
  assert.equal(page.downloads[1].text.split("\r\n").length, 196001);
  assert.equal(page.get("real-touches-save-status").textContent, "Saved follow-up-touches.csv with 196,000 rows.");
  // Generous limits, so a slow test machine does not fail.
  assert.ok(pickMs < 10000, `filling the tables took ${pickMs} ms`);
  assert.ok(saveMs < 10000, `two downloads took ${saveMs} ms`);
});

test("the page reads every date column of one file in one order, also when only a touch column shows it is day first", () => {
  const file = [
    "created_at,first_response_at,second_touch_at,third_touch_at",
    "05/03/2026 09:00,05/03/2026 10:00,15/03/2026 10:00,",
    "06/03/2026 09:00,06/03/2026 10:00,07/03/2026 10:00,25/03/2026 10:00",
    "07/03/2026 09:00,07/03/2026 10:00,,",
  ].join("\n");
  const page = openPage();
  page.load(file);
  page.pick("real-mode", "stamps");
  page.pick("real-created", 0);
  page.pick("real-responded", 1);
  page.pick("real-second", -1);
  page.pick("real-third", -1);
  // With no touch column picked nothing shows the order, so dates are read month first, as before.
  assert.doesNotMatch(page.get("real-result").textContent, /day first/);
  page.pick("real-second", 2);
  page.pick("real-third", 3);
  assert.match(page.get("real-result").textContent, /Dates were read as day first\./);
  const note = page.get("real-touches-note").textContent;
  assert.match(note, /Dates were read as day first\./);
  assert.doesNotMatch(note, /could not be read|dated before/);
  assert.deepEqual(tableRows(page, "real-touches-rows"), [
    ["First response", "3", "100%", "Not a gap"],
    ["Second touch", "2", "66.7%", "5.5 days"],
    ["Third touch", "1", "33.3%", "18 days"],
  ]);
  // A third touch column is only read after a second, so on its own it settles nothing.
  page.pick("real-second", -1);
  assert.doesNotMatch(page.get("real-result").textContent, /day first/);
});
