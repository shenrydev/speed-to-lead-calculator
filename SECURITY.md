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
3. Read the source. It is four small files: `index.html`, `calc.js`, `chart.js`, `app.js`.

You can also download the repo, turn off your internet connection, and open `index.html`. It works the same.

## Supply chain

- Zero runtime dependencies and zero build step. What is in the repo is what runs.
- The test workflow pins its one GitHub Action to a commit and has read-only permissions.

## Reporting a problem

Open a private report from the repository's Security tab, under "Report a vulnerability". Please do not open a public issue for security problems.
