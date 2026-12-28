// One daily line chart. Text always goes in through textContent, never as HTML.
const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = 220;
const PAD = { top: 26, right: 24, bottom: 26, left: 52 };

function shape(parent, tag, attributes, text) {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}

function niceStep(max) {
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((step) => step >= rough);
}

// points: [{ date, value|null }], range: { from, to }, since: date|null
export function drawChart(card, { points, range, since, format, formatTick, formatDate, label }) {
  card.querySelector('svg')?.remove();
  card.querySelector('.tooltip')?.remove();

  const width = card.clientWidth - 36;
  const values = points.map((p) => p.value).filter((v) => v !== null);
  const step = niceStep(Math.max(...values, 0) || 1);
  const top = Math.ceil((Math.max(...values, 0) || 1) / step) * step;
  const plotRight = width - PAD.right;
  const plotBottom = HEIGHT - PAD.bottom;
  const gap = (plotRight - PAD.left) / Math.max(points.length - 1, 1);
  const x = (i) => PAD.left + i * gap;
  const y = (v) => plotBottom - (v / top) * (plotBottom - PAD.top);

  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${HEIGHT}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('tabindex', '0');
  svg.setAttribute('aria-label', `${label}. Use the left and right arrow keys to read each day.`);

  const start = points.findIndex((p) => p.date >= range.from);
  const end = points.findLastIndex((p) => p.date <= range.to);
  const left = Math.max(PAD.left, x(start) - gap / 2);
  const right = Math.min(plotRight + 6, x(end) + gap / 2);
  shape(svg, 'rect', { x: left, y: PAD.top, width: right - left, height: plotBottom - PAD.top, fill: 'var(--range)' });

  for (let i = 0; i <= Math.round(top / step); i++) {
    const v = i * step;
    shape(svg, 'line', { x1: PAD.left, x2: plotRight, y1: y(v), y2: y(v), stroke: i ? 'var(--grid)' : 'var(--axis)' });
    shape(svg, 'text', { x: PAD.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, formatTick(v));
  }
  for (let i = points.length - 1; i >= 0; i -= 7) {
    shape(svg, 'text', { x: x(i), y: HEIGHT - 6, 'text-anchor': 'middle' }, formatDate(points[i].date));
  }

  const sinceIndex = points.findIndex((p) => p.date === since);
  if (sinceIndex > 0) {
    const at = x(sinceIndex);
    shape(svg, 'line', { x1: at, x2: at, y1: PAD.top, y2: plotBottom, stroke: 'var(--muted)' });
    shape(svg, 'text', { x: at - 6, y: PAD.top + 11, 'text-anchor': 'end' }, `Worse from ${formatDate(since)}`);
  }

  // A missing day breaks the line instead of dropping it to zero.
  let path = '';
  points.forEach((p, i) => {
    if (p.value === null) return;
    path += `${i === 0 || points[i - 1].value === null ? 'M' : 'L'}${x(i)} ${y(p.value)}`;
  });
  shape(svg, 'path', { d: path, fill: 'none', stroke: 'var(--series)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });

  const lastIndex = points.findLastIndex((p) => p.value !== null);
  if (lastIndex >= 0) {
    const { value } = points[lastIndex];
    shape(svg, 'circle', { cx: x(lastIndex), cy: y(value), r: 4, fill: 'var(--series)', stroke: 'var(--surface)', 'stroke-width': 2 });
    shape(svg, 'text', { class: 'strong', x: x(lastIndex) + 18, y: y(value) - 10, 'text-anchor': 'end' }, format(value));
  }

  const hair = shape(svg, 'line', { y1: PAD.top, y2: plotBottom, stroke: 'var(--axis)', visibility: 'hidden' });
  const dot = shape(svg, 'circle', { r: 4, fill: 'var(--series)', stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' });
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.setAttribute('role', 'status');
  tip.hidden = true;
  const strong = document.createElement('b');
  const day = document.createElement('span');
  tip.append(strong, day);

  let active = points.length - 1;
  const show = (index) => {
    active = Math.min(Math.max(index, 0), points.length - 1);
    const { date, value } = points[active];
    hair.setAttribute('x1', x(active));
    hair.setAttribute('x2', x(active));
    hair.setAttribute('visibility', 'visible');
    dot.setAttribute('visibility', value === null ? 'hidden' : 'visible');
    if (value !== null) {
      dot.setAttribute('cx', x(active));
      dot.setAttribute('cy', y(value));
    }
    strong.textContent = value === null ? 'Not recorded' : format(value);
    day.textContent = formatDate(date, true);
    tip.hidden = false;
    const wanted = svg.offsetLeft + x(active) + (active > points.length / 2 ? -tip.offsetWidth - 10 : 10);
    tip.style.left = `${wanted}px`;
    tip.style.top = `${card.querySelector('h3').offsetHeight + 46}px`;
  };
  const hide = () => {
    tip.hidden = true;
    hair.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
  };
  svg.addEventListener('pointermove', (e) => show(Math.round((e.clientX - svg.getBoundingClientRect().left - PAD.left) / gap)));
  svg.addEventListener('pointerleave', hide);
  svg.addEventListener('focus', () => show(active));
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!move) return;
    e.preventDefault();
    show(active + move);
  });

  card.append(svg, tip);
}
