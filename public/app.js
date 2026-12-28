import { drawChart } from './chart.js';

const $ = (id) => document.getElementById(id);
const state = { usage: null, summary: null, range: '7', from: '', to: '', service: '' };

// ---------- formatting ----------
const dateFormat = (options) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
const shortDate = dateFormat({ day: 'numeric', month: 'short' });
const longDate = dateFormat({ weekday: 'short', day: 'numeric', month: 'short' });
const day = (iso, long) => (long ? longDate : shortDate).format(new Date(`${iso}T00:00:00Z`));
const span = ({ from, to }) => {
  if (from === to) return day(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))}–${day(to)}` : `${day(from)} – ${day(to)}`;
};
const percent = (v) => `${(v * 100).toFixed(2)}%`;
const ms = (v) => `${Math.round(v).toLocaleString('en-US')} ms`;
const dollars = (v) => `$${Math.round(v).toLocaleString('en-US')}`;
const count = (v) => v.toLocaleString('en-US');
const orDash = (v, format) => (v === null || v === undefined ? '–' : format(v));

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function change(now, before) {
  if (now === null || !before) return null;
  const times = now / before;
  if (Math.abs(times - 1) < 0.1) return 'About the same';
  if (times >= 1.5) return `${times.toFixed(1)}× higher`;
  return `${Math.round(Math.abs(times - 1) * 100)}% ${times > 1 ? 'higher' : 'lower'}`;
}

// ---------- sections ----------
function renderAttention() {
  const { range, enoughHistory, services } = state.summary.warnings;
  const box = $('attention');
  if (!enoughHistory) {
    box.replaceChildren(el('div', { className: 'calm' }, `Too early to say what is getting worse: that needs 14 days of data up to ${day(range.to)}.`));
    return;
  }
  if (!services.length) {
    box.replaceChildren(el('div', { className: 'calm' }, el('span', { className: 'icon-good', textContent: '✓ ', ariaHidden: 'true' }), `No service was clearly worse than normal in the week ${span(range)}.`));
    return;
  }
  box.replaceChildren(...services.map((s) => {
    const facts = [];
    if (s.reasons.includes('error_rate')) {
      const changePp = s.changes.errorRatePercentagePoints;
      const direction = changePp >= 0 ? 'up' : 'down';
      facts.push(`Error rate is ${percent(s.current.errorRate)} (${direction} ${Math.abs(changePp).toFixed(2)} percentage points), normally ${percent(s.normal.errorRate)}.`);
    }
    if (s.reasons.includes('latency')) {
      const changeMs = s.changes.averageDailyP95Ms;
      const direction = changeMs >= 0 ? 'up' : 'down';
      const changePct = s.changes.averageDailyP95Percent;
      const size = changePct === null
        ? `${Math.abs(changeMs).toFixed(0)} ms`
        : `${Math.abs(changePct).toFixed(0)}% (${Math.abs(changeMs).toFixed(0)} ms)`;
      facts.push(`Average daily p95 is ${ms(s.current.avgDailyP95Ms)} (${direction} ${size}), normally ${ms(s.normal.avgDailyP95Ms)}.`);
    }
    const headline = s.status === 'getting_worse'
      ? `${s.service} ${s.since ? `has been getting worse since ${day(s.since)}` : 'is getting worse'}`
      : `${s.service} is still worse than normal${s.since ? `, since ${day(s.since)}` : ''}`;
    const button = el('button', { type: 'button', textContent: `Look at ${s.service}` });
    button.addEventListener('click', () => selectService(s.service));
    return el('div', { className: 'alert' },
      el('div', {},
        el('strong', {}, el('span', { className: 'icon-bad', textContent: '▲ ', ariaHidden: 'true' }), headline),
        facts.join(' '), el('p', { className: 'muted', textContent: `${span(s.range)} compared with ${span(s.normalRange)}, its last normal week` })),
      ...(state.service === s.service ? [] : [button]));
  }));
}

function tile(label, value, now, before, format, { note } = {}) {
  const moved = change(now, before);
  const line = el('p', { className: 'muted' });
  line.textContent = moved ? `${moved}, was ${format(before)}` : 'No earlier period to compare';
  return el('div', { className: 'tile' }, el('p', { className: 'muted', textContent: label }), el('p', { className: 'value', textContent: value }), line, ...(note ? [el('p', { className: 'muted', textContent: note })] : []));
}

function renderTiles() {
  const { totals: { current, previous }, services } = state.summary;
  const make = (label, field, format, options) =>
    tile(label, orDash(current[field], format), current[field], previous?.[field], format, options);

  let third;
  if (state.service) {
    third = make('average daily p95', 'avgDailyP95Ms', ms);
  } else {
    const top = [...services].sort((a, b) => (b.current?.errors ?? 0) - (a.current?.errors ?? 0))[0];
    const share = Math.round((top.current.errors / current.errors) * 100);
    third = make('Failed requests', 'errors', count, { note: current.errors ? `${share}% came from ${top.service}` : '' });
  }
  $('tiles').replaceChildren(make('Error rate', 'errorRate', percent), third, make('Cost', 'costUsd', dollars));
}

function dailyPoints() {
  const byDate = new Map();
  for (const row of state.usage.rows) {
    if (state.service && row.service !== state.service) continue;
    const d = byDate.get(row.date) ?? { date: row.date, requests: 0, errors: 0, cost: 0, p95: null };
    d.requests += row.requests;
    d.errors += row.errors;
    d.cost += row.cost_usd ?? 0;
    if (state.service) d.p95 = row.p95_ms;
    byDate.set(row.date, d);
  }
  return [...byDate.values()].map((d) => ({ ...d, errorRate: d.requests ? d.errors / d.requests : null }));
}

function renderCharts() {
  const days = dailyPoints();
  const who = state.service || 'All services';
  const since = state.summary.warnings.services.find((s) => s.service === state.service)?.since ?? null;
  $('trend-title').textContent = `${who}, day by day`;
  $('trend-note').textContent = `All ${days.length} days, with your selected dates shaded. Traffic drops at weekends.`;

  const second = state.service
    ? { title: 'p95 latency (ms)', field: 'p95', format: ms, formatTick: count }
    : { title: 'Cost per day', field: 'cost', format: dollars, formatTick: dollars };
  const charts = [
    { title: 'Error rate', field: 'errorRate', format: percent, formatTick: (v) => `${+(v * 100).toFixed(2)}%` },
    second,
  ];
  const cards = charts.map((c) => el('div', { className: 'chart' }, el('h3', { textContent: c.title })));
  $('charts').replaceChildren(...cards);
  charts.forEach((c, i) => drawChart(cards[i], {
    points: days.map((d) => ({ date: d.date, value: d[c.field] })),
    range: state.summary.range,
    since: c.field === 'cost' ? null : since,
    format: c.format, formatTick: c.formatTick, formatDate: day,
    label: `${c.title} per day for ${who}`,
  }));

  const headings = ['Date', 'Requests', 'Errors', 'Error rate', ...(state.service ? ['p95 latency'] : []), 'Cost'];
  $('daily').replaceChildren(
    el('thead', {}, el('tr', {}, ...headings.map((h) => el('th', { scope: 'col', textContent: h })))),
    el('tbody', {}, ...[...days].reverse().map((d) => el('tr', {}, ...[
      day(d.date, true), count(d.requests), count(d.errors), orDash(d.errorRate, percent),
      ...(state.service ? [d.p95 === null ? 'Not recorded' : ms(d.p95)] : []), `$${d.cost.toFixed(2)}`,
    ].map((text) => el('td', { textContent: text }))))),
  );
}

function renderServices() {
  const { services, warnings, range, previousRange } = state.summary;
  const flagged = warnings.services.map((s) => s.service);
  $('table-note').textContent = previousRange
    ? `${span(range)}, with ${span(previousRange)} in grey. Choose a service to filter the page.`
    : `${span(range)}. Choose a service to filter the page.`;
  const cell = (s, field, format) => el('td', {}, orDash(s.current?.[field], format),
    ...(s.previous ? [' ', el('span', { className: 'was', textContent: `was ${orDash(s.previous[field], format)}` })] : []));
  const rank = (s) => (flagged.includes(s.service) ? flagged.indexOf(s.service) : Infinity);
  const ordered = [...services].sort((a, b) => (rank(a) === rank(b) ? (b.current?.errorRate ?? 0) - (a.current?.errorRate ?? 0) : rank(a) - rank(b)));

  $('services').replaceChildren(
    el('thead', {}, el('tr', {}, ...['Service', 'Error rate', 'average daily p95', 'Cost', `Week to ${day(warnings.range.to)}`].map((h) => el('th', { scope: 'col', textContent: h })))),
    el('tbody', {}, ...ordered.map((s) => {
      const button = el('button', { type: 'button', textContent: s.service });
      button.addEventListener('click', () => selectService(s.service));
      const status = !warnings.enoughHistory ? el('td', { textContent: '–' })
        : flagged.includes(s.service) ? el('td', {}, el('span', { className: 'icon-bad', textContent: '▲ ', ariaHidden: 'true' }), warnings.services.find((w) => w.service === s.service).status === 'getting_worse' ? 'Getting worse' : 'Still bad')
          : el('td', { textContent: 'Steady' });
      return el('tr', { className: s.service === state.service ? 'selected' : '' }, el('td', {}, button),
        cell(s, 'errorRate', percent), cell(s, 'avgDailyP95Ms', ms), cell(s, 'costUsd', dollars), status);
    })),
  );
}

function renderFixes() {
  const issues = state.usage.issues.filter((i) => !state.service || i.service === state.service);
  $('fixes-note').textContent = issues.length
    ? `The source file had ${issues.length === 1 ? 'a problem' : `${issues.length} problems`}${state.service ? ` for ${state.service}` : ''}. Worth correcting at the source.`
    : `No problems found${state.service ? ` for ${state.service}` : ''}.`;
  $('fixes').replaceChildren(...issues.map((i) => el('li', {},
    el('span', { textContent: i.date ? day(i.date) : '–' }), el('span', { textContent: i.service ?? '–' }), el('span', { textContent: i.message }))));
}

function render() {
  renderAttention();
  renderTiles();
  renderCharts();
  renderServices();
  renderFixes();
}

// ---------- loading ----------
async function getJson(url) {
  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error('Could not reach the server. Check that it is running, then reload.');
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

function query() {
  const params = new URLSearchParams();
  const { from: first, to: last } = state.usage.available;
  if (state.service) params.set('service', state.service);
  if (state.range === 'all') params.set('from', first);
  if (state.range === '14') params.set('from', new Date(Date.parse(last) - 13 * 86_400_000).toISOString().slice(0, 10));
  if (state.range === 'custom') {
    if (state.from) params.set('from', state.from);
    if (state.to) params.set('to', state.to);
  }
  return params;
}

let latest = 0;
async function refresh() {
  const ticket = ++latest; // ignore replies that arrive after a newer request
  $('page').setAttribute('aria-busy', 'true');
  try {
    const summary = await getJson(`/api/summary?${query()}`);
    if (ticket !== latest) return;
    state.summary = summary;
    $('error').hidden = true;
    $('content').hidden = false;
    render();
    // Keep the view in the address so it survives a reload and can be shared.
    const link = new URLSearchParams();
    for (const key of ['service', 'range', ...(state.range === 'custom' ? ['from', 'to'] : [])]) {
      if (state[key] && !(key === 'range' && state.range === '7')) link.set(key, state[key]);
    }
    history.replaceState(null, '', link.size ? `?${link}` : location.pathname);
  } catch (error) {
    if (ticket !== latest) return;
    $('content').hidden = true; // never leave old numbers under new filters
    showError(error);
  } finally {
    if (ticket === latest) $('page').setAttribute('aria-busy', 'false');
  }
}

function showError(error) {
  $('error').textContent = error.message;
  $('error').hidden = false;
}

function selectService(name) {
  state.service = name;
  $('service').value = name;
  refresh();
}

function connectFilters() {
  $('filters').addEventListener('submit', (e) => e.preventDefault());
  $('service').addEventListener('change', (e) => selectService(e.target.value));
  $('range').addEventListener('change', (e) => {
    state.range = e.target.value;
    $('custom-dates').hidden = state.range !== 'custom';
    if (state.range === 'custom') {
      ({ from: state.from, to: state.to } = state.summary?.range ?? state.usage.available);
      $('from').value = state.from;
      $('to').value = state.to;
    }
    refresh();
  });
  for (const id of ['from', 'to']) {
    $(id).addEventListener('change', (e) => {
      state[id] = e.target.value;
      refresh();
    });
  }
  let timer;
  let width = innerWidth;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (innerWidth !== width && state.summary) renderCharts();
      width = innerWidth;
    }, 100);
  });
}

async function start() {
  try {
    state.usage = await getJson('/api/usage');
  } catch (error) {
    $('freshness').textContent = '';
    showError(error);
    return;
  }
  const { available } = state.usage;
  $('freshness').textContent = `Latest data: ${day(available.to, true)} ${available.to.slice(0, 4)}`;
  $('service').append(...available.services.map((s) => el('option', { value: s, textContent: s })));
  for (const id of ['from', 'to']) Object.assign($(id), { min: available.from, max: available.to });

  const link = new URLSearchParams(location.search);
  if (available.services.includes(link.get('service'))) state.service = link.get('service');
  if (['14', 'all', 'custom'].includes(link.get('range'))) state.range = link.get('range');
  if (state.range === 'custom') {
    state.from = link.get('from') ?? available.from;
    state.to = link.get('to') ?? available.to;
  }
  $('service').value = state.service;
  $('range').value = state.range;
  $('from').value = state.from;
  $('to').value = state.to;
  $('custom-dates').hidden = state.range !== 'custom';
  connectFilters();
  refresh();
}

start();
