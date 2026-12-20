# Speed-to-Lead Calculator

See what slow lead follow-up costs in revenue. Enter your funnel numbers, your response time today, and the response time you could hit. The calculator shows the revenue gap per month and per year.

It runs entirely in your browser. No signup, no API keys, no tracking.

**[Try the live demo](https://shenrydev.github.io/speed-to-lead-calculator/)**

[![The calculator showing a revenue gap, payback figures, and a chart of revenue by response time](docs/screenshot.png)](https://shenrydev.github.io/speed-to-lead-calculator/)

## What it does

- **Revenue gap:** per month and per year, between your response time today and your target.
- **Your own decay rate:** enter conversion for fast-answered and slow-answered leads, and the calculator works out the key assumption from your data.
- **Cost and payback:** add what the fix costs to see net gain, payback period, and first-year net.
- **Chart:** monthly revenue across response times, with today and target marked.
- **Share it:** copy a link to your exact scenario, or copy a plain-text summary for chat or email.
- **Real response times:** upload a CSV of your leads' response times. See the median, the spread, the share answered on target, and use the result as "today".
- **After hours view:** split leads into business hours and after hours, each with its own response time, and see how much of the gap each one owns.
- **Lead source breakdown:** give up to 8 sources their own lead count and response time. The gap is split by source.
- **Scenario compare:** save one scenario, change the inputs, and see the two side by side.
- **Printable report:** one button prints the result, the chart, and the assumptions on a clean page.
- **Currency:** show results in US dollars, euros, British pounds, Canadian dollars, or Australian dollars. Only the symbol changes. No exchange rates are applied.

## Use it

**Option 1: use the [live demo](https://shenrydev.github.io/speed-to-lead-calculator/).** Nothing to install.

**Option 2: download and open.**

1. Click the green **Code** button on GitHub, then **Download ZIP**.
2. Unzip it.
3. Double-click `index.html`.

**Option 3: run it from a terminal.**

```bash
git clone https://github.com/shenrydev/speed-to-lead-calculator.git
```

```bash
cd speed-to-lead-calculator && python3 -m http.server 8000
```

Then open `http://localhost:8000`.

## What you enter

| Input | Meaning |
|---|---|
| Leads per month | New inbound leads in a typical month |
| Lead to opportunity rate today | Share of leads that become real opportunities at your current response time |
| Opportunity close rate | Share of opportunities that close |
| Average deal value | Revenue from one closed deal |
| Response time today | Minutes from lead arriving to first real contact |
| Target response time | The response time you want to compare against |
| Conversion lost per doubling | See below |
| One-time cost, added monthly cost | Optional. What it takes to hit the target response time |

## Groups of leads and real response times

One average response time hides the spread. Two features deal with that.

**Breakdowns.** Pick "Business hours and after hours" or "By lead source". Each group has its own lead count and response time. The calculator folds the groups into one blended response time: the single response time that would convert the same as your mix. It is at or below the plain average, because in this model conversion falls fastest in the first minutes. The result table then shows how much of the yearly gap comes from each group. The parts add up to the total.

**A CSV of real response times.** Export your leads with a column that holds the time to first response, in minutes, seconds, or hours. The calculator reads up to 20 MB and 200,000 rows in your browser. It shows how many leads were answered in each time band, the median, the average, where the slowest tenth starts, and the share answered within your target. Press "Use as today's response time" to put the blended figure into the form. Blank cells and text are skipped. Times under one minute count as one minute.

A shared link carries the blended totals, not the groups or the file.

## How the math works

The model assumes that each time response time doubles, you lose a fixed share of lead conversion.

```
conversion at T = conversion today x (1 - loss) ^ log2(T / response time today)
revenue = leads x conversion x close rate x deal value
```

Example: with a 10% loss per doubling, going from 4 hours to 2 hours lifts a 10% conversion rate to about 11.1%.

**The loss per doubling is an assumption, and it drives the whole result.** The default of 10% is a placeholder, not an industry benchmark. To get your own number, open "Work it out from your own data" under the assumption field. Split last quarter's leads into a fast group and a slow group, enter each group's typical response time and conversion rate, and the calculator solves for the loss:

```
loss = 1 - (slow conversion / fast conversion) ^ (1 / log2(slow time / fast time))
```

Payback is the one-time cost divided by the monthly gain after added monthly cost.

The model is a planning aid. It does not account for lead quality, time of day, or channel, and it is not a forecast.

## Security

Nothing you type is sent anywhere, and the browser enforces that. Shared links carry the numbers in the link itself. Details and how to verify it are in [SECURITY.md](SECURITY.md).

## Run the tests

Needs Node 20 or newer. No install step.

```bash
node --test
```

## Files

| File | What it is |
|---|---|
| `index.html` | The page |
| `calc.js` | The math, with no dependencies |
| `csv.js` | Reads a CSV of response times, with no dependencies |
| `app.js` | Connects the form to the math |
| `chart.js` | Draws the chart as plain SVG |
| `guard.js` | Keeps the page hidden if another site tries to embed it |
| `style.css` | Styles, light and dark |
| `test/calc.test.js` | Tests for the math |
| `test/security.test.js` | Tests that the security promises still hold |

## Want this on real data?

A calculator runs on estimates. The real version measures response time from your CRM, lead by lead, and alerts the team when a lead is waiting.

- **Guidebook:** a step-by-step guide to measuring and fixing speed to lead is in progress.
- **Build it with me:** [start a conversation](https://seankhenry.com/?intent=project#contact).

## License

MIT. See [LICENSE](LICENSE).
