/**
 * Cricket Stats Hub - public dashboard
 * Hash-routed single page app: overview, tournaments, players, teams, records, compare.
 */
(function () {
  'use strict';

  const E = window.CricketEngine;
  const C = window.Charts;
  const fmt = E.fmt;
  const esc = C.esc;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));

  const state = { db: null, route: { name: 'overview', params: [], q: {} }, liveMode: 'connecting' };
  const FORMAT_LABEL = { all: 'All formats', limited: 'Limited Overs', test: 'Test Cricket' };
  const GLOBAL_KEYS = ['format', 't', 'season', 'team'];
  const viewEl = $('#view');

  /* ================================================================ */
  /* Data + live updates                                               */
  /* ================================================================ */

  // Data comes from window.StatsStore (store.js): Firestore real-time listeners
  // on the live site, the bundled snapshot until an editor publishes, or this
  // browser's storage in local preview.
  const LIVE_TEXT = {
    live: 'Live updates on',
    snapshot: 'Published snapshot',
    offline: 'Offline, showing saved copy',
    denied: 'Showing published snapshot',
    local: 'Local preview',
    connecting: 'Connecting',
    'signed-out': 'Signed out',
  };
  function setLive(mode) {
    state.liveMode = mode;
    const el = $('#live');
    el.dataset.state = mode;
    $('#liveText').textContent = LIVE_TEXT[mode] || mode;
  }

  function onData(db, info) {
    const first = !state.db;
    state.db = db;
    setLive(info.status);
    renderChrome();
    if (first) {
      render();
      window.addEventListener('hashchange', () => render());
    } else render(true);
  }

  /** Signed-in account + editor-only links (the site's sign-in wall covers the page until then). */
  function renderAccount(a) {
    document.body.classList.toggle('can-edit', !!a.canEdit);
    const box = $('#account');
    if (!box) return;
    if (a.mode !== 'cloud' || !a.user) { box.innerHTML = ''; box.hidden = true; return; }
    const name = a.user.displayName || a.user.email || 'Signed in';
    box.hidden = false;
    box.innerHTML = `
      <span class="account-av" aria-hidden="true">${a.user.photoURL ? `<img src="${esc(a.user.photoURL)}" alt="" referrerpolicy="no-referrer">` : esc((name.trim()[0] || '?').toUpperCase())}</span>
      <span class="account-meta"><span class="account-name">${esc(name)}</span><span class="account-role">${esc(a.role || 'viewer')}</span></span>
      <button class="btn btn-sm btn-ghost" type="button" id="signOutBtn">Sign out</button>`;
    $('#signOutBtn').addEventListener('click', () => window.StatsStore.signOut());
  }

  /* ================================================================ */
  /* Routing + filters                                                 */
  /* ================================================================ */

  function parseHash() {
    const h = location.hash.replace(/^#\/?/, '');
    const qi = h.indexOf('?');
    const path = qi >= 0 ? h.slice(0, qi) : h;
    const qs = qi >= 0 ? h.slice(qi + 1) : '';
    const parts = path.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch (e) { return p; } });
    const q = {};
    new URLSearchParams(qs).forEach((v, k) => { q[k] = v; });
    return { name: parts[0] || 'overview', params: parts.slice(1), q };
  }

  function buildHash(path, q) {
    const clean = {};
    Object.keys(q).forEach((k) => { if (q[k] != null && q[k] !== '') clean[k] = q[k]; });
    const qs = new URLSearchParams(clean).toString();
    return '#/' + path + (qs ? '?' + qs : '');
  }

  /** Link that carries the global filters along. */
  function link(path, extra) {
    const q = {};
    GLOBAL_KEYS.forEach((k) => { if (state.route.q[k]) q[k] = state.route.q[k]; });
    Object.assign(q, extra || {});
    return buildHash(path, q);
  }

  function currentPath() {
    const r = state.route;
    return [r.name === 'overview' ? '' : r.name].concat(r.params.map(encodeURIComponent)).filter((x, i) => i > 0 || x).join('/');
  }

  function setQuery(patch, opts) {
    const q = Object.assign({}, state.route.q, patch);
    if (!opts || !opts.keepPage) delete q.page;
    location.hash = buildHash(currentPath(), q);
  }

  function defaultFormat() {
    const db = state.db;
    const withData = new Set(db.records.map((r) => r.t));
    const fmts = new Set(db.tournaments.filter((t) => withData.has(t.id)).map((t) => t.format));
    if (fmts.has('limited')) return 'limited';
    if (fmts.has('test')) return 'test';
    return 'all';
  }

  function filters() {
    const q = state.route.q;
    const f = { format: q.format || defaultFormat(), t: q.t || '', season: q.season || '', team: q.team || '' };
    if (!FORMAT_LABEL[f.format]) f.format = 'all';
    if (f.t) {
      const t = state.db.tournaments.find((x) => x.id === f.t);
      if (!t || (f.format !== 'all' && t.format !== f.format)) f.t = '';
    }
    return f;
  }

  function tournamentLabel(t) {
    if (!t) return '';
    return t.name + (t.season && !String(t.name).includes(t.season) ? ' ' + t.season : '');
  }

  function describeFilters(f) {
    const parts = [FORMAT_LABEL[f.format]];
    const t = f.t && state.db.tournaments.find((x) => x.id === f.t);
    if (t) parts.push(tournamentLabel(t));
    else parts.push(f.season ? f.season + ' season' : 'all tournaments');
    if (f.team) parts.push(teamName(f.team));
    return parts.join(', ');
  }

  function ballIcon(format) {
    return format === 'test' ? '<span class="ball ball-red" aria-hidden="true"></span>' : format === 'limited' ? '<span class="ball ball-white" aria-hidden="true"></span>' : '<span class="ball ball-both" aria-hidden="true"></span>';
  }

  function formatChip(t) {
    return `<span class="chip">${ballIcon(t.format)}${esc(FORMAT_LABEL[t.format] || 'Format not set')}</span>` + (t.subFormat ? `<span class="chip">${esc(t.subFormat)}</span>` : '');
  }

  function filterBar(opts) {
    opts = Object.assign({ format: true, tournament: true, season: true, team: true }, opts || {});
    const db = state.db;
    const f = filters();
    let html = '<div class="filters" role="toolbar" aria-label="Filters">';
    if (opts.format) {
      html += '<div class="seg" role="group" aria-label="Format">';
      for (const k of ['all', 'limited', 'test']) {
        html += `<button type="button" data-filter-format="${k}" aria-pressed="${f.format === k}">${ballIcon(k)}${FORMAT_LABEL[k]}</button>`;
      }
      html += '</div>';
    }
    if (opts.tournament) {
      const ts = db.tournaments
        .filter((t) => (f.format === 'all' || t.format === f.format) && (!f.season || String(t.season) === f.season))
        .slice().sort((a, b) => String(b.startDate || b.season || '').localeCompare(String(a.startDate || a.season || '')));
      html += `<label class="sr-only" for="f-t">Tournament</label><select class="select" id="f-t" data-filter="t"><option value="">All tournaments</option>${ts.map((t) => `<option value="${esc(t.id)}"${t.id === f.t ? ' selected' : ''}>${esc(tournamentLabel(t))}</option>`).join('')}</select>`;
    }
    if (opts.season) {
      const seasons = E.buildIndex(db).seasons;
      html += `<label class="sr-only" for="f-season">Season</label><select class="select" id="f-season" data-filter="season"><option value="">All seasons</option>${seasons.map((s) => `<option${s === f.season ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>`;
    }
    if (opts.team) {
      const agg = E.aggregate(db, { format: f.format, t: f.t, season: f.season });
      const teams = agg.teams.slice().sort((a, b) => a.name.localeCompare(b.name));
      html += `<label class="sr-only" for="f-team">Team</label><select class="select" id="f-team" data-filter="team"><option value="">All teams</option>${teams.map((t) => `<option value="${esc(t.slug)}"${t.slug === f.team ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`;
    }
    const dirty = f.t || f.season || f.team || (state.route.q.format && state.route.q.format !== defaultFormat());
    html += '<span class="spacer"></span>';
    if (dirty) html += '<button class="btn btn-ghost btn-sm" type="button" data-filter-reset>Clear filters</button>';
    html += '</div>';
    return html;
  }

  function bindFilters(root) {
    $$('[data-filter-format]', root).forEach((b) => b.addEventListener('click', () => {
      const fmtV = b.dataset.filterFormat;
      const patch = { format: fmtV };
      const t = state.route.q.t && state.db.tournaments.find((x) => x.id === state.route.q.t);
      if (t && fmtV !== 'all' && t.format !== fmtV) patch.t = '';
      setQuery(patch);
    }));
    $$('select[data-filter]', root).forEach((s) => s.addEventListener('change', () => {
      const patch = { [s.dataset.filter]: s.value };
      if (s.dataset.filter === 'season') patch.t = '';
      setQuery(patch);
    }));
    const reset = $('[data-filter-reset]', root);
    if (reset) reset.addEventListener('click', () => {
      const q = Object.assign({}, state.route.q);
      GLOBAL_KEYS.forEach((k) => delete q[k]);
      location.hash = buildHash(currentPath(), q);
    });
  }

  /* ================================================================ */
  /* Shared bits                                                       */
  /* ================================================================ */

  function initials(name) {
    const w = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!w.length) return '?';
    return (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
  }

  function mediaFor(kind, names) {
    const m = (state.db.media || {})[kind] || {};
    for (const n of names) { const s = E.slugify(n); if (s && m[s]) return m[s]; }
    return null;
  }

  function avatar(kind, names, cls, label) {
    names = Array.isArray(names) ? names : [names];
    const src = mediaFor(kind, names);
    const isLogo = kind !== 'players';
    return `<span class="avatar ${isLogo ? 'logo' : ''} ${cls || ''}">${src ? `<img src="${esc(src)}" alt="${esc(label || '')}" loading="lazy">` : esc(initials(label || names[names.length - 1]))}</span>`;
  }
  const playerAvatar = (p, cls) => avatar('players', [p.name, p.key || ''], cls, p.name);
  const teamAvatar = (slug, cls) => avatar('teams', [slug, teamName(slug)], cls, teamName(slug));
  const tournamentAvatar = (t, cls) => avatar('tournaments', [t.slug || '', tournamentLabel(t), t.name], cls, t.name);

  function teamName(slug) {
    return E.buildIndex(state.db).teamName[slug] || slug || '';
  }
  const pSlug = (key) => String(key).replace(/ /g, '-');
  const pKey = (slug) => String(slug).replace(/-/g, ' ');
  const playerHref = (key) => link('player/' + encodeURIComponent(pSlug(key)));
  const teamHref = (slug) => link('team/' + encodeURIComponent(slug));
  const tournamentHref = (id) => link('tournament/' + encodeURIComponent(id));

  function pageHead(title, sub, crumbs, side) {
    return `<header class="page-head"><div>${crumbs ? `<nav class="crumbs" aria-label="Breadcrumb">${crumbs}</nav>` : ''}<h1 class="page-title">${esc(title)}</h1>${sub ? `<p class="page-sub">${esc(sub)}</p>` : ''}</div>${side || ''}</header>`;
  }

  function kpiStrip(items) {
    return `<section class="kpis" aria-label="Key figures">${items.map(([label, value, note]) => `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div>${note ? `<div class="kpi-note">${esc(note)}</div>` : ''}</div>`).join('')}</section>`;
  }

  function honoursBoard(title, sub, rows, valueFn, noteFn, kind) {
    if (!rows.length) {
      return `<section class="board ${kind}"><div class="board-head"><h2 class="board-title">${esc(title)}</h2><div class="board-rule"><span></span></div></div><div class="board-empty">No entries yet</div></section>`;
    }
    const max = Math.max(...rows.map((r) => (kind === 'bowl' ? r.w : r.r) || 0)) || 1;
    return `<section class="board ${kind}" aria-label="${esc(title)}">
      <div class="board-head"><h2 class="board-title">${esc(title)}</h2><div class="board-sub">${esc(sub)}</div><div class="board-rule"><span></span></div></div>
      <ol class="board-list">${rows.map((p, i) => {
        const v = kind === 'bowl' ? p.w : p.r;
        return `<li><a class="board-row" href="${playerHref(p.key)}">
          <span class="board-rank">${i + 1}</span>${playerAvatar(p)}
          <span class="board-name">${esc(p.name)}<small>${esc(p.teamName || teamName(p.team))}</small></span>
          <span class="board-val">${esc(valueFn(p))}<small>${esc(noteFn(p))}</small></span>
          <span class="board-bar" aria-hidden="true"><i style="width:${((v / max) * 100).toFixed(1)}%"></i></span>
        </a></li>`;
      }).join('')}</ol></section>`;
  }

  function recordCard(label, row, value, ctx, href) {
    if (!row) return `<div class="record"><div class="record-label">${esc(label)}</div><div class="record-value">–</div><div class="record-ctx">No qualifying entry</div></div>`;
    return `<a class="record" href="${href || playerHref(row.key)}"><div class="record-label">${esc(label)}</div><div class="record-value num">${esc(value)}</div><div class="record-who">${esc(row.name)}</div><div class="record-ctx">${esc(ctx)}</div></a>`;
  }

  function lineCtx(l) {
    return [l.tournament ? tournamentLabel(l.tournament) : '', teamName(l.team)].filter(Boolean).join(', ');
  }

  function tipRows(title, sub, rows) {
    return `<b>${esc(title)}</b>${sub ? `<div class="tt-sub">${esc(sub)}</div>` : ''}${rows.map(([k, v]) => `<div class="tt-row"><span>${esc(k)}</span>${esc(v)}</div>`).join('')}`;
  }

  function emptyDbView() {
    return `<div class="empty"><h2>No stats yet</h2><p>Import your first tournament CSV from the admin console. Players, teams and leaderboards appear here as soon as the import is saved.</p><a class="btn btn-primary admin-only" href="/stats/admin.html">Open admin console</a></div>`;
  }
  function noResults() {
    return '<div class="empty"><h2>Nothing matches these filters</h2><p>Try another format or season, or clear the filters.</p></div>';
  }

  /* ================================================================ */
  /* Data table component                                              */
  /* ================================================================ */

  function mountTable(container, cfg) {
    if (!container) return;
    const st = { sort: cfg.sortKey, dir: cfg.sortDir || 'desc', page: 0, q: '', size: cfg.pageSize || 25, extra: cfg.extraFilter || null };
    const cols = cfg.columns;
    container.innerHTML = `
      <div class="table-tools">
        ${cfg.search !== false ? `<label class="sr-only" for="${cfg.id}-q">Search table</label><input class="input" id="${cfg.id}-q" type="search" placeholder="${esc(cfg.searchPlaceholder || 'Search players')}">` : ''}
        ${cfg.toolsHtml || ''}
        <span class="spacer"></span>
        <span class="muted" data-count></span>
        <button class="btn btn-sm" type="button" data-export><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 21h16"/></svg>Download CSV</button>
      </div>
      <div class="table-wrap"><table class="data"><thead></thead><tbody></tbody></table></div>
      <div class="pager" data-pager></div>`;
    const thead = $('thead', container), tbody = $('tbody', container), pager = $('[data-pager]', container);

    function rowsNow() {
      let rows = cfg.rows;
      if (st.q) { const q = st.q.toLowerCase(); rows = rows.filter((r) => (cfg.searchText ? cfg.searchText(r) : r.name || '').toLowerCase().includes(q)); }
      if (st.extra) rows = rows.filter(st.extra);
      const col = cols.find((c) => c.key === st.sort);
      if (col && !cfg.fixedOrder) {
        const val = col.sort || ((r) => r[col.key]);
        const d = st.dir === 'asc' ? 1 : -1;
        rows = rows.slice().sort((a, b) => {
          const va = val(a), vb = val(b);
          if (va == null && vb == null) return 0;
          if (va == null) return 1;
          if (vb == null) return -1;
          if (typeof va === 'string') return va.localeCompare(vb) * d;
          return (va - vb) * d;
        });
      }
      return rows;
    }
    function draw() {
      const rows = rowsNow();
      const pages = Math.max(1, Math.ceil(rows.length / st.size));
      st.page = Math.min(st.page, pages - 1);
      const start = st.page * st.size;
      const slice = rows.slice(start, start + st.size);
      thead.innerHTML = '<tr>' + (cfg.rank ? '<th class="l rank-cell">#</th>' : '') + cols.map((c) => {
        const sortable = c.sortable !== false && !cfg.fixedOrder;
        const aria = st.sort === c.key ? (st.dir === 'asc' ? 'ascending' : 'descending') : null;
        return `<th class="${c.l ? 'l' : ''}" ${sortable ? `data-sort="${c.key}" tabindex="0"` : ''} ${aria ? `aria-sort="${aria}"` : ''} ${c.title ? `title="${esc(c.title)}"` : ''}>${esc(c.label)}</th>`;
      }).join('') + '</tr>';
      tbody.innerHTML = slice.length ? slice.map((r, i) => {
        const href = cfg.rowHref ? cfg.rowHref(r) : null;
        const rank = start + i + 1;
        return `<tr class="${cfg.rank && rank <= 3 ? 'top-' + rank : ''} ${cfg.rowClass ? cfg.rowClass(r) : ''}" ${href ? `data-href="${esc(href)}"` : ''}>` + (cfg.rank ? `<td class="l rank-cell">${rank}</td>` : '') + cols.map((c) => `<td class="${c.l ? 'l' : ''} ${c.key === st.sort || c.strong ? 'strong' : ''}">${c.html ? c.html(r) : esc(r[c.key] == null ? '–' : r[c.key])}</td>`).join('') + '</tr>';
      }).join('') : `<tr><td colspan="${cols.length + (cfg.rank ? 1 : 0)}" class="l muted">No rows match.</td></tr>`;
      $('[data-count]', container).textContent = rows.length + ' ' + (cfg.noun || 'rows');
      pager.innerHTML = rows.length > st.size ? `<span>Showing ${start + 1} to ${Math.min(rows.length, start + st.size)} of ${rows.length}</span><span class="btns"><button class="btn btn-sm" type="button" data-pg="-1" ${st.page === 0 ? 'disabled' : ''}>Previous</button><button class="btn btn-sm" type="button" data-pg="1" ${st.page >= pages - 1 ? 'disabled' : ''}>Next</button></span>` : '';
      pager.style.display = rows.length > st.size ? '' : 'none';
    }
    thead.addEventListener('click', (e) => {
      const th = e.target.closest('th[data-sort]');
      if (!th) return;
      const k = th.dataset.sort;
      if (st.sort === k) st.dir = st.dir === 'asc' ? 'desc' : 'asc';
      else { st.sort = k; const c = cols.find((x) => x.key === k); st.dir = c && c.asc ? 'asc' : (c && c.l ? 'asc' : 'desc'); }
      st.page = 0; draw();
    });
    thead.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('th[data-sort]')) e.target.click(); });
    tbody.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      const tr = e.target.closest('tr[data-href]');
      if (tr) location.hash = tr.dataset.href;
    });
    pager.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pg]');
      if (!b) return;
      st.page += Number(b.dataset.pg); draw();
      container.scrollIntoView({ block: 'nearest' });
    });
    const qi = cfg.search !== false ? $('input[type="search"]', container) : null;
    if (qi) { let t; qi.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { st.q = qi.value.trim(); st.page = 0; draw(); }, 120); }); }
    $('[data-export]', container).addEventListener('click', () => {
      const rows = rowsNow();
      const headers = (cfg.rank ? ['Rank'] : []).concat(cols.map((c) => c.label));
      const body = rows.map((r, i) => (cfg.rank ? [i + 1] : []).concat(cols.map((c) => (c.csv ? c.csv(r) : r[c.key] == null ? '' : r[c.key]))));
      const blob = new Blob(['﻿' + E.toCSV(headers, body)], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (cfg.exportName || 'cricket-stats') + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    if (cfg.onTools) cfg.onTools(container, (fn) => { st.extra = fn; st.page = 0; draw(); });
    draw();
  }

  // Column builders --------------------------------------------------
  const colPlayer = (opts) => ({
    key: 'name', label: 'Player', l: true, sort: (r) => r.name,
    html: (r) => `<a class="cell-player" href="${playerHref(r.key)}">${playerAvatar(r, 'av-sm')}<span><b>${esc(r.name)}</b>${opts && opts.noTeam ? '' : `<small>${esc(teamName(r.team))}</small>`}</span></a>`,
    csv: (r) => r.name,
  });
  const colTeamText = { key: 'team', label: 'Team', l: true, sort: (r) => teamName(r.team), html: (r) => esc(teamName(r.team)), csv: (r) => teamName(r.team) };
  const colTournament = { key: 'tour', label: 'Tournament', l: true, sort: (r) => (r.tournament ? tournamentLabel(r.tournament) : ''), html: (r) => (r.tournament ? `<a href="${tournamentHref(r.t)}">${esc(tournamentLabel(r.tournament))}</a>` : ''), csv: (r) => (r.tournament ? tournamentLabel(r.tournament) : '') };
  const n = (key, label, f, extra) => Object.assign({ key, label, html: (r) => esc(f(r[key], r)), csv: (r) => (r[key] == null ? '' : typeof r[key] === 'number' ? Math.round(r[key] * 100) / 100 : r[key]) }, extra || {});
  const I = (v) => fmt.int(v);
  const D2 = (v) => fmt.d2(v);

  const COLS = {
    bat: () => [n('m', 'M', I, { title: 'Matches' }), n('bi', 'Inns', I), n('no', 'NO', I, { title: 'Not outs' }), n('r', 'Runs', I), n('hs', 'HS', (v, r) => fmt.hs(v, r.hsno), { title: 'Highest score', csv: (r) => fmt.hs(r.hs, r.hsno) }), n('avg', 'Avg', D2), n('b', 'BF', I, { title: 'Balls faced' }), n('sr', 'SR', D2, { title: 'Strike rate' }), n('c100', '100', I), n('c50', '50', I), n('c30', '30', I), n('f4', '4s', I), n('f6', '6s', I)],
    bowl: () => [n('m', 'M', I, { title: 'Matches' }), n('wi', 'Inns', I), n('bb', 'Overs', (v, r) => r.ov, { title: 'Overs bowled', csv: (r) => r.ov }), n('md', 'Mdns', I), n('rc', 'Runs', I), n('w', 'Wkts', I), n('bbw', 'Best', (v, r) => fmt.best(r.bbw, r.bbr), { sort: (r) => (r.bbw == null ? null : r.bbw * 1000 - r.bbr), csv: (r) => fmt.best(r.bbw, r.bbr) }), n('bavg', 'Avg', D2, { asc: true }), n('econ', 'Econ', D2, { asc: true }), n('bsr', 'SR', (v) => fmt.d1(v), { asc: true }), n('w3', '3w', I), n('w5', '5w', I), n('dots', 'Dots', I)],
    field: () => [n('m', 'M', I), n('ct', 'Catches', I), n('st', 'Stumpings', I), n('ro', 'Run outs', I), n('dis', 'Total', I)],
    all: () => [n('m', 'M', I), n('r', 'Runs', I), n('w', 'Wkts', I), n('dis', 'Field', I, { title: 'Catches + stumpings + run outs' }), n('pom', 'POM', I, { title: 'Player of the match awards' }), n('impact', 'Impact', I, { title: 'Runs + 20 per wicket + 10 per fielding dismissal' })],
    overview: () => [n('m', 'M', I), n('bi', 'Inns', I), n('r', 'Runs', I), n('hs', 'HS', (v, r) => fmt.hs(v, r.hsno), { csv: (r) => fmt.hs(r.hs, r.hsno) }), n('avg', 'Avg', D2), n('sr', 'SR', D2), n('f6', '6s', I), n('w', 'Wkts', I), n('bbw', 'Best', (v, r) => fmt.best(r.bbw, r.bbr), { sort: (r) => (r.bbw == null ? null : r.bbw * 1000 - r.bbr), csv: (r) => fmt.best(r.bbw, r.bbr) }), n('econ', 'Econ', D2, { asc: true }), n('ct', 'Ct', I)],
  };

  /* ================================================================ */
  /* Views                                                             */
  /* ================================================================ */

  function viewOverview() {
    const db = state.db;
    if (!db.records.length) return { title: 'Overview', html: pageHead('Overview', '') + emptyDbView() };
    const f = filters();
    const agg = E.aggregate(db, f);
    const head = pageHead('Overview', describeFilters(f));
    if (!agg.players.length) return { title: 'Overview', html: head + filterBar() + noResults() };
    const T = agg.totals;
    const q = E.defaultQual(f.format);
    const runs = E.leaderboard(agg, 'most-runs', { limit: 10 });
    const wkts = E.leaderboard(agg, 'most-wickets', { limit: 10 });
    const hs = E.leaderboard(agg, 'highest-score', { limit: 1 })[0];
    const bf = E.leaderboard(agg, 'best-figures', { limit: 1 })[0];
    const f50 = E.leaderboard(agg, 'fastest-50', { limit: 1 })[0];
    const sr = E.leaderboard(agg, 'best-sr', { limit: 1, format: f.format })[0];
    const ec = E.leaderboard(agg, 'best-econ', { limit: 1, format: f.format })[0];
    const six = E.leaderboard(agg, 'most-6s', { limit: 1 })[0];

    const html = head + filterBar() +
      kpiStrip([
        ['Tournaments', fmt.int(T.tournaments), T.teams + ' teams'],
        ['Players', fmt.int(T.players), fmt.int(T.c100) + ' hundreds scored'],
        ['Runs', fmt.int(T.r), T.sr ? 'Strike rate ' + fmt.d1(T.sr) : ''],
        ['Wickets', fmt.int(T.w), T.econ ? 'Economy ' + fmt.d2(T.econ) : ''],
        ['Sixes', fmt.int(T.f6), fmt.int(T.f4) + ' fours'],
        ['Fifty-plus scores', fmt.int(T.c50 + T.c100), T.bndPct ? Math.round(T.bndPct) + '% from boundaries' : ''],
      ]) +
      `<div class="grid g-2">
        ${honoursBoard('Most runs', describeFilters(f), runs, (p) => fmt.int(p.r), (p) => `${p.bi} inns, avg ${fmt.d2(p.avg)}`, 'bat')}
        ${honoursBoard('Most wickets', describeFilters(f), wkts, (p) => fmt.int(p.w), (p) => `${p.ov} ov, econ ${fmt.d2(p.econ)}`, 'bowl')}
      </div>
      <section class="section"><div class="section-head"><h2 class="section-title">Standout performances</h2><a href="${link('records')}">All records</a></div>
        <div class="records">
          ${recordCard('Highest score', hs, hs && fmt.hs(hs.hs, hs.hsno), hs && lineCtx(hs))}
          ${recordCard('Best bowling figures', bf, bf && fmt.best(bf.bbw, bf.bbr), bf && lineCtx(bf))}
          ${recordCard('Fastest fifty', f50, f50 && (f50.f50b + ' balls'), f50 && lineCtx(f50))}
          ${recordCard('Best strike rate', sr, sr && fmt.d1(sr.sr), sr && `Minimum ${q.minBalls} balls faced`)}
          ${recordCard('Best economy', ec, ec && fmt.d2(ec.econ), ec && `Minimum ${q.minOvers} overs`)}
          ${recordCard('Most sixes', six, six && fmt.int(six.f6), six && teamName(six.team))}
        </div>
      </section>
      <section class="section grid g-12">
        <div class="panel span-6"><div class="panel-head"><div><h3 class="panel-title">Batting average and strike rate</h3><p class="panel-sub">Players with ${q.minInns}+ innings. Lines mark the median.</p></div></div><div class="chart" id="ch-bat"></div></div>
        <div class="panel span-6"><div class="panel-head"><div><h3 class="panel-title">Wickets and economy</h3><p class="panel-sub">Bowlers with ${q.minOvers}+ overs. Further left is more economical.</p></div></div><div class="chart" id="ch-bowl"></div></div>
      </section>
      <section class="section grid g-12">
        <div class="panel span-7"><div class="panel-head"><div><h3 class="panel-title">${f.t ? 'Runs by team' : 'Runs by tournament'}</h3><p class="panel-sub">${f.t ? 'Total runs scored by each team' : 'Total runs scored in each tournament, oldest first'}</p></div></div><div class="chart" id="ch-runs"></div></div>
        <div class="panel span-5"><div class="panel-head"><div><h3 class="panel-title">Wickets by team</h3><p class="panel-sub">Total wickets taken</p></div></div><div class="chart" id="ch-teamw"></div></div>
      </section>`;

    return {
      title: 'Overview', html, mount(root) {
        const bat = agg.players.filter((p) => p.bi >= q.minInns && p.avg != null && p.sr != null);
        C.scatter($('#ch-bat', root), bat.map((p) => ({
          x: p.avg, y: p.sr, label: p.name, short: p.name.split(' ').slice(-1)[0], score: p.r, href: playerHref(p.key),
          tip: tipRows(p.name, teamName(p.team), [['Runs', fmt.int(p.r)], ['Average', fmt.d2(p.avg)], ['Strike rate', fmt.d2(p.sr)], ['Innings', p.bi]]),
        })), { xLabel: 'Batting average', yLabel: 'Strike rate', quads: ['Fast scorers', 'Fast and consistent', '', 'Consistent'], labelTop: 6, color: 'var(--s1)' });
        const bowl = agg.players.filter((p) => p.bb >= q.minOvers * 6 && p.econ != null);
        C.scatter($('#ch-bowl', root), bowl.map((p) => ({
          x: p.econ, y: p.w, label: p.name, short: p.name.split(' ').slice(-1)[0], score: p.w, href: playerHref(p.key),
          tip: tipRows(p.name, teamName(p.team), [['Wickets', p.w], ['Economy', fmt.d2(p.econ)], ['Average', fmt.d2(p.bavg)], ['Overs', p.ov]]),
        })), { xLabel: 'Economy (runs per over)', yLabel: 'Wickets', quads: ['Economical wicket-takers', 'Expensive wicket-takers', 'Economical', ''], labelTop: 6, color: 'var(--s2)' });
        if (f.t) {
          C.hbar($('#ch-runs', root), agg.teams.slice(0, 12).map((t) => ({ label: t.name, value: t.r, display: fmt.int(t.r), href: teamHref(t.slug), tip: tipRows(t.name, '', [['Runs', fmt.int(t.r)], ['Sixes', fmt.int(t.f6)], ['Players', t.playerCount]]) })), { color: 'var(--s1)' });
        } else {
          const ts = agg.tournaments.slice().reverse();
          C.columns($('#ch-runs', root), ts.map((s) => ({ label: s.meta.name, sub: s.meta.season || '', value: s.r, display: fmt.compact(s.r), href: tournamentHref(s.id), tip: tipRows(tournamentLabel(s.meta), FORMAT_LABEL[s.meta.format], [['Runs', fmt.int(s.r)], ['Wickets', fmt.int(s.w)], ['Players', s.players]]) })), { color: 'var(--s1)', height: 260 });
        }
        const tw = agg.teams.slice().sort((a, b) => b.w - a.w).slice(0, 10);
        C.hbar($('#ch-teamw', root), tw.map((t) => ({ label: t.name, value: t.w, display: fmt.int(t.w), href: teamHref(t.slug), tip: tipRows(t.name, '', [['Wickets', t.w], ['Economy', fmt.d2(t.econ)], ['5-wicket hauls', t.w5]]) })), { color: 'var(--s2)' });
      },
    };
  }

  function viewTournaments() {
    const db = state.db;
    const f = filters();
    const head = pageHead('Tournaments', describeFilters(Object.assign({}, f, { t: '', team: '' })));
    if (!db.tournaments.length) return { title: 'Tournaments', html: head + emptyDbView() };
    const agg = E.aggregate(db, { format: f.format, season: f.season });
    const sum = new Map(agg.tournaments.map((s) => [s.id, s]));
    const list = db.tournaments.filter((t) => (f.format === 'all' || t.format === f.format) && (!f.season || String(t.season) === f.season))
      .slice().sort((a, b) => String(b.startDate || b.season || '').localeCompare(String(a.startDate || a.season || '')));
    const bySeason = new Map();
    for (const t of list) { const k = t.season || 'Season not set'; if (!bySeason.has(k)) bySeason.set(k, []); bySeason.get(k).push(t); }
    const seasons = Array.from(bySeason.keys()).sort().reverse();
    let html = head + filterBar({ tournament: false, team: false });
    if (!list.length) return { title: 'Tournaments', html: html + noResults() };
    for (const s of seasons) {
      const ts = bySeason.get(s);
      html += `<h2 class="season-head">${esc(s)}<small>${ts.length} tournament${ts.length === 1 ? '' : 's'}</small></h2><div class="cards">`;
      for (const t of ts) {
        const S = sum.get(t.id);
        html += `<a class="card" href="${tournamentHref(t.id)}">
          <div class="card-top">${tournamentAvatar(t, 'av-md')}<div style="min-width:0"><h3 class="card-title">${esc(t.name)}</h3><div class="card-meta">${formatChip(t)}</div></div></div>
          ${t.winner ? `<div class="winner"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>Champions: ${esc(t.winner)}</div>` : ''}
          ${S ? `<div class="card-stats"><div><b>${S.players}</b><span>Players</span></div><div><b>${fmt.int(S.r)}</b><span>Runs</span></div><div><b>${fmt.int(S.w)}</b><span>Wickets</span></div></div>
          <div class="card-leaders">${S.topBat ? `<div><span>Top run-scorer</span><b>${esc(S.topBat.name)}, ${fmt.int(S.topBat.r)}</b></div>` : ''}${S.topBowl ? `<div><span>Top wicket-taker</span><b>${esc(S.topBowl.name)}, ${S.topBowl.w}</b></div>` : ''}</div>`
          : '<div class="muted">No stats imported yet</div>'}
        </a>`;
      }
      html += '</div>';
    }
    return { title: 'Tournaments', html };
  }

  function viewTournament(params) {
    const db = state.db;
    const t = db.tournaments.find((x) => x.id === params[0]);
    if (!t) return viewNotFound('That tournament could not be found.');
    const agg = E.aggregate(db, { t: t.id });
    const T = agg.totals;
    const q = E.defaultQual(t.format);
    const crumbs = `<a href="${link('tournaments')}">Tournaments</a><span aria-hidden="true">/</span><span>${esc(t.season || '')}</span>`;
    let html = `<nav class="crumbs" aria-label="Breadcrumb">${crumbs}</nav>
      <section class="hero">${tournamentAvatar(t, 'av-lg')}
        <div class="hero-body"><h1 class="hero-title">${esc(t.name)}</h1>
          <div class="hero-meta">${t.season ? `<span class="chip">${esc(t.season)}</span>` : ''}${formatChip(t)}${t.host ? `<span class="chip">${esc(t.host)}</span>` : ''}</div>
          ${t.winner || t.runnerUp ? `<div class="hero-meta">${t.winner ? `<span class="winner"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>Champions: <b>${esc(t.winner)}</b></span>` : ''}${t.runnerUp ? `<span class="winner muted">Runners-up: ${esc(t.runnerUp)}</span>` : ''}</div>` : ''}
          ${t.notes ? `<p class="page-sub">${esc(t.notes)}</p>` : ''}
        </div>
        <div class="hero-side"><a class="btn" href="${buildHash('records', { format: t.format, t: t.id })}">Records</a><a class="btn" href="${buildHash('', { format: t.format, t: t.id })}">Analytics</a></div>
      </section>`;
    if (!agg.players.length) return { title: t.name, html: html + '<div class="empty"><h2>No stats imported yet</h2><p>Import this tournament\'s CSV from the admin console.</p></div>' };
    const hs = E.leaderboard(agg, 'highest-score', { limit: 1 })[0];
    const bf = E.leaderboard(agg, 'best-figures', { limit: 1 })[0];
    const f50 = E.leaderboard(agg, 'fastest-50', { limit: 1 })[0];
    const six = E.leaderboard(agg, 'most-6s', { limit: 1 })[0];
    const ec = E.leaderboard(agg, 'best-econ', { limit: 1, format: t.format })[0];
    const imp = E.leaderboard(agg, 'impact', { limit: 1 })[0];
    html += kpiStrip([
      ['Teams', fmt.int(T.teams), ''],
      ['Players', fmt.int(T.players), ''],
      ['Runs', fmt.int(T.r), T.sr ? 'Strike rate ' + fmt.d1(T.sr) : ''],
      ['Wickets', fmt.int(T.w), T.econ ? 'Economy ' + fmt.d2(T.econ) : ''],
      ['Sixes', fmt.int(T.f6), fmt.int(T.f4) + ' fours'],
      ['Fifty-plus scores', fmt.int(T.c50 + T.c100), fmt.int(T.c100) + ' hundreds'],
    ]) +
      `<div class="grid g-2">
        ${honoursBoard('Most runs', tournamentLabel(t), E.leaderboard(agg, 'most-runs', { limit: 5 }), (p) => fmt.int(p.r), (p) => `${p.bi} inns, SR ${fmt.d1(p.sr)}`, 'bat')}
        ${honoursBoard('Most wickets', tournamentLabel(t), E.leaderboard(agg, 'most-wickets', { limit: 5 }), (p) => fmt.int(p.w), (p) => `econ ${fmt.d2(p.econ)}`, 'bowl')}
      </div>
      <section class="section"><div class="section-head"><h2 class="section-title">Standout performances</h2></div><div class="records">
        ${recordCard('Highest score', hs, hs && fmt.hs(hs.hs, hs.hsno), hs && teamName(hs.team))}
        ${recordCard('Best bowling figures', bf, bf && fmt.best(bf.bbw, bf.bbr), bf && teamName(bf.team))}
        ${recordCard('Fastest fifty', f50, f50 && f50.f50b + ' balls', f50 && teamName(f50.team))}
        ${recordCard('Most sixes', six, six && fmt.int(six.f6), six && teamName(six.team))}
        ${recordCard('Best economy', ec, ec && fmt.d2(ec.econ), ec && `Minimum ${q.minOvers} overs`)}
        ${recordCard('Impact points', imp, imp && fmt.int(imp.impact), imp && 'Runs + 20 per wicket + 10 per dismissal')}
      </div></section>
      <section class="section grid g-2">
        <div class="panel"><div class="panel-head"><div><h3 class="panel-title">Runs by team</h3></div></div><div class="chart" id="ch-tr"></div></div>
        <div class="panel"><div class="panel-head"><div><h3 class="panel-title">Wickets by team</h3></div></div><div class="chart" id="ch-tw"></div></div>
      </section>
      <section class="section panel panel-flush">
        <div class="tabs" role="tablist">${[['bat', 'Batting'], ['bowl', 'Bowling'], ['field', 'Fielding'], ['all', 'All-round']].map(([k, l], i) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${i === 0}">${l}</button>`).join('')}</div>
        <div id="t-table"></div>
      </section>`;
    return {
      title: t.name, html, mount(root) {
        C.hbar($('#ch-tr', root), agg.teams.map((x) => ({ label: x.name, value: x.r, display: fmt.int(x.r), href: teamHref(x.slug), tip: tipRows(x.name, '', [['Runs', fmt.int(x.r)], ['Sixes', x.f6], ['Strike rate', fmt.d1(x.sr)]]) })), { color: 'var(--s1)' });
        C.hbar($('#ch-tw', root), agg.teams.slice().sort((a, b) => b.w - a.w).map((x) => ({ label: x.name, value: x.w, display: fmt.int(x.w), href: teamHref(x.slug), tip: tipRows(x.name, '', [['Wickets', x.w], ['Economy', fmt.d2(x.econ)]]) })), { color: 'var(--s2)' });
        const show = (tab) => {
          $$('[data-tab]', root).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
          const sortKey = { bat: 'r', bowl: 'w', field: 'dis', all: 'impact' }[tab];
          const rows = agg.players.filter((p) => (tab === 'bat' ? p.hasBat : tab === 'bowl' ? p.hasBowl : true));
          mountTable($('#t-table', root), { id: 'tt', columns: [colPlayer()].concat(COLS[tab]()), rows, sortKey, rank: false, noun: 'players', exportName: E.slugify(tournamentLabel(t)) + '-' + tab, rowHref: (r) => playerHref(r.key), searchText: (r) => r.name + ' ' + teamName(r.team) });
        };
        $$('[data-tab]', root).forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
        show('bat');
      },
    };
  }

  function viewPlayers() {
    const db = state.db;
    if (!db.records.length) return { title: 'Players', html: pageHead('Players', '') + emptyDbView() };
    const f = filters();
    const agg = E.aggregate(db, f);
    const roles = Array.from(new Set(agg.players.map((p) => p.profile && p.profile.role).filter(Boolean))).sort();
    const html = pageHead('Players', `${agg.players.length} players, ${describeFilters(f)}`) + filterBar() +
      (agg.players.length ? '<section class="panel panel-flush" id="p-table"></section>' : noResults());
    return {
      title: 'Players', html, mount(root) {
        mountTable($('#p-table', root), {
          id: 'pl', columns: [colPlayer()].concat(COLS.overview()), rows: agg.players, sortKey: 'r', noun: 'players', pageSize: 30,
          exportName: 'players-' + f.format, rowHref: (r) => playerHref(r.key), searchText: (r) => r.name + ' ' + teamName(r.team),
          searchPlaceholder: 'Search by player or team',
          toolsHtml: roles.length ? `<label class="sr-only" for="pl-role">Role</label><select class="select" id="pl-role"><option value="">All roles</option>${roles.map((r) => `<option>${esc(r)}</option>`).join('')}</select>` : '',
          onTools: (c, setExtra) => { const s = $('#pl-role', c); if (s) s.addEventListener('change', () => setExtra(s.value ? (p) => p.profile && p.profile.role === s.value : null)); },
        });
      },
    };
  }

  function viewPlayer(params) {
    const db = state.db;
    const key = pKey(params[0] || '');
    const everything = E.aggregate(db, { player: key });
    if (!everything.players.length) return viewNotFound('That player could not be found.');
    const base = everything.players[0];
    const formats = ['limited', 'test'].filter((x) => base.formats.includes(x));
    const want = state.route.q.format;
    const fsel = formats.includes(want) ? want : formats[0];
    const agg = E.aggregate(db, { player: key, format: fsel });
    const P = agg.players[0];
    const lines = agg.lines.slice().sort((a, b) => String(a.tournament.startDate || a.tournament.season || '').localeCompare(String(b.tournament.startDate || b.tournament.season || '')));
    const prof = db.players[key] || {};
    // Rankings in the field for this format
    const field = E.aggregate(db, { format: fsel });
    const ranks = [];
    for (const id of ['most-runs', 'most-wickets', 'best-bat-avg', 'best-sr', 'best-econ', 'most-6s', 'impact', 'most-catches']) {
      const lb = E.leaderboard(field, id, { format: fsel });
      const i = lb.findIndex((p) => p.key === key);
      if (i >= 0 && i < 10) ranks.push(`<a class="rank-chip" href="${buildHash('records', { format: fsel, stat: id })}"><b>${i + 1}</b>${esc(E.BOARD_BY_ID[id].label)}</a>`);
    }
    const teamsPlayed = base.teams.map((s) => `<a class="chip" href="${teamHref(s)}">${esc(teamName(s))}</a>`).join('');
    let html = `<nav class="crumbs" aria-label="Breadcrumb"><a href="${link('players')}">Players</a></nav>
      <section class="hero">${playerAvatar(base, 'av-lg')}
        <div class="hero-body"><h1 class="hero-title">${esc(base.name)}</h1>
          <div class="hero-meta">${prof.role ? `<span class="chip">${esc(prof.role)}</span>` : ''}${prof.batStyle ? `<span class="chip">${esc(prof.batStyle)}</span>` : ''}${prof.bowlStyle ? `<span class="chip">${esc(prof.bowlStyle)}</span>` : ''}${teamsPlayed}</div>
          ${prof.bio ? `<p class="page-sub">${esc(prof.bio)}</p>` : ''}
          ${ranks.length ? `<div class="rank-chips" aria-label="Top 10 rankings in ${FORMAT_LABEL[fsel]}">${ranks.join('')}</div>` : ''}
        </div>
        <div class="hero-side"><a class="btn" href="${link('compare', { a: pSlug(key), format: fsel })}">Compare</a></div>
      </section>`;
    if (formats.length > 1) {
      html += `<div class="filters"><div class="seg" role="group" aria-label="Format">${formats.map((x) => `<button type="button" data-pf="${x}" aria-pressed="${x === fsel}">${ballIcon(x)}${FORMAT_LABEL[x]}</button>`).join('')}</div></div>`;
    }
    const kp = [
      ['Matches', fmt.int(P.m), P.tCount + ' tournament' + (P.tCount === 1 ? '' : 's')],
      ['Runs', fmt.int(P.r), P.hs != null ? 'Highest ' + fmt.hs(P.hs, P.hsno) : ''],
      ['Batting average', fmt.d2(P.avg), P.sr != null ? 'Strike rate ' + fmt.d2(P.sr) : ''],
    ];
    if (P.hasBowl) kp.push(['Wickets', fmt.int(P.w), P.bbw != null ? 'Best ' + fmt.best(P.bbw, P.bbr) : ''], ['Economy', fmt.d2(P.econ), P.bavg != null ? 'Average ' + fmt.d2(P.bavg) : '']);
    else kp.push(['Fifty-plus scores', fmt.int(P.c50 + P.c100), fmt.int(P.c100) + ' hundreds'], ['Sixes', fmt.int(P.f6), fmt.int(P.f4) + ' fours']);
    kp.push(['Catches', fmt.int(P.ct), P.pom ? P.pom + ' POM award' + (P.pom === 1 ? '' : 's') : (P.st ? P.st + ' stumpings' : '')]);
    html += kpiStrip(kp);
    html += `<section class="grid ${P.hasBat && P.hasBowl ? 'g-2' : ''}">
      ${P.hasBat ? '<div class="panel"><div class="panel-head"><div><h3 class="panel-title">Runs by tournament</h3><p class="panel-sub">Oldest first</p></div></div><div class="chart" id="ch-pr"></div></div>' : ''}
      ${P.hasBowl ? '<div class="panel"><div class="panel-head"><div><h3 class="panel-title">Wickets by tournament</h3><p class="panel-sub">Oldest first</p></div></div><div class="chart" id="ch-pw"></div></div>' : ''}
    </section>`;
    const careerRow = Object.assign({}, P, { tournament: { name: 'Career', season: '' }, t: '', career: true });
    const linesDesc = lines.slice().reverse();
    if (P.hasBat) html += '<section class="section"><div class="section-head"><h2 class="section-title">Batting and fielding</h2></div><div class="panel panel-flush" id="pt-bat"></div></section>';
    if (P.hasBowl) html += '<section class="section"><div class="section-head"><h2 class="section-title">Bowling</h2></div><div class="panel panel-flush" id="pt-bowl"></div></section>';
    return {
      title: base.name, html, mount(root) {
        $$('[data-pf]', root).forEach((b) => b.addEventListener('click', () => setQuery({ format: b.dataset.pf })));
        const label = (l) => tournamentLabel(l.tournament);
        if (P.hasBat) C.columns($('#ch-pr', root), lines.map((l) => ({ label: l.tournament.name, sub: l.tournament.season || '', value: l.r, display: fmt.int(l.r), href: tournamentHref(l.t), tip: tipRows(label(l), teamName(l.team), [['Runs', fmt.int(l.r)], ['Average', fmt.d2(l.avg)], ['Strike rate', fmt.d2(l.sr)], ['Highest', fmt.hs(l.hs, l.hsno)]]) })), { color: 'var(--s1)', height: 220 });
        if (P.hasBowl) C.columns($('#ch-pw', root), lines.map((l) => ({ label: l.tournament.name, sub: l.tournament.season || '', value: l.w, display: fmt.int(l.w), href: tournamentHref(l.t), tip: tipRows(label(l), teamName(l.team), [['Wickets', l.w], ['Economy', fmt.d2(l.econ)], ['Best', fmt.best(l.bbw, l.bbr)]]) })), { color: 'var(--s2)', height: 220 });
        const tCol = { key: 'tour', label: 'Tournament', l: true, sortable: false, html: (r) => (r.career ? '<b>Career</b>' : `<a href="${tournamentHref(r.t)}">${esc(tournamentLabel(r.tournament))}</a>`), csv: (r) => (r.career ? 'Career' : tournamentLabel(r.tournament)) };
        const tmCol = { key: 'team', label: 'Team', l: true, sortable: false, html: (r) => (r.career ? '' : esc(teamName(r.team))), csv: (r) => (r.career ? '' : teamName(r.team)) };
        const nonSort = (cols) => cols.map((c) => Object.assign({}, c, { sortable: false }));
        if (P.hasBat) mountTable($('#pt-bat', root), { id: 'pb', search: false, fixedOrder: true, columns: [tCol, tmCol].concat(nonSort(COLS.bat()), nonSort([n('ct', 'Ct', I), n('st', 'St', I)])), rows: [careerRow].concat(linesDesc), noun: 'rows', exportName: E.slugify(base.name) + '-batting', rowClass: (r) => (r.career ? 'top-1' : '') });
        if (P.hasBowl) mountTable($('#pt-bowl', root), { id: 'pw', search: false, fixedOrder: true, columns: [tCol, tmCol].concat(nonSort(COLS.bowl())), rows: [careerRow].concat(linesDesc.filter((l) => l.hasBowl)), noun: 'rows', exportName: E.slugify(base.name) + '-bowling', rowClass: (r) => (r.career ? 'top-1' : '') });
      },
    };
  }

  function viewTeams() {
    const db = state.db;
    if (!db.records.length) return { title: 'Teams', html: pageHead('Teams', '') + emptyDbView() };
    const f = filters();
    const agg = E.aggregate(db, { format: f.format, t: f.t, season: f.season });
    let html = pageHead('Teams', `${agg.teams.length} teams, ${describeFilters(Object.assign({}, f, { team: '' }))}`) + filterBar({ team: false });
    if (!agg.teams.length) return { title: 'Teams', html: html + noResults() };
    const sorted = agg.teams.slice().sort((a, b) => a.name.localeCompare(b.name));
    html += '<div class="cards">' + sorted.map((T) => {
      const pl = agg.players.filter((p) => p.team === T.slug);
      const tb = pl.slice().sort((a, b) => b.r - a.r)[0];
      const tw = pl.slice().sort((a, b) => b.w - a.w)[0];
      return `<a class="card" href="${teamHref(T.slug)}"><div class="card-top">${teamAvatar(T.slug, 'av-md')}<div style="min-width:0"><h3 class="card-title">${esc(T.name)}</h3><div class="card-meta"><span class="chip">${T.tCount} tournament${T.tCount === 1 ? '' : 's'}</span><span class="chip">${T.playerCount} players</span></div></div></div>
        <div class="card-stats"><div><b>${fmt.int(T.r)}</b><span>Runs</span></div><div><b>${fmt.int(T.w)}</b><span>Wickets</span></div><div><b>${fmt.int(T.f6)}</b><span>Sixes</span></div></div>
        <div class="card-leaders">${tb ? `<div><span>Top run-scorer</span><b>${esc(tb.name)}, ${fmt.int(tb.r)}</b></div>` : ''}${tw && tw.w ? `<div><span>Top wicket-taker</span><b>${esc(tw.name)}, ${tw.w}</b></div>` : ''}</div></a>`;
    }).join('') + '</div>';
    return { title: 'Teams', html };
  }

  function viewTeam(params) {
    const db = state.db;
    const slug = params[0] || '';
    const f = filters();
    const all = E.aggregate(db, { team: slug });
    if (!all.players.length) return viewNotFound('That team could not be found.');
    const agg = E.aggregate(db, { format: f.format, t: f.t, season: f.season, team: slug });
    const T = agg.teams.find((x) => x.slug === slug) || E.derive(Object.assign({}, agg.totals, { m: 0 }));
    const prof = db.teams[slug] || {};
    const tourns = all.tournaments.map((s) => `<a class="chip" href="${tournamentHref(s.id)}">${ballIcon(s.meta.format)}${esc(tournamentLabel(s.meta))}</a>`).join('');
    let html = `<nav class="crumbs" aria-label="Breadcrumb"><a href="${link('teams')}">Teams</a></nav>
      <section class="hero">${teamAvatar(slug, 'av-lg')}<div class="hero-body"><h1 class="hero-title">${esc(teamName(slug))}</h1>${prof.notes ? `<p class="page-sub">${esc(prof.notes)}</p>` : ''}<div class="hero-meta">${tourns}</div></div></section>` +
      filterBar({ team: false });
    if (!agg.players.length) return { title: teamName(slug), html: html + noResults() };
    html += kpiStrip([
      ['Matches', fmt.int(T.m), 'Across ' + T.tCount + ' tournament' + (T.tCount === 1 ? '' : 's')],
      ['Players used', fmt.int(agg.players.length), ''],
      ['Runs', fmt.int(T.r), 'Strike rate ' + fmt.d1(T.sr)],
      ['Wickets', fmt.int(T.w), 'Economy ' + fmt.d2(T.econ)],
      ['Sixes', fmt.int(T.f6), fmt.int(T.f4) + ' fours'],
      ['Catches', fmt.int(T.ct), fmt.int(T.st) + ' stumpings'],
    ]) + `<section class="grid g-2">
        <div class="panel"><div class="panel-head"><div><h3 class="panel-title">Top run-scorers</h3></div></div><div class="chart" id="ch-mr"></div></div>
        <div class="panel"><div class="panel-head"><div><h3 class="panel-title">Top wicket-takers</h3></div></div><div class="chart" id="ch-mw"></div></div>
      </section>
      <section class="section"><div class="section-head"><h2 class="section-title">Squad</h2></div><div class="panel panel-flush" id="tm-table"></div></section>`;
    return {
      title: teamName(slug), html, mount(root) {
        const top = (k) => agg.players.slice().sort((a, b) => b[k] - a[k]).filter((p) => p[k] > 0).slice(0, 8);
        C.hbar($('#ch-mr', root), top('r').map((p) => ({ label: p.name, value: p.r, display: fmt.int(p.r), href: playerHref(p.key), tip: tipRows(p.name, '', [['Runs', fmt.int(p.r)], ['Average', fmt.d2(p.avg)], ['Strike rate', fmt.d2(p.sr)]]) })), { color: 'var(--s1)' });
        C.hbar($('#ch-mw', root), top('w').map((p) => ({ label: p.name, value: p.w, display: fmt.int(p.w), href: playerHref(p.key), tip: tipRows(p.name, '', [['Wickets', p.w], ['Economy', fmt.d2(p.econ)], ['Best', fmt.best(p.bbw, p.bbr)]]) })), { color: 'var(--s2)' });
        mountTable($('#tm-table', root), { id: 'tm', columns: [colPlayer({ noTeam: true })].concat(COLS.overview()), rows: agg.players, sortKey: 'r', noun: 'players', exportName: slug + '-squad', rowHref: (r) => playerHref(r.key) });
      },
    };
  }

  function viewRecords() {
    const db = state.db;
    if (!db.records.length) return { title: 'Records', html: pageHead('Records', '') + emptyDbView() };
    const f = filters();
    const agg = E.aggregate(db, f);
    const stat = E.BOARD_BY_ID[state.route.q.stat] ? state.route.q.stat : 'most-runs';
    const B = E.BOARD_BY_ID[stat];
    const dq = E.defaultQual(f.format);
    const qual = {};
    for (const k of Object.keys(dq)) qual[k] = state.route.q[k] != null && state.route.q[k] !== '' ? Math.max(0, Number(state.route.q[k]) || 0) : dq[k];
    const rows = E.leaderboard(agg, stat, { format: f.format, qual });
    const groups = {};
    for (const b of E.BOARDS) (groups[b.group] = groups[b.group] || []).push(b);
    const menu = Object.keys(groups).map((g) => `<h4>${esc(g)}</h4>` + groups[g].map((b) => `<a href="${link('records', { stat: b.id })}" ${b.id === stat ? 'aria-current="true"' : ''}>${esc(b.label)}</a>`).join('')).join('');
    const qLabel = { minInns: 'Minimum innings', minBalls: 'Minimum balls faced', minWkts: 'Minimum wickets', minOvers: 'Minimum overs' };
    const qualHtml = B.qual ? `<div class="qual"><label for="qual-in">${qLabel[B.qual]}</label><input class="input" id="qual-in" type="number" min="0" step="1" value="${qual[B.qual]}" data-qual="${B.qual}"><span class="note">Default for ${esc(FORMAT_LABEL[f.format])}: ${dq[B.qual]}</span></div>` : '';
    const html = pageHead('Records', describeFilters(f)) + filterBar() + `<div class="records-layout">
        <nav class="panel board-menu" aria-label="Record categories">${menu}</nav>
        <div class="stack">
          <section class="panel"><div class="panel-head"><div><h2 class="panel-title" style="font-family:var(--font-display);font-size:28px">${esc(B.label)}</h2><p class="panel-sub">${esc(B.note || (B.source === 'lines' ? 'Best single-tournament entry per player' : 'Across ' + describeFilters(f)))}${B.dir === 'asc' ? '. Lower is better.' : ''}</p></div>${qualHtml}</div>
            <div class="chart" id="ch-rec"></div></section>
          <section class="panel panel-flush" id="rec-table"></section>
        </div></div>`;
    return {
      title: B.label, html, mount(root) {
        const qi = $('[data-qual]', root);
        if (qi) qi.addEventListener('change', () => setQuery({ [qi.dataset.qual]: qi.value }));
        const color = B.group === 'Bowling' ? 'var(--s2)' : B.group === 'Fielding' || B.group === 'All-round' ? 'var(--s3)' : 'var(--s1)';
        const top = rows.slice(0, 10);
        C.hbar($('#ch-rec', root), top.map((r) => ({
          label: r.name, value: B.id === 'best-figures' ? r.bbw : B.id === 'highest-score' ? r.hs : B.value(r), display: B.display(r), href: playerHref(r.key),
          tip: tipRows(r.name, B.source === 'lines' ? lineCtx(r) : teamName(r.team), [[B.label, B.display(r)], ['Matches', r.m]]),
        })), { color, emptyText: 'No qualifying players. Lower the minimum to see more.' });
        let cols;
        const valueCol = { key: '_v', label: B.label.replace(/^(Most|Best) /, '').replace(/^\w/, (c) => c.toUpperCase()), sort: (r) => B.value(r), html: (r) => esc(B.display(r)), csv: (r) => B.display(r), strong: true };
        if (B.cols === 'hs') cols = [colPlayer(), colTournament, valueCol, n('r', 'Runs', I), n('sr', 'SR', D2)];
        else if (B.cols === 'best') cols = [colPlayer(), colTournament, valueCol, n('w', 'Wkts', I), n('econ', 'Econ', D2)];
        else if (B.cols === 'fast') cols = [colPlayer(), colTournament, valueCol, n('r', 'Runs', I), n('sr', 'SR', D2)];
        else cols = [colPlayer(), valueCol].concat(COLS[B.cols]().filter((c) => c.key !== B.field && !(B.field === 'w' && c.key === 'bbw' && false)));
        mountTable($('#rec-table', root), { id: 'rec', columns: cols, rows, rank: true, fixedOrder: true, noun: 'entries', exportName: stat + '-' + f.format, rowHref: (r) => playerHref(r.key), searchText: (r) => r.name + ' ' + teamName(r.team) });
      },
    };
  }

  function viewCompare() {
    const db = state.db;
    if (!db.records.length) return { title: 'Compare', html: pageHead('Compare players', '') + emptyDbView() };
    const f = filters();
    const agg = E.aggregate(db, f);
    const byKey = new Map(agg.players.map((p) => [p.key, p]));
    const top = E.leaderboard(agg, 'most-runs', { limit: 2 });
    const aKey = state.route.q.a ? pKey(state.route.q.a) : top[0] && top[0].key;
    const bKey = state.route.q.b ? pKey(state.route.q.b) : (top.find((p) => p.key !== aKey) || {}).key;
    const A = byKey.get(aKey), B = byKey.get(bKey);
    const names = agg.players.slice().sort((x, y) => x.name.localeCompare(y.name));
    const picker = (side, P, key) => `<div class="panel picker">${P ? playerAvatar(P, 'av-md') : '<span class="avatar av-md">?</span>'}
      <div style="flex:1;min-width:0"><div class="picker-name">${P ? esc(P.name) : key ? 'No stats in this filter' : 'Pick a player'}</div><div class="muted" style="margin:2px 0 8px">${P ? esc(teamName(P.team)) : ''}</div>
      <label class="sr-only" for="pick-${side}">Player ${side.toUpperCase()}</label><input class="input" id="pick-${side}" list="players-list" placeholder="Type a player name" value="" data-pick="${side}"></div></div>`;
    let html = pageHead('Compare players', describeFilters(f)) + filterBar({ team: false }) +
      `<datalist id="players-list">${names.map((p) => `<option value="${esc(p.name)}">${esc(teamName(p.team))}</option>`).join('')}</datalist>
      <div class="compare-pickers">${picker('a', A, aKey)}<div class="vs" aria-hidden="true">v</div>${picker('b', B, bKey)}</div>`;
    if (A && B) {
      const rows = [
        ['Batting'],
        ['Matches', (p) => p.m, I], ['Runs', (p) => p.r, I], ['Average', (p) => p.avg, D2], ['Strike rate', (p) => p.sr, D2],
        ['Highest score', (p) => p.hs, (v, p) => fmt.hs(p.hs, p.hsno)], ['Fifty-plus scores', (p) => p.c50 + p.c100, I], ['Sixes', (p) => p.f6, I], ['Boundary runs', (p) => p.bndPct, (v) => fmt.pct(v), '% of runs'],
        ['Bowling'],
        ['Wickets', (p) => p.w, I], ['Economy', (p) => p.econ, D2, 'lower is better', true], ['Average', (p) => p.bavg, D2, 'lower is better', true], ['Strike rate', (p) => p.bsr, (v) => fmt.d1(v), 'balls per wicket', true], ['Dot balls', (p) => p.dotPct, (v) => fmt.pct(v), '% of balls'],
        ['Fielding and impact'],
        ['Catches', (p) => p.ct, I], ['Impact points', (p) => p.impact, I, 'runs + 20/wkt + 10/dismissal'],
      ];
      const anyBowl = A.hasBowl || B.hasBowl;
      const anyBat = A.hasBat || B.hasBat;
      const kept = [];
      let section = null;
      for (const r of rows) {
        if (r.length === 1) { section = r[0]; if ((section === 'Bowling' && !anyBowl) || (section === 'Batting' && !anyBat)) continue; kept.push(r); continue; }
        if ((section === 'Bowling' && !anyBowl) || (section === 'Batting' && !anyBat)) continue;
        if (r[1](A) == null && r[1](B) == null) continue;
        kept.push(r);
      }
      rows.length = 0; rows.push(...kept);
      html += `<section class="panel"><div class="panel-head"><div><h3 class="panel-title">Head to head</h3><p class="panel-sub">${esc(describeFilters(f))}. The better figure in each row is highlighted.</p></div>
        <div class="legend"><span><i style="background:var(--s1)"></i>${esc(A.name)}</span><span><i style="background:var(--s2)"></i>${esc(B.name)}</span></div></div><div class="fly">` +
        rows.map((r) => {
          if (r.length === 1) return `<div class="fly-row" style="border-bottom:0;padding-top:14px"><span></span><span></span><div class="fly-label" style="font-family:var(--font-display);font-size:19px;color:var(--ink)">${r[0]}</div><span></span><span></span></div>`;
          const [label, get, f2, hint, lower] = r;
          const va = get(A), vb = get(B);
          const has = va != null && vb != null;
          let wa = 0, wb = 0, winA = false, winB = false;
          if (has) {
            if (lower) { const mn = Math.min(va, vb) || 1e-9; wa = va > 0 ? (mn / va) * 100 : 0; wb = vb > 0 ? (mn / vb) * 100 : 0; winA = va < vb; winB = vb < va; }
            else { const mx = Math.max(va, vb) || 1; wa = (va / mx) * 100; wb = (vb / mx) * 100; winA = va > vb; winB = vb > va; }
          }
          const show = (v, p) => (v == null ? '–' : f2(v, p));
          return `<div class="fly-row"><div class="fly-val a ${winA ? 'win' : ''}">${esc(show(va, A))}</div><div class="fly-bar a"><i style="width:${wa}%"></i></div>
            <div class="fly-label">${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</div><div class="fly-bar b"><i style="width:${wb}%"></i></div><div class="fly-val b ${winB ? 'win' : ''}">${esc(show(vb, B))}</div></div>`;
        }).join('') + '</div></section>';
    } else {
      html += '<div class="empty"><h2>Pick two players</h2><p>Type a name in each box. Only players with stats in the current filters are listed.</p></div>';
    }
    return {
      title: 'Compare', html, mount(root) {
        $$('[data-pick]', root).forEach((inp) => inp.addEventListener('change', () => {
          const v = inp.value.trim().toLowerCase();
          const p = names.find((x) => x.name.toLowerCase() === v);
          if (!p) return;
          const patch = {};
          patch.a = inp.dataset.pick === 'a' ? pSlug(p.key) : pSlug(aKey || '');
          patch.b = inp.dataset.pick === 'b' ? pSlug(p.key) : pSlug(bKey || '');
          setQuery(patch);
        }));
      },
    };
  }

  function viewNotFound(msg) {
    return { title: 'Not found', html: `<div class="empty"><h2>Page not found</h2><p>${esc(msg || 'That page does not exist.')}</p><a class="btn" href="#/">Back to overview</a></div>` };
  }

  const VIEWS = {
    overview: viewOverview, tournaments: viewTournaments, tournament: viewTournament,
    players: viewPlayers, player: viewPlayer, teams: viewTeams, team: viewTeam,
    records: viewRecords, compare: viewCompare,
  };
  const NAV_FOR = { tournament: 'tournaments', player: 'players', team: 'teams' };

  /* ================================================================ */
  /* Render                                                            */
  /* ================================================================ */

  function renderChrome() {
    const db = state.db;
    const site = db.site || {};
    $('#brandName').textContent = site.title || 'Cricket Stats Hub';
    $('#brandSub').textContent = site.subtitle || 'Tournament and player statistics';
    const logo = ((db.media || {}).site || {}).logo;
    if (logo) $('#brandMark').innerHTML = `<img src="${esc(logo)}" alt="">`;
    const d = db.updatedAt ? new Date(db.updatedAt) : null;
    $('#updated').textContent = d && !isNaN(d) ? 'Updated ' + d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  }

  let lastPath = '';
  function render(keepScroll) {
    if (!state.db) return;
    state.route = parseHash();
    const r = state.route;
    const navKey = NAV_FOR[r.name] || r.name;
    $$('#nav a').forEach((a) => {
      if (a.dataset.route === navKey) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
      a.setAttribute('href', link(a.dataset.route === 'overview' ? '' : a.dataset.route));
    });
    const view = VIEWS[r.name] || (() => viewNotFound());
    let out;
    try { out = view(r.params); } catch (e) { console.error(e); out = { title: 'Error', html: `<div class="empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p></div>` }; }
    const y = window.scrollY;
    viewEl.innerHTML = out.html;
    document.title = (out.title ? out.title + ' | ' : '') + ((state.db.site || {}).title || 'Cricket Stats Hub');
    bindFilters(viewEl);
    if (out.mount) out.mount(viewEl);
    const path = r.name + '/' + r.params.join('/');
    if (keepScroll || path === lastPath) window.scrollTo(0, y);
    else window.scrollTo(0, 0);
    lastPath = path;
    $('#shell').classList.remove('nav-open');
  }

  /* ================================================================ */
  /* Global search                                                     */
  /* ================================================================ */

  function setupSearch() {
    const input = $('#q'), box = $('#qResults');
    let items = [], sel = -1;
    function close() { box.hidden = true; input.setAttribute('aria-expanded', 'false'); sel = -1; }
    function draw() {
      const q = input.value.trim().toLowerCase();
      if (q.length < 2 || !state.db) { close(); return; }
      const all = E.aggregate(state.db, {});
      const players = all.players.filter((p) => p.name.toLowerCase().includes(q)).sort((a, b) => b.m - a.m).slice(0, 6);
      const teams = all.teams.filter((t) => t.name.toLowerCase().includes(q)).slice(0, 4);
      const ts = state.db.tournaments.filter((t) => tournamentLabel(t).toLowerCase().includes(q)).slice(0, 4);
      items = [];
      let html = '';
      if (players.length) { html += '<div class="sr-group">Players</div>'; players.forEach((p) => { items.push(playerHref(p.key)); html += `<div class="sr-item" role="option" data-i="${items.length - 1}">${playerAvatar(p, 'av-sm')}<span>${esc(p.name)}</span><small>${esc(teamName(p.team))}</small></div>`; }); }
      if (teams.length) { html += '<div class="sr-group">Teams</div>'; teams.forEach((t) => { items.push(teamHref(t.slug)); html += `<div class="sr-item" role="option" data-i="${items.length - 1}">${teamAvatar(t.slug, 'av-sm')}<span>${esc(t.name)}</span></div>`; }); }
      if (ts.length) { html += '<div class="sr-group">Tournaments</div>'; ts.forEach((t) => { items.push(tournamentHref(t.id)); html += `<div class="sr-item" role="option" data-i="${items.length - 1}">${tournamentAvatar(t, 'av-sm')}<span>${esc(tournamentLabel(t))}</span><small>${esc(FORMAT_LABEL[t.format] || '')}</small></div>`; }); }
      if (!items.length) html = '<div class="sr-group">No matches</div>';
      box.innerHTML = html;
      box.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    }
    function go(i) { if (items[i]) { location.hash = items[i]; input.value = ''; close(); input.blur(); } }
    input.addEventListener('input', draw);
    input.addEventListener('focus', draw);
    input.addEventListener('keydown', (e) => {
      const opts = $$('.sr-item', box);
      if (e.key === 'ArrowDown') { sel = Math.min(opts.length - 1, sel + 1); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); e.preventDefault(); }
      else if (e.key === 'Enter') { go(sel >= 0 ? sel : 0); return; }
      else if (e.key === 'Escape') { close(); return; }
      opts.forEach((o, i) => o.setAttribute('aria-selected', String(i === sel)));
    });
    box.addEventListener('mousedown', (e) => { const it = e.target.closest('.sr-item'); if (it) { e.preventDefault(); go(Number(it.dataset.i)); } });
    document.addEventListener('click', (e) => { if (!e.target.closest('.search')) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === '/' && document.activeElement === document.body) { e.preventDefault(); input.focus(); } });
  }

  /* ================================================================ */
  /* Theme + mobile nav                                                */
  /* ================================================================ */

  function setupChrome() {
    const btn = $('#themeBtn');
    const label = () => { $('#themeLabel').textContent = document.documentElement.dataset.theme === 'light' ? 'Night session' : 'Day session'; };
    label();
    btn.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('cs-theme', next); } catch (e) { /* ignore */ }
      label();
      render(true);
    });
    $('#menuBtn').addEventListener('click', () => $('#shell').classList.toggle('nav-open'));
    $('#scrim').addEventListener('click', () => $('#shell').classList.remove('nav-open'));
  }

  /* ================================================================ */
  /* Boot                                                              */
  /* ================================================================ */

  function boot() {
    setupChrome();
    setupSearch();
    const S = window.StatsStore;
    if (!S) {
      viewEl.innerHTML = `<div class="empty"><h2>Could not load the stats</h2><p>A required script did not load. Refresh the page to try again.</p></div>`;
      setLive('offline');
      return;
    }
    let tracked = null;
    S.onAuth((a) => {
      renderAccount(a);
      const uid = a.user && a.user.uid;
      if (a.mode === 'cloud' && uid && uid !== tracked && window.HCCL && window.HCCL.trackPageView) { tracked = uid; window.HCCL.trackPageView('stats'); }
    });
    S.subscribe(onData, (status) => {
      setLive(status);
      if (status === 'offline' && !state.db) {
        viewEl.innerHTML = `<div class="empty"><h2>Could not load the stats</h2><p>Check your connection and refresh the page.</p></div>`;
      }
    });
  }
  boot();
})();
