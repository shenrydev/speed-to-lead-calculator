# Security

## What this tool does with your data

Nothing leaves your browser.

- There is no server, no database, no login, no cookies, and no analytics.
- The page has no third-party scripts, fonts, or images.
- A content security policy in `index.html` sets `default-src 'none'`. The browser itself refuses any network request the page tries to make, including to this project's author.
- A response time file is read by your browser, on your device. It is never uploaded.
- Nothing is saved, on a server or in your browser. A saved scenario lives only in the open page. The address bar does not change while you type, so your numbers do not end up in browser history. Reload the page and they are gone.
- The made-up sample is built by the page itself. Loading it makes no request.
- A download is built by the page and handed to your browser to save on your device. It happens only when you press a download button, and it makes no request.
- "Copy summary as Markdown" puts text on your clipboard when you press it, or shows it in a read-only box when the clipboard is not available. The page never reads your clipboard. With a lead file loaded, the summary can hold values from the two columns you grouped by, in the two breakdowns and in the table that crosses them.
- "Copy link to this scenario" builds a link with your numbers after the `#`. Browsers do not send that part of an address to any server. When someone opens the link, the page reads the numbers and then removes them from the address. Anyone you send the link to can see the numbers in it, and the link you opened stays in your own history.

## How to check this yourself

1. Open the page, then open your browser's developer tools and select the Network tab.
2. Type in the form. No requests appear.
3. Read the source. It is seven small files: `index.html`, `guard.js`, `csv.js`, `calc.js`, `summary.js`, `chart.js`, `app.js`.

You can also download the repo, turn off your internet connection, and open `index.html`. It works the same.

## What it defends against

| Attack | Defense |
|---|---|
| Your numbers being sent somewhere | The content security policy blocks every outbound request. There is no code that makes one. |
| Malicious code hidden in a shared link | Only known fields are read, and each must parse as a number. A link is applied as sent: the breakdown is switched off and a field the link does not carry goes back to the value the page starts with, both fixed values of the page's own. A link with nothing the page can read changes nothing. The currency must be one of five known codes, and the goal period must be "month" or "year". The form is filled from the parsed number, never from the link's text. |
| Script injection into the page | The page never builds HTML from text. Trusted Types is enforced, so browsers that support it refuse to let any script do so. |
| Running text as code | The policy blocks `eval` and similar. Inline scripts and inline styles are blocked too. |
| Another site embedding the tool to trick you (clickjacking) | The page stays hidden unless it is the top-level page. |
| A CSV cell that contains script or HTML | Cells are only ever read as numbers or dates, or shown as plain text. The day by hour grid and the staffing by hour table are built from numbers the page worked out, never from the file's text, and that holds for the share within target in each cell too. The bucket table and its bars are built the same way, and each bar's length is a number. The week by week table is built from dates and numbers the page worked out, and the coverage gap table from day names and numbers the page worked out. The follow-up table is built from counts and gaps the page worked out, and a touch cell is only ever read as a date. The breakdown by rep or source, the table of each rep within each source, and the list of leads that missed the target show values from the file, and column names appear in the pickers, the table headings, and the column titles. Each is placed as plain text, never as HTML, and never in a link or an attribute. |
| A value in your file that a spreadsheet would run as a formula when you open a download | Every download is written by one function. A text cell that starts with `=`, `+`, `-`, `@`, a tab, or a carriage return gets a leading apostrophe, so it is shown as text. Figures are written as plain numbers. The file name is one of ten fixed names, never text from your file. |
| A value in your file that holds Markdown, markup, a link, or a formula, copied in the Markdown summary | Every value goes through one escape function. `\` is escaped first, then `&`, `<`, and `>` become entities, then `` \| ` * _ [ ] ~ # `` get a backslash. Line breaks become spaces, so a value cannot start a new table row or a heading. A backslash is put into `http:`, `https:`, `ftp:`, `mailto:`, and `www.` so a bare address is not turned into a link. An empty HTML comment, `<!-- -->`, is put after every `@` that a letter or digit follows, so a bare email address is not turned into a mail link. A backslash or an entity in place of the `@` would not do this, because a renderer looks for addresses after it has turned those back into characters. The comment is the page's own fixed text and is the only `<` or `>` the summary can hold. A value over 80 characters is cut. |
| A crafted value in "Sort the list by" or in "Show in each cell" | Both are fixed lists in the page, and the script adds no choice to either. A sort order is only used if it is one of six known names, and anything else means slowest first. A cell view that is not on the list shows medians. Neither choice is ever written to the page, and group values are compared as plain text to sort them. |
| A crafted value in the two coverage gap settings | The fewest leads a block needs is only read when it is one to six digits, and is used as a whole number from 1 to 200,000. Anything else ranks nothing and says why. The block length is a fixed list of 1, 2 and 4 hours, and anything else means 4. Neither is written to the page as typed, stored, or put in a shared link. |
| A crafted value in the fewest leads a pair needs | It is only read when it is one to six digits, and is used as a whole number from 1 to 200,000. Anything else ranks nothing and says why. It is not written to the page as typed, stored, or put in a shared link. |
| A crafted value in the hours for each day | "Hours on each work day" is a fixed list of two choices, and only the exact choice for different hours turns them on. Each start and end is a fixed list of hours, read only when it is one or two digits, and checked again by the math: a day that ends at or before its start, or an hour outside 0 to 24, gives a message that names the day and no figures. The hours are not stored and are not in a shared link. |
| A crafted value in the second or third touch column list | A choice is only used when it is the place of a column in the file, written in digits. Anything else means "Not used". The same column picked twice is refused. A touch cell over 40 characters is not read. A picked touch column is also looked at to settle whether the file writes dates day first, and for nothing else outside the follow-up table. |
| A crafted value in the time zone setting | Only the exact offsets on the list are accepted, from UTC-12:00 to UTC+14:00 in half hours. Anything else means "as written". |
| Text typed or pasted into "Holidays to skip" | Only a date written as four digits, two digits, two digits is read, and it is read as numbers. Anything else is not used. The page names up to five such entries under the field, as plain text, each cut to 20 characters. The field takes up to 400 dates and 8,000 characters, and more than that is refused whole. The dates are not stored and are not in a shared link. |
| A CSV value chosen to break the page's own code, such as `__proto__` | Values used to group leads are kept in a store with no built-in names, so they are only ever labels. |
| A huge or broken file freezing the page | Files over 20 MB are refused. Only the first 200,000 rows are read. A date cell over 40 characters is not read. The breakdown, the table of each rep within each source, and the list of leads that missed the target each put at most 20 rows on the page, the follow-up table at most 3, the weeks at most 26, and a value over 60 characters is cut short. Business hours are worked out in one step for each lead, however far apart the two dates are. |
| Absurd inputs that break the math | Every input has an upper limit, so results are always finite numbers. |
| A compromised dependency | There are none. |
| Tracking or data left behind | No cookies, no local storage, no analytics, and nothing written to the address while you type. |

Tests in `test/security.test.js` check these on every change, so a later edit cannot quietly remove one. They also run the page's script against files full of script and HTML, and against a 200,000 row file, and check where every piece of file text ends up.

## Limits you should know

- This is a static page hosted on GitHub Pages. Whoever controls this repository controls what the demo serves. If that matters to you, download the files, read them, and run your own copy.
- The frame protection relies on script, because GitHub Pages cannot send the response header that does this job natively. It fails closed: if scripts are disabled, the page stays hidden.
- Browser extensions you have installed can read any page you visit. No web page can prevent that.
- A downloaded file is an ordinary file on your device. The two breakdown files, the both groups file, the follow-up file and the missed leads file hold the names from the columns you grouped by. Whoever you send it to can read them.
- A shared link contains the numbers in it. Anyone who has the link can read them, and it is stored in the history of any browser that opens it.

## Supply chain

- Zero runtime dependencies and zero build step. What is in the repo is what runs.
- The test workflow pins its one GitHub Action to a commit and has read-only permissions.

## Reporting a problem

Open a private report from the repository's Security tab, under "Report a vulnerability". Please do not open a public issue for security problems.
