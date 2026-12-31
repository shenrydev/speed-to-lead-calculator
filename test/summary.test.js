// The Markdown summary builder: what it writes, and that nothing a file holds
// can add Markdown, HTML, a table cell, or a live link.
const test = require("node:test");
const assert = require("node:assert/strict");

const { escapeMarkdown, buildMarkdown, MAX_VALUE } = require("../summary.js");

// The cells of one table row, split on the pipes that are not escaped.
function cells(line) {
  return line.replace(/\\[\s\S]/g, "xx").split("|").length - 2;
}

test("plain values pass through unchanged", () => {
  assert.equal(escapeMarkdown("4 hr 12 min"), "4 hr 12 min");
  assert.equal(escapeMarkdown("$1,250,000"), "$1,250,000");
  assert.equal(escapeMarkdown("37.5%"), "37.5%");
  assert.equal(escapeMarkdown(42), "42");
  assert.equal(escapeMarkdown(null), "");
  assert.equal(escapeMarkdown(undefined), "");
});

test("a backslash is escaped first, so later escapes are not doubled", () => {
  assert.equal(escapeMarkdown("a\\b"), "a\\\\b");
  assert.equal(escapeMarkdown("a\\|b"), "a\\\\\\|b");
});

test("HTML is turned into entities", () => {
  assert.equal(escapeMarkdown('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror="alert(1)"&gt;');
  assert.equal(escapeMarkdown("<script>alert(2)</script>"), "&lt;script&gt;alert(2)&lt;/script&gt;");
  assert.equal(escapeMarkdown("R&D &lt;"), "R&amp;D &amp;lt;");
});

test("Markdown marks get a backslash", () => {
  assert.equal(escapeMarkdown("a|b"), "a\\|b");
  assert.equal(escapeMarkdown("`code`"), "\\`code\\`");
  assert.equal(escapeMarkdown("**bold** _it_ ~~no~~"), "\\*\\*bold\\*\\* \\_it\\_ \\~\\~no\\~\\~");
  assert.equal(escapeMarkdown("[text](javascript:alert(1))"), "\\[text\\](javascript:alert(1))");
  assert.equal(escapeMarkdown("# Heading"), "\\# Heading");
  assert.equal(escapeMarkdown("![x](y)"), "!\\[x\\](y)");
});

test("line breaks and control characters become one space", () => {
  assert.equal(escapeMarkdown("one\r\ntwo\n\n# three\tfour"), "one two \\# three four");
  assert.equal(escapeMarkdown("a\u2028b\u0000c"), "a b c");
  assert.doesNotMatch(escapeMarkdown("x\r\n| y |\r\n|---|"), /[\r\n]/);
});

test("a bare web address does not become a link", () => {
  assert.equal(escapeMarkdown("http://evil.example/a"), "http\\://evil.example/a");
  assert.equal(escapeMarkdown("see HTTPS://evil.example"), "see HTTPS\\://evil.example");
  assert.equal(escapeMarkdown("ftp://evil.example"), "ftp\\://evil.example");
  assert.equal(escapeMarkdown("mailto:someone@evil.example"), "mailto\\:someone@<!-- -->evil.example");
  assert.equal(escapeMarkdown("www.evil.example"), "www\\.evil.example");
  assert.equal(escapeMarkdown("Www.evil.example"), "Www\\.evil.example");
  assert.equal(escapeMarkdown("<https://evil.example>"), "&lt;https\\://evil.example&gt;");
});

test("a formula cell stays plain text and its address is not a link", () => {
  assert.equal(escapeMarkdown('=HYPERLINK("http://evil.example","Click")'), '=HYPERLINK("http\\://evil.example","Click")');
  assert.equal(escapeMarkdown("=cmd|' /C calc'!A0"), "=cmd\\|' /C calc'!A0");
});

test("a 5,000 character value is cut to the limit", () => {
  const out = escapeMarkdown("N".repeat(5000));
  assert.equal(out, "N".repeat(MAX_VALUE) + "...");
  assert.equal(MAX_VALUE, 80);
  // Cut first, then escaped, so an escape is never split.
  const pipes = escapeMarkdown("|".repeat(5000));
  assert.equal(pipes, "\\|".repeat(MAX_VALUE) + "...");
  // A character made of two code units is not split.
  const faces = escapeMarkdown("\u{1F600}".repeat(100));
  assert.doesNotMatch(faces, /[\ud800-\udbff](?![\udc00-\udfff])/);
});

test("the summary has a title, sections, items, tables, and notes", () => {
  const text = buildMarkdown({
    title: "Speed-to-lead summary",
    sections: [
      {
        heading: "Lead file",
        items: [
          ["Target", "5 min"],
          ["Median response time", "42 min"],
        ],
        tables: [
          {
            caption: "Week by week",
            headers: ["Week starting", "Leads", "Median"],
            rows: [
              ["2026-03-02", "87", "38 min"],
              ["2026-03-09", "92", "44 min"],
            ],
            more: "Showing 2 of 30 weeks.",
          },
          { caption: "Empty", headers: ["A"], rows: [] },
        ],
        notes: ["The median went from 38 min to 44 min.", ""],
      },
    ],
  });
  assert.equal(
    text,
    [
      "## Speed-to-lead summary",
      "",
      "### Lead file",
      "",
      "- **Target:** 5 min",
      "- **Median response time:** 42 min",
      "",
      "**Week by week**",
      "",
      "| Week starting | Leads | Median |",
      "| --- | --- | --- |",
      "| 2026-03-02 | 87 | 38 min |",
      "| 2026-03-09 | 92 | 44 min |",
      "",
      "Showing 2 of 30 weeks.",
      "",
      "The median went from 38 min to 44 min.",
      "",
    ].join("\n"),
  );
});

test("hostile values cannot break a table, add a heading, or add a link", () => {
  const hostile = [
    "a|b|c|d",
    "x\n| injected | row |\n",
    "`code` **bold**",
    '<img src=x onerror="alert(1)">',
    '=HYPERLINK("http://evil.example")',
    "https://evil.example www.evil.example",
    "[click](https://evil.example)",
    "N".repeat(5000),
    "\\|",
  ];
  const text = buildMarkdown({
    title: "T",
    sections: [
      {
        heading: hostile[1],
        items: hostile.map((value) => [value, value]),
        tables: [{ caption: hostile[0], headers: [hostile[0], "Leads"], rows: hostile.map((value) => [value, "1"]), more: hostile[3] }],
        notes: hostile,
      },
    ],
  });
  const lines = text.split("\n");
  const table = lines.filter((line) => line.startsWith("| "));
  assert.equal(table.length, hostile.length + 2);
  for (const line of table) assert.equal(cells(line), 2, line);
  assert.equal(lines.filter((line) => /^#/.test(line)).length, 2);
  assert.doesNotMatch(text, /[<>]/);
  assert.doesNotMatch(text, /https?:\/\/|(^|[^\\])www\./m);
  // With the escaped characters taken out, no backtick, bracket, or tilde is left.
  assert.doesNotMatch(text.replace(/\\[\s\S]/g, ""), /`|\[|\]|~/);
  for (const line of lines) assert.ok(line.length < 1200, `a line is ${line.length} characters long`);
  // A table cell is cut to the value limit. A sentence gets more room, and is still cut.
  for (const line of table) assert.ok(!line.includes("N".repeat(MAX_VALUE + 1)));
  assert.ok(!text.includes("N".repeat(401)));
});

test("a short row is padded and a long row is cut to the header's width", () => {
  const text = buildMarkdown({ title: "T", sections: [{ heading: "H", tables: [{ headers: ["A", "B"], rows: [["1"], ["1", "2", "3"]] }] }] });
  assert.ok(text.includes("| 1 |  |\n| 1 | 2 |\n"));
});

// How a GitHub-flavoured Markdown renderer reads a line of text before it
// looks for bare email addresses: backslashes and entities are already turned
// back into characters and the pieces of text are joined, so neither one in
// place of the "@" stops the link. Only something that is not text, such as
// an HTML comment, splits the line. This reads each piece the same way and
// applies the renderer's rule for an address.
function findsEmail(markdown) {
  return markdown.split("<!-- -->").some((piece) => {
    const read = piece
      .replace(/&#(\d+);/g, (match, code) => String.fromCodePoint(Number(code)))
      .replace(/&amp;/g, "&")
      .replace(/\\([!-\/:-@\[-`{-~])/g, "$1");
    return /[A-Za-z0-9.+_-]+@[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.[A-Za-z0-9]/.test(read);
  });
}

test("a bare email address does not become a mailto link, and an at sign before a name is not a mention", () => {
  // The check itself sees an address, however the at sign is written.
  assert.equal(findsEmail("bob@evil.example"), true);
  assert.equal(findsEmail("bob\\@evil.example"), true);
  assert.equal(findsEmail("bob&#64;evil.example"), true);
  assert.equal(findsEmail("bob@&#8203;evil.example"), false);
  // An empty HTML comment after the at sign splits the address in two.
  assert.equal(escapeMarkdown("bob@evil.example"), "bob@<!-- -->evil.example");
  assert.equal(escapeMarkdown("cc @team now"), "cc @<!-- -->team now");
  assert.equal(escapeMarkdown("a@b@c.example"), "a@<!-- -->b@<!-- -->c.example");
  // An at sign with no letter or digit after it is left alone.
  assert.equal(escapeMarkdown("5 @ $2"), "5 @ $2");
  assert.equal(escapeMarkdown("ends with @"), "ends with @");
  for (const value of [
    "bob@evil.example",
    "Rep A <bob@evil.example>",
    "mailto:bob@evil.example",
    "xmpp:bob@evil.example/room",
    "a.b+c_d-e@sub.evil.example",
    "one@evil.example,two@evil.example",
    "bob@@evil.example",
    "bob\\@evil.example",
    "bob&#64;evil.example",
    "@team",
    "bob@" + "x".repeat(200) + ".example",
  ]) {
    const out = escapeMarkdown(value);
    assert.equal(findsEmail(out), false, out);
    assert.doesNotMatch(out, /@[A-Za-z0-9]/, out);
    // The comment is the only markup in the value: every angle bracket from the value itself is an entity.
    assert.doesNotMatch(out.split("@<!-- -->").join("@"), /[<>]/, out);
  }
  // A value cannot use the comment to hide or open markup of its own.
  assert.equal(escapeMarkdown("x@<!-- --><b>"), "x@&lt;!-- --&gt;&lt;b&gt;");
  assert.equal(escapeMarkdown("@--><script>"), "@--&gt;&lt;script&gt;");
  // In a table, an owner that is an address stays text in its cell, and the row keeps its cells.
  const text = buildMarkdown({ title: "T", sections: [{ heading: "H", items: [["Owner", "bob@evil.example"]], tables: [{ headers: ["Value", "Leads"], rows: [["amy@evil.example", "3"]] }], notes: ["cc carl@evil.example"] }] });
  assert.equal(findsEmail(text), false);
  assert.equal(text.match(/@<!-- -->/g).length, 3);
  assert.ok(text.includes("| amy@<!-- -->evil.example | 3 |"));
});

test("an @ before a letter or a digit of any script, not only an unaccented one, cannot become a mention in the Markdown", () => {
  assert.equal(escapeMarkdown("ask @\u00e9mile about it"), "ask @<!-- -->\u00e9mile about it");
  assert.equal(escapeMarkdown("@\u03a9mega and odette@\u00e9cole.example"), "@<!-- -->\u03a9mega and odette@<!-- -->\u00e9cole.example");
  assert.equal(escapeMarkdown("cc @\u043e\u043b\u044c\u0433\u0430 and @\u0663abc"), "cc @<!-- -->\u043e\u043b\u044c\u0433\u0430 and @<!-- -->\u0663abc");
  // An @ before a space or a mark is still left as it is.
  assert.equal(escapeMarkdown("5 @ 10, @"), "5 @ 10, @");
});
