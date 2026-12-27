import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanUsage } from '../src/clean.js';

const raw = JSON.parse(readFileSync(new URL('../data/service-usage.json', import.meta.url)));
const { rows, issues, services, dates } = cleanUsage(raw);
const find = (date, service) => rows.filter((r) => r.date === date && r.service === service);

// Small synthetic history: api and web, three days each.
const day = (date, service, over = {}) => ({
  date, service, region: 'r1',
  ...(service.toLowerCase() === 'api'
    ? { requests: 1000, errors: 5, p95_ms: 200, cost_usd: 1 }
    : { requests: 9000, errors: 9, p95_ms: 40, cost_usd: 2 }),
  ...over,
});
const history = () =>
  ['2026-01-01', '2026-01-02', '2026-01-03'].flatMap((d) => [day(d, 'api'), day(d, 'web')]);

test('real file: exactly one row per service per day', () => {
  assert.equal(services.length, 8);
  assert.equal(dates.length, 30);
  assert.equal(rows.length, 240);
  assert.equal(new Set(rows.map((r) => `${r.date}|${r.service}`)).size, 240);
});

test('real file: reports exactly the known problems', () => {
  assert.deepEqual(issues.map((i) => [i.date, i.type, i.service]), [
    ['2026-10-05', 'missing_latency', 'media-resize'],
    ['2026-10-09', 'negative_cost', 'search'],
    ['2026-10-12', 'duplicate', 'payments-api'],
    ['2026-10-15', 'missing_latency', 'auth-api'],
    ['2026-10-19', 'relabelled', 'web-gateway'],
  ]);
});

test('real file: the mislabelled 19 Oct row goes to web-gateway, not payments', () => {
  assert.equal(find('2026-10-19', 'web-gateway')[0].requests, 588035);
  assert.equal(find('2026-10-19', 'payments-api')[0].requests, 95398);
});

test('real file: negative cost is flipped and missing latency stays null', () => {
  assert.equal(find('2026-10-09', 'search')[0].cost_usd, 130.28);
  assert.equal(find('2026-10-05', 'media-resize')[0].p95_ms, null);
});

test('rows come out in date order', () => {
  assert.deepEqual(rows.map((r) => r.date), rows.map((r) => r.date).sort());
});

test('a plain casing difference is just tidied', () => {
  const input = history();
  input[0].service = 'API ';
  const out = cleanUsage(input);
  assert.deepEqual(out.services, ['api', 'web']);
  assert.equal(out.rows.length, 6);
});

test('a conflicting row that fits no absent service is left out, not guessed', () => {
  const out = cleanUsage([...history(), day('2026-01-02', 'api', { requests: 1100 })]);
  assert.equal(out.rows.length, 6);
  assert.equal(out.issues[0].type, 'conflict');
});

test('an implausible negative cost is blanked, not flipped', () => {
  const input = history();
  input[0].cost_usd = -500;
  assert.equal(cleanUsage(input).rows[0].cost_usd, null);
});

test('unusable rows and missing days are reported', () => {
  const input = history();
  input[1].errors = 99999;
  const out = cleanUsage(input);
  assert.deepEqual(out.issues.map((i) => i.type).sort(), ['invalid_row', 'missing_day']);
});

test('the input is not modified', () => {
  const copy = structuredClone(raw);
  cleanUsage(raw);
  assert.deepEqual(raw, copy);
});
