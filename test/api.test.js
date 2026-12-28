import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, loadData } from '../src/server.js';

const app = createApp(loadData());
let base;
before(async () => {
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${app.address().port}`;
});
after(() => app.close());

const get = async (path) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

const flaggedIn = (body) => body.warnings.services.map((s) => s.service);

test('summary defaults to the last 7 days against the 7 before', async () => {
  const { body } = await get('/api/summary');
  assert.deepEqual(body.range, { from: '2026-10-24', to: '2026-10-30' });
  assert.deepEqual(body.previousRange, { from: '2026-10-17', to: '2026-10-23' });
});

test('only search is flagged, starting 21 Oct', async () => {
  const { body } = await get('/api/summary');
  assert.deepEqual(flaggedIn(body), ['search']);
  const [search] = body.warnings.services;
  assert.deepEqual(search.reasons, ['error_rate', 'latency']);
  assert.equal(search.status, 'getting_worse');
  assert.deepEqual(search.normalRange, { from: '2026-10-11', to: '2026-10-17' });
  assert.equal(search.since, '2026-10-21');
  assert.equal((search.current.errorRate * 100).toFixed(2), '2.70');
  assert.equal(Math.round(search.current.avgDailyP95Ms), 1059);
});

test('nothing is flagged in the healthy week before', async () => {
  const { body } = await get('/api/summary?from=2026-10-08&to=2026-10-14');
  assert.deepEqual(flaggedIn(body), []);
});

test('filtering to one service changes totals but keeps the warning', async () => {
  const { body } = await get('/api/summary?service=ledger');
  const ledger = body.services.find((s) => s.service === 'ledger');
  assert.deepEqual(body.totals.current, ledger.current);
  assert.deepEqual(flaggedIn(body), ['search']);
});

test('no latency figure is given across mixed services', async () => {
  const { body } = await get('/api/summary');
  assert.equal(body.totals.current.avgDailyP95Ms, null);
});

test('missing latency is skipped, not counted as zero', async () => {
  const { body } = await get('/api/summary?service=media-resize&from=2026-10-04&to=2026-10-05');
  assert.equal(body.totals.current.avgDailyP95Ms, 379);
});

test('no comparison when the earlier period is not fully in the data', async () => {
  const { body } = await get('/api/summary?from=2026-10-03&to=2026-10-30');
  assert.equal(body.previousRange, null);
  assert.equal(body.totals.previous, null);
});

test('usage filters rows and issues together', async () => {
  const { body } = await get('/api/usage?service=search&from=2026-10-09&to=2026-10-10');
  assert.equal(body.rows.length, 2);
  assert.deepEqual(body.issues.map((i) => i.type), ['negative_cost']);
});

test('bad input gets a 400 with a reason, unknown paths a 404', async () => {
  for (const query of ['service=nope', 'from=2026-02-31', 'from=x', 'from=2026-10-09&to=2026-10-01', 'from=2027-01-01']) {
    const { status, body } = await get(`/api/summary?${query}`);
    assert.equal(status, 400, query);
    assert.ok(body.error);
  }
  assert.equal((await get('/nope')).status, 404);
});

test('replaying each morning: search is first flagged on 24 Oct, nothing else ever is', async () => {
  const flagged = {};
  for (let d = 14; d <= 30; d++) {
    const { body } = await get(`/api/summary?from=2026-10-${String(d - 6).padStart(2, '0')}&to=2026-10-${d}`);
    if (flaggedIn(body).length) flagged[d] = flaggedIn(body);
  }
  assert.deepEqual(flagged, Object.fromEntries([24, 25, 26, 27, 28, 29, 30].map((d) => [d, ['search']])));
});

test('the page and its files are served', async () => {
  for (const path of ['/', '/app.js', '/chart.js', '/style.css']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
});

// Judging the selected range directly once flagged payments-api from a single noisy day
// and missed search altogether.
test('the warning is the same however long the selected range is', async () => {
  for (const from of ['2026-10-30', '2026-10-28', '2026-10-17', '2026-10-01']) {
    const { body } = await get(`/api/summary?from=${from}&to=2026-10-30`);
    assert.deepEqual(flaggedIn(body), ['search'], from);
  }
});

test('no verdict without 14 days of history', async () => {
  const { body } = await get('/api/summary?to=2026-10-13');
  assert.equal(body.warnings.enoughHistory, false);
  assert.deepEqual(flaggedIn(body), []);
});
