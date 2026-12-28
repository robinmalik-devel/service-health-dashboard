# Service health

The page an operations lead opens first each morning. It answers one question: is anything getting worse, and where should I look?

## Run it

```bash
npm start
```

Open http://localhost:3000. It needs Node 20 or later and there is nothing to install. Use `PORT=3001 npm start` if the port is busy, and `npm test` to run the tests.

## What the page shows

- **A warning** naming any service that is getting worse, and since when. In this data that is search, since 21 October.
- **Three numbers** compared with the period before: error rate, cost, and either failed requests (all services) or p95 latency (one service).
- **Daily charts, a table of all services, and filters** for service and dates.
- **Every fix made to the data**, so the numbers can be questioned.

## Problems found in the data

| Date | Problem | What I did |
|---|---|---|
| 5 Oct, media-resize | No latency | Left blank and skipped in averages |
| 9 Oct, search | Cost of -130.28 | Treated as a sign error: 130.28 is normal for that traffic |
| 12 Oct, payments-api | Same row twice | Counted once |
| 15 Oct, auth-api | No latency | Left blank and skipped in averages |
| 19 Oct, `Payments-API` | Wrong service name | Counted as web-gateway |

One ledger row was also out of date order, so rows are sorted.

The 19 October row looks like a capitalisation slip, but payments-api already has a row that day. This one has about six times its usual traffic, and its latency and unit cost match web-gateway, which has no row that day. This and the negative cost are inferences; both should be confirmed at the source.

## How "getting worse" is decided

A warning starts when a service's error rate over 7 days is at least 1.5 times the 7 days before and has risen by at least 0.10 percentage points, or when its average daily p95 is at least 1.5 times the 7 days before. If the earlier error rate was zero, a rise of at least 0.10 percentage points is enough to trigger the error-rate rule. It then stays until the service is back within 1.25 times its last normal week, the one before the warning started. Comparing only with the previous week would drop the warning as soon as there were two bad weeks in a row.

Whole weeks are compared because weekend traffic is about half of weekday traffic and single days are noisy. The rule ignores the filters, apart from the end date, so narrowing the page never hides a warning.

Replayed for each morning from 14 to 30 October, it flags only search, first on 24 October. That is three days after the trouble began: fewer false alarms in exchange for a slower warning. Both thresholds were chosen by looking at this one month and should be revisited with more data.

Because the average covers 7 days, a warning can take up to a week to clear after a fix. If a service settles at a worse level for good, its warning stays on; a real version would need a way to accept a new normal.

## Other choices

- There is no combined latency for all services. Averaging a 46 ms gateway with a 1,059 ms search describes neither.
- The latency figure for a period is the mean of the daily p95s, not a true p95, which would need the individual requests.
- "Last 7 days" counts back from the last day in the file, not from today.
- Plain Node and browser JavaScript, because one page over 240 rows does not need a framework or a database.

## Left out

- Text search: with eight services, the dropdown is quicker.
- Live data: the file is read once, at start-up.

## Code

- `src/clean.js` fixes the data and records each change
- `src/metrics.js` does the calculations and the warning rule
- `src/server.js` serves `/api/summary`, `/api/usage` and the page
- `public/` is the page
