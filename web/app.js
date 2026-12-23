import { copy as c } from './copy.js';
import { logRow, matches, measurement, num, pageSize } from './timing.js';

const params = new URLSearchParams(location.search);
const get = id => document.getElementById(id);
function remember(key, value) {
  if (value) params.set(key, value);
  else params.delete(key);
  const url = new URL(location.href);
  url.search = params.toString();
  history.replaceState(null, '', url);
}
async function read(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  return response;
}

function explore(area, entries, accept, render) {
  const controls = area.querySelector('.controls');
  const query = get('query');
  const radios = [...controls.querySelectorAll('input[type=radio]')];
  const pager = area.querySelector('.pager');
  const output = pager.querySelector('output');
  let position = Math.max(1, Number.parseInt(params.get('page'), 10) || 1);
  let results;
  function show() {
    const count = results.length;
    position = Math.min(position, Math.ceil(count / pageSize) || 1);
    const start = (position - 1) * pageSize;
    const page = results.slice(start, start + pageSize);
    render(area.querySelector('tbody'), page);
    output.textContent = count ? `${num(start + 1)}–${num(start + page.length)} / ${num(count)}` : c.common.empty;
    get('prev').disabled = position === 1;
    get('next').disabled = start + page.length >= count;
    remember('page', position > 1 ? position : '');
  }
  function filter(resetPage = true) {
    const filter = radios.find(v => v.checked).value;
    const needle = query.value.trim().toLowerCase();
    results = entries.filter(entry => accept(entry, filter, needle));
    if (resetPage) position = 1;
    remember('filter', filter);
    remember('q', needle);
    show();
  }
  query.value = params.get('q') || '';
  (radios.find(v => v.value === params.get('filter')) ?? radios[0]).checked = true;
  controls.addEventListener('input', () => filter());
  get('reset').onclick = () => {
    query.value = '';
    radios[0].checked = true;
    filter();
    query.focus();
  };
  function move(offset) {
    position += offset;
    show();
    area.tabIndex = -1;
    area.focus({ preventScroll: true });
    area.scrollIntoView();
  }
  get('prev').onclick = () => move(-1);
  get('next').onclick = () => move(1);
  controls.hidden = pager.hidden = false;
  filter(false);
}

const inputs = get('timings');
if (inputs) {
  const rows = [...inputs.querySelectorAll('tbody tr')].map(tr => ({
    tr, verdict: tr.dataset.filter, name: tr.querySelector('a').textContent.toLowerCase(),
  }));
  explore(inputs, rows, (row, filter, needle) => (!filter || row.verdict === filter) && row.name.includes(needle),
    (body, page) => body.replaceChildren(...page.map(row => row.tr)));
}

const events = get('events');
if (events) {
  try {
    const raw = await (await read(events.dataset.source)).text();
    const list = raw.trimEnd().split('\n').map((line, i) => ({ event: JSON.parse(line), i }));
    explore(events, list, ({ event }, filter, needle) => matches(event, filter) && (!needle ||
      [event.role, event.at, event.stepKey, event.status, event.message].some(v => v.toLowerCase().includes(needle))),
    (body, page) => { body.innerHTML = page.map(({ event, i }) => logRow(event, i, c)).join(''); });
    get('status').hidden = true;
  } catch {
    get('status').textContent = c.common.error;
  }
}

const panel = get('measure');
if (panel) {
  const select = get('sample');
  const view = get('reading');
  const { source, current } = panel.dataset;
  let data, serial = 0;
  async function choose(value) {
    const request = ++serial;
    select.value = value;
    view.replaceChildren();
    if (!select.selectedOptions.length) {
      view.textContent = c.detail.unknown;
      return;
    }
    view.setAttribute('aria-busy', 'true');
    try {
      data ??= await (await read(`${source}/night.json`)).json();
      const row = data.rows.find(item => String(item.sample) === value);
      const file = await fetch(`${source}/samples-${row.sample}.json`);
      const sample = file.ok ? await file.json() : undefined;
      if (request === serial) view.innerHTML = measurement(row, sample, c, source);
    } catch {
      if (request === serial) view.textContent = c.common.error;
    } finally {
      if (request === serial) view.removeAttribute('aria-busy');
    }
  }
  select.parentElement.hidden = false;
  select.onchange = () => {
    remember('sample', select.value);
    choose(select.value);
  };
  const sample = params.get('sample') ?? current;
  if (sample !== current) choose(sample);
}
