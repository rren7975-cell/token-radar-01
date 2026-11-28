// Token Launch Radar page: renders window.RADAR (written by main.ts beside this page).
// Board, detail view and filters, all local: no fetch, no network. State lives in the URL
// hash (#q=, #cat=, #chain=, #watch=1, #early=1, #p=<slug>) so a view can be linked or shot.
'use strict';

const R = window.RADAR;
const $ = (id) => document.getElementById(id);

function money(n) {
  if (n === null || n === undefined) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + n;
}
function pct(n) {
  if (n === null || n === undefined) return '<span>—</span>';
  const cls = n >= 0 ? 'up' : 'down';
  return '<span class="' + cls + '">' + (n >= 0 ? '+' : '') + n.toFixed(1) + '%</span>';
}
function age(a) {
  if (a === null || a === undefined) return '—';
  if (a >= 730) return (a / 365).toFixed(1) + 'y';
  if (a >= 60) return Math.round(a / 30.4) + 'mo';
  return a + 'd';
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// --- state from the hash ----------------------------------------------------
const state = { q: '', cat: '', chain: '', watch: false, early: false, sort: 'rank', dir: 1, sel: null };
function readHash() {
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  state.q = h.get('q') || '';
  state.cat = h.get('cat') || '';
  state.chain = h.get('chain') || '';
  state.watch = h.get('watch') === '1';
  state.early = h.get('early') === '1';
  state.sel = h.get('p') || null;
}
function writeHash() {
  const h = new URLSearchParams();
  if (state.q) h.set('q', state.q);
  if (state.cat) h.set('cat', state.cat);
  if (state.chain) h.set('chain', state.chain);
  if (state.watch) h.set('watch', '1');
  if (state.early) h.set('early', '1');
  if (state.sel) h.set('p', state.sel);
  history.replaceState(null, '', '#' + h.toString());
}

// --- header and model panel ---------------------------------------------------
function renderHead() {
  $('subline').textContent = 'Pre-token protocols ranked by implied launch value · snapshot ' + R.as_of;
  $('src').textContent = R.source;
  const total = R.rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const top = R.rows[0];
  $('stats').innerHTML = [
    [R.board_size, 'protocols ranked'],
    [R.watchlist_size, 'watchlist covered'],
    [money(total), 'total implied value'],
    [top ? esc(top.name) : '—', 'rank 1'],
  ].map(([v, l]) => '<div class="stat"><b>' + v + '</b><span>' + l + '</span></div>').join('');
  const v = R.validation;
  $('model').innerHTML =
    '<b>Model ' + esc(R.model_version) + ' — fitted on this snapshot, not hardcoded.</b> ' +
    'On the ' + R.fit.peer_count + ' protocols that already record a token, least squares fits ' +
    '<span class="fit">log(market cap) = ' + R.fit.a.toFixed(2) + ' + ' + R.fit.b.toFixed(2) + ' × log(TVL)</span>; ' +
    'each category adds a shrunk offset from its own peers\' residuals. A bounded momentum factor from the ' +
    '7-day TVL change and a bounded maturity factor from the days run with no token adjust the fitted base — ' +
    'neither can overturn it. Held out on the other half of the peers, the fitted base scores log-RMSE ' +
    '<b>' + v.fit_log_rmse + '</b> against <b>' + v.flat_log_rmse + '</b> for a flat 0.25 × TVL, and median ' +
    'absolute log error ' + v.fit_median_abs_err + ' against ' + v.flat_median_abs_err + '.';
}

// --- filters ------------------------------------------------------------------
function fillSelects() {
  const cats = [...new Set(R.rows.map((r) => r.category).filter(Boolean))].sort();
  $('cat').innerHTML = '<option value="">All categories</option>' + cats.map((c) => '<option>' + esc(c) + '</option>').join('');
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  $('chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => '<option>' + esc(c) + '</option>').join('');
}
function visible() {
  const q = state.q.trim().toLowerCase();
  return R.rows.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)) &&
    (!state.cat || r.category === state.cat) &&
    (!state.chain || r.chains.includes(state.chain)) &&
    (!state.watch || r.watchlist) &&
    (!state.early || r.tvl_usd < R.floor_usd));
}
function sorted(rows) {
  const k = state.sort;
  const val = (r) => (k === 'ratio' ? r.implied_value_usd / Math.max(1, r.tvl_usd) : r[k]);
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (typeof x === 'string') return state.dir * x.localeCompare(y);
    return state.dir * ((x ?? -Infinity) - (y ?? -Infinity));
  });
}
function renderBoard() {
  const rows = sorted(visible());
  $('count').textContent = rows.length + ' of ' + R.board_size + ' shown';
  $('rows').innerHTML = rows.map((r) =>
    '<tr data-slug="' + esc(r.slug) + '"' + (state.sel === r.slug ? ' class="sel"' : '') + '>' +
    '<td class="num">' + r.rank + '</td>' +
    '<td><span class="name">' + esc(r.name) + '</span> <span class="slug">' + esc(r.slug) + '</span>' +
    (r.watchlist ? '<span class="badge">WATCHLIST</span>' : '') + '</td>' +
    '<td>' + esc(r.category || '—') + '</td>' +
    '<td class="num">' + money(r.tvl_usd) + '</td>' +
    '<td class="num">' + pct(r.change_7d) + '</td>' +
    '<td class="num">' + age(r.age_days) + '</td>' +
    '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td>' +
    '<td class="num">' + (r.implied_value_usd / Math.max(1, r.tvl_usd)).toFixed(2) + '×</td></tr>'
  ).join('');
  for (const tr of $('rows').children) {
    tr.addEventListener('click', () => { state.sel = tr.dataset.slug; writeHash(); renderBoard(); renderDetail(); });
  }
}

// --- detail -------------------------------------------------------------------
function renderDetail() {
  const box = $('detail');
  const vis = visible();
  const r = vis.find((x) => x.slug === state.sel) || vis[0] || R.rows[0];
  if (!r) { box.innerHTML = '<p class="hint">No protocol selected.</p>'; return; }
  state.sel = r.slug;
  const kv = [
    ['Category', esc(r.category || '—')],
    ['Chains', esc(r.chains.join(', ') || '—')],
    ['TVL', money(r.tvl_usd)],
    ['TVL change, 7d', r.change_7d === null ? 'unreported' : r.change_7d.toFixed(1) + '%'],
    ['Tracked since', r.listed_at || '—'],
    ['Age with no token', r.age_days === null ? 'unknown' : r.age_days + ' days'],
    ['Watchlist', r.watchlist ? 'yes — at or above the $50M floor' : 'no — an early find below the floor'],
  ];
  const parts = [
    ['Fitted base (peer fit)', money(r.base_usd)],
    ['Category offset', '× ' + r.category_multiplier.toFixed(3)],
    ['Momentum (7d change)', '× ' + r.growth_multiplier.toFixed(3)],
    ['Maturity (time, no token)', '× ' + r.age_multiplier.toFixed(3)],
  ];
  box.innerHTML =
    '<h2>' + esc(r.name) + '</h2>' +
    '<div class="meta">' + esc(r.slug) + ' · records no token in DefiLlama\'s record</div>' +
    '<div class="big">' + money(r.implied_value_usd) + '</div>' +
    '<div class="meta">implied launch value · rank ' + r.rank + ' of ' + R.board_size + '</div>' +
    '<dl class="kv">' + kv.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') + '</dl>' +
    '<h3>How the value is built</h3>' +
    '<dl class="kv">' + parts.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') + '</dl>' +
    '<h3>How to farm it</h3>' +
    '<ol>' + r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>';
}

// --- live set -------------------------------------------------------------------
function renderLive() {
  $('live').innerHTML = R.live.map((p) =>
    '<div class="livecard"><b>' + esc(p.name) + '</b>' +
    '<span>' + esc(p.category || '') + '</span><br>Market cap ' + money(p.mcap_usd) +
    ' · TVL ' + money(p.tvl_usd) + '</div>').join('');
}

// --- wiring ---------------------------------------------------------------------
function syncControls() {
  $('q').value = state.q;
  $('cat').value = state.cat;
  $('chain').value = state.chain;
  $('watch').checked = state.watch;
  $('early').checked = state.early;
}
function refresh() { writeHash(); renderBoard(); renderDetail(); }
$('q').addEventListener('input', (e) => { state.q = e.target.value; refresh(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; refresh(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; refresh(); });
$('watch').addEventListener('change', (e) => { state.watch = e.target.checked; refresh(); });
$('early').addEventListener('change', (e) => { state.early = e.target.checked; refresh(); });
for (const th of document.querySelectorAll('.board th')) {
  th.addEventListener('click', () => {
    const k = th.dataset.k;
    if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'name' || k === 'category' ? 1 : -1; }
    renderBoard();
  });
}

readHash();
renderHead();
fillSelects();
syncControls();
renderBoard();
renderDetail();
renderLive();
