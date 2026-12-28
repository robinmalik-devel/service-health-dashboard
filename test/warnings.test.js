import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, buildSummary, findWarnings } from '../src/metrics.js';
import { loadData } from '../src/server.js';

// The real month, then more weeks made by repeating a real one with later dates.
export function extend(data, weeksToRepeat) {
  const rows = [...data.rows];
  const dates = [...data.dates];
  for (const weekStart of weeksToRepeat) {
    for (let i = 0; i < 7; i++) {
      const date = addDays(dates.at(-1), 1);
      const source = addDays(weekStart, i);
      rows.push(...data.rows.filter((r) => r.date === source).map((r) => ({ ...r, date })));
      dates.push(date);
    }
  }
  return { ...data, rows, dates };
}

const BAD_WEEK = '2026-10-24';
const GOOD_WEEK = '2026-10-10';

function twoWeekData(previousRate, currentRate) {
  const rows = [];
  const dates = [];
  for (let day = 1; day <= 14; day++) {
    const date = `2026-01-${String(day).padStart(2, '0')}`;
    dates.push(date);
    const rate = day <= 7 ? previousRate : currentRate;
    rows.push({
      date,
      service: 'sample',
      region: 'test',
      requests: 100_000,
      errors: Math.round(rate * 100_000),
      p95_ms: 100,
      cost_usd: 1,
    });
  }
  return { rows, dates, services: ['sample'] };
}

test('0.10% to 0.17% does not warn because the rise is under 0.10 points', () => {
  assert.deepEqual(findWarnings(twoWeekData(0.001, 0.0017), '2026-01-14').services, []);
});

test('0.20% to 0.60% warns when ratio and point rise both meet thresholds', () => {
  assert.equal(findWarnings(twoWeekData(0.002, 0.006), '2026-01-14').services[0].service, 'sample');
});

test('0% to 5% warns and serializes finite zero-baseline changes safely', () => {
  const data = twoWeekData(0, 0.05);
  const summary = buildSummary(data, {
    service: 'sample',
    from: '2026-01-08',
    to: '2026-01-14',
  });
  const payload = JSON.parse(JSON.stringify(summary));
  const [warning] = payload.warnings.services;

  assert.equal(warning.service, 'sample');
  assert.equal(warning.versusNormal.errorRate, null);
  assert.equal(warning.changes.errorRatePercent, null);
  assert.equal(warning.changes.errorRatePercentagePoints, 5);
});

test('search stays flagged through three more bad weeks', () => {
  const data = extend(loadData(), [BAD_WEEK, BAD_WEEK, BAD_WEEK]);
  for (const to of data.dates.filter((d) => d >= '2026-10-24')) {
    const { services } = findWarnings(data, to);
    assert.deepEqual(services.map((s) => s.service), ['search'], to);
    assert.equal(services[0].since, '2026-10-21', to);
  }
  assert.equal(findWarnings(data, data.dates.at(-1)).services[0].status, 'still_bad');
});

test('the warning clears after a full normal week', () => {
  const data = extend(loadData(), [BAD_WEEK, GOOD_WEEK]);
  assert.deepEqual(findWarnings(data, data.dates.at(-1)).services, []);
});

test('missing data does not clear a warning', () => {
  const data = extend(loadData(), [BAD_WEEK, BAD_WEEK]);
  data.rows = data.rows.filter((r) => r.service !== 'search' || r.date <= '2026-10-30');
  const [search] = findWarnings(data, data.dates.at(-1)).services;
  assert.equal(search.service, 'search');
});
