// Builds the Markdown summary that the "Copy summary as Markdown" buttons put
// on the clipboard. Pure text in, pure text out: no DOM and no network.
// Every value is escaped, so text from a lead file cannot add Markdown or
// HTML, cannot break a table, and a bare web or email address does not become
// a link.
(function (root) {
  "use strict";

  // The longest any one value may be in the summary.
  var MAX_VALUE = 80;

  // Cuts text to a limit without splitting a character in two.
  function cut(text, limit) {
    if (text.length <= limit) return text;
    var kept = text.slice(0, limit);
    var last = kept.charCodeAt(kept.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) kept = kept.slice(0, -1);
    return kept + "...";
  }

  // Makes one value safe to place in Markdown. Backslash goes first so the
  // escapes added after it are not escaped again.
  function escapeMarkdown(value, limit) {
    var text = String(value === undefined || value === null ? "" : value);
    // Line breaks, tabs, and other control characters become one space.
    text = text.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ").trim();
    text = cut(text, limit > 0 ? limit : MAX_VALUE);
    return text
      .replace(/\\/g, "\\\\")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/[|`*_\[\]~#]/g, "\\$&")
      .replace(/\b(https?|ftp|mailto):/gi, "$1\\:")
      .replace(/\bwww\./gi, function (match) {
        return match.slice(0, 3) + "\\.";
      })
      // A bare email address, or an at sign before a name, would become a
      // link or a mention. Renderers join the text around a backslash or an
      // entity again before they look for one, so neither stops it. An empty
      // HTML comment does: it shows nothing and splits the text in two. It is
      // the page's own fixed text, added after every "<" and ">" from the
      // value has been turned into an entity.
      .replace(/@(?=[\p{L}\p{N}])/gu, "@<!-- -->");
  }

  function tableLines(table) {
    var width = table.headers.length;
    function line(cells) {
      var out = [];
      for (var i = 0; i < width; i++) out.push(escapeMarkdown(cells[i]));
      return "| " + out.join(" | ") + " |";
    }
    var rule = [];
    for (var i = 0; i < width; i++) rule.push("---");
    return [line(table.headers), "| " + rule.join(" | ") + " |"].concat(table.rows.map(line));
  }

  // The model is plain data, already formatted the way the page shows it:
  //   { title, sections: [{ heading, items: [[label, value]], tables: [{ caption, headers, rows, more }], notes: [text] }] }
  // Sentences the page wrote itself may be longer than one value, so notes
  // and captions get a wider limit. They are still escaped.
  function buildMarkdown(model) {
    var lines = ["## " + escapeMarkdown(model.title)];
    (model.sections || []).forEach(function (section) {
      lines.push("", "### " + escapeMarkdown(section.heading), "");
      (section.items || []).forEach(function (item) {
        lines.push("- **" + escapeMarkdown(item[0]) + ":** " + escapeMarkdown(item[1], 240));
      });
      (section.tables || []).forEach(function (table) {
        if (!table.headers || !table.headers.length || !table.rows || !table.rows.length) return;
        lines.push("");
        if (table.caption) lines.push("**" + escapeMarkdown(table.caption, 160) + "**", "");
        lines = lines.concat(tableLines(table));
        if (table.more) lines.push("", escapeMarkdown(table.more, 240));
      });
      (section.notes || []).forEach(function (note) {
        if (note) lines.push("", escapeMarkdown(note, 400));
      });
    });
    return (lines.join("\n") + "\n").replace(/\n{3,}/g, "\n\n");
  }

  var api = { MAX_VALUE: MAX_VALUE, escapeMarkdown: escapeMarkdown, buildMarkdown: buildMarkdown };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SpeedToLeadSummary = api;
})(typeof self !== "undefined" ? self : this);
