import { copy as c } from './content/copy.ts';
import { id, verdicts, type Evidence, type Row, type Run } from './evidence.ts';
import { chart, duration, effect, esc, interval, logRow, measurement, num, outcome, pageSize, pct, shortKey, stamp } from './timing.js';

const { common: ui, home: h, night: n, detail: d, log: l, plug: p, replay: r } = c;
const night = `/night/${id}`, detail = `${night}/12261`, log = `${night}/log`, source = `/runs/${id}`;
const routes = [night, detail, log, '/plug', '/replay'];
const upstream = 'https://github.com/prettier/prettier';
const issue = `<a href="${upstream}/issues/12261">${d.issue}</a>`;
const link = (href: string, label: string, kind = 'button') => `<a class="${kind}" href="${href}">${label} <span aria-hidden="true">↗</span></a>`;
const section = (tag: string, title: string) => `<header class="section-title"><span class="eyebrow">${tag}</span><h2>${title}</h2></header>`;
const head = (tag: string, title: string, desc = '') => `<header class="lead"><div class="eyebrow">${tag}</div><h1>${title}</h1>${desc ? `<p>${desc}</p>` : ''}</header>`;
const columns = (titles: string[]) => `<thead><tr>${titles.map(t => `<th scope="col">${t}</th>`).join('')}</tr></thead>`;
const cells = (titles: string[], values: string[]) => values.map((v, i) => `<td data-label="${titles[i]}">${v}</td>`).join('');
const splits = (titles: string[], values: string[]) => `<dl class="splits">${values.map((v, i) => `<div><dt>${titles[i]}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const meta = (entries: [string, string][]) => `<dl class="meta">${entries.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
const missing = head(ui.archive, ui.missing) + link('/plug', ui.plug);
const fileLink = (e: Evidence, file: string, label: string) => e.files.has(file) ? `<a class="download" href="/runs/${file}" download>${label} ↓</a>` : '';
const downloads = (e: Evidence) => `<div class="actions">${fileLink(e, `${id}/night.json`, ui.raw)}${fileLink(e, `${id}/report.md`, ui.markdown)}${fileLink(e, `${id}/run.log.jsonl`, ui.rawLog)}</div>`;
const first = (rows: Row[]) => rows.find(v => v.verdict === 'regression') ?? rows.find(v => v.verdict !== 'skipped') ?? rows[0];

function page(path: string, title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${esc(title)} — Catchpole</title><link rel="icon" href="/mark.svg"><link rel="stylesheet" href="/style.css">
    <script type="module" src="/app.js"></script></head><body>
    <a class="skip" href="#main">${ui.skip}</a>
    <header class="mast"><div class="wrap"><a class="brand" href="/"><img src="/mark.svg" width="38" height="30" alt="">Catchpole</a>
    <nav aria-label="Primary">${routes.map((url, i) => `<a href="${url}"${url === path ? ' aria-current="page"' : ''}>${ui.nav[i]}</a>`).join('')}</nav>
    <span class="snapshot">${ui.snapshot}</span></div></header>
    <main id="main" tabindex="-1" class="${path === '/' ? 'home' : 'wrap'}">${body}</main>
    <footer><div class="wrap"><a href="/" class="brand"><img src="/mark.svg" alt="" width="30" height="24">Catchpole</a><span>${ui.archive} / ${ui.snapshot}</span><a href="#main">Top ↑</a></div></footer></body></html>`;
}

function totals(run: Run) {
  if (!run.data) return '';
  const s = run.data.stats;
  return `<p class="score"><b>${num(s.armed)}</b> planned ${s.armed === 1 ? 'kill' : 'kills'}. <b>${num(s.reused)}</b> measurement reuses. <b class="${s.repeated ? 'slower' : 'faster'}">${num(s.repeated)}</b> finished measurements repeated.</p>`;
}

function home(e: Evidence) {
  const rows = e.night.data?.rows ?? [];
  const top = first(rows), refusal = rows.find(v => v.verdict === 'refused');
  const sample = top && e.samples.get(top.sample);
  const hasCase = top?.verdict === 'regression';
  const stage = (tag: string, title: string, desc: string, visual: string, reverse = false) => `<section class="stage${reverse ? ' reverse' : ''}"><div class="wrap">
    <div>${section(tag, title)}<p>${desc}</p></div><div class="board">${visual}</div></div></section>`;
  return `<section class="hero"><div class="wrap"><div class="eyebrow">${h.kicker}</div>
    <h1>${hasCase ? `${h.hero[0]} <em>${h.hero[1]}</em><br>${h.hero[2]}` : h.neutral.join('<br>')}</h1>
    <p>${hasCase ? h.intro : n.scope}</p><div class="actions">${link(night, ui.report)}${link('/plug', ui.plug, 'button outline')}</div></div></section>
    ${sample?.ab.length && top.verdict !== 'skipped' ? stage('01 / Bench', h.measure, h.method,
      `<div class="rail">${outcome(top, c)}${effect(top)}</div><h3 class="filename">${esc(top.file)}</h3>${chart(sample, c)}${link(detail, ui.detail, 'text-link')}`) : ''}
    ${refusal ? stage('02 / Alert', h.refuse, h.refusal,
      `<div class="rail">${outcome(refusal, c)}${effect(refusal)}</div><h3 class="filename">${esc(refusal.file)}</h3>
      ${meta([[d.measures[1], interval(refusal)], [d.measures[2], pct(refusal.threshold, false)]])}${link(`${detail}?sample=${refusal.sample}`, d.pair, 'text-link')}`, true) : ''}
    ${e.night.data ? stage('03 / Recovery', h.recovery, h.recovered, totals(e.night) + link('/plug', ui.plug, 'text-link')) : ''}
    ${hasCase ? stage('04 / Proof', h.proof, h.parking, `<div class="rail"><strong>${d.followUp}</strong><span class="mono">−1.4%</span></div><p>${h.followUp}</p>${link(detail + '#proof', ui.detail, 'text-link')}`, true) : ''}
    ${e.replay.length ? stage('05 / Replay', h.replay, h.limits, replayTable(e) + link('/replay', r.title, 'text-link')) : ''}`;
}

function controls(labels: string[], values: string[], search: string, legend: string) {
  return `<div class="controls" hidden><fieldset><legend class="sr-only">${legend}</legend>${[ui.all, ...labels].map((s, i) => `<label><input type="radio" name="filter" value="${i ? values[i - 1] : ''}"${i ? '' : ' checked'}><span>${s}</span></label>`).join('')}</fieldset>
    <div class="search"><input id="query" type="search" aria-label="${search}" placeholder="${search}"><button type="button" id="reset">${ui.clear}</button></div></div>`;
}
const pager = `<div class="pager" hidden><output aria-live="polite"></output><button id="prev">← ${ui.previous}</button><button id="next">${ui.next} →</button></div>`;

function summary(rows: Row[]) {
  const titles = ['Verdict', n.count, n.median, n.extreme];
  return `<table class="summary">${columns(titles)}<tbody>${verdicts.map(v => {
    const filtered = rows.filter(row => row.verdict === v);
    const sorted = filtered.flatMap(row => row.effect == null ? [] : [row.effect]).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length ? (sorted[mid] + sorted[sorted.length - mid - 1]) / 2 : undefined;
    const extreme = sorted.length ? sorted.reduce((a, b) => Math.abs(a) > Math.abs(b) ? a : b) : undefined;
    return `<tr><th scope="row"><span class="verdict ${v}">${c.verdict[v]}</span></th><td>${num(filtered.length)}</td><td>${pct(median)}</td><td>${pct(extreme)}</td></tr>`;
  }).join('')}</tbody></table>`;
}

function inputs(e: Evidence, rows: Row[]) {
  return `<section class="block" id="timings" data-explore="inputs">${section('02 / Bench', n.evidence)}
    ${controls(Object.values(c.verdict), [...verdicts], n.search, n.outcome)}
    <table class="stack timings">${columns(n.headers)}<tbody>${rows.map(row => {
      const available = e.samples.has(row.sample);
      const title = row.reason ? `<br><small>${esc(row.reason)}</small>` : '';
      return `<tr data-filter="${row.verdict}">${cells(n.headers, [
        `<a href="${detail}?sample=${row.sample}" class="filename">${esc(row.file)}</a>${title}`,
        outcome(row, c), effect(row), interval(row), pct(row.threshold, false),
        available ? `<a href="${source}/samples-${row.sample}.json" aria-label="${ui.sample}: ${esc(row.file)}" download>JSON ↓</a>` : '—',
      ])}</tr>`;
    }).join('')}</tbody></table>${pager}</section>`;
}

function reportPage(e: Evidence) {
  const { data } = e.night;
  if (!data) return missing;
  const { info, stats: s, rows } = data;
  const top = first(rows);
  const count = rows.filter(row => row.verdict === 'regression').length;
  const title = count ? `${num(count)} ${count === 1 ? 'regression' : 'regressions'} in ${num(rows.length)} ${rows.length === 1 ? 'input' : 'inputs'}.` :
    rows.length && rows.every(row => row.verdict === 'refused') ? n.refusedOnly : n.noCall;
  const issues = e.night.events.filter(event => ['discarded', 'error', 'restart'].includes(event.status));
  const concerns = Object.entries(info).filter(([key]) => ['Proof', 'Reconciliation', 'Limitations', 'Patch gate'].includes(key));
  const highlight = top ? `<div class="highlight"><div class="rail">${outcome(top, c)}<span class="mono">#12261</span></div>
    <div class="big">${effect(top)}</div><h3 class="filename">${esc(top.file)}</h3>
    <p>${esc(top.reason ?? d.explanations[top.verdict])}</p>${link(`${detail}?sample=${top.sample}`, ui.detail)}</div>` : '';
  return `${head(`${n.kicker} / ${s.started.slice(0, 10)}`, title, s.done ? n.scope : n.stopped)}
    ${splits(n.times, [esc(duration(s.hours * 3600000)), esc(duration(s.productiveMs)), num(s.reused), num(s.inflight)])}
    <div class="report-grid">${highlight}<section>${section('01 / Summary', n.summary)}${summary(rows)}<p class="muted">${n.meaning}</p></section></div>
    <details class="metadata"><summary>${n.technical}</summary>${meta(Object.entries(info))}${downloads(e)}</details>
    ${inputs(e, rows)}
    <section class="block">${section('03 / Review', n.errors)}${totals(e.night)}
    ${count ? `<p><strong>${d.decision}.</strong> ${d.releases}</p>` : ''}
    ${concerns.length ? meta(concerns) : ''}
    ${issues.length ? `<ul class="incidents">${issues.map(event => `<li><time>${stamp(event.at)} UTC</time><b>${esc(event.status)}</b><span>${esc(event.message || shortKey(event.stepKey))}</span></li>`).join('')}</ul>` : !count && !s.errors ? `<p>${n.none}</p>` : ''}
    <div class="actions">${link(log, ui.log)}${link('/plug', ui.plug, 'text-link')}${link('/replay', r.title, 'text-link')}</div></section>${downloads(e)}`;
}

function casePage(e: Evidence) {
  const data = e.night.data;
  if (!data) return missing;
  const { info, rows } = data;
  const row = first(rows);
  const pair = info.Target.match(/([a-f0-9]{7,40})\.\.([a-f0-9]{7,40})/i);
  const revisions = pair ? `<div class="revisions">${pair.slice(1).map((sha, i) => `<div><strong>${i ? 'B' : 'A'}</strong><span>${i ? d.candidate : d.base}</span><a class="mono" href="${upstream}/commit/${sha}">${sha.slice(0, 10)} ↗</a></div>`).join('')}</div>` : `<p>${esc(info.Target)}</p>`;
  return `${head(d.kicker, d.title, d.scope)}${issue}${revisions}
    ${row ? `<section id="measure" data-source="${source}" data-current="${row.sample}"><label hidden>${d.input}<select id="sample">${rows.map(v => `<option value="${v.sample}"${v === row ? ' selected' : ''}>${esc(v.file)}</option>`).join('')}</select></label>
    <div id="reading" aria-live="polite">${measurement(row, e.samples.get(row.sample), c, source)}</div><p class="muted">${d.reading}</p></section>` : ''}
    ${row?.verdict === 'regression' ? `<section id="proof" class="block">${section('02 / Prover', d.fix)}<div class="two"><div><h3 class="slower">${d.decision}</h3>
    ${meta([[d.patch, info.Repair ?? ui.unavailable], [d.proof, info.Proof ?? ui.unavailable], [d.followUp, info['Follow-up'] ?? ui.unavailable]])}${fileLink(e, `${id}/repair.patch`, ui.repair)} ${fileLink(e, `${id}/follow-up.json`, ui.followUp)}</div>
    <div><h3>${d.gate}</h3><p>${d.gateText}</p>${meta([[d.main, info['Catchpole gate'] ?? ui.unavailable], [d.target, info['Patch gate'] ?? ui.unavailable]])}</div></div>
    <p>${d.attribution} ${d.releases}</p></section>` : ''}
    ${meta(Object.entries(info).filter(([k]) => ['Method', 'Machine', 'Reconciliation', 'Limitations'].includes(k)))}
    <div class="actions">${link(night, ui.report)}${link(log, ui.log, 'text-link')}</div>${downloads(e)}`;
}

function logPage(e: Evidence) {
  const { events, longest, broken, verified, tail, data } = e.night;
  if (!events.length) return head(ui.archive, l.title, ui.missingLog);
  const start = events[0].at, last = events.at(-1)!.at;
  const chain = broken ? `Hash chain broken at line ${broken}.` : verified ? l.verified : data && !tail ? l.tail : l.unchecked;
  return `${head(`${id} / ${num(events.length)} events`, l.title, l.caveat)}
    ${splits(l.tags, [stamp(start), stamp(last), esc(duration(Date.parse(last) - Date.parse(start))), esc(duration(longest))])}
    <div class="rail"><strong class="${verified ? 'faster' : 'slower'}">${chain}</strong>${fileLink(e, `${id}/run.log.jsonl`, ui.rawLog)}</div>
    <section id="events" data-explore="events" data-source="${source}/run.log.jsonl" aria-label="Events">
      ${controls(l.filters, l.filters, l.search, l.outcome)}<p id="status" role="status">1–${Math.min(events.length, pageSize)} / ${num(events.length)}</p>
      <table class="stack events">${columns(l.headers)}<tbody>${events.slice(0, pageSize).map((v, i) => logRow(v, i, c)).join('')}</tbody></table>${pager}
    </section><aside class="notice"><p>${l.verify}</p><code>npm run verify-log runs/${id}</code></aside>`;
}

function recovery(e: Evidence, run: Run) {
  const { data, events, name } = run;
  if (!data) return `<p>${name === 'plug' ? p.absent : ui.missing}</p>`;
  const starts = events.flatMap((ev, i) => ev.status === 'restart' ? [i] : []);
  const rows = starts.map((index, i) => {
    const event = events[index];
    const bench = events.slice(index + 1, starts[i + 1]).filter(v => v.role === 'Bench');
    const reruns = bench.filter(v => v.status === 'rerun-inflight').map(v => esc(shortKey(v.stepKey)));
    const reused = bench.filter(v => v.status === 'reused');
    return `<tr>${cells(p.headers, [stamp(event.at), `${esc(shortKey(event.stepKey))}<br><small>${esc(event.message)}</small>`, reruns.join('<br>') || '—',
      reused.length ? `<details><summary>${num(reused.length)}</summary>${reused.map(v => esc(shortKey(v.stepKey))).join('<br>')}</details>` : '0'])}</tr>`;
  });
  return `${totals(run)}${data.stats.repeated ? `<strong class="slower">${p.failed}</strong>` : ''}
    ${rows.length ? `<table class="stack recovery">${columns(p.headers)}<tbody>${rows.join('')}</tbody></table>` : `<p>${p.empty}</p>`}
    <div class="actions">${fileLink(e, `${name}/night.json`, ui.raw)}${fileLink(e, `${name}/run.log.jsonl`, ui.rawLog)}</div>`;
}
function plugPage(e: Evidence) {
  return `${head(p.kicker, p.title, p.body)}<section>${section('01 / Recovery', p.real)}${recovery(e, e.night)}</section>
    <section class="block">${section('02 / Local', p.repeat)}<div class="two"><div><p>${p.instructions}</p><pre><code>npm ci &amp;&amp; npm run plug</code></pre></div><p>${p.scope}</p></div></section>
    <section>${section('03 / Fixture', p.fixture)}<p>${p.distinct}</p>${recovery(e, e.plug)}</section>`;
}
function replayTable(e: Evidence) {
  return `<table class="stack replay">${columns(r.headers)}<tbody>${e.replay.map(entry => {
    const ref = String(entry.issue).includes('12261') ? `<a href="${upstream}/issues/12261">#12261 ↗</a>` : esc(entry.issue);
    const human = /^[a-f0-9]{7,40}$/.test(entry.human) ? `<a href="${upstream}/commit/${entry.human}">${entry.human.slice(0, 10)} ↗</a>` : esc(entry.human);
    return `<tr>${cells(r.headers, [esc(entry.repo), ref, human, esc(entry.verdict), esc(entry.reason)])}</tr>`;
  }).join('')}</tbody></table>`;
}
function replayPage(e: Evidence) {
  if (!e.replay.length) return head(r.kicker, r.title, r.empty);
  const rows = e.night.data?.rows ?? [];
  return `${head(r.kicker, r.titleOne, r.body)}${replayTable(e)}
    ${rows.length ? `<section class="block">${section('01 / Prettier', r.sample)}<div class="two"><div>${summary(rows)}</div>
    <div><p>${n.scope}</p><p>${h.parking}</p>${link(detail, ui.detail)}</div></div></section>` : ''}
    <div class="actions">${fileLink(e, 'replay.json', r.source)}${link(night, ui.report, 'text-link')}</div>`;
}

export function pages(e: Evidence) {
  const entries: [string, string, string][] = [
    ['/', h.title, home(e)], [night, n.title, reportPage(e)], [detail, d.title, casePage(e)],
    [log, l.title, logPage(e)], ['/plug', p.title, plugPage(e)], ['/replay', r.title, replayPage(e)],
  ];
  return entries.map(([path, title, body]) => ({ path, html: page(path, title, body) }));
}
export const notFound = () => page('/404', ui.notFound, head('404', ui.notFound) + link(night, ui.report));
