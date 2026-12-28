// Summary numbers for a date range, compared with the equally long period before it.

const WORSE_BY = 1.5; // flag when a period is this many times worse than the one before
const DAY_IS_BAD_BY = 1.25; // a day counts as "bad" this far above the service's usual level

const sum = (rows, field) => rows.reduce((total, r) => total + (r[field] ?? 0), 0);
const known = (rows, field) => rows.map((r) => r[field]).filter((v) => v !== null);

export function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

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

// First day of the unbroken run of bad days that ends on the last day, or null.
function badSince(rows) {
  const rates = rows.map((r) => (r.requests ? r.errors / r.requests : 0));
  const latencies = known(rows, 'p95_ms');
  const usualRate = median(rates);
  const usualP95 = latencies.length ? median(latencies) : Infinity;

  let since = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const bad =
      rates[i] > usualRate * DAY_IS_BAD_BY || (rows[i].p95_ms ?? 0) > usualP95 * DAY_IS_BAD_BY;
    if (!bad) break;
    since = rows[i].date;
  }
  return since;
}

const ratio = (now, before) => (now !== null && before ? now / before : null);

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

// Always judges whole weeks, whatever range is on screen: single days are too noisy, and
// comparing Monday with Sunday is unfair. Always covers every service, so that filtering
// to one cannot hide trouble in another.
export function findWorsening(data, to) {
  const { range, previousRange, compare } = comparePeriods(data, addDays(to, -6), to);
  const services = [];
  for (const service of previousRange ? data.services : []) {
    const { current, previous } = compare(service);
    const errorRateRatio = ratio(current?.errorRate ?? null, previous?.errorRate);
    const p95Ratio = ratio(current?.avgDailyP95Ms ?? null, previous?.avgDailyP95Ms);
    const reasons = [];
    if (errorRateRatio >= WORSE_BY) reasons.push('error_rate');
    if (p95Ratio >= WORSE_BY) reasons.push('latency');
    if (!reasons.length) continue;
    const history = data.rows.filter((r) => r.service === service && r.date <= to);
    services.push({
      service, reasons, since: badSince(history), errorRateRatio, p95Ratio, current, previous,
    });
  }
  const worst = (s) => Math.max(s.errorRateRatio ?? 0, s.p95Ratio ?? 0);
  services.sort((a, b) => worst(b) - worst(a));
  return { range, previousRange, services };
}

export function buildSummary(data, { service = null, from, to }) {
  const { range, previousRange, compare } = comparePeriods(data, from, to);
  return {
    service,
    range,
    previousRange,
    totals: compare(service),
    services: data.services.map((name) => ({ service: name, ...compare(name) })),
    worsening: findWorsening(data, to),
  };
}
