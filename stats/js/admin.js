/**
 * Stats & Records - admin console (admins and moderators)
 * Import CSVs, manage tournaments, players, teams, settings and backups.
 * Access comes from the site's Google sign-in and roles; data is saved
 * through window.StatsStore (store.js).
 */
(function () {
  'use strict';

  const E = window.CricketEngine;
  const fmt = E.fmt;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FORMAT_LABEL = { limited: 'Limited Overs', test: 'Test Cricket' };
  const SUBFORMATS = ['T10', 'T20', '50 overs', 'The Hundred', '6-a-side', 'Test', 'First-class', 'Multi-day'];
  const ROLES = ['Batter', 'Bowler', 'All-rounder', 'Wicketkeeper', 'Wicketkeeper-batter'];
  const BAT_STYLES = ['Right-hand bat', 'Left-hand bat'];
  const BOWL_STYLES = ['Right-arm fast', 'Right-arm fast-medium', 'Right-arm medium', 'Right-arm off-spin', 'Right-arm leg-spin', 'Left-arm fast', 'Left-arm fast-medium', 'Left-arm medium', 'Left-arm orthodox', 'Left-arm wrist-spin'];

  const S = { db: null, base: null, saving: false, tab: 'import', files: [], importMeta: null, editT: null, editP: null, pQuery: '', pPage: 0 };
  const panel = $('#panel');
  const Store = window.StatsStore;

  /* ================================================================ */
  /* Data (window.StatsStore: Firestore on the live site)              */
  /* ================================================================ */

  function toast(msg, isErr) {
    const t = document.createElement('div');
    t.className = 'toast' + (isErr ? ' err' : '');
    t.setAttribute('role', isErr ? 'alert' : 'status');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), isErr ? 7000 : 4000);
  }

  function handleErr(e) {
    // Expected outcomes (conflict, no permission, offline, too big) are explained in the toast.
    if (e && ['conflict', 'denied', 'offline', 'too-big', 'missing'].includes(e.code)) console.warn(e.message);
    else console.error(e);
    toast((e && e.message) || 'Something went wrong. Please try again.', true);
    // Someone else saved first: load their version so the next change builds on it.
    if (e && e.code === 'conflict') loadDb().catch((err) => toast(err.message, true));
  }

  /**
   * Clones the db, applies a change and saves the whole result, then re-renders.
   * The store writes only what changed, keeps a backup of the previous version
   * and refuses to overwrite a newer version saved by someone else.
   */
  async function save(mutate, message) {
    if (S.saving) { toast('Still saving the last change. Try again in a moment.', true); return false; }
    const next = JSON.parse(JSON.stringify(S.db));
    const res = mutate(next);
    if (res === false) return false;
    const payload = res && typeof res === 'object' ? res : next;
    S.saving = true;
    document.body.classList.add('is-saving');
    try {
      const out = await Store.save(payload, S.base);
      S.db = out.db;
      S.base = out.base;
      toast((typeof message === 'function' ? message() : message) || 'Saved');
      renderChrome();
      render();
      return true;
    } catch (e) { handleErr(e); return false; }
    finally { S.saving = false; document.body.classList.remove('is-saving'); }
  }

  async function loadDb() {
    const out = await Store.load();
    S.db = out.db;
    S.base = out.base;
    renderChrome();
    render();
  }

  /* ================================================================ */
  /* Access: the site's Google sign-in + roles (firebase-init.js)      */
  /* ================================================================ */

  function gateCard(inner) {
    return `<section class="board gate-card"><div class="board-head"><h1 class="board-title">Admin console</h1><div class="board-sub">Stats &amp; Records</div><div class="board-rule"><span></span></div></div>${inner}</section>`;
  }

  /** Signed-out visitors never get here: the site's sign-in wall covers the page. */
  function showGate(kind, info) {
    $('#shell').hidden = true;
    const gate = $('#gate');
    gate.hidden = false;
    const back = '<a class="btn btn-sm btn-primary" href="/stats/">View dashboard</a>';
    if (kind === 'connecting') {
      gate.innerHTML = gateCard('<p class="muted" role="status">Checking your account</p>');
    } else if (kind === 'viewer') {
      const u = info.user || {};
      gate.innerHTML = gateCard(`<p>You are signed in as <b>${esc(u.displayName || u.email || 'a member')}</b>. Only admins and moderators can import or edit stats.</p><p class="muted">Ask an admin to change your role under Members on the main site.</p><p class="gate-actions">${back}<button class="btn btn-sm btn-ghost" type="button" id="gateOut">Sign out</button></p>`);
      $('#gateOut').addEventListener('click', () => Store.signOut());
    } else if (kind === 'failed') {
      gate.innerHTML = gateCard(`<p>The sign-in service did not load, so editing is switched off. Check your connection and refresh the page.</p><p class="gate-actions">${back}</p>`);
    } else {
      gate.innerHTML = gateCard(`<p>Could not load the stats: ${esc((info && info.message) || 'unknown error')}</p><p class="gate-actions"><button class="btn btn-sm btn-primary" type="button" id="gateRetry">Try again</button>${back.replace(' btn-primary', '')}</p>`);
      $('#gateRetry').addEventListener('click', enter);
    }
  }

  async function enter() {
    $('#gate').hidden = true;
    $('#shell').hidden = false;
    try { await loadDb(); } catch (e) { console.error(e); showGate('error', e); }
  }

  /* ================================================================ */
  /* Chrome                                                            */
  /* ================================================================ */

  function renderChrome() {
    $('#adminSite').textContent = 'Stats & Records';
    const d = new Date(S.db.updatedAt);
    const when = isNaN(d) ? '' : ', saved ' + d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const src = S.base && S.base.source;
    $('#adminVersion').textContent = (src === 'bundle' ? 'Bundled snapshot ' : 'Version ') + (S.db.version || 0) + when + (src === 'cloud' && S.db.updatedBy ? ' by ' + S.db.updatedBy : '');
    renderNotice();
  }

  /** Where the data lives right now, and the one-click publish for the bundled snapshot. */
  function renderNotice() {
    const box = $('#notice');
    if (!box) return;
    const src = S.base && S.base.source;
    if (Store.mode() === 'local') {
      box.innerHTML = `<div class="banner"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg><span><b>Local preview.</b> Firebase is not set up on this copy of the site, so changes are saved in this browser only.</span></div>`;
    } else if (src === 'bundle') {
      box.innerHTML = `<div class="banner banner-gold"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0-4 4m4-4 4 4"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg><span><b>Not published yet.</b> Everyone is seeing the bundled snapshot (version ${esc(S.db.version || 0)}, ${esc(S.db.tournaments.length)} tournaments). Publish it to the cloud so edits save and the dashboard updates live. Any save below also publishes it.</span><span class="spacer" style="flex:1"></span><button class="btn btn-sm btn-primary" type="button" id="publishBtn">Publish to cloud</button></div>`;
      $('#publishBtn').addEventListener('click', (e) => {
        e.currentTarget.disabled = true;
        save(() => {}, 'Published. The dashboard now updates live.').then((ok) => { const b = $('#publishBtn'); if (b && !ok) b.disabled = false; });
      });
    } else box.innerHTML = '';
  }

  function renderAccount(a) {
    const el = $('#adminUser');
    if (!el) return;
    const u = a.user;
    el.textContent = u ? (u.displayName || u.email || 'Signed in') + ' (' + a.role + ')' : '';
    $('#logoutBtn').hidden = a.mode !== 'cloud';
  }

  function setTab() {
    const t = location.hash.replace('#', '') || 'import';
    S.tab = ['import', 'history', 'tournaments', 'players', 'teams', 'images', 'settings'].includes(t) ? t : 'import';
    $$('#adminNav a').forEach((a) => { if (a.dataset.tab === S.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $('#shell').classList.remove('nav-open');
  }

  function render() {
    if (!S.db) return;
    setTab();
    const views = { import: viewImport, history: viewHistory, tournaments: viewTournaments, players: viewPlayers, teams: viewTeams, images: viewImages, settings: viewSettings };
    views[S.tab]();
  }

  function head(title, sub) {
    return `<header class="page-head admin-head"><div><h1 class="page-title">${esc(title)}</h1>${sub ? `<p class="page-sub">${sub}</p>` : ''}</div></header>`;
  }

  const tLabel = (t) => (t ? t.name + (t.season && !String(t.name).includes(t.season) ? ' ' + t.season : '') : 'Unknown tournament');
  const ball = (f) => `<span class="ball ${f === 'test' ? 'ball-red' : 'ball-white'}" aria-hidden="true"></span>`;
  const fChip = (t) => `<span class="chip">${ball(t.format)}${esc(FORMAT_LABEL[t.format] || 'Format not set')}</span>${t.subFormat ? `<span class="chip">${esc(t.subFormat)}</span>` : ''}`;
  const options = (list, sel) => list.map((v) => `<option${v === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const datalist = (id, list) => `<datalist id="${id}">${list.map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;

  /* ================================================================ */
  /* Images: files in the site (see the Logos and photos tab)          */
  /* ================================================================ */

  function mediaSrc(kind, names) {
    const m = (S.db.media || {})[kind] || {};
    for (const n of names) { const s = E.slugify(n); if (s && m[s]) return m[s]; }
    return null;
  }
  function thumb(kind, names, label) {
    const src = mediaSrc(kind, names);
    const ini = String(label || '').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    return `<span class="avatar ${kind !== 'players' ? 'logo' : ''} av-md">${src ? `<img src="${esc(src)}" alt="">` : esc(ini || '?')}</span>`;
  }
  /** Where an item's image comes from, or the file name to add for one. */
  function imageHint(kind, names, slug) {
    const src = mediaSrc(kind, names);
    if (src) {
      let path = src;
      try { path = decodeURI(src); } catch (e) { /* keep encoded */ }
      return `<small class="muted img-hint">Image: <span class="code">${esc(path.replace(/^\//, ''))}</span></small>`;
    }
    return `<small class="muted img-hint">No image yet. Add <span class="code">stats/assets/${kind}/${esc(slug)}.webp</span> (see Logos and photos).</small>`;
  }

  /* ================================================================ */
  /* Import                                                            */
  /* ================================================================ */

  function guessFromFilename(name) {
    const base = name.replace(/\.[^.]+$/, '');
    const words = base.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
    const year = (words.match(/\b(19|20)\d{2}\b/) || [])[0] || '';
    let sub = '';
    if (/\bT\s?10\b/i.test(words)) sub = 'T10';
    else if (/\bT\s?20\b/i.test(words)) sub = 'T20';
    else if (/\b(odi|50 ?overs?)\b/i.test(words)) sub = '50 overs';
    else if (/\bhundred\b/i.test(words)) sub = 'The Hundred';
    else if (/\btest\b/i.test(words)) sub = 'Test';
    const format = /\b(test|first ?class|multi ?day)\b/i.test(words) ? 'test' : sub ? 'limited' : '';
    const clean = words.replace(/\b(batting|bowling|fielding|stats?|players?|export|summary|match by match|leaderboard)\b/gi, '').replace(/\s+/g, ' ').trim();
    const nameOnly = clean.replace(year, '').replace(/\s+/g, ' ').trim();
    return { name: nameOnly || clean || words, season: year, subFormat: sub, format };
  }

  function defaultMeta() {
    return { tId: '__new', name: '', season: String(new Date().getFullYear()), format: '', subFormat: '', host: '', startDate: '', mode: 'append', defaultTeam: '' };
  }

  function viewImport() {
    const db = S.db;
    if (!S.importMeta) S.importMeta = defaultMeta();
    const M = S.importMeta;
    const ts = db.tournaments.slice().sort((a, b) => String(b.startDate || b.season || '').localeCompare(String(a.startDate || a.season || '')));
    const existing = M.tId !== '__new' ? db.tournaments.find((t) => t.id === M.tId) : null;
    const fmtV = existing ? existing.format : M.format;
    const lock = Boolean(existing);
    const hasData = existing && db.imports.some((i) => i.tournamentId === existing.id);
    panel.innerHTML = head('Import data', 'Upload tournament CSV files. Each import is tagged with its format and tournament, so rankings and leaderboards stay accurate.') + `
      <section class="panel step">
        <h2 class="step-title"><span class="step-n">1</span>Tournament and format</h2>
        <p class="step-sub">Pick an existing tournament to add to it, or create a new one.</p>
        <div class="form-grid" style="margin-bottom:16px">
          <label class="field field-wide"><span>Tournament <em>*</em></span>
            <select class="select" id="im-t"><option value="__new"${M.tId === '__new' ? ' selected' : ''}>Create a new tournament</option>${ts.map((t) => `<option value="${esc(t.id)}"${t.id === M.tId ? ' selected' : ''}>${esc(tLabel(t))} (${esc(FORMAT_LABEL[t.format] || '')})</option>`).join('')}</select></label>
        </div>
        <div class="format-pick" role="radiogroup" aria-label="Main format">
          <label class="format-opt ${lock ? 'locked' : ''}"><input type="radio" name="im-format" value="limited" ${fmtV === 'limited' ? 'checked' : ''} ${lock ? 'disabled' : ''}><span class="ball ball-white"></span><span><b>Limited Overs</b><small>T10, T20, 50-over and other white-ball formats</small></span></label>
          <label class="format-opt ${lock ? 'locked' : ''}"><input type="radio" name="im-format" value="test" ${fmtV === 'test' ? 'checked' : ''} ${lock ? 'disabled' : ''}><span class="ball ball-red"></span><span><b>Test Cricket</b><small>Multi-day, two-innings red-ball cricket</small></span></label>
        </div>
        ${existing ? `<div class="kv"><span>Season</span><b>${esc(existing.season || 'Not set')}</b><span>Format</span><b>${esc(FORMAT_LABEL[existing.format])}${existing.subFormat ? ', ' + esc(existing.subFormat) : ''}</b><span>Imports so far</span><b>${db.imports.filter((i) => i.tournamentId === existing.id).length}</b></div>
          <p class="note" style="margin-top:10px">The format is fixed for an existing tournament. Edit it under Tournaments if it is wrong.</p>` : `
        <div class="form-grid">
          <label class="field"><span>Tournament name <em>*</em></span><input class="input" id="im-name" value="${esc(M.name)}" placeholder="e.g. HC T10" autocomplete="off"></label>
          <label class="field"><span>Season or year <em>*</em></span><input class="input" id="im-season" value="${esc(M.season)}" placeholder="e.g. 2025" autocomplete="off"></label>
          <label class="field"><span>Sub-format</span><input class="input" id="im-sub" list="dl-sub" value="${esc(M.subFormat)}" placeholder="e.g. T10"></label>
          <label class="field"><span>Host or venue</span><input class="input" id="im-host" value="${esc(M.host)}" placeholder="Optional"></label>
          <label class="field"><span>Start date</span><input class="input" id="im-date" type="date" value="${esc(M.startDate)}"></label>
        </div>${datalist('dl-sub', SUBFORMATS)}`}
        <div class="form-grid" style="margin-top:16px">
          <label class="field"><span>Default team</span><input class="input" id="im-team" value="${esc(M.defaultTeam)}" placeholder="Only for files without a team column"></label>
          ${existing && hasData ? `<div class="field"><span>If this tournament already has data</span><div class="radio-row"><label><input type="radio" name="im-mode" value="append" ${M.mode === 'append' ? 'checked' : ''}>Add these files</label><label><input type="radio" name="im-mode" value="replace" ${M.mode === 'replace' ? 'checked' : ''}>Replace all existing data</label></div><small>Use add for separate batting and bowling files.</small></div>` : ''}
        </div>
      </section>
      <section class="panel step">
        <h2 class="step-title"><span class="step-n">2</span>CSV files</h2>
        <p class="step-sub">Drop one or more files. Columns are matched automatically; check the mapping and preview before importing.</p>
        <label class="drop" id="drop" for="im-files">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5M12 18v-6m0 0-3 3m3-3 3 3"/></svg>
          <b>Drop CSV files here, or choose files</b><span>Comma, semicolon or tab separated. One row per player, or one row per player per match.</span>
        </label>
        <input id="im-files" type="file" accept=".csv,text/csv,.txt,.tsv" multiple hidden>
        <div id="im-list"></div>
      </section>
      <section class="panel step">
        <h2 class="step-title"><span class="step-n">3</span>Review and import</h2>
        <div class="summary-bar" style="margin-left:40px"><p id="im-summary"></p><button class="btn btn-primary" id="im-go" type="button">Import files</button></div>
      </section>`;

    // Bind fields
    $('#im-t').addEventListener('change', (e) => { M.tId = e.target.value; M.mode = 'append'; viewImport(); });
    $$('input[name="im-format"]').forEach((r) => r.addEventListener('change', () => { M.format = r.value; updateSummary(); }));
    const bindVal = (id, key) => { const el = $(id); if (el) el.addEventListener('input', () => { M[key] = el.value; updateSummary(); }); };
    bindVal('#im-name', 'name'); bindVal('#im-season', 'season'); bindVal('#im-sub', 'subFormat'); bindVal('#im-host', 'host'); bindVal('#im-date', 'startDate'); bindVal('#im-team', 'defaultTeam');
    const sub = $('#im-sub');
    if (sub) sub.addEventListener('change', () => {
      const v = sub.value.toLowerCase();
      if (!M.format && /test|first|multi/.test(v)) { M.format = 'test'; viewImport(); }
      else if (!M.format && /t10|t20|50|hundred|6-a-side/.test(v)) { M.format = 'limited'; viewImport(); }
    });
    $$('input[name="im-mode"]').forEach((r) => r.addEventListener('change', () => { M.mode = r.value; updateSummary(); }));
    $('#im-team').addEventListener('change', () => renderFiles());

    const input = $('#im-files'), drop = $('#drop');
    input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
    $('#im-go').addEventListener('click', runImport);
    renderFiles();
  }

  function addFiles(list) {
    const files = Array.from(list || []).filter((f) => /\.(csv|txt|tsv)$/i.test(f.name) || /csv|text/.test(f.type));
    if (!files.length) { toast('Choose CSV files.', true); return; }
    let pending = files.length;
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        const parsed = E.parseCSV(reader.result);
        if (!parsed.headers.length) toast(file.name + ' looks empty.', true);
        else {
          const mapping = E.autoMap(parsed.headers, parsed.rows);
          S.files.push({ id: E.uid('f'), name: file.name, headers: parsed.headers, rows: parsed.rows, mapping, layout: E.detectLayout(mapping, parsed.rows) });
          // Smart defaults from the first file name
          const M = S.importMeta;
          if (M.tId === '__new' && !M.name) {
            const g = guessFromFilename(file.name);
            M.name = g.name; if (g.season) M.season = g.season; if (g.subFormat) M.subFormat = g.subFormat; if (g.format && !M.format) M.format = g.format;
          }
        }
        if (--pending === 0) viewImport();
      };
      reader.onerror = () => { toast('Could not read ' + file.name, true); if (--pending === 0) viewImport(); };
      reader.readAsText(file);
    });
  }

  function fieldSelect(value) {
    const groups = {};
    for (const f of E.FIELDS) (groups[f.group] = groups[f.group] || []).push(f);
    return Object.keys(groups).map((g) => `<optgroup label="${esc(g)}">${groups[g].map((f) => `<option value="${f.key}"${f.key === value ? ' selected' : ''}>${esc(f.label)}</option>`).join('')}</optgroup>`).join('');
  }

  function previewRecords(file) {
    return E.normalizeRows(file.headers, file.rows, { mapping: file.mapping, layout: file.layout, importId: 'preview', tournamentId: 'preview', defaultTeam: S.importMeta.defaultTeam });
  }

  function renderFiles() {
    const box = $('#im-list');
    if (!box) return;
    box.innerHTML = S.files.map((f) => {
      const res = previewRecords(f);
      const matched = f.mapping.filter((m) => m !== 'ignore').length;
      const sample = (i) => f.rows.map((r) => r[i]).filter((v) => v !== '' && v != null).slice(0, 3).join(', ');
      const recs = res.records;
      const prev = recs.slice(0, 8).map((r) => {
        const sr = r.b ? (r.r / r.b) * 100 : null;
        const outs = (r.bi || 0) - (r.no || 0);
        const ec = r.bb ? (r.rc || 0) / (r.bb / 6) : null;
        return `<tr><td class="l">${esc(r.p)}</td><td class="l">${esc(r.tm)}</td><td>${r.m || '–'}</td><td>${r.bi || 0}</td><td>${r.r != null ? r.r : '–'}</td><td>${r.hs != null ? fmt.hs(r.hs, r.hsno) : '–'}</td><td>${outs > 0 ? fmt.d2(r.r / outs) : '–'}</td><td>${fmt.d1(sr)}</td><td>${r.w || 0}</td><td>${r.bb ? E.ballsToOvers(r.bb) : '–'}</td><td>${fmt.d2(ec)}</td><td>${r.bbw != null ? fmt.best(r.bbw, r.bbr) : '–'}</td><td>${r.ct || 0}</td></tr>`;
      }).join('');
      return `<div class="file-card" data-file="${f.id}">
        <div class="file-head">
          <span class="file-name"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5"/></svg>${esc(f.name)}</span>
          <span class="chip">${f.rows.length} rows</span><span class="chip">${matched} of ${f.headers.length} columns matched</span>
          <label class="sr-only" for="lay-${f.id}">Layout</label>
          <select class="select" id="lay-${f.id}" data-layout><option value="summary"${f.layout === 'summary' ? ' selected' : ''}>One row per player (season summary)</option><option value="match"${f.layout === 'match' ? ' selected' : ''}>One row per player per match</option></select>
          <button class="btn btn-sm btn-ghost" type="button" data-remove>Remove</button>
        </div>
        <div class="file-body">
          ${res.warnings.length ? `<ul class="warns">${res.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
          <details class="map"${matched < 3 ? ' open' : ''}><summary>Column mapping</summary>
            <div class="map-grid">${f.headers.map((h, i) => `<div class="map-item ${f.mapping[i] === 'ignore' ? 'unmapped' : ''}"><b>${esc(h || 'Column ' + (i + 1))}</b><small>${esc(sample(i) || 'empty')}</small><select class="select" data-col="${i}" aria-label="Map column ${esc(h)}">${fieldSelect(f.mapping[i])}</select></div>`).join('')}</div>
          </details>
          <div><div class="note" style="margin-bottom:8px">Preview: first ${Math.min(8, recs.length)} of ${recs.length} players as they will be stored</div>
          <div class="preview"><table class="data"><thead><tr><th class="l">Player</th><th class="l">Team</th><th>M</th><th>Inns</th><th>Runs</th><th>HS</th><th>Avg</th><th>SR</th><th>Wkts</th><th>Overs</th><th>Econ</th><th>Best</th><th>Ct</th></tr></thead><tbody>${prev || '<tr><td class="l muted" colspan="13">No rows yet. Map the player name column.</td></tr>'}</tbody></table></div></div>
        </div></div>`;
    }).join('');
    $$('.file-card', box).forEach((card) => {
      const f = S.files.find((x) => x.id === card.dataset.file);
      $('[data-remove]', card).addEventListener('click', () => { S.files = S.files.filter((x) => x !== f); renderFiles(); });
      $('[data-layout]', card).addEventListener('change', (e) => { f.layout = e.target.value; renderFiles(); });
      $$('select[data-col]', card).forEach((s) => s.addEventListener('change', () => {
        const i = Number(s.dataset.col);
        // A field can only be used once per file
        if (s.value !== 'ignore') f.mapping = f.mapping.map((v, j) => (j !== i && v === s.value ? 'ignore' : v));
        f.mapping[i] = s.value;
        const open = $('details', card).open;
        renderFiles();
        const again = $(`[data-file="${f.id}"] details`);
        if (again) again.open = open;
      }));
    });
    updateSummary();
  }

  function importProblems() {
    const M = S.importMeta, db = S.db;
    const probs = [];
    if (M.tId === '__new') {
      if (!M.name.trim()) probs.push('Enter a tournament name.');
      if (!M.season.trim()) probs.push('Enter the season or year.');
      if (!M.format) probs.push('Choose the main format: Limited Overs or Test Cricket.');
      const dup = db.tournaments.find((t) => t.name.trim().toLowerCase() === M.name.trim().toLowerCase() && String(t.season) === M.season.trim());
      if (dup) probs.push(`"${tLabel(dup)}" already exists. Pick it from the tournament list instead.`);
    }
    if (!S.files.length) probs.push('Add at least one CSV file.');
    for (const f of S.files) if (!f.mapping.includes('player')) probs.push(`${f.name}: choose the player name column.`);
    return probs;
  }

  function updateSummary() {
    const el = $('#im-summary');
    if (!el) return;
    const probs = importProblems();
    const M = S.importMeta;
    const t = M.tId === '__new' ? { name: M.name || 'new tournament', season: M.season } : S.db.tournaments.find((x) => x.id === M.tId);
    const rows = S.files.reduce((s, f) => s + previewRecords(f).records.length, 0);
    el.innerHTML = probs.length ? esc(probs[0]) : `Ready to import <b>${rows}</b> player rows from <b>${S.files.length}</b> file${S.files.length === 1 ? '' : 's'} into <b>${esc(tLabel(t))}</b>${M.mode === 'replace' ? ', replacing its existing data' : ''}.`;
    $('#im-go').disabled = probs.length > 0;
    $('#im-go').textContent = S.files.length > 1 ? `Import ${S.files.length} files` : 'Import file';
  }

  async function runImport() {
    if (importProblems().length) return;
    const M = S.importMeta;
    const btn = $('#im-go');
    btn.disabled = true; btn.textContent = 'Importing';
    let tName = '', total = 0;
    const ok = await save((db) => {
      let tId = M.tId;
      if (tId === '__new') {
        tId = 't_' + E.slugify(M.name + ' ' + M.season).replace(/-/g, '_') + '_' + Math.random().toString(36).slice(2, 6);
        db.tournaments.push({ id: tId, name: M.name.trim(), slug: E.slugify(M.name + ' ' + M.season), season: M.season.trim(), format: M.format, subFormat: M.subFormat.trim(), host: M.host.trim(), startDate: M.startDate, winner: '', runnerUp: '', createdAt: new Date().toISOString() });
      } else if (M.mode === 'replace') {
        E.removeImports(db, db.imports.filter((i) => i.tournamentId === tId).map((i) => i.id));
      }
      const t = db.tournaments.find((x) => x.id === tId);
      tName = tLabel(t);
      for (const f of S.files) {
        const r = E.applyImport(db, f, { tournamentId: tId, defaultTeam: M.defaultTeam.trim() });
        total += r.count;
      }
    }, () => `Imported ${total} player rows into ${tName}. The dashboard has updated.`);
    if (ok) {
      S.files = [];
      S.importMeta = null;
      location.hash = 'history';
    } else { btn.disabled = false; updateSummary(); }
  }

  /* ================================================================ */
  /* Import history                                                    */
  /* ================================================================ */

  function viewHistory() {
    const db = S.db;
    const tById = Object.fromEntries(db.tournaments.map((t) => [t.id, t]));
    const list = db.imports.slice().sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)));
    const demo = db.imports.filter((i) => i.demo).length;
    panel.innerHTML = head('Import history', 'Every file you import is kept as its own batch, so you can remove one without touching the rest.') +
      (demo ? `<div class="banner"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg><span>The dashboard includes <b>${demo} demo imports</b> with invented players. Remove them once your real data is in.</span><span class="spacer" style="flex:1"></span><button class="btn btn-sm" type="button" id="rmDemo">Remove demo data</button></div>` : '') +
      (list.length ? `<section class="panel panel-flush"><div class="table-wrap"><table class="data"><thead><tr><th class="l">File</th><th class="l">Tournament</th><th class="l">Layout</th><th>Rows</th><th>Imported</th><th></th></tr></thead><tbody>${list.map((i) => {
        const t = tById[i.tournamentId];
        return `<tr><td class="l"><b>${esc(i.fileName)}</b>${i.demo ? ' <span class="chip">Demo</span>' : ''}</td><td class="l">${t ? `${esc(tLabel(t))} <span class="muted">${esc(FORMAT_LABEL[t.format] || '')}</span>` : '<span class="muted">Deleted tournament</span>'}</td><td class="l">${i.layout === 'match' ? 'Per match' : 'Season summary'}</td><td>${i.rows}</td><td>${esc(new Date(i.importedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}</td><td><button class="btn btn-sm btn-danger" type="button" data-del="${esc(i.id)}">Delete</button></td></tr>`;
      }).join('')}</tbody></table></div></section>` : '<div class="empty"><h2>No imports yet</h2><p>Import your first tournament CSV to get started.</p><a class="btn btn-primary" href="#import">Import data</a></div>');
    $$('[data-del]', panel).forEach((b) => b.addEventListener('click', () => {
      const imp = db.imports.find((i) => i.id === b.dataset.del);
      if (!confirm(`Delete the import "${imp.fileName}" and its ${imp.rows} rows? A backup is saved first.`)) return;
      save((d) => { E.removeImports(d, [imp.id]); }, 'Import deleted');
    }));
    const rd = $('#rmDemo');
    if (rd) rd.addEventListener('click', () => { if (confirm('Remove all demo tournaments, players and teams?')) removeDemo(); });
  }

  function removeDemo() {
    return save((d) => {
      const demoImps = d.imports.filter((i) => i.demo).map((i) => i.id);
      E.removeImports(d, demoImps);
      const used = new Set(d.imports.map((i) => i.tournamentId));
      d.tournaments = d.tournaments.filter((t) => !t.demo || used.has(t.id));
      for (const k of Object.keys(d.players)) if (d.players[k] && d.players[k].demo) delete d.players[k];
      for (const k of Object.keys(d.teams)) if (d.teams[k] && d.teams[k].demo) delete d.teams[k];
    }, 'Demo data removed');
  }

  /* ================================================================ */
  /* Tournaments                                                       */
  /* ================================================================ */

  function viewTournaments() {
    const db = S.db;
    const agg = E.aggregate(db, {});
    const sum = new Map(agg.tournaments.map((s) => [s.id, s]));
    const list = db.tournaments.slice().sort((a, b) => String(b.startDate || b.season || '').localeCompare(String(a.startDate || a.season || '')));
    panel.innerHTML = head('Tournaments', 'Edit names, seasons, formats and results. Changes show on the dashboard straight away.') +
      (list.length ? '<div class="list">' + list.map((t) => {
        const s = sum.get(t.id);
        const teams = s ? s.teams.map((x) => E.buildIndex(db).teamName[x]) : [];
        if (S.editT === t.id) return tournamentEditor(t, teams);
        return `<div class="row-card">${thumb('tournaments', [t.slug || '', tLabel(t), t.name], t.name)}<div class="grow"><h3>${esc(t.name)}</h3><div class="meta">${t.season ? `<span class="chip">${esc(t.season)}</span>` : ''}${fChip(t)}${t.winner ? `<span class="chip">Champions: ${esc(t.winner)}</span>` : ''}${t.demo ? '<span class="chip">Demo</span>' : ''}</div></div>
          <div class="muted">${s ? `${s.players} players, ${fmt.int(s.r)} runs, ${fmt.int(s.w)} wickets` : 'No data imported'}</div>
          <div class="actions"><button class="btn btn-sm" type="button" data-edit="${esc(t.id)}">Edit</button></div></div>`;
      }).join('') + '</div>' : '<div class="empty"><h2>No tournaments yet</h2><p>Tournaments are created when you import data.</p><a class="btn btn-primary" href="#import">Import data</a></div>');
    $$('[data-edit]', panel).forEach((b) => b.addEventListener('click', () => { S.editT = b.dataset.edit; viewTournaments(); }));
    const ed = $('.editor', panel);
    if (ed) bindTournamentEditor(ed);
  }

  function tournamentEditor(t, teams) {
    return `<form class="editor" data-tid="${esc(t.id)}">
      <div class="img-row">${thumb('tournaments', [t.slug || '', tLabel(t), t.name], t.name)}<div><b>${esc(tLabel(t))}</b><div>${imageHint('tournaments', [t.slug || '', tLabel(t), t.name], t.slug || E.slugify(tLabel(t)))}</div></div></div>
      <div class="form-grid">
        <label class="field"><span>Name <em>*</em></span><input class="input" name="name" value="${esc(t.name)}" required></label>
        <label class="field"><span>Season or year <em>*</em></span><input class="input" name="season" value="${esc(t.season || '')}" required></label>
        <label class="field"><span>Format <em>*</em></span><select class="select" name="format"><option value="limited"${t.format === 'limited' ? ' selected' : ''}>Limited Overs</option><option value="test"${t.format === 'test' ? ' selected' : ''}>Test Cricket</option></select></label>
        <label class="field"><span>Sub-format</span><input class="input" name="subFormat" list="dl-sub2" value="${esc(t.subFormat || '')}"></label>
        <label class="field"><span>Host or venue</span><input class="input" name="host" value="${esc(t.host || '')}"></label>
        <label class="field"><span>Start date</span><input class="input" type="date" name="startDate" value="${esc(t.startDate || '')}"></label>
        <label class="field"><span>Champions</span><input class="input" name="winner" list="dl-teams-t" value="${esc(t.winner || '')}"></label>
        <label class="field"><span>Runners-up</span><input class="input" name="runnerUp" list="dl-teams-t" value="${esc(t.runnerUp || '')}"></label>
        <label class="field field-wide"><span>Notes</span><textarea class="input" name="notes" rows="2" placeholder="Shown on the tournament page">${esc(t.notes || '')}</textarea></label>
      </div>${datalist('dl-sub2', SUBFORMATS)}${datalist('dl-teams-t', teams)}
      <div class="editor-actions"><button class="btn btn-danger" type="button" data-delete>Delete tournament</button><span class="spacer"></span><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="submit">Save changes</button></div>
    </form>`;
  }

  function bindTournamentEditor(form) {
    const id = form.dataset.tid;
    $('[data-cancel]', form).addEventListener('click', () => { S.editT = null; viewTournaments(); });
    $('[data-delete]', form).addEventListener('click', () => {
      const t = S.db.tournaments.find((x) => x.id === id);
      const n = S.db.imports.filter((i) => i.tournamentId === id).length;
      if (!confirm(`Delete ${tLabel(t)} and its ${n} import${n === 1 ? '' : 's'}? A backup is saved first.`)) return;
      S.editT = null;
      save((d) => { E.removeImports(d, d.imports.filter((i) => i.tournamentId === id).map((i) => i.id)); d.tournaments = d.tournaments.filter((x) => x.id !== id); }, 'Tournament deleted');
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form).entries());
      if (!v.name.trim() || !v.season.trim()) { toast('Name and season are required.', true); return; }
      S.editT = null;
      save((d) => {
        const t = d.tournaments.find((x) => x.id === id);
        Object.assign(t, { name: v.name.trim(), season: v.season.trim(), format: v.format, subFormat: v.subFormat.trim(), host: v.host.trim(), startDate: v.startDate, winner: v.winner.trim(), runnerUp: v.runnerUp.trim(), notes: v.notes.trim() });
        if (!t.slug) t.slug = E.slugify(t.name + ' ' + t.season);
      }, 'Tournament saved');
    });
  }

  /* ================================================================ */
  /* Players: edit, merge, duplicate finder                            */
  /* ================================================================ */

  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 9;
    const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = dp[0]; dp[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = dp[j];
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return dp[b.length];
  }

  function findDuplicates(players) {
    const out = [];
    const dismissed = new Set(S.db.notDuplicates || []);
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i], b = players[j];
        if (a.key[0] !== b.key[0]) continue;
        const pairKey = [a.key, b.key].sort().join('|');
        if (dismissed.has(pairKey)) continue;
        const ta = a.key.split(' '), tb = b.key.split(' ');
        let why = '';
        if (Math.min(a.key.length, b.key.length) >= 8 && lev(a.key, b.key) <= 2) why = 'Very similar spelling';
        else if (ta[ta.length - 1] === tb[tb.length - 1] && ta.length > 1 && tb.length > 1) {
          if ((ta[0].length === 1 || tb[0].length === 1) && ta[0][0] === tb[0][0]) why = 'Initial and same surname';
          else if (ta[0] === tb[0] && ta.length !== tb.length) why = 'Same first and last name';
        }
        if (why) out.push({ a, b, why, pairKey });
        if (out.length >= 40) return out;
      }
    }
    return out;
  }

  function viewPlayers() {
    const db = S.db;
    const agg = E.aggregate(db, {});
    const players = agg.players.slice().sort((a, b) => a.name.localeCompare(b.name));
    const dupes = findDuplicates(players);
    const aliases = Object.entries(db.aliases || {});
    const nameOfKey = (k) => (agg.players.find((p) => p.key === k) || {}).name || k;
    const editing = S.editP && players.find((p) => p.key === S.editP);
    const q = S.pQuery.toLowerCase();
    const filtered = players.filter((p) => !q || p.name.toLowerCase().includes(q) || (p.teamName || '').toLowerCase().includes(q));
    const size = 30;
    const pages = Math.max(1, Math.ceil(filtered.length / size));
    S.pPage = Math.min(S.pPage, pages - 1);
    const slice = filtered.slice(S.pPage * size, S.pPage * size + size);

    panel.innerHTML = head('Players', `${players.length} players. Identical names across files are combined automatically. Use merge for spelling variants.`) +
      (editing ? playerEditor(editing, players) : '') +
      (dupes.length ? `<section class="section dupes"><div class="section-head"><h2 class="section-title">Possible duplicates</h2><span class="note">Suggestions only. Nothing changes until you merge.</span></div><div class="list">${dupes.map((d) => {
        const keep = d.a.m >= d.b.m ? d.a : d.b, drop = keep === d.a ? d.b : d.a;
        return `<div class="row-card"><div class="grow pair"><b>${esc(drop.name)}</b><small>${esc(drop.teamName)}, ${drop.m} M</small><span class="muted">and</span><b>${esc(keep.name)}</b><small>${esc(keep.teamName)}, ${keep.m} M</small><span class="chip">${esc(d.why)}</span></div>
          <div class="actions"><button class="btn btn-sm" type="button" data-merge="${esc(drop.key)}" data-into="${esc(keep.key)}">Merge into ${esc(keep.name)}</button><button class="btn btn-sm btn-ghost" type="button" data-notdup="${esc(d.pairKey)}">Different people</button></div></div>`;
      }).join('')}</div></section>` : '') +
      (aliases.length ? `<section class="section"><div class="section-head"><h2 class="section-title">Merged names</h2></div><div class="list">${aliases.map(([from, to]) => `<div class="row-card"><div class="grow pair"><b>${esc(from)}</b><span class="muted">is counted as</span><b>${esc(nameOfKey(to))}</b></div><div class="actions"><button class="btn btn-sm" type="button" data-unalias="${esc(from)}">Undo merge</button></div></div>`).join('')}</div></section>` : '') +
      `<section class="section panel panel-flush">
        <div class="table-tools"><label class="sr-only" for="pq">Search players</label><input class="input" id="pq" type="search" placeholder="Search by player or team" value="${esc(S.pQuery)}"><span class="spacer"></span><span class="muted">${filtered.length} players</span></div>
        <div class="table-wrap"><table class="data"><thead><tr><th class="l">Player</th><th class="l">Team</th><th class="l">Role</th><th>Tournaments</th><th>M</th><th>Runs</th><th>Wkts</th><th></th></tr></thead><tbody>
        ${slice.map((p) => `<tr><td class="l"><span class="cell-player">${thumb('players', [p.name, p.key], p.name).replace('av-md', 'av-sm')}<b>${esc(p.name)}</b></span></td><td class="l">${esc(p.teamName)}</td><td class="l">${esc((db.players[p.key] || {}).role || '')}</td><td>${p.tCount}</td><td>${p.m}</td><td>${fmt.int(p.r)}</td><td>${p.w}</td><td><button class="btn btn-sm" type="button" data-editp="${esc(p.key)}">Edit</button></td></tr>`).join('')}
        </tbody></table></div>
        ${pages > 1 ? `<div class="pager"><span>Page ${S.pPage + 1} of ${pages}</span><span class="btns"><button class="btn btn-sm" type="button" data-pp="-1" ${S.pPage === 0 ? 'disabled' : ''}>Previous</button><button class="btn btn-sm" type="button" data-pp="1" ${S.pPage >= pages - 1 ? 'disabled' : ''}>Next</button></span></div>` : ''}
      </section>`;

    const pq = $('#pq');
    let tmr;
    pq.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(() => { S.pQuery = pq.value; S.pPage = 0; viewPlayers(); const n = $('#pq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200); });
    $$('[data-pp]', panel).forEach((b) => b.addEventListener('click', () => { S.pPage += Number(b.dataset.pp); viewPlayers(); }));
    $$('[data-editp]', panel).forEach((b) => b.addEventListener('click', () => { S.editP = b.dataset.editp; viewPlayers(); window.scrollTo(0, 0); }));
    $$('[data-merge]', panel).forEach((b) => b.addEventListener('click', () => mergePlayers(b.dataset.merge, b.dataset.into)));
    $$('[data-notdup]', panel).forEach((b) => b.addEventListener('click', () => save((d) => { d.notDuplicates = (d.notDuplicates || []).concat(b.dataset.notdup); }, 'Marked as different people')));
    $$('[data-unalias]', panel).forEach((b) => b.addEventListener('click', () => save((d) => { delete d.aliases[b.dataset.unalias]; }, 'Merge undone')));
    const ed = $('.editor', panel);
    if (ed) bindPlayerEditor(ed, players);
  }

  function mergePlayers(fromKey, intoKey) {
    if (!fromKey || !intoKey || fromKey === intoKey) return;
    const agg = E.aggregate(S.db, {});
    const from = agg.players.find((p) => p.key === fromKey), into = agg.players.find((p) => p.key === intoKey);
    if (!confirm(`Count all of ${from ? from.name : fromKey}'s stats as ${into ? into.name : intoKey}? You can undo this later.`)) return;
    S.editP = null;
    save((d) => {
      d.aliases = d.aliases || {};
      d.aliases[fromKey] = intoKey;
      // Point any earlier aliases at the new target too
      for (const k of Object.keys(d.aliases)) if (d.aliases[k] === fromKey) d.aliases[k] = intoKey;
      if (d.players[fromKey] && !d.players[intoKey]) d.players[intoKey] = d.players[fromKey];
    }, 'Players merged');
  }

  function playerEditor(p, players) {
    const prof = S.db.players[p.key] || {};
    return `<form class="editor" data-key="${esc(p.key)}">
      <div class="img-row">${thumb('players', [p.name, p.key], p.name)}<div><b>${esc(p.name)}</b> <span class="muted">${esc(p.teamName)}, ${p.m} matches</span><div>${imageHint('players', [p.name, p.key], E.slugify(p.name))}</div></div></div>
      <div class="form-grid">
        <label class="field"><span>Display name</span><input class="input" name="name" value="${esc(prof.name || '')}" placeholder="${esc(p.name)}"><small>Leave blank to use the name from the CSV.</small></label>
        <label class="field"><span>Role</span><select class="select" name="role"><option value="">Not set</option>${options(ROLES, prof.role)}</select></label>
        <label class="field"><span>Batting style</span><select class="select" name="batStyle"><option value="">Not set</option>${options(BAT_STYLES, prof.batStyle)}</select></label>
        <label class="field"><span>Bowling style</span><input class="input" name="bowlStyle" list="dl-bowl" value="${esc(prof.bowlStyle || '')}"></label>
        <label class="field field-wide"><span>Short bio</span><textarea class="input" name="bio" rows="2">${esc(prof.bio || '')}</textarea></label>
        <div class="field field-wide"><span>Merge into another player</span><div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" style="flex:1;min-width:220px" id="merge-into" list="dl-players" placeholder="Type the correct player's name"><button class="btn" type="button" data-domerge>Merge</button></div><small>Use this when the same person appears under two spellings. All stats move to the player you pick.</small></div>
      </div>${datalist('dl-bowl', BOWL_STYLES)}<datalist id="dl-players">${players.filter((x) => x.key !== p.key).map((x) => `<option value="${esc(x.name)}">${esc(x.teamName)}</option>`).join('')}</datalist>
      <div class="editor-actions"><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="submit">Save changes</button></div>
    </form>`;
  }

  function bindPlayerEditor(form, players) {
    const key = form.dataset.key;
    $('[data-cancel]', form).addEventListener('click', () => { S.editP = null; viewPlayers(); });
    $('[data-domerge]', form).addEventListener('click', () => {
      const v = $('#merge-into', form).value.trim().toLowerCase();
      const target = players.find((x) => x.name.toLowerCase() === v || x.key === E.playerKey(v));
      if (!target) { toast('Pick a player from the list.', true); return; }
      mergePlayers(key, target.key);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form).entries());
      S.editP = null;
      save((d) => {
        const prof = Object.assign({}, d.players[key] || {});
        for (const k of ['name', 'role', 'batStyle', 'bowlStyle', 'bio']) { if (v[k] && v[k].trim()) prof[k] = v[k].trim(); else delete prof[k]; }
        delete prof.demo;
        if (Object.keys(prof).length) d.players[key] = prof; else delete d.players[key];
      }, 'Player saved');
    });
  }

  /* ================================================================ */
  /* Teams                                                             */
  /* ================================================================ */

  function titleCase(s) {
    return String(s).toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Of|And|The)\b/g, (m, w, i) => (i ? m.toLowerCase() : m));
  }

  function viewTeams() {
    const db = S.db;
    const agg = E.aggregate(db, {});
    const teams = agg.teams.slice().sort((a, b) => a.name.localeCompare(b.name));
    const shouting = teams.filter((t) => t.name === t.name.toUpperCase() && /[A-Z]{3,}/.test(t.name));
    panel.innerHTML = head('Teams', 'Set how team names are displayed. Logos come from image files (see Logos and photos).') +
      (shouting.length ? `<div class="banner"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7V4h16v3M9 20h6M12 4v16"/></svg><span>${shouting.length} team name${shouting.length === 1 ? ' is' : 's are'} in capitals (for example ${esc(shouting[0].name)}). Display them as ${esc(titleCase(shouting[0].name))}?</span><span style="flex:1"></span><button class="btn btn-sm" type="button" id="tidy">Use title case</button></div>` : '') +
      (teams.length ? '<div class="list">' + teams.map((t) => `<div class="row-card">${thumb('teams', [t.slug, t.name], t.name)}
        <div class="grow"><label class="field"><span>Display name <small class="muted">(from CSV: ${esc(Object.keys(groupSpell(t.slug)).join(', '))})</small></span><input class="input" data-team="${esc(t.slug)}" value="${esc(t.name)}"></label>${imageHint('teams', [t.slug, t.name], t.slug)}</div>
        <div class="muted">${t.playerCount} players, ${t.tCount} tournament${t.tCount === 1 ? '' : 's'}</div></div>`).join('') + '</div><div class="editor-actions" style="margin-top:14px"><button class="btn btn-primary" type="button" id="saveTeams">Save team names</button></div>'
        : '<div class="empty"><h2>No teams yet</h2><p>Teams appear when you import data with a team column.</p></div>');
    const tidy = $('#tidy');
    if (tidy) tidy.addEventListener('click', () => save((d) => { for (const t of shouting) d.teams[t.slug] = Object.assign({}, d.teams[t.slug], { name: titleCase(t.name) }); }, 'Team names updated'));
    const st = $('#saveTeams');
    if (st) st.addEventListener('click', () => save((d) => {
      $$('[data-team]', panel).forEach((inp) => {
        const slug = inp.dataset.team, v = inp.value.trim();
        if (v) d.teams[slug] = Object.assign({}, d.teams[slug], { name: v });
      });
    }, 'Team names saved'));
  }

  function groupSpell(slug) {
    const out = {};
    for (const r of S.db.records) if (r.tm && E.slugify(r.tm) === slug) out[r.tm] = 1;
    return out;
  }

  /* ================================================================ */
  /* Images                                                            */
  /* ================================================================ */

  function viewImages() {
    const db = S.db;
    const agg = E.aggregate(db, {});
    const KINDS = [
      { k: 'players', label: 'Player photos', one: 'player', items: agg.players.map((p) => ({ name: p.name, names: [p.name, p.key], slug: E.slugify(p.name) })) },
      { k: 'teams', label: 'Team logos', one: 'team', items: agg.teams.map((t) => ({ name: t.name, names: [t.slug, t.name], slug: t.slug })) },
      { k: 'tournaments', label: 'Tournament logos', one: 'tournament', items: db.tournaments.map((t) => ({ name: tLabel(t), names: [t.slug || '', tLabel(t), t.name], slug: t.slug || E.slugify(tLabel(t)) })) },
    ];
    KINDS.forEach((x) => { x.missing = x.items.filter((i) => !mediaSrc(x.k, i.names)).sort((i, j) => i.name.localeCompare(j.name)); });
    const SHOW = 60;
    panel.innerHTML = head('Logos and photos', 'Images are files in the site, so they load fast and never slow down the data. Add a file, publish the site, and it appears on the dashboard.') +
      `<section class="grid g-3">${KINDS.map((x) => `<div class="panel"><div class="kpi-label">${x.label}</div><div class="kpi-value">${x.items.length - x.missing.length}<span class="kpi-of"> of ${x.items.length}</span></div><div class="kpi-note">${x.missing.length} without an image</div></div>`).join('')}</section>
      <section class="section panel"><div class="panel-head"><div><h3 class="panel-title">Adding an image</h3><p class="panel-sub">Player photos and team logos that are already on the main site (auctions and fantasy) are used here automatically.</p></div></div>
        <ol class="howto">
          <li>Save the image as <b>WEBP</b> (PNG or JPG also work), square, about 400 to 600 pixels.</li>
          <li>Name it after the player, team or tournament. Case, spaces and punctuation do not matter: <span class="code">Kavindu Lakshan.webp</span> and <span class="code">kavindu-lakshan.webp</span> both match.</li>
          <li>Put it in <span class="code">stats/assets/players/</span>, <span class="code">stats/assets/teams/</span> or <span class="code">stats/assets/tournaments/</span> in the site folder.</li>
          <li>Run <span class="code">node tools/gen-stats-assets.js</span>, then commit and push. The image shows once Vercel has published the site.</li>
        </ol>
        <p class="note" style="margin-top:12px">A file in <span class="code">stats/assets/</span> wins over the main site's image for the same name, so you can give the stats pages a different photo.</p>
      </section>` +
      KINDS.filter((x) => x.missing.length).map((x) => `<section class="section panel panel-flush"><div class="panel-head panel-head-pad"><div><h3 class="panel-title">${x.label} still needed</h3><p class="panel-sub">The file name each ${x.one} needs.</p></div></div>
        <div class="table-wrap"><table class="data"><thead><tr><th class="l">${x.one[0].toUpperCase() + x.one.slice(1)}</th><th class="l">File to add</th></tr></thead><tbody>${x.missing.slice(0, SHOW).map((i) => `<tr><td class="l">${esc(i.name)}</td><td class="l"><span class="code">stats/assets/${x.k}/${esc(i.slug)}.webp</span></td></tr>`).join('')}${x.missing.length > SHOW ? `<tr><td class="l muted" colspan="2">and ${x.missing.length - SHOW} more</td></tr>` : ''}</tbody></table></div></section>`).join('');
  }

  /* ================================================================ */
  /* Settings + backups                                                */
  /* ================================================================ */

  async function viewSettings() {
    const db = S.db;
    const site = db.site || {};
    const demo = db.imports.some((i) => i.demo);
    panel.innerHTML = head('Settings and backups', '') + `
      <form class="panel" id="siteForm"><div class="panel-head"><div><h3 class="panel-title">Site details</h3></div></div>
        <div class="form-grid"><label class="field"><span>Site title</span><input class="input" name="title" value="${esc(site.title || '')}" placeholder="HC Community"></label>
        <label class="field"><span>Subtitle</span><input class="input" name="subtitle" value="${esc(site.subtitle || '')}" placeholder="Stats &amp; Records"></label></div>
        <div class="editor-actions" style="margin-top:14px"><button class="btn btn-primary" type="submit">Save site details</button></div></form>
      <section class="section panel"><div class="panel-head"><div><h3 class="panel-title">Backups</h3><p class="panel-sub">${Store.mode() === 'local' ? 'This browser keeps a copy of the data before every change (latest 5).' : 'A copy of the data is saved before every change (latest ' + Store.LIMITS.MAX_BACKUPS + '). Download a data file now and then for safe keeping.'}</p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" type="button" id="dl">Download data file</button><label class="btn" for="restoreFile">Restore from file</label><input id="restoreFile" type="file" accept=".json,application/json" hidden></div></div>
        <div id="backups" class="muted">Loading backups</div></section>
      <section class="section panel danger-zone"><div class="panel-head"><div><h3 class="panel-title">Clean up</h3><p class="panel-sub">Both actions can be reversed from a backup above.</p></div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${demo ? '<button class="btn" type="button" id="rmDemo2">Remove demo data</button>' : ''}<button class="btn btn-danger" type="button" id="wipe">Delete all stats</button></div></section>`;

    $('#siteForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target).entries());
      save((d) => { d.site = Object.assign({}, d.site, { title: v.title.trim() || 'HC Community', subtitle: v.subtitle.trim() }); }, 'Site details saved');
    });
    $('#dl').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(Store.strip(S.db), null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'hccl-stats-v' + (S.db.version || 0) + '-' + new Date().toISOString().slice(0, 10) + '.json';
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      document.body.appendChild(a); a.click(); a.remove();
    });
    $('#restoreFile').addEventListener('change', (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        let data;
        try { data = JSON.parse(r.result); } catch (err) { toast('That file is not valid JSON.', true); return; }
        if (!Array.isArray(data.records) || !Array.isArray(data.tournaments)) { toast('That file is not a stats data file.', true); return; }
        if (!confirm(`Replace all current data with ${f.name} (${data.records.length} rows, ${data.tournaments.length} tournaments)?`)) return;
        save(() => Object.assign(E.emptyDb(), data), 'Data restored');
      };
      r.readAsText(f);
    });
    const rd = $('#rmDemo2');
    if (rd) rd.addEventListener('click', () => { if (confirm('Remove all demo tournaments, players and teams?')) removeDemo(); });
    $('#wipe').addEventListener('click', () => {
      if (prompt('This deletes every tournament, import and player profile. Type DELETE to confirm.') !== 'DELETE') return;
      save((d) => { d.tournaments = []; d.imports = []; d.records = []; d.players = {}; d.teams = {}; d.aliases = {}; d.notDuplicates = []; }, 'All stats deleted');
    });

    try {
      const list = await Store.listBackups();
      const box = $('#backups');
      if (!box || S.tab !== 'settings') return;
      const when = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      box.innerHTML = list.length ? `<div class="table-wrap"><table class="data"><thead><tr><th class="l">Saved before</th><th class="l">Changed by</th><th>Version</th><th>Tournaments</th><th>Rows</th><th>Size</th><th></th></tr></thead><tbody>${list.map((b) => `<tr><td class="l">${esc(when(b.at))}</td><td class="l">${esc(b.by || '')}</td><td>${esc(b.version)}</td><td>${esc(b.tournaments != null ? b.tournaments : '')}</td><td>${esc(b.rows != null ? b.rows : '')}</td><td>${Math.max(1, Math.round((b.size || 0) / 1024))} KB</td><td><button class="btn btn-sm" type="button" data-restore="${esc(b.id)}">Restore</button></td></tr>`).join('')}</tbody></table></div>` : 'No backups yet. One is made automatically before every change.';
      $$('[data-restore]', box).forEach((btn) => btn.addEventListener('click', async () => {
        const b = list.find((x) => x.id === btn.dataset.restore);
        if (!confirm(`Restore version ${b.version} from ${when(b.at)}? The current data is backed up first.`)) return;
        btn.disabled = true;
        try {
          const data = await Store.readBackup(b.id);
          await save(() => Object.assign(E.emptyDb(), data), 'Backup restored');
        } catch (e) { handleErr(e); }
        const again = $(`[data-restore="${b.id}"]`);
        if (again) again.disabled = false;
      }));
    } catch (e) {
      const box = $('#backups');
      if (box) box.textContent = 'Could not load the backup list: ' + ((e && e.message) || 'unknown error');
    }
  }

  /* ================================================================ */
  /* Boot                                                              */
  /* ================================================================ */

  function boot() {
    $('#menuBtn').addEventListener('click', () => $('#shell').classList.toggle('nav-open'));
    $('#scrim').addEventListener('click', () => $('#shell').classList.remove('nav-open'));
    $('#logoutBtn').addEventListener('click', () => Store.signOut());
    window.addEventListener('hashchange', render);
    if (!Store) { showGate('failed'); return; }
    showGate('connecting');
    let entered = null;
    Store.onAuth((a) => {
      if (a.failed) { entered = null; showGate('failed'); return; }
      if (!a.signedIn) {
        // The site's sign-in wall covers the page; drop anything already loaded.
        entered = null; S.db = null; S.base = null;
        $('#shell').hidden = true; $('#gate').hidden = true;
        return;
      }
      if (!a.canEdit) { entered = null; showGate('viewer', a); return; }
      renderAccount(a);
      const who = a.mode + ':' + ((a.user && a.user.uid) || 'local');
      if (entered === who) return;
      entered = who;
      if (a.mode === 'cloud' && window.HCCL && window.HCCL.trackPageView) window.HCCL.trackPageView('stats-admin');
      enter();
    });
  }
  boot();
})();
