import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, findWarnings } from '../src/metrics.js';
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
