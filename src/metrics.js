// Summary numbers for a date range, compared with the equally long period before it.

const WORSE_BY = 1.5; // a warning starts when a week is this many times worse than the one before
const STILL_BAD_BY = 1.25; // and stays until the service is back within this of its last normal week
const MIN_ERROR_RATE_INCREASE_PP = 0.1; // percentage points; also handles a zero baseline

const sum = (rows, field) => rows.reduce((total, r) => total + (r[field] ?? 0), 0);
const known = (rows, field) => rows.map((r) => r[field]).filter((v) => v !== null);

export function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

const errorRate = (rows) => {
  const requests = sum(rows, 'requests');
  return requests ? sum(rows, 'errors') / requests : null;
};

export function summarise(rows) {
  if (!rows.length) return null;
  const latencies = known(rows, 'p95_ms');
  const oneService = new Set(rows.map((r) => r.service)).size === 1;
  return {
    requests: sum(rows, 'requests'),
    errors: sum(rows, 'errors'),
    errorRate: errorRate(rows),
    costUsd: Math.round(sum(rows, 'cost_usd') * 100) / 100,
    // Mean of the daily p95s. Mixing services would give a number that describes none of them.
    avgDailyP95Ms: oneService && latencies.length ? sum(rows, 'p95_ms') / latencies.length : null,
  };
}

// First day of the latest unbroken run of days clearly above the normal week, or null.
function badSince(rows, normal) {
  const bad = (r) =>
    rateIsWorse(r.requests ? r.errors / r.requests : 0, normal.errorRate, STILL_BAD_BY) ||
    (r.p95_ms ?? 0) > (normal.avgDailyP95Ms ?? Infinity) * STILL_BAD_BY;
  let i = rows.findLastIndex(bad);
  if (i < 0) return null;
  while (i > 0 && bad(rows[i - 1])) i--;
  return rows[i].date;
}

const ratio = (now, before) =>
  Number.isFinite(now) && Number.isFinite(before) && before !== 0 ? now / before : null;

function rateIsWorse(now, before, multiplier) {
  if (now === null || before === null) return false;
  const increasePp = (now - before) * 100;
  return increasePp >= MIN_ERROR_RATE_INCREASE_PP && (before === 0 || now >= before * multiplier);
}

const finitePercentChange = (now, before) =>
  Number.isFinite(now) && Number.isFinite(before) && before !== 0 ? ((now / before) - 1) * 100 : null;

const difference = (now, before) =>
  Number.isFinite(now) && Number.isFinite(before) ? now - before : null;
const percentagePointDifference = (now, before) => {
  const delta = difference(now, before);
  return delta === null ? null : delta * 100;
};

// Compares a date range with the equally long one just before it.
function comparePeriods(data, from, to) {
  const previousFrom = addDays(from, -daysBetween(from, to));
  const previousTo = addDays(from, -1);
  // Comparing with a partly missing period would mislead, so then there is no comparison.
  const hasPrevious = previousFrom >= data.dates[0];
  const pick = (name, start, end) =>
    data.rows.filter((r) => (!name || r.service === name) && r.date >= start && r.date <= end);
  return {
    range: { from, to },
    previousRange: hasPrevious ? { from: previousFrom, to: previousTo } : null,
    compare: (name) => ({
      current: summarise(pick(name, from, to)),
      previous: hasPrevious ? summarise(pick(name, previousFrom, previousTo)) : null,
    }),
  };
}

const ratios = (now, before) => ({
  errorRate: ratio(now?.errorRate ?? null, before?.errorRate),
  latency: ratio(now?.avgDailyP95Ms ?? null, before?.avgDailyP95Ms),
});
const largest = (r) => Math.max(r.errorRate ?? 0, r.latency ?? 0);

// Replays the weeks up to `to`. A warning starts when a week is much worse than the one
// before. From then on the service is held against that last normal week, not the previous
// week: otherwise a second bad week would look "steady" and silence the warning.
function openWarning(data, service, to) {
  let warning = null;
  for (let end = addDays(data.dates[0], 13); end <= to; end = addDays(end, 1)) {
    const week = comparePeriods(data, addDays(end, -6), end);
    const { current, previous } = week.compare(service);
    if (!current) continue; // no data is not proof of recovery

    const gettingWorse =
      rateIsWorse(current.errorRate, previous?.errorRate ?? null, WORSE_BY) ||
      (ratios(current, previous).latency ?? 0) >= WORSE_BY;
    if (!warning) {
      if (!gettingWorse) continue;
      const history = data.rows.filter((r) => r.service === service && r.date <= end);
      warning = {
        service,
        normal: previous,
        normalRange: week.previousRange,
        since: badSince(history, previous),
      };
    }

    const versusNormal = ratios(current, warning.normal);
    const reasons = [];
    if (rateIsWorse(current.errorRate, warning.normal.errorRate, STILL_BAD_BY)) reasons.push('error_rate');
    if (versusNormal.latency >= STILL_BAD_BY) reasons.push('latency');
    warning = reasons.length
      ? {
          ...warning,
          status: gettingWorse ? 'getting_worse' : 'still_bad',
          reasons,
          versusNormal,
          changes: {
            errorRatePercentagePoints: percentagePointDifference(current.errorRate, warning.normal.errorRate),
            errorRatePercent: finitePercentChange(current.errorRate, warning.normal.errorRate),
            averageDailyP95Ms: difference(current.avgDailyP95Ms, warning.normal.avgDailyP95Ms),
            averageDailyP95Percent: finitePercentChange(current.avgDailyP95Ms, warning.normal.avgDailyP95Ms),
          },
          current,
          range: week.range,
        }
      : null;
  }
  return warning;
}

// Always judges whole weeks, whatever range is on screen: single days are too noisy, and
// comparing Monday with Sunday is unfair. Always covers every service, so that filtering
// to one cannot hide trouble in another.
export function findWarnings(data, to) {
  return {
    range: { from: addDays(to, -6), to },
    enoughHistory: addDays(to, -13) >= data.dates[0],
    services: data.services
      .map((service) => openWarning(data, service, to))
      .filter(Boolean)
      .sort((a, b) => largest(b.versusNormal) - largest(a.versusNormal)),
  };
}

export function buildSummary(data, { service = null, from, to }) {
  const { range, previousRange, compare } = comparePeriods(data, from, to);
  return {
    service,
    range,
    previousRange,
    totals: compare(service),
    services: data.services.map((name) => ({ service: name, ...compare(name) })),
    warnings: findWarnings(data, to),
  };
}
