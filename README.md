# Speed-to-Lead Calculator

See what slow lead follow-up costs in revenue. Enter your funnel numbers, your response time today, and the response time you could hit. The calculator shows the revenue gap per month and per year.

It runs entirely in your browser. No signup, no API keys, no tracking.

**[Try the live demo](https://shenrydev.github.io/speed-to-lead-calculator/)**

[![The made-up sample lead file measured from two timestamps: the summary, the Copy summary as Markdown button, a table with business hours time beside clock time (median 29 min against 47 min), the response time by owner table with five reps, slowest first, and the response time by source table under it](docs/screenshot.png)](https://shenrydev.github.io/speed-to-lead-calculator/)

## What it does

- **Revenue gap:** per month and per year, between your response time today and your target.
- **Your own decay rate:** enter conversion for fast-answered and slow-answered leads, and the calculator works out the key assumption from your data.
- **Cost and payback:** add what the fix costs to see net gain, payback period, and first-year net.
- **Chart:** monthly revenue across response times, with today and target marked.
- **Share it:** copy a link to your exact scenario, or copy a plain-text summary for chat or email.
- **Copy as Markdown:** one button puts a Markdown summary on the clipboard for a ticket, a doc, or a chat: the revenue figures, and with a lead file the medians, the share within target, business hours beside clock time, the leads that missed the target, the day by hour grid, the five biggest coverage gaps with the ranking rule, and the week by week table.
- **Real response times:** upload a CSV of your leads' response times. See the median, the spread, the share answered on target, and use the result as "today".
- **Two timestamps:** no response time column? Pick the "lead created" and "first response" columns and the page works out each response time itself, with an option to count business hours only.
- **Your own work days, and both clocks side by side:** with business hours on, tick the days your team works, such as Tuesday to Saturday. A small table then shows the median, the average, the slowest tenth, and the share within target twice: in business hours time and by the clock.
- **Different hours for each day:** with business hours on, give each work day its own start and end, such as a Friday that ends at 1 pm or a short Saturday. Left alone, every work day keeps the same hours and every figure is what it was.
- **Holidays:** with business hours on, type the dates your team was closed, such as 2026-12-25. No minute of those days counts, the same as a day off.
- **Leads that missed the target:** a list of every lead that missed your target, slowest first, with its row in the file, its rep or source if you group by one, and how late it was. Sort it slowest first, fastest first, by row, or by rep. The page shows the first 20 and the download has them all, in the order you picked.
- **Week by week:** the median response time, the share within target, and the leads never answered for each week in the file, with one sentence on how the median moved.
- **Time zone setting:** if the file is in UTC and your team is not, pick a fixed offset from UTC-12:00 to UTC+14:00. Business hours, the day by hour grid, and staffing by hour then use the moved time.
- **Response time buckets:** a table and a bar chart of how many leads were answered in 5 minutes or less, 5 to 30 minutes, 30 to 60 minutes, 1 to 4 hours, 4 to 24 hours, and over 24 hours. With two timestamps, leads that were never answered get their own row.
- **CSV downloads:** save the buckets, the breakdown by rep, the breakdown by source, each rep within each source, the follow-up touches, staffing by hour, the leads that missed the target, the day by hour grid, the coverage gaps, and the weeks as CSV files. They are built in your browser and saved straight to your device.
- **Breakdown by rep and by source, together:** a column named like an owner or a rep and a column named like a source or a channel are picked for you, and each gets its own table: leads, median response time, share within target, and leads never answered for each value, slowest first. Either list takes any column.
- **Each rep within each source:** when both group by columns are picked, one more table crosses them: a row for each pair, such as one rep and one source, with its leads, median response time, share within target, and leads never answered. You set the fewest leads a pair needs to be ranked. A pair with fewer is still counted, and is in the download with a blank rank.
- **Follow-up after the first response:** if the file has the date and time of a second and a third touch, pick those columns. The page shows how many leads got a second and a third touch, the median gap between touches, and how many got one touch and nothing more. It has no view on how many touches is right.
- **Day by hour grid:** add the column that says when each lead arrived. See the median response time for every hour of every day of the week, and a plain sentence naming the slowest block. Switch the cells to the share answered within your target to see which hours miss it most, or to the median with the number of leads under it. A made-up sample is built in, so you can try it without a file.
- **Coverage gap finder:** a ranked list of the blocks of the week where leads arrive and wait longest or are never answered: leads, never answered, the share never answered, the median wait, and how many missed your own target. You set the fewest leads a block needs to be ranked, the lead count is on every row, and the ranking rule is written out under the table.
- **Target finder:** enter a revenue goal, per month or per year. The calculator works out the response time that reaches it, or tells you that speed alone cannot.
- **Staffing view:** see how many reps must be on at once to answer leads within your target, and what happens with one fewer.
- **Staffing by hour:** with a file loaded, see the reps needed in each four hour block of each day of the week, and which block needs the most.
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
| Extra revenue goal | Target finder. The revenue you want to add, per month or per year |
| Hours staffed per week | Staffing view. Hours in a week when someone is on to answer leads |
| Minutes to handle one lead | Staffing view. How long one lead keeps one rep busy |
| Leads that must be answered within the target | Staffing view. The share you want answered in time. The default is 80% |

## Groups of leads and real response times

One average response time hides the spread. Two features deal with that.

**Breakdowns.** Pick "Business hours and after hours" or "By lead source". Each group has its own lead count and response time. The calculator folds the groups into one blended response time: the single response time that would convert the same as your mix. It is at or below the plain average, because in this model conversion falls fastest in the first minutes. The result table then shows how much of the yearly gap comes from each group. The parts add up to the total.

**A CSV of real response times.** Export your leads with a column that holds the time to first response, in minutes, seconds, or hours. If your export has two dates and no response time, see "Two timestamps" below. The calculator reads up to 20 MB and 200,000 rows in your browser. It shows how many leads were answered in each response time bucket, the median, the average, where the slowest tenth starts, and the share answered within your target. Press "Use as today's response time" to put the blended figure into the form. Blank cells and text are skipped. Times under one minute count as one minute.

**The day by hour grid.** Open "Use real response times from a CSV" and press "Try a made-up sample", or load your own file. In "When the lead arrived column", pick a column that holds a date and a time. The grid has one column for each day and one row for each hour. Each cell shows the median response time for leads that arrived in that hour. Switch "Show in each cell" to see lead counts, the share answered within target, or the median with the number of leads under it in the same cell. Every cell shows its figure as text, and the shading only repeats it. Above the grid, one sentence names the slowest day and four hour block that has at least 5 leads. "Download grid as CSV" under the grid saves every cell: the leads and the median for each of the 168 hours of the week.

**Share within target on the grid.** Set "Show in each cell" to "Share answered within target". Each cell then shows, as a percent, how many of the leads that arrived in that hour were answered within "Target (minutes)" in the form. A lead answered in exactly the target time is within it. A lead that was never answered counts as a miss in the hour it arrived, the same way the list of leads that missed the target counts it. The grid and that list cover the same leads when the arrival date of every lead can be read. A lead whose arrival date cannot be read has no hour to go in, so it is left off the grid. With two timestamps such a row is left out of the list as well, because its response time cannot be worked out. With one column of response times it stays in the list, so the list can hold more leads than the grid, and the sentence under the grid says how many were left off. The shading has six steps, from 90% or more down to under 10%, and stronger shading means a lower share. The percent in a cell is rounded to a whole number, but never up into the next step and never to 100% while a lead missed: 26 of 29 is shown as 89%, not 90%. The sentence above the grid names the day and four hour block with the lowest share among blocks with at least 5 leads. If two blocks tie, the one with more leads is named. Hover or focus is not needed to read a cell: the percent is text in it, and a screen reader hears the day, the hour, the median, the leads, and how many were within the target. With a target in the form, the grid download has three more columns at the end: never answered, within target, and within target as a percent. With business hours on, the response times checked against the target are business hours time. A file where every lead was never answered still gets a grid when a target is set: each cell with leads shows 0%. With no target in the form, the cells show medians and the page says why.

**Coverage gaps.** Under the grid, "Coverage gaps: when leads wait longest" uses the same arrival column, the same time zone setting and the same response times. It sorts every lead into a block, a day of the week and four hours, by when the lead arrived, and lists the blocks from the biggest gap down. Each row has the block, the leads that arrived in it, how many were never answered, that as a share, the median wait of the leads that were answered, and how many missed the target, as a count and a share.

- **The ranking rule.** The block with the highest share of leads that missed "Target (minutes)" comes first. A lead answered late missed it, and so did a lead that was never answered. A lead answered in exactly the target time did not. A tie goes to the higher share never answered, then the longer median wait, then the block with more leads, then the earlier day and hour. With no target in the form, the order starts at the share never answered. The rule is written under the table with the numbers it used.
- **Thin blocks.** "Fewest leads a block needs to be ranked" starts at 5 and takes any whole number from 1 up. A block with fewer leads is not ranked, so one slow lead at 3 am does not top the list. It is not hidden either: the note under the table says how many such blocks there are and how many leads and never answered leads they hold, and the download lists each one with its count and a blank rank.
- **Block length.** "Length of each block" is 4 hours, 2 hours, or 1 hour. Shorter blocks are more exact and hold fewer leads each, so more of them fall under the minimum.
- **No benchmark.** The only threshold is the target you typed in the form. The tool has no view of its own on what a good response time is.

The page shows the first 10 ranked blocks. "Download coverage gaps as CSV" has every block that had a lead. With business hours on, waits are business hours time, so a lead that arrives at night starts its clock when the hours next open and night blocks look better than they do by the clock. Count every hour to see the wait by the clock. A lead counts as never answered only when its first response is blank, or with one column of response times, when that cell is blank. A lead whose response time cannot be worked out for another reason, such as a date that cannot be read, is left out and counted in the note.

Dates can look like `2026-03-02 09:15`, `2026-03-02T09:15:00Z`, `3/2/2026 9:15 AM`, or `02.03.2026 09:15`. The hour is used as written unless you pick a time zone, so by default a file in UTC gives a grid in UTC. Dates like `3/4/2026` are read month first, unless the file has a date that only works day first. With two timestamps the page looks for such a date in the creation column, the first response column, and the second and third touch columns when they are picked, and reads all of them the same way. So a second touch on `15/03/2026` makes `05/03/2026` in the creation column the 5th of March too. Rows with a date that cannot be read are counted and reported under the grid.

**Two timestamps.** Many exports have no response time column, only a date for when the lead was created and one for the first response. Set "Response times come from" to "Two timestamps", then pick the two columns. The response time is the first response minus the creation. Both are read as written, in the same formats as the grid, unless you pick a time zone. Seconds are kept. Nothing is guessed:

- A blank first response counts as never answered. Those leads are reported as their own number and are left out of the median and the other figures.
- A row where either date cannot be read is left out and counted.
- A row where the first response is before the creation is left out and counted.

**Business hours.** Set "Time that counts" to "Business hours only" and pick a start hour, an end hour, and the days that count: Monday to Friday, every day, or "Pick the days", which shows a tick box for each day of the week. Then only minutes inside those hours are counted. A lead that arrives at night starts its clock when the hours next open. With 9 am to 5 pm on weekdays, a lead created on Friday at 4:30 pm and answered on Monday at 9:20 am has a response time of 50 minutes: 30 on Friday and 20 on Monday. A lead that is created and answered outside those hours has no working time at all, so it counts as 1 minute, the shortest time this tool uses. Every day is 24 hours long.

**Different hours for each day.** "Hours on each work day" starts at "The same hours on every work day", which is how the tool has always counted. Pick "Different hours for each day" and each work day gets its own start and end. The first time you pick it, every day starts at the hours you had set, so nothing changes until you change a day. Days that do not count have no row to fill in. With Monday to Thursday at 9 am to 5 pm and Friday at 9 am to 1 pm, a lead created on Friday at noon and answered on Monday at 9:20 am has a response time of 80 minutes: 60 on Friday and 20 on Monday. A lead created on Friday at 2 pm starts its clock on Monday. The page writes out the hours it counted, with days that share hours named together, such as "9 am to 5 pm on Monday to Thursday; 9 am to 1 pm on Friday". If a day ends at or before its start, the page names the day and shows no figures until it is fixed. A holiday is still a whole day off, however long that day is.

**Holidays.** With business hours on, "Holidays to skip" takes the dates your team was closed. Write each one as year, month, day, like 2026-12-25, and split them with commas, spaces or new lines. No minute of a holiday counts, the same as a day off: a lead that arrives on a holiday starts its clock when business hours next open, and a lead created and answered on a holiday counts as 1 minute, like any lead handled outside business hours. Under the field, the page says how many holidays it read and lists them, says when one falls on a day off and so changes nothing, and names any entry it could not read. An entry it cannot read is not used and nothing is guessed from it: 12/25/2026 is not read, and neither is a date that does not exist, such as 2026-02-30. A holiday is a whole day in the time zone the page is counting in. The list can hold up to 400 dates. The field does nothing while every hour is counted, and clock time is never changed by it.

**Business hours beside clock time.** With business hours on, a table under the summary shows the same answered leads measured both ways. One column counts only your business hours. The other counts every minute between the two timestamps, nights and days off included. The rows are the median, the average, where the slowest tenth starts, and the share answered within your target. The summary, the buckets, the breakdown, the missed list, the grid, and the weeks all use business hours time while the setting is on.

**Leads that missed the target.** Under the breakdown, "Leads that missed the target" lists every lead in the file that took longer than "Target (minutes)" in the form. One sentence gives the count and the share. The table starts sorted slowest first. In that order, a lead that was never answered has no response time, so those come first, in the order of the file. Each row has the row in the file, the response time, and how late it was. Row counts the header as row 1, the way a spreadsheet numbers it, and blank lines in the file are not counted. If you picked a "Group by column", each row also shows that value, so you can see whose lead it was. The page shows the first 20 leads and the download has every one. A lead answered in exactly the target time did not miss it. With business hours on, the times are business hours time.

**Sorting the missed list.** "Sort the list by" above the table has six orders: response time slowest first or fastest first, row in the file first to last or last to first, and group value A to Z or Z to A. Fastest first puts the leads that only just missed at the top and the never answered leads last. By group value keeps each rep's leads together, slowest first within each rep, and compares values without capital letters. The two group orders need a "Group by column" and are switched off without one. The 20 leads on the page are the first 20 in the order you picked, and the download has every lead in that order. The column the list is sorted by is marked for a screen reader. The count sentence does not change with the order, and the Markdown summary always has the five slowest.

**Week by week.** When the file has an arrival or creation date, "Response time week by week" has one row for each week, oldest first: leads, median response time, share within target, and leads never answered. A week runs Monday to Sunday and a lead counts in the week it arrived. A week with no leads is still listed, so a gap in the file can be seen. Above the table, one sentence gives the median in the first and the last week that had an answered lead. The first and the last week of a file are often not full weeks, so read those two with care. The page shows the latest 26 weeks and the download has them all.

**Time zone.** "Time zone for dates" starts at "As written in the file", which uses every date and time exactly as the file has it. Many exports are in UTC. If yours is and your team is not, pick your offset, from UTC-12:00 to UTC+14:00 in half hour steps. Then:

- A time with no zone, or one marked `Z`, `UTC`, or `GMT`, is taken as UTC and moved by the offset. With UTC-05:00, `2026-03-02 14:30` becomes 9:30 am on the same day.
- A time that carries its own offset, like `2026-03-02T09:00:00+02:00`, is turned into UTC first and then moved. So two columns in different zones line up.
- Business hours are counted in the chosen zone. The day by hour grid and staffing by hour place each lead in the day and hour it arrived in that zone.
- With every hour of every day counted, the response times themselves do not change, because both dates move by the same amount.

It is a fixed offset. It does not follow daylight saving changes. If the file spans a clock change, the times on one side of it will be an hour off. Pick the offset that fits most of the file, or split the file at the change.

**Response time buckets.** Under the settings, "Leads by response time" counts leads in six buckets: 5 min or less, 5 to 30 min, 30 to 60 min, 1 to 4 hr, 4 to 24 hr, and over 24 hr. Each bucket includes its upper limit, so a lead answered in exactly 5 minutes is in the first one, the same way the default 5 minute target counts it. With two timestamps there is a seventh row, "Never answered", for leads with a blank first response. Each share is of every lead counted in the table, so the shares add up to 100%. Under the table, the same figures are drawn as bars, scaled to the largest bucket. The bars are one image to a screen reader, with a label that reads out every bucket.

**Downloads.** Ten buttons save what the page worked out as CSV files:

| Button | File | What is in it |
|---|---|---|
| Download buckets as CSV | `response-time-buckets.csv` | One row for each bucket: leads and share |
| Download breakdown as CSV | `response-time-by-group.csv` | One row for each value in the group by column: leads, answered, never answered, median in minutes, and share within target. The page shows the 20 slowest. The file has every value |
| Download second breakdown as CSV | `response-time-by-second-group.csv` | The same, for the second group by column |
| Download both groups as CSV | `response-time-by-both-groups.csv` | One row for each pair of values from the two group by columns: rank, the two values, leads, answered, never answered, median in minutes, and share within target. Ranked pairs come first, in rank order. Pairs under the minimum follow, A to Z, with a blank rank. The page shows the first 20 ranked pairs. The file has every pair |
| Download follow-up as CSV | `follow-up-touches.csv` | One row for each lead counted in the follow-up table, in the order of the file: row in the file, the group value if a group by column is picked, touches (1, 2 or 3), first to second touch in minutes, and second to third touch in minutes. A gap is blank when there was no such touch |
| Download staffing by hour as CSV | `staffing-by-hour.csv` | One row for each day and four hour block: leads in the file, leads per hour, and reps needed |
| Download missed leads as CSV | `leads-that-missed-target.csv` | One row for each lead that missed the target: row in the file, the group value if a group by column is picked, whether it was answered late or never, the response time in minutes, and the minutes late. The rows are in the order picked in "Sort the list by". The page shows the first 20. The file has every one |
| Download grid as CSV | `response-time-by-day-and-hour.csv` | One row for each day and hour, 168 in all: leads and median in minutes. An hour with no leads has a blank median. With a target in the form there are three more columns at the end: never answered, within target, and within target as a percent |
| Download coverage gaps as CSV | `coverage-gaps.csv` | One row for each block that had a lead: rank, day, start hour, end hour, leads, answered, never answered, never answered as a percent, and the median wait in minutes. Ranked blocks come first, in rank order. Blocks under the minimum follow with a blank rank. With a target in the form there are two more columns at the end: missed target, as a count and as a percent |
| Download weeks as CSV | `response-time-by-week.csv` | One row for each week: the Monday it starts on, leads, answered, never answered, median in minutes, and share within target |

The files are built in your browser and saved to your device. Nothing is uploaded. Figures are written as plain numbers. A name from your file that starts with `=`, `+`, `-`, `@`, a tab, or a carriage return gets a leading apostrophe, so a spreadsheet shows it as text and does not run it as a formula.

**Breakdown by rep and by source.** There are two lists: "Group by column" and "Second group by column". When a file is loaded, the page looks at the column names. The first column named like an owner, a rep, an assignee or an agent goes in the first list, and the first one named like a source, a channel, a campaign, a medium or an origin goes in the second. Only the names are read for this, and a column already used for a response time or a date is not picked. You can change either list to any column, or to "Not used" to hide its table. The same column in both lists is shown once. The list of leads that missed the target shows the value from the first list. Each table has one row for each value, with its leads, median response time, share within target, and leads never answered. Rows are sorted slowest median first, and a value where nobody was answered comes first. Values are compared without capital letters or outer spaces, so "Web form" and "web form " are one row. Blank cells are one row named "(blank)". The 20 slowest values are shown, with a count of the rest. The share within target is of all of a value's leads, so a lead that was never answered counts as missed. With one column of response times, a blank response time counts as never answered in this table.

**Each rep within each source.** When "Group by column" and "Second group by column" both hold a column, and not the same one, a third table sits under the two breakdowns. It has one row for each pair of values that has a lead: with the rep in the first list and the source in the second, that is each rep within each source. Each row has the pair's leads, median response time, share within target, and leads never answered, worked out the same way as in the two breakdowns and from the same leads, so the pairs add up to either one.

- **The order.** Pairs are ranked slowest median first, and a pair where nobody was answered comes first, the same order as the breakdowns. A tie goes to the pair with more leads, then A to Z.
- **Thin pairs.** "Fewest leads a pair needs to be ranked" starts at 5 and takes any whole number from 1 to 200,000. A pair with fewer leads is not ranked, so one slow lead does not put a rep at the top of a source. It is not dropped either: the note under the table says how many such pairs there are and how many leads and never answered leads they hold, and the download lists each one, A to Z, with its count and a blank rank.
- **What is shown.** The page shows the first 20 ranked pairs. "Download both groups as CSV" has every pair.

**Follow-up after the first response.** This needs two timestamps. Under the first response column are two more lists: "Second touch column" and "Third touch column". Each takes a column that holds the date and time of that touch, blank when there was none. A column named like a second or a third touch, such as `second_touch_at` or `Touch 3 date`, is picked for you, by name only. "Not used" in both leaves the table off. A third touch needs the second touch column too.

The table has a row for the first response, the second touch and the third touch: how many leads got it, that as a share of the leads counted, and the median gap from the touch before. Above it, one sentence says how many leads got one touch and nothing more, and gives the median of all the gaps together.

- **Which leads count.** The leads with a response time: a readable creation date and a first response that is not before it. A lead that was never answered is not counted here.
- **Gaps are by the clock.** A gap is the time from one touch to the next, nights and days off included. Business hours do not change it, and neither do holidays.
- **Nothing is guessed.** A lead is left out and counted in the note when a touch date cannot be read, when a touch is dated before the one it follows, or when it has a third touch and no second. The note also says how many never answered leads have a later touch filled in.
- **One date order for the whole file.** Whether dates are day first is settled once, from the creation, the first response and the picked touch columns together, and used for the response times, every table and the follow-up gaps. Picking a touch column that holds a date such as `15/03/2026` can therefore change how the creation and first response dates of that file are read, and the note then says "Dates were read as day first." A file with no touch column picked is read as before.
- **No benchmark.** The table says what happened. The tool has no view of its own on how many touches is right, or how far apart they should be.

"Download follow-up as CSV" has one row for each lead counted, in the order of the file: its row, the value from the first group by column if one is picked, how many touches it got, and the two gaps in minutes. Filter it to 1 touch to get the leads that got one touch and nothing more.

**An example from the made-up sample.** Press "Try a made-up sample". It has 366 made-up leads over four weeks, with a creation date, a first response date, an owner, a source, and a made-up second and third touch on some of them. These figures come from running the page on that sample. They are an example of the output, not a benchmark:

- With two timestamps: 359 response times worked out, 4 leads never answered, 2 left out for a date that could not be read, and 1 left out because the response is before the creation. The median is 47 minutes.
- With business hours of 9 am to 5 pm on weekdays, the median of the same leads is 29 minutes.
- The owner and source columns are picked without any clicks, so both tables show at once. By owner, with every hour counted, the slowest is "Rep E": 80 leads, a median of 1.6 hours, and 3 never answered. The fastest is "Rep A": 59 leads and a median of 20 minutes.
- By source, with every hour counted: "Web form" has 143 leads and a median of 1.3 hours, "Paid search" 90 leads and 42 minutes, "Event" 56 leads and 36.5 minutes, and "Referral" 72 leads and 36 minutes. Two leads have a blank source and are their own row, "(blank)". Each table adds up to the same 363 leads.
- Holidays, with business hours of 9 am to 5 pm on weekdays: type 2026-03-06, a Friday in the sample's first week. The median goes from 29 to 28 minutes and the average from 40 to 38.9 minutes. In the week by week table only the week of 2026-03-02 moves, from a median of 23 minutes to 17. Clock time stays at a median of 47 minutes. Add 2026-03-07, a Saturday, and the page says it falls on a day off and changes nothing.
- Staffing by hour, at the default 10 minutes per lead and 80% within a 5 minute target: the file covers 28 days, taken as 4 weeks, and the block that needs the most reps is Friday, 8 am to 12 pm, with 2 reps.
- Buckets, with two timestamps and every hour counted: 13 leads in 5 min or less, 125 in 5 to 30 min, 57 in 30 to 60 min, 44 in 1 to 4 hr, 81 in 4 to 24 hr, 39 over 24 hr, and 4 never answered. That is 363 leads, and the largest share is 34.4%.
- Time zone: the sample's times are written in the team's own time. Set the time zone to UTC-05:00 anyway and every lead moves five hours earlier. The busiest staffing block moves from Friday, 8 am to 12 pm, to Friday, 4 am to 8 am, and the dates run from 2026-03-01, not 2026-03-02. With business hours of 9 am to 5 pm on weekdays, the median drops from 29 minutes to 1 minute, because many leads now seem to arrive and be answered before the day starts. The setting changes the answer, so only use it when the file really is in another zone.
- Downloads: the buckets file has 7 rows, the breakdown by owner has 5, the breakdown by source has 5, and staffing by hour has 42.
- Business hours beside clock time, at 9 am to 5 pm on weekdays: the median is 29 minutes in business hours and 47 minutes by the clock. The average is 40 minutes against 8.6 hours. 7.8% of answered leads were answered within the 5 minute target in business hours time, against 3.6% by the clock. Tick Saturday as a sixth work day and the business hours median becomes 31 minutes.
- Leads that missed the target, with two timestamps and every hour counted: 350 of 363 leads missed the 5 minute target, 346 answered late and 4 never answered. The four never answered leads are rows 76, 161, 246, and 302, and the slowest answered lead is row 355, at 2.8 days. With a 60 minute target, 168 leads missed. With a 60 minute target and business hours of 9 am to 5 pm on weekdays, 72 did.
- Week by week, with every hour counted: four weeks, starting 2026-03-02, with 89, 96, 90, and 88 leads and medians of 41, 43, 53, and 39 minutes.
- More downloads: the missed leads file has 350 rows at the 5 minute target, the grid file has 168, and the weeks file has 4.
- Share within target on the grid, with two timestamps, every hour counted and the 5 minute target: 13 of 363 leads were answered within the target, the same 350 misses as the list above. The sample opens with one column of response times instead, and there the list has 353 of 366 leads and the grid has 13 of 364 within the target: 2 answered leads have an arrival date that cannot be read, so they are in the list and not on the grid. The block that missed most is Tuesday, 12 pm to 4 pm, where 0 of 21 leads were answered in time. Tuesday, 9 am to 10 am shows 13%: 1 of 8 leads. With a 60 minute target, 195 leads are within it and the block named is Sunday, 8 pm to 12 am, with 0 of 7. With a 60 minute target and business hours of 9 am to 5 pm on weekdays, it is Wednesday, 8 pm to 12 am, with 1 of 5.
- Sorting the missed list at the 5 minute target: fastest first starts with rows 27, 252, 306, and 350, each answered in 6 minutes and so 1 minute late. By owner, A to Z, it starts with row 169, a "Rep A" lead answered in 2.7 days. Last row first starts at row 367.
- Median and leads in one cell, with two timestamps and every hour counted: set "Show in each cell" to "Median response time and number of leads". Tuesday, 9 am to 10 am shows 23m with 8 under it.
- Coverage gaps, with two timestamps, every hour counted, four hour blocks and a minimum of 5 leads: 363 leads are placed in 40 blocks, 4 of them never answered. 20 blocks are ranked and 20 have fewer than 5 leads, holding 54 leads between them. At the 5 minute target the first block is Thursday, 4 pm to 8 pm: 13 leads, 1 never answered, a median wait of 15.6 hours, and all 13 missed. With a 60 minute target it is Saturday, 12 pm to 4 pm: 6 leads, a median wait of 1.8 days, and all 6 missed. Raise the minimum to 20 leads and 7 blocks are ranked, the first being Tuesday, 12 pm to 4 pm, where 6 of 21 leads missed, and the 33 blocks set aside hold 197 leads, 2 of them never answered. With one hour blocks, a minimum of 5 and the 60 minute target, 35 of 108 blocks are ranked and the first is Thursday, 5 pm to 6 pm: 8 leads, 1 never answered, and a median wait of 16 hours. The gaps file has 40 rows with four hour blocks.
- Different hours for each day, with two timestamps and business hours on: pick "Different hours for each day" and nothing moves, the median stays at 29 minutes and the average at 40. Set Friday to end at 1 pm and the median becomes 28 minutes and the average 39, and 11.7% of answered leads are within the 5 minute target, up from 7.8%, because more leads now arrive outside the hours and start their clock later. Add Saturday as a sixth day, 10 am to 2 pm, and the median is 29 minutes again. Clock time stays at a median of 47 minutes throughout.
- Each rep within each source, with two timestamps, every hour counted and a minimum of 5 leads: 22 pairs hold the 363 leads. 20 are ranked and 2 have fewer than 5 leads, holding 2 leads between them. The slowest pair is "Rep B" within "Event": 10 leads and a median of 6.6 hours, a pair small enough that one or two slow leads decide it. Next is "Rep C" within "Web form": 36 leads and a median of 3 hours. Raise the minimum to 20 leads and 7 pairs are ranked, "Rep C" within "Web form" first, and the 15 pairs set aside hold 171 leads, 3 of them never answered. The file has 22 rows.
- Follow-up, with two timestamps: the second and third touch columns are picked without any clicks. 356 leads are counted. 225 got a second touch, which is 63.2%, with a median gap of 1.9 days after the first response. 103 got a third, which is 28.9%, with a median gap of 3.6 days after the second. 131 got one touch and nothing more, which is 36.8%. The median of all 328 gaps is 2.3 days. 3 leads are left out: one touch date that cannot be read, one second touch dated before the first response, and one third touch with no second. One never answered lead has a later touch filled in. The file has 356 rows.

A shared link carries the blended totals, not the groups, the file, or any of the file settings.

## Copy a summary as Markdown

There are two **Copy summary as Markdown** buttons, one under the result and one under the lead file summary. Both copy the same text.

- **Revenue estimate:** response time today and at target, the revenue gap per year and per month, extra deals per month, and conversion at both. Costs, the target finder, the staffing line, and a breakdown by group are added when they are on the page.
- **Lead file,** when a file or the sample is loaded: the target, whether business hours or clock time is counted and which hours and days, the holidays skipped, leads read, the median and the average response time, where the slowest tenth start, the share within target, leads never answered, and the sentence on leads that missed the target. Then the tables: business hours beside clock time, the 5 slowest leads that missed the target, the breakdown by rep and the breakdown by source (up to 10 values each), the five slowest ranked pairs of rep and source, the day by hour grid, the five biggest coverage gaps, every week on the page, and the follow-up table with its sentence on leads that got one touch. In the grid table each cell is the median and, in brackets, the number of leads, such as `23m (8)`, and an hour with no leads on any day has no row. Under the tables, the ranking rule for the gaps is given in full, with the count of blocks that were too thin to rank.

The figures are the ones on the page, written the same way. The page shows "Copied." when the text is on the clipboard. If the browser has no clipboard or refuses, the text appears in a read-only box, already selected, so you can copy it by hand.

Text from your file, such as a rep name, a source, or a column header, is made safe before it goes into the Markdown. Characters that Markdown or HTML would act on are escaped, line breaks become spaces, a web address is broken so it does not turn into a link, and a value longer than 80 characters is cut. An email address is broken with an empty HTML comment, `@<!-- -->`, which shows nothing where Markdown is rendered, so it does not turn into a mail link. The summary is text on your clipboard. Nothing is sent anywhere.

From the made-up sample, read from two timestamps with business hours on:

```
| Measure | Business hours | By the clock |
| --- | --- | --- |
| Median | 29 min | 47 min |
| Average | 40 min | 8.6 hr |
```

## Target finder

Enter the extra revenue you want and choose per month or per year. The calculator runs the model backwards and shows the response time that adds that much revenue. It also says whether your current target is faster or slower than that. "Use as target" puts the answer into the form.

One minute is the fastest the model goes. If the goal is above what a one minute response adds, the page says "Not reachable" and shows how far short speed alone leaves you.

```
response time needed = response time today x 2 ^ (ln(1 + goal / revenue today) / ln(1 - loss))
```

## Staffing view

This answers one question: how many reps must be on at the same time to answer leads within the target? It uses "Leads per month" and "Target" from the main form, plus three inputs of its own: hours staffed per week, minutes to handle one lead, and the share of leads that must be answered in time.

It shows the reps needed, the share answered within the target with that team, the share with one fewer rep, the average wait, and how much of the time each rep is busy.

The math is the Erlang C queueing model:

```
leads per hour = leads per month / (hours staffed per week x 52 / 12)
load = leads per minute x minutes to handle one lead
share answered in time = 1 - ErlangC(reps, load) x e ^ (-(reps - load) x target / minutes to handle one lead)
```

The answer is the smallest number of reps where that share meets your goal.

What it assumes:

- Leads arrive at random through the staffed hours. None arrive outside them.
- Every rep handles one lead at a time and does nothing else.
- A lead waits until a rep is free. Nobody gives up.

Real days have rushes and quiet spells. Treat the answer as the least you need, not a schedule.

**Staffing by hour.** Load a file with the date and time each lead was created: the "When the lead arrived" column, or the "Lead created" column with two timestamps. Under the staffing view, a table then shows the reps needed in each four hour block of each day of the week, and one sentence names the block that needs the most. It uses the same target, minutes per lead, and share as the staffing view, and the same Erlang C math. It uses the leads in the file, not "Leads per month".

The file covers some number of weeks, and the page works that out from the earliest and latest creation dates in it. It says how many days and weeks it assumed.

```
times a weekday falls in the file = counted from the earliest and latest creation dates
leads per hour in a block = leads in that block / times that weekday falls in the file / 4
load = leads per minute x minutes to handle one lead
reps = the smallest team where the share answered in time meets your goal
```

Every lead with a readable creation date counts, answered or not. A block with no leads shows 0. If no creation date can be read, or the dates cover less than 7 days, the page says so and shows no table. It does not guess.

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

## Limits

- The CSV reader takes files up to 20 MB and reads the first 200,000 rows.
- The grid, the two timestamps, and staffing by hour all need a date with a time. A date alone, a two digit year, or a number of seconds since 1970 is not read. Those rows are counted as not readable.
- With the time zone left at "As written in the file", no time zone change is applied. A "Z" or an offset like "+02:00" at the end of a time is ignored. If the created and first response columns are in different time zones, the response times will be off by that difference, unless you pick a time zone.
- The time zone setting is one fixed offset for the whole file, in whole or half hours. It does not follow daylight saving changes, and it has no zone names and no quarter hour offsets. An offset in the file that is over 14 hours makes that row unreadable once a time zone is picked.
- The bucket limits are fixed. The bars are scaled to the largest bucket, so compare them with each other, not across two files.
- A download holds what the page shows at that moment, with the settings picked then. The two breakdown files, the both groups file, the follow-up file and the missed leads file have every row, and the weeks file has every week. The gaps file has every block that had a lead. The other three match their tables. The missed leads file is in the order picked on the page.
- Business hours are in whole hours and cannot run past midnight. Each work day has one stretch of hours, with no lunch break and no split shift, and the same weekday has the same hours in every week of the file. Public holidays count as working days unless you type them in "Holidays to skip". The tool has no built-in holiday calendar and a holiday is always a whole day, never a half day. The day by hour grid places leads by the hour they arrived whether or not it is in business hours.
- The share within target on the grid is of the leads that arrived in each hour, never answered leads included, so one hour with one lead shows 0% or 100%. Read it beside the lead count. A lead that was never answered and has no readable arrival date is not on the grid. The six shading steps are fixed.
- The coverage gap finder ranks by one rule, the one written under its table. Blocks are 1, 2 or 4 hours long, start on fixed hours, and are the same on every day. A block is an average over every week in the file, so a few weeks of data gives a rough picture. It needs the arrival date of each lead, and a lead whose arrival date cannot be read is in no block. Like the missed list, it is not worked out again while the target box is empty or not valid. The page shows 10 ranked blocks and the Markdown summary has 5.
- The missed list sorts by one thing at a time, from the six orders on the list. There is no sort by a second column of your choosing, and the order is not kept in a shared link.
- The missed list needs a target from 1 minute to one year. It checks leads against the target in the form, in whichever time is being counted, so it changes when you turn business hours on. The row number counts the rows the reader kept: blank lines are not counted, and a cell with a line break inside it is still one row. The list is not worked out again while the target box is empty or not valid.
- The weeks are named by their Monday and always run Monday to Sunday. The sentence above the table compares two single weeks. It is not a fitted trend.
- The rep and source columns are picked by column name only. A file that names them some other way needs you to pick them. There are two breakdowns, not more, and one table that crosses them.
- The table of each rep within each source ranks by median response time only, shows 20 ranked pairs on the page and 5 in the Markdown summary, and is not sorted any other way. A pair is counted only if it has a lead, so a rep with no leads from a source has no row.
- Follow-up reads at most a second and a third touch, each from its own column. It does not read a file with one row for each touch, and it does not know what kind of touch it was. Gaps are always by the clock. A file with one column of response times has no first response date, so it has no follow-up table. Touch columns are picked by column name only.
- The breakdown shows the 20 slowest values. A value longer than 60 characters is cut short on the page.
- Staffing by hour averages each block over the weeks in the file. A few weeks of data gives a rough average, and a block with a single lead still shows 1 rep. It assumes leads arrive at random and evenly inside each four hour block. Blocks are fixed: 12 am, 4 am, 8 am, and so on.
- The slowest block is only named when a day and four hour block has at least 5 leads.
- The target finder stops at one minute, and conversion never goes above 100%.
- The staffing view covers one team answering one queue. It does not plan shifts, breaks, or busy hours. It stops when the work adds up to more than 2,000 reps at once. The share to answer in time can be 1% to 99.9%, because a queue with random arrivals never reaches 100%.
- The printed report includes the target finder and the staffing view, with the staffing by hour table when a file is loaded. It does not include the grid, the coverage gaps, the buckets, the breakdowns, the table of both groups, the missed list, the weeks, or the follow-up table.
- A shared link carries the revenue goal and the staffing inputs. It does not carry the file, the grid, the coverage gaps and their two settings, the buckets, the breakdown, the missed list, the weeks, staffing by hour, or the choices made in the CSV section, the time zone, the hours for each day, the touch columns and the fewest leads a pair needs included. A link made before these were added opens exactly as it did.

The model is a planning aid. It does not account for lead quality, time of day, or channel, and it is not a forecast.

## Security

Nothing you type is sent anywhere, and the browser enforces that. Shared links carry the numbers in the link itself. Details and how to verify it are in [SECURITY.md](SECURITY.md).

## Run the tests

Needs Node 20 or newer. No install step.

```bash
node --test
```

There are 249 tests.

## Files

| File | What it is |
|---|---|
| `index.html` | The page |
| `calc.js` | The math, with no dependencies |
| `csv.js` | Reads a CSV of response times and writes the downloads, with no dependencies |
| `app.js` | Connects the form to the math |
| `summary.js` | Builds the Markdown summary and escapes every value in it |
| `chart.js` | Draws the chart and the bucket bars as plain SVG |
| `guard.js` | Keeps the page hidden if another site tries to embed it |
| `style.css` | Styles, light and dark |
| `test/calc.test.js` | Tests for the math |
| `test/csv.test.js` | Tests for the CSV reader |
| `test/summary.test.js` | Tests for the Markdown summary and its escaping |
| `test/security.test.js` | Tests that the security promises still hold, including a run of the page's script against hostile and very large files |

## Want this on real data?

A calculator runs on estimates. The real version measures response time from your CRM, lead by lead, and alerts the team when a lead is waiting.

- **Guidebook:** a step-by-step guide to measuring and fixing speed to lead is in progress.
- **Build it with me:** [start a conversation](https://seankhenry.com/?intent=project#contact).

## More free GTM tools

This is one of a series of open source tools. Each one is free, has no signup, and keeps your data on your machine. Three of them can optionally send text you pick to a model provider, with your own key, and only when you turn that on.

| Tool | What it does | Code |
|---|---|---|
| [CRM Dedupe Auditor](https://seankhenry.com/tools/crm-dedupe-auditor) | Finds likely duplicate records in a CRM export and says why each pair matched. Runs in the browser. | [Source](https://github.com/shenrydev/crm-dedupe-auditor) |
| [Rev Share and Payout Calculator](https://seankhenry.com/tools/rev-share-payout-calculator) | Partner payouts, tiers, holds and statements from one file. Runs in the browser. | [Source](https://github.com/shenrydev/rev-share-payout-calculator) |
| [Dedupe CLI](https://seankhenry.com/tools/dedupe-cli) | The duplicate finder as a terminal command, with merge plans and cleaned files. | [Source](https://github.com/shenrydev/Dedupe-CLI) |
| [GTM Agent Skills](https://seankhenry.com/tools/gtm-agent-skills) | Skills that teach a coding agent common RevOps jobs. | [Source](https://github.com/shenrydev/gtm-agent-skills) |
| [GTM MCP Server](https://seankhenry.com/tools/gtm-mcp-server) | A read-only local MCP server with tools for CRM exports. | [Source](https://github.com/shenrydev/GTMMCPserver) |
| [RevOps Plugin for Claude Code](https://seankhenry.com/tools/revops-plugin) | The skills, an analyst agent and the server in one install. | [Source](https://github.com/shenrydev/RevOpspluginforClaudeCode) |
| [Awesome GTM Engineering](https://seankhenry.com/tools/awesome-gtm-engineering) | A curated list of open source GTM tools, with the license on every entry. | [Source](https://github.com/shenrydev/awesome-gtm-engineering) |
| [Agent Guardrail Starter](https://seankhenry.com/tools/agent-guardrail-starter) | A plan, limits, approval, a receipt and an undo between an automated agent and changes to your CRM records. | [Source](https://github.com/shenrydev/agent-guardrail-starter) |
| [GTM Systems Scorecard](https://seankhenry.com/tools/gtm-systems-scorecard) | Grades your go-to-market systems across six areas and ranks your own gaps. Runs in the browser. | [Source](https://github.com/shenrydev/GTM-Systems-Scorecard) |
| [ICP Account Scorer](https://seankhenry.com/tools/icp-account-scorer) | Scores every account in a CSV from 0 to 100 against your ideal customer profile, with a tier and the reasons. Runs in the browser. | [Source](https://github.com/shenrydev/ICP-account-scorer) |
| [Reverse Funnel Calculator](https://seankhenry.com/tools/reverse-funnel-calculator) | Works backwards from a revenue target to the deals, meetings and leads it takes, and the latest date each must exist. Runs in the browser. | [Source](https://github.com/shenrydev/reverse-funnel-calculator) |
| [Pipeline Coverage Calculator](https://seankhenry.com/tools/pipeline-coverage-calculator) | Says whether you have enough pipeline to hit the number, and how much more you need if not. Runs in the browser. | [Source](https://github.com/shenrydev/pipeline-coverage-calculator) |
| [Account Research Brief](https://seankhenry.com/tools/account-research-brief) | Paste what you already have about one account and get a one-page brief with fixed sections, every signal quoted from your own text. Runs in the browser. | [Source](https://github.com/shenrydev/account-research-brief) |
| [Call Transcript to CRM Notes](https://seankhenry.com/tools/call-transcript-to-crm-notes) | Paste one sales call transcript and get CRM-ready notes with fixed sections, every next step quoted from the transcript. Runs in the browser. | [Source](https://github.com/shenrydev/call-transcript-to-crm-notes) |
| [Sales Capacity Planner](https://seankhenry.com/tools/sales-capacity-planner) | How many reps you need, hired by when, to hit the number, from your own quota, ramp, attrition and hiring plan. Runs in the browser. | [Source](https://github.com/shenrydev/sales-capacity-planner) |
| [CAC Payback and LTV Calculator](https://seankhenry.com/tools/cac-payback-ltv-calculator) | What a customer costs to win, how long it takes to earn that back, and what a customer is worth, with the definition used shown. Runs in the browser. | [Source](https://github.com/shenrydev/cac-payback-ltv-calculator) |
| [Sales Commission Calculator](https://seankhenry.com/tools/sales-commission-calculator) | What each rep is paid on a set of closed deals under a tiered plan, with quota, tiers, a cap and a draw, and the working shown line by line. Runs in the browser. | [Source](https://github.com/shenrydev/sales-commission-calculator) |
| [Discount Impact Calculator](https://seankhenry.com/tools/discount-impact-calculator) | What a discount does to margin per deal and how many more deals it takes to make the same total margin, with the working shown line by line. Runs in the browser. | [Source](https://github.com/shenrydev/discount-impact-calculator) |
| [Outbound Math Calculator](https://seankhenry.com/tools/outbound-math-calculator) | How many accounts, contacts, replies and touches it takes to hold the meetings you need, from your own rates, with a check against the team's time. Runs in the browser. | [Source](https://github.com/shenrydev/outbound-math-calculator) |

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).
