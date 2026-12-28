import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { cleanUsage } from './clean.js';
import { addDays, buildSummary } from './metrics.js';

const DEFAULT_DAYS = 7;

// A fixed list, so no request can reach any other file.
const PAGE_FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/chart.js': ['chart.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

class BadRequest extends Error {}

function readDate(params, name) {
  const value = params.get(name);
  if (!value) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  const real = !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  if (!real) throw new BadRequest(`"${name}" must be a real date like 2026-10-24.`);
  return value;
}

function readFilters(params, data, defaultDays) {
  const service = params.get('service') || null;
  if (service && !data.services.includes(service)) {
    throw new BadRequest(`Unknown service "${service}". Try: ${data.services.join(', ')}.`);
  }

  const first = data.dates[0];
  const last = data.dates.at(-1);
  const askedFrom = readDate(params, 'from');
  const askedTo = readDate(params, 'to');
  if (askedFrom && askedTo && askedFrom > askedTo) {
    throw new BadRequest('"from" must not be after "to".');
  }
  if ((askedFrom && askedFrom > last) || (askedTo && askedTo < first)) {
    throw new BadRequest(`No data for those dates. Data runs from ${first} to ${last}.`);
  }

  const to = askedTo && askedTo < last ? askedTo : last;
  const wanted = askedFrom ?? (defaultDays ? addDays(to, 1 - defaultDays) : first);
  return { service, from: wanted > first ? wanted : first, to };
}

export function createApp(data) {
  const routes = {
    // Cleaned daily rows, plus everything that was changed. Defaults to all days.
    '/api/usage': (params) => {
      const { service, from, to } = readFilters(params, data, null);
      const matches = (r) =>
        (!service || r.service === service) && r.date >= from && r.date <= to;
      return {
        range: { from, to },
        available: { from: data.dates[0], to: data.dates.at(-1), services: data.services },
        rows: data.rows.filter(matches),
        issues: data.issues.filter((i) => i.date === null || matches(i)),
      };
    },
    // Headline numbers. Defaults to the last 7 days of data.
    '/api/summary': (params) => buildSummary(data, readFilters(params, data, DEFAULT_DAYS)),
  };

  return createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      const isPage = Object.hasOwn(PAGE_FILES, url.pathname);
      if (!isPage && !Object.hasOwn(routes, url.pathname)) return send(404, { error: 'Not found.' });
      if (req.method !== 'GET') return send(405, { error: 'Only GET is supported.' });
      if (isPage) {
        const [name, type] = PAGE_FILES[url.pathname];
        const body = readFileSync(new URL(`../public/${name}`, import.meta.url));
        res.writeHead(200, { 'content-type': `${type}; charset=utf-8` });
        return res.end(body);
      }
      send(200, routes[url.pathname](url.searchParams));
    } catch (error) {
      if (error instanceof BadRequest) return send(400, { error: error.message });
      console.error(error);
      send(500, { error: 'Something went wrong.' });
    }
  });
}

export function loadData() {
  const file = new URL('../data/service-usage.json', import.meta.url);
  return cleanUsage(JSON.parse(readFileSync(file, 'utf8')));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT) || 3000;
  const data = loadData();
  createApp(data)
    .on('error', (error) => {
      console.error(
        error.code === 'EADDRINUSE'
          ? `Port ${port} is busy. Try: PORT=3001 npm start`
          : error.message,
      );
      process.exit(1);
    })
    .listen(port, '127.0.0.1', () => {
      console.log(`Loaded ${data.rows.length} rows, ${data.issues.length} data issues handled.`);
      console.log(`Open http://localhost:${port}`);
    });
}
