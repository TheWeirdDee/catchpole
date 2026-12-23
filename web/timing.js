// Shared by the static pages and the optional input/log explorers.
export const esc = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
export const num = n => n.toLocaleString('en-US');
export const pct = (n, sign = true) => n == null ? '—' : `${sign && n > 0 ? '+' : ''}${(n * 100).toFixed(2)}%`;
export const interval = r => r.low == null ? '—' : `${pct(r.low)} to ${pct(r.high)}`;
export const pad = n => String(n).padStart(2, '0');
export function duration(ms) {
  const s = Math.floor(ms / 1000);
  if (!s && ms > 0) return '<1 s';
  return [s >= 3600 && `${Math.floor(s / 3600)} h`, s >= 60 && `${Math.floor(s / 60) % 60} m`, `${s % 60} s`].filter(Boolean).join(' ');
}
export const stamp = at => `${at.slice(5, 10)} ${at.slice(11, 19)}`;
export const outcome = (r, c) => `<span class="verdict ${esc(r.verdict)}">${esc(c.verdict[r.verdict])}</span>`;
export const color = n => n > 0 ? 'slower' : n < 0 ? 'faster' : '';
export const effect = r => `<strong class="figure ${color(r.effect)}">${pct(r.effect)}</strong>`;

function rounds(pairs, caption, labels) {
  if (!pairs.length) return '';
  return `<table class="pairs"><caption>${caption}</caption><thead><tr>${labels.map(t => `<th scope="col">${t}</th>`).join('')}</tr></thead>
    <tbody>${pairs.map(({ left, right, order }, i) => `<tr><th scope="row">${pad(i + 1)}</th><td>${esc(order)}</td>
    <td>${left.toFixed(2)}</td><td>${right.toFixed(2)}</td><td>${pct(right / left - 1)}</td></tr>`).join('')}</tbody></table>`;
}

export function chart(sample, c) {
  const pairs = sample?.ab;
  if (!pairs?.length) return `<p>${c.detail.unavailable}</p>`;
  const times = pairs.flatMap(p => [p.left, p.right]);
  const start = Math.floor(Math.min(...times) * .98);
  const end = Math.ceil(Math.max(...times) * 1.02);
  const pos = n => 100 * (n - start) / (end - start);
  const lanes = pairs.map(({ left, right }, i) => {
    const x = pos(left), y = pos(right);
    return `<div class="lane ${color(right - left)}"><span>${pad(i + 1)}</span>
      <svg width="100%" height="22" aria-hidden="true">
        <line x1="${x}%" x2="${y}%" y1="11" y2="11" stroke="currentColor" stroke-width="3"/>
        <circle cx="${x}%" cy="11" r="4" fill="white" stroke="#172029" stroke-width="2"/>
        <circle cx="${y}%" cy="11" r="4.5" fill="currentColor"/>
      </svg><b>${pct(right / left - 1)}</b></div>`;
  }).join('');
  return `<figure class="chart"><figcaption><b>${c.detail.pair}</b><span class="key"><i>A</i> ${c.detail.base} <i>B</i> ${c.detail.candidate}</span></figcaption>
    <div aria-hidden="true">${lanes}<div class="axis"><span>${start} ms</span><span>${end} ms</span></div></div>
    <details><summary>${c.detail.raw}</summary><p>${c.detail.legend}</p>${rounds(pairs, 'A/B', c.detail.headers)}${rounds(sample.aa, c.detail.control, c.detail.headers)}</details></figure>`;
}

export function measurement(r, sample, c, source) {
  const d = c.detail;
  const values = [effect(r), interval(r), pct(r.threshold, false), pct(r.noise, false)];
  return `<div class="comparison"><section><div class="rail">${outcome(r, c)} <span class="mono">Nº ${pad(r.sample)}</span></div>
    <h3 class="filename">${esc(r.file)}</h3>
    <dl class="metrics">${values.map((v, i) => `<div><dt>${d.measures[i]}</dt><dd>${v}</dd></div>`).join('')}</dl>
    <p>${esc(r.reason ?? d.explanations[r.verdict])}</p>
    ${sample ? `<a class="download" href="${source}/samples-${r.sample}.json" download>${c.common.sample} ↓</a> <span class="mono muted">${esc(duration(sample.durationMs))}</span>` : ''}
    </section><div>${r.verdict === 'skipped' ? '' : chart(sample, c)}</div></div>`;
}

export function shortKey(key) {
  return key.startsWith('measure:') || key.startsWith('judge:measure:') ? key.split(':').at(-1) : key;
}
export function logRow(e, i, c) {
  const brief = shortKey(e.stepKey).replace(/[a-f0-9]{40,}/g, value => `${value.slice(0, 10)}…`);
  const title = e.message && e.status !== 'round' ? e.message.slice(0, 125) + (e.message.length > 125 ? '…' : '') : brief;
  const cells = [num(i + 1), `<time datetime="${esc(e.at)}">${esc(stamp(e.at))}</time>`, esc(e.role), esc(e.status),
    `<details><summary>${esc(title)}</summary><code>${esc(e.stepKey)}</code>${e.message ? `<p>${esc(e.message)}</p>` : ''}</details>`];
  return `<tr class="${e.status === 'restart' ? 'restart' : ''}">${cells.map((v, j) => `<td data-label="${c.log.headers[j]}">${v}</td>`).join('')}</tr>`;
}

export const pageSize = 40;
export function matches(e, filter) {
  if (filter === 'Gate') return /gate/i.test(e.role);
  if (filter === 'Tirion') return /^(fix|tirion)$/i.test(e.role);
  return !filter || e.status === filter;
}
