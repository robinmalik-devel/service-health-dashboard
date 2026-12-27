// Turns the raw usage export into one trustworthy row per service per day.
// Every change is recorded in `issues`, so the page can show what was altered.

const COUNT_FIELDS = ['requests', 'errors'];

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const keyOf = (row) => `${row.date}|${row.service}`;
const costPer1k = (row) => (Math.abs(row.cost_usd) / row.requests) * 1000;

function median(values) {
  const sorted = values.filter(isNumber).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const within = (value, typical, factor) =>
  value === null || typical === null || (value >= typical / factor && value <= typical * factor);

function invalidReason(row) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row?.date ?? '')) return 'unreadable date';
  if (typeof row.service !== 'string' || !row.service.trim()) return 'no service name';
  for (const field of COUNT_FIELDS) {
    if (!isNumber(row[field]) || row[field] < 0) return `unusable ${field}`;
  }
  if (row.errors > row.requests) return 'more errors than requests';
  return null;
}

// What a normal day looks like for each service. Medians, so bad rows barely move it.
function buildProfiles(rows) {
  const byService = Map.groupBy
    ? Map.groupBy(rows, (r) => r.service)
    : rows.reduce((m, r) => m.set(r.service, [...(m.get(r.service) ?? []), r]), new Map());

  return new Map(
    [...byService].map(([service, own]) => [
      service,
      {
        region: own[0].region,
        requests: median(own.map((r) => r.requests)),
        p95: median(own.map((r) => r.p95_ms)),
        costPer1k: median(own.filter((r) => r.cost_usd > 0 && r.requests > 0).map(costPer1k)),
      },
    ]),
  );
}

// Weekend traffic is roughly half of weekday, hence the loose bound on requests.
// Cost per 1k requests is very stable per service, so its bound is tight.
function looksLike(row, profile) {
  return (
    row.region === profile.region &&
    within(row.requests, profile.requests, 2) &&
    within(row.p95_ms, profile.p95, 2) &&
    within(isNumber(row.cost_usd) ? costPer1k(row) : null, profile.costPer1k, 1.25)
  );
}

export function cleanUsage(rawRows) {
  const issues = [];
  const report = (type, row, message) =>
    issues.push({ type, date: row?.date ?? null, service: row?.service ?? null, message });

  // 1. Drop rows we cannot use, and tidy names.
  let rows = [];
  for (const raw of rawRows) {
    const reason = invalidReason(raw);
    if (reason) {
      report('invalid_row', raw, `Left out: ${reason}.`);
      continue;
    }
    rows.push({ ...raw, rawService: raw.service, service: raw.service.trim().toLowerCase() });
  }

  // 2. Drop exact copies.
  const seen = new Set();
  rows = rows.filter((row) => {
    const { rawService, ...values } = row;
    const fingerprint = JSON.stringify(values);
    if (seen.has(fingerprint)) {
      report('duplicate', row, 'The same row appeared twice. Counted once.');
      return false;
    }
    seen.add(fingerprint);
    return true;
  });

  // 3. Two different rows for one service and day: one may carry the wrong name.
  // Move a row only if it does not fit its own label and fits exactly one absent service.
  const profiles = buildProfiles(rows);
  const taken = new Map();
  for (const row of rows) taken.set(keyOf(row), [...(taken.get(keyOf(row)) ?? []), row]);

  const dropped = new Set();
  for (const group of [...taken.values()].filter((g) => g.length > 1)) {
    const fitting = group.filter((row) => looksLike(row, profiles.get(row.service)));
    const keep = fitting[0] ?? group[0];

    for (const row of group) {
      if (row === keep) continue;
      const candidates = fitting.includes(row)
        ? []
        : [...profiles].filter(
            ([service, profile]) =>
              !taken.has(`${row.date}|${service}`) && looksLike(row, profile),
          );

      if (candidates.length === 1) {
        const [service] = candidates[0];
        row.service = service;
        taken.set(keyOf(row), [row]);
        report(
          'relabelled',
          row,
          `Labelled "${row.rawService}", but its traffic, latency and unit cost match ${service}, which had no row that day. Counted as ${service}.`,
        );
      } else {
        dropped.add(row);
        report('conflict', row, 'A second, different row for this service and day. Left out.');
      }
    }
  }
  rows = rows.filter((row) => !dropped.has(row));

  // 4. Repair or blank individual values. A missing value stays null, never zero.
  for (const row of rows) {
    if (!isNumber(row.p95_ms) || row.p95_ms < 0) {
      row.p95_ms = null;
      report('missing_latency', row, 'No latency recorded. Left blank and skipped in latency figures.');
    }
    if (!isNumber(row.cost_usd)) {
      row.cost_usd = null;
      report('missing_cost', row, 'No cost recorded. Left blank and skipped in cost figures.');
    } else if (row.cost_usd < 0) {
      const original = row.cost_usd;
      const plausible = within(costPer1k(row), profiles.get(row.service).costPer1k, 1.25);
      row.cost_usd = plausible ? -original : null;
      report(
        'negative_cost',
        row,
        plausible
          ? `Cost was ${original}. The amount is normal for that traffic, so it was treated as a sign error and counted as ${-original}.`
          : `Cost was ${original}, which does not fit that traffic. Left blank.`,
      );
    }
  }

  // 5. Say so when a service has no row for a day.
  const dates = [...new Set(rows.map((r) => r.date))].sort();
  const services = [...new Set(rows.map((r) => r.service))].sort();
  const present = new Set(rows.map(keyOf));
  for (const date of dates) {
    for (const service of services) {
      if (!present.has(`${date}|${service}`)) {
        report('missing_day', { date, service }, 'No row for this day.');
      }
    }
  }

  rows = rows
    .map(({ rawService, ...row }) => row)
    .sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));
  issues.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  return { rows, issues, services, dates };
}
