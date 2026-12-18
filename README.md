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
