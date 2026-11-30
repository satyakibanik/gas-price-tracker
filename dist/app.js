import { stateNames } from './state-names.js';
import { priceUpdate } from './price-update.js?v=shared-timestamp';

const byId = id => document.getElementById(id);
const search = byId('search');
const results = byId('results');
const chart = byId('chart');
const tooltip = byId('price-tooltip');
const pinnedList = byId('pinned-list');
const pinButton = byId('pin-location');
const sessionKey = 'fuel-center-pins';
const grades = [
  ['unleaded', '#1759bd'], ['midgrade', '#a44c11'],
  ['premium', '#7944b4'], ['diesel', '#087567'],
];
const money = value => '$' + (value / 1000).toFixed(3);
const label = grade => grade[0].toUpperCase() + grade.slice(1);
const day = date => Date.parse(date + 'T00:00:00Z') / 86400000;
const dateLabel = (date, full = false) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', ...(full && { year: 'numeric' }),
}).format(new Date(date * 86400000));
const tokens = input => input.toLowerCase().match(/[a-z0-9]+/g) ?? [];

function svg(tag, attrs = {}, content = '') {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.textContent = content;
  return node;
}

const tooltipUpdate = document.createElement('div');
tooltipUpdate.className = 'tooltip-update';
tooltipUpdate.textContent = 'Last updated: unavailable';
priceUpdate.then(time => {
  if (time) tooltipUpdate.replaceChildren('Last updated: ', time.cloneNode(true), ' (dataset)');
});

let locations, clubsById, history, selected;
const pinned = new Set();
let observations = [];
let stationGrades = [];
const selectedGrades = new Set(['unleaded']);
let activeDot;
let touchStart;
const plottedDots = [];

function hideTooltip() {
  activeDot?.classList.remove('tooltip-dot');
  activeDot = undefined;
  tooltip.hidden = true;
}

function draw() {
  hideTooltip();
  touchStart = undefined;
  plottedDots.length = 0;
  const visibleGrades = stationGrades.filter(([type]) => selectedGrades.has(type));
  if (!visibleGrades.length) return;
  const width = chart.clientWidth;
  if (width < 100) return;
  const left = 48, right = width - 14, top = 15, bottom = 225;
  const visibleObservations = observations.filter(([, prices]) =>
    visibleGrades.some(([type]) => Number.isFinite(prices[type])));
  const values = visibleObservations.flatMap(([, prices]) =>
    visibleGrades.map(([type]) => prices[type]).filter(Number.isFinite));
  const min = Math.min(...values), max = Math.max(...values);
  const step = [100, 250, 500, 1000, 2000, 5000, 10000].find(size => (max - min) / size <= 6) ?? 20000;
  const low = Math.max(0, Math.floor((min - step / 3) / step) * step);
  const high = Math.ceil((max + step / 3) / step) * step;
  const first = day(observations[0][0]), last = day(observations.at(-1)[0]);
  const x = date => last === first ? (left + right) / 2 : left + (date - first) * (right - left) / (last - first);
  const y = price => bottom - (price - low) * (bottom - top) / (high - low);
  chart.setAttribute('viewBox', `0 0 ${width} 264`);
  chart.replaceChildren();
  const showTooltip = (dot, date, prices) => {
    if (activeDot === dot) return;
    activeDot?.classList.remove('tooltip-dot');
    activeDot = dot;
    dot.classList.add('tooltip-dot');
    const dotX = dot.cx.baseVal.value, dotY = dot.cy.baseVal.value;
    const heading = document.createElement('strong');
    heading.textContent = dateLabel(day(date), true);
    tooltip.replaceChildren(heading);
    for (const [type] of visibleGrades) {
      if (!Number.isFinite(prices[type])) continue;
      const row = document.createElement('div');
      row.textContent = label(type) + ' ' + money(prices[type]);
      tooltip.append(row);
    }
    tooltip.append(tooltipUpdate);
    tooltip.hidden = false;
    tooltip.style.left = Math.max(0, Math.min(width - tooltip.offsetWidth, dotX - tooltip.offsetWidth / 2)) + 'px';
    const above = dotY - tooltip.offsetHeight - 10;
    tooltip.style.top = (above >= 0 ? above : dotY + 10) + 'px';
  };
  const [latestDate, latestPrices] = visibleObservations.at(-1);
  const details = visibleGrades.filter(([type]) => Number.isFinite(latestPrices[type]))
    .map(([type]) => label(type) + ' ' + money(latestPrices[type]));
  chart.setAttribute('aria-label', 'Recorded prices in US dollars per gallon. Latest observation: ' +
    [dateLabel(day(latestDate), true), ...details].join(', '));
  for (let tick = low; tick <= high; tick += step) {
    chart.append(svg('line', { x1: left, x2: right, y1: y(tick), y2: y(tick), stroke: '#e1e8f0' }));
    chart.append(svg('text', { x: left - 8, y: y(tick) + 4, 'text-anchor': 'end', fill: 'currentColor' }, '$' + (tick / 1000).toFixed(2)));
  }
  const labels = Math.min(last - first + 1, width > 520 ? 5 : 3);
  for (let index = 0; index < labels; index++) {
    const date = first + (labels > 1 ? Math.round(index * (last - first) / (labels - 1)) : 0);
    const align = labels === 1 ? 'middle' : index === 0 ? 'start' : index === labels - 1 ? 'end' : 'middle';
    chart.append(svg('text', { x: x(date), y: 247, 'text-anchor': align, fill: 'currentColor' }, dateLabel(date)));
  }
  for (const [type, color] of visibleGrades) {
    let previous;
    for (const [date, prices] of observations) {
      if (!Number.isFinite(prices[type])) { previous = undefined; continue; }
      const point = { day: day(date), price: prices[type] };
      if (previous && point.day === previous.day + 1) {
        chart.append(svg('line', { x1: x(previous.day), y1: y(previous.price), x2: x(point.day), y2: y(point.price), stroke: color, 'stroke-width': 2 }));
      }
      const dotX = x(point.day), dotY = y(point.price);
      const dot = svg('circle', { cx: dotX, cy: dotY, r: 5, fill: color, stroke: 'white', 'stroke-width': 1.5 });
      plottedDots.push({ x: dotX, y: dotY, showTooltip: () => showTooltip(dot, date, prices) });
      chart.append(dot);
      previous = point;
    }
  }
}

function closeResults() {
  results.hidden = true;
  search.setAttribute('aria-expanded', 'false');
}

function nearbyDot(event) {
  const bounds = chart.getBoundingClientRect();
  const x = (event.clientX - bounds.left) * chart.clientWidth / bounds.width;
  const y = (event.clientY - bounds.top) * chart.clientHeight / bounds.height;
  let nearest;
  let distanceSquared = 14 ** 2;
  for (const dot of plottedDots) {
    const candidateDistance = (dot.x - x) ** 2 + (dot.y - y) ** 2;
    if (candidateDistance <= distanceSquared) {
      nearest = dot;
      distanceSquared = candidateDistance;
    }
  }
  return nearest;
}

chart.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.pointerType !== 'touch') return;
  touchStart = { id: event.pointerId, x: event.clientX, y: event.clientY, dot: nearbyDot(event) };
});

chart.addEventListener('pointermove', event => {
  if (event.pointerType !== 'touch') {
    const dot = nearbyDot(event);
    if (dot) dot.showTooltip();
    else hideTooltip();
    return;
  }
  if (touchStart?.id === event.pointerId && Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y) > 8) {
    touchStart = undefined;
  }
});

chart.addEventListener('pointerleave', event => {
  if (event.pointerType !== 'touch') hideTooltip();
});

chart.addEventListener('pointercancel', event => {
  if (touchStart?.id === event.pointerId) touchStart = undefined;
});

chart.addEventListener('pointerup', event => {
  if (touchStart?.id !== event.pointerId) return;
  const { x, y, dot } = touchStart;
  touchStart = undefined;
  if (Math.hypot(event.clientX - x, event.clientY - y) > 8) return;
  if (dot) dot.showTooltip();
  else hideTooltip();
});

document.addEventListener('pointerdown', event => {
  if (!chart.contains(event.target)) hideTooltip();
});

function saveSelection() {
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify({ pinned: [...pinned], active: selected.id }));
  } catch {
    // Keep the selection in memory when session storage is unavailable.
  }
}

function locationLink(location, pinOnClick = false) {
  const link = document.createElement('a');
  link.href = './?' + new URLSearchParams({ club: location.id });
  link.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (pinOnClick) pinned.add(location.id);
    if (window.location.href !== link.href) {
      window.history.replaceState({ club: selected.id }, '');
      window.history.pushState(null, '', link.href);
    }
    select(location);
    byId('location').focus({ preventScroll: true });
  });
  return link;
}

function renderPinned() {
  pinnedList.replaceChildren();
  pinnedList.parentElement.hidden = !pinned.size;
  pinButton.hidden = pinned.has(selected.id);
  for (const id of pinned) {
    const location = clubsById.get(id);
    const item = document.createElement('li');
    const link = locationLink(location);
    link.textContent = `${location.city} · #${id}`;
    if (id === selected.id) link.setAttribute('aria-current', 'true');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Unpin ${location.city} · #${id}`);
    remove.addEventListener('click', () => {
      const index = [...pinned].indexOf(id);
      pinned.delete(id);
      saveSelection();
      renderPinned();
      const remaining = pinnedList.querySelectorAll('button');
      (remaining[Math.min(index, remaining.length - 1)] ?? pinButton).focus();
    });
    item.append(link, remove);
    pinnedList.append(item);
  }
}

pinButton.addEventListener('click', () => {
  pinned.add(selected.id);
  saveSelection();
  renderPinned();
  pinnedList.querySelector('[aria-current]').focus();
});

function select(location) {
  selected = location;
  saveSelection();
  renderPinned();
  search.value = '';
  closeResults();
  observations = Object.entries(history[location.id] ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const latest = observations.at(-1);
  byId('location').textContent = location.city;
  byId('address').textContent = location.address;
  byId('count').textContent = latest ? `Latest · ${dateLabel(day(latest[0]), true)}` : '';
  byId('source').href = latest || location.publishedFuelPage ? location.url : location.clubUrl;
  const legend = byId('legend');
  legend.replaceChildren();
  stationGrades = grades.filter(([type]) =>
    observations.some(([, prices]) => Number.isFinite(prices[type])));
  if (stationGrades.length && !stationGrades.some(([type]) => selectedGrades.has(type))) {
    selectedGrades.add(stationGrades[0][0]);
  }
  function updateLegend() {
    const controls = [...legend.querySelectorAll('input')];
    const chosen = controls.filter(control => control.checked);
    for (const control of controls) control.disabled = control.checked && chosen.length === 1;
  }
  for (const [type, color] of stationGrades) {
    const item = document.createElement('li');
    const toggle = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = selectedGrades.has(type);
    input.setAttribute('aria-label', label(type));
    input.addEventListener('change', () => {
      if (input.checked) selectedGrades.add(type);
      else selectedGrades.delete(type);
      updateLegend();
      draw();
    });
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.setProperty('--color', color);
    swatch.setAttribute('aria-hidden', 'true');
    const price = document.createElement('strong');
    const [, latestForGrade] = observations.findLast(([, prices]) => Number.isFinite(prices[type]));
    price.textContent = money(latestForGrade[type]);
    toggle.append(input, swatch, label(type), price);
    item.append(toggle);
    legend.append(item);
  }
  updateLegend();
  chart.hidden = !latest;
  byId('empty').hidden = Boolean(latest);
  byId('panel').hidden = false;
  draw();
}

function showResults() {
  const terms = tokens(search.value);
  results.replaceChildren();
  for (const location of locations) {
    if (!terms.length && results.children.length === 15) break;
    const state = stateNames[location.city.split(', ').at(-1)] ?? '';
    const searchable = tokens(`Sams Sam's Club fuel center ${location.id} ${location.city} ${location.address} ${state}`);
    if (!terms.every(term => searchable.some(word => word.startsWith(term)))) continue;
    const listItem = document.createElement('li');
    const link = locationLink(location, true);
    const address = document.createElement('small');
    address.textContent = location.address === location.city ? '' : location.address;
    link.append(`${location.city} · #${location.id}`, address);
    listItem.append(link);
    results.append(listItem);
  }
  if (!results.children.length) {
    const message = document.createElement('li');
    message.className = 'no-match';
    message.setAttribute('role', 'status');
    message.textContent = 'No matching fuel centers.';
    results.append(message);
  }
  results.hidden = false;
  search.setAttribute('aria-expanded', 'true');
}

function restoreSelection() {
  let active = selected?.id;
  try {
    const saved = JSON.parse(sessionStorage.getItem(sessionKey));
    if (saved) {
      pinned.clear();
      if (Array.isArray(saved.pinned)) {
        for (const id of saved.pinned) {
          if (clubsById.has(id)) pinned.add(id);
        }
      }
      active = saved.active;
    }
  } catch {
    // Use the current selection or the default if storage could not be read.
  }
  const requested = new URLSearchParams(window.location.search).get('club') ?? window.history.state?.club;
  select(clubsById.get(requested) ?? clubsById.get(active) ?? locations[0]);
}

try {
  [locations, history] = await Promise.all(['locations.json', 'prices.json'].map(async path => {
    const response = await fetch(path, { cache: 'no-cache' });
    if (!response.ok) throw new Error(path);
    return response.json();
  }));
  clubsById = new Map(locations.map(location => [location.id, location]));
  search.disabled = false;
  search.addEventListener('focus', showResults);
  search.addEventListener('input', showResults);
  const lookup = search.parentElement;
  lookup.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !results.hidden) {
      event.preventDefault();
      search.focus();
      closeResults();
    }
    if (event.key === 'ArrowDown' && event.target === search) {
      event.preventDefault();
      showResults();
      results.querySelector('a')?.focus();
    }
    if (event.key === 'Enter' && event.target === search && !results.hidden) {
      results.querySelector('a')?.click();
    }
  });
  function dismissOutside(event) {
    if (!lookup.contains(event.target)) closeResults();
  }
  document.addEventListener('click', dismissOutside);
  document.addEventListener('focusin', dismissOutside);
  restoreSelection();
  window.addEventListener('popstate', restoreSelection);
  window.addEventListener('pageshow', event => {
    if (event.persisted) restoreSelection();
  });
  new ResizeObserver(draw).observe(chart.parentElement);
} catch (error) {
  byId('status').textContent = 'Fuel price data could not be loaded.';
  console.error(error);
}
