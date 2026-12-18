# Security

## What this tool does with your data

Nothing leaves your browser.

- There is no server, no database, no login, no cookies, and no analytics.
- The page has no third-party scripts, fonts, or images.
- A content security policy in `index.html` sets `default-src 'none'`. The browser itself refuses any network request the page tries to make, including to this project's author.
- Nothing is saved on any server. Your numbers are kept in the page address after the `#` so you can share a scenario as a link. Browsers do not send that part of an address to any server. Anyone you send the link to can see the numbers in it, so share it only with people who should see them.

## How to check this yourself

1. Open the page, then open your browser's developer tools and select the Network tab.
2. Type in the form. No requests appear.
3. Read the source. It is five small files: `index.html`, `guard.js`, `calc.js`, `chart.js`, `app.js`.

You can also download the repo, turn off your internet connection, and open `index.html`. It works the same.

## What it defends against

| Attack | Defense |
|---|---|
| Your numbers being sent somewhere | The content security policy blocks every outbound request. There is no code that makes one. |
| Malicious code hidden in a shared link | Values from a link are accepted only if they are plain numbers. Anything else is dropped, and the link is rewritten to contain only known fields. |
| Script injection into the page | The page never builds HTML from text. Trusted Types is enforced, so browsers that support it refuse to let any script do so. |
| Running text as code | The policy blocks `eval` and similar. Inline scripts and inline styles are blocked too. |
| Another site embedding the tool to trick you (clickjacking) | The page stays hidden unless it is the top-level page. |
| Absurd inputs that break the math | Every input has an upper limit, so results are always finite numbers. |
| A compromised dependency | There are none. |
| Tracking or data left behind | No cookies, no local storage, no analytics. |

Tests in `test/security.test.js` check these on every change, so a later edit cannot quietly remove one.

## Limits you should know

- This is a static page hosted on GitHub Pages. Whoever controls this repository controls what the demo serves. If that matters to you, download the files, read them, and run your own copy.
- The frame protection relies on script, because GitHub Pages cannot send the response header that does this job natively. It fails closed: if scripts are disabled, the page stays hidden.
- Browser extensions you have installed can read any page you visit. No web page can prevent that.
- A shared link contains the numbers in it. Anyone who has the link can read them.

## Supply chain

- Zero runtime dependencies and zero build step. What is in the repo is what runs.
- The test workflow pins its one GitHub Action to a commit and has read-only permissions.

## Reporting a problem

Open a private report from the repository's Security tab, under "Report a vulnerability". Please do not open a public issue for security problems.
