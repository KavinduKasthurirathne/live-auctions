/**
 * Stats & Records - data layer (window.StatsStore)
 *
 * Replaces the Cricket Stats Hub's Node server with what the HC Community
 * site already runs: Google sign-in + roles (firebase-init.js -> window.HCCL)
 * and Firestore, with real-time onSnapshot listeners instead of Server-Sent
 * Events. The stats engine itself is unchanged: it still works on one plain
 * "db" object ({ tournaments, imports, records, players, teams, aliases, ... }).
 *
 * Firestore layout - all inside the EXISTING `home/{document=**}` rule
 * (signed-in users read, admins/moderators write), so no rules change:
 *   home/statsHub                     { version, updatedAt, updatedBy, schemaVersion,
 *                                        meta: "<JSON: everything except records>",
 *                                        backups: [ { id, at, by, version, size, ... } ] }
 *   home/statsHub/imports/{importId}  { tournamentId, rows, records: "<JSON array>" }
 *   home/statsHub/backups/{backupId}  { at, by, version, size, json: "<whole db JSON>" }
 * Each CSV import is its own document, so the 1 MiB Firestore document limit
 * applies per import, not to the whole archive. Payloads are JSON strings so
 * Firestore never has to accept nested arrays or odd map keys.
 *
 * Until an editor publishes, the cloud is empty and everyone sees the bundled
 * snapshot (stats/data/db.json). With Firebase not configured (local preview,
 * offline tests) the store keeps data in this browser's localStorage instead,
 * the same "offline mode" the rest of the site has.
 *
 * Images are not stored here: the media map is built from the site's asset
 * manifests (js/asset-manifest.js + stats/js/media-manifest.js).
 */
(function () {
  'use strict';

  const E = window.CricketEngine;
  const ROOT = ['home', 'statsHub'];
  const BUNDLE_URL = '/stats/data/db.json';
  const LOCAL_KEY = 'hccl-stats-db';
  const LOCAL_BACKUPS_KEY = 'hccl-stats-backups';
  const MAX_BACKUPS = 20;            // cloud
  const MAX_LOCAL_BACKUPS = 5;       // localStorage is small
  const MAX_BACKUP_CHARS = 900000;   // stay under Firestore's 1 MiB document cap
  const SNAPSHOT_TIMEOUT_MS = 8000;

  /* ================================================================ */
  /* Helpers                                                           */
  /* ================================================================ */

  const H = () => window.HCCL || null;
  const mode = () => { const h = H(); return h && h.configured ? 'cloud' : 'local'; };
  const who = () => { const h = H(); const u = h && h.user; return (u && (u.displayName || u.email)) || 'This device'; };

  function err(code, message) { return Object.assign(new Error(message), { code }); }
  const CONFLICT = () => err('conflict', 'Someone else saved changes a moment ago. The latest data is now loaded; please make your change again.');

  function friendly(e) {
    if (!e) return e;
    if (e.code === 'conflict') return e;
    const c = String(e.code || '');
    if (c.includes('permission-denied')) return err('denied', 'Your account cannot save stats. Ask an admin to give you the moderator or admin role (Members on the main site).');
    if (c.includes('unavailable') || c.includes('failed-precondition')) return err('offline', 'Could not reach the cloud. Check your connection and try again.');
    if (c.includes('invalid-argument') || /too large|exceeds the maximum/i.test(e.message || '')) return err('too-big', 'That change is too large to save in one go (' + (e.message || 'size limit') + ').');
    return e;
  }

  /** Everything except records/media/version stamps: the main document's payload. */
  function toMeta(db) {
    const m = Object.assign({}, db);
    delete m.records; delete m.media; delete m.version; delete m.updatedAt; delete m.updatedBy;
    return m;
  }

  /** The persistent part of a db (what backups and downloads contain). */
  function strip(db) {
    const c = Object.assign({}, db);
    delete c.media;
    return c;
  }

  /** importId -> records, in import order. Records without a known import are dropped. */
  function groupRecords(db) {
    const groups = {};
    (db.imports || []).forEach((i) => { groups[i.id] = []; });
    (db.records || []).forEach((r) => { if (groups[r.imp]) groups[r.imp].push(r); });
    return groups;
  }

  function assemble(meta, recordsById, stamp) {
    const db = Object.assign(E.emptyDb(), meta);
    db.records = [];
    (db.imports || []).forEach((i) => { (recordsById[i.id] || []).forEach((r) => db.records.push(r)); });
    db.version = stamp.version;
    db.updatedAt = stamp.updatedAt || db.updatedAt;
    db.updatedBy = stamp.updatedBy || '';
    db.media = media();
    return db;
  }

  function withMedia(db) {
    const out = Object.assign(E.emptyDb(), db);
    out.media = media();
    return out;
  }

  /* ================================================================ */
  /* Images: built from the site's manifests, not stored in data       */
  /* ================================================================ */

  let mediaCache = null;
  function media() {
    if (mediaCache) return mediaCache;
    const A = window.HCCL_ASSETS || {};
    const S = window.STATS_MEDIA || {};
    const url = (p) => (p ? encodeURI('/' + String(p).replace(/^\/+/, '')) : '');
    const out = { players: {}, teams: {}, tournaments: {}, site: {} };
    const put = (kind, name, p) => { const k = E.slugify(name); if (k && p) out[kind][k] = url(p); };
    Object.entries(A.playerPhotoIndex || {}).forEach(([n, p]) => put('players', n, p));
    Object.entries(A.teamLogoIndex || {}).forEach(([n, p]) => put('teams', n, p));
    Object.entries(A.tournamentLogoIndex || {}).forEach(([n, p]) => put('tournaments', n, p));
    // HCCL season badges: "hccl-s1" and "hccl-s01" both resolve.
    Object.entries(A.seasonLogos || {}).forEach(([n, p]) => {
      put('tournaments', 'hccl-s' + n, p);
      put('tournaments', 'hccl-s' + String(n).padStart(2, '0'), p);
    });
    // Stats-only images win over the main site's.
    ['players', 'teams', 'tournaments'].forEach((k) => Object.entries(S[k] || {}).forEach(([slug, p]) => { out[k][slug] = url(p); }));
    out.site.logo = '/assets-web/brand-logo.webp';
    return (mediaCache = out);
  }

  /* ================================================================ */
  /* Bundled snapshot                                                  */
  /* ================================================================ */

  let bundlePromise = null;
  function bundle() {
    if (!bundlePromise) {
      bundlePromise = fetch(BUNDLE_URL, { cache: 'no-cache' })
        .then((r) => { if (!r.ok) throw new Error('Could not load the bundled stats (' + r.status + ')'); return r.json(); })
        .then((d) => strip(Object.assign(E.emptyDb(), d)))
        .catch((e) => { bundlePromise = null; throw e; });
    }
    return bundlePromise.then((d) => JSON.parse(JSON.stringify(d)));
  }

  /* ================================================================ */
  /* Auth: wait for firebase-init.js (a deferred module)               */
  /* ================================================================ */

  let hcclPromise = null;
  function whenHccl() {
    if (!hcclPromise) {
      hcclPromise = new Promise((resolve) => {
        const t0 = Date.now();
        (function poll() {
          if (window.HCCL) return resolve(window.HCCL);
          if (Date.now() - t0 > 10000) return resolve(null); // sign-in script blocked or failed
          setTimeout(poll, 50);
        })();
      });
    }
    return hcclPromise;
  }

  /** cb({ mode, ready, signedIn, canEdit, user, role, failed }) on every auth change. */
  function onAuth(cb) {
    whenHccl().then((h) => {
      if (!h) { cb({ mode: 'local', ready: true, signedIn: false, canEdit: false, user: null, role: 'none', failed: true }); return; }
      // Offline mode (no Firebase config, or it failed to start) never fires
      // onChange - firebase-init.js settles `configured` synchronously, so
      // check it directly, like the rest of the site does.
      if (!h.configured) { cb({ mode: 'local', ready: true, signedIn: true, canEdit: true, user: null, role: 'none', failed: false }); return; }
      h.onChange((x) => {
        if (!x.ready) return;
        const cloud = !!x.configured;
        cb({
          mode: cloud ? 'cloud' : 'local',
          ready: true,
          signedIn: cloud ? !!x.user : true,
          canEdit: cloud ? x.canEdit() : true,
          user: x.user || null,
          role: x.role,
          failed: false,
        });
      });
    });
  }

  /* ================================================================ */
  /* Cloud refs                                                        */
  /* ================================================================ */

  const fs = () => H().fs;
  const fdb = () => H().db;
  const mainRef = () => fs().doc(fdb(), ...ROOT);
  const importsCol = () => fs().collection(fdb(), ...ROOT, 'imports');
  const importRef = (id) => fs().doc(fdb(), ...ROOT, 'imports', id);
  const backupRef = (id) => fs().doc(fdb(), ...ROOT, 'backups', id);

  function parseImportDocs(docs) {
    const byId = {}, json = {};
    docs.forEach((d) => {
      const x = d.data() || {};
      json[d.id] = x.records || '[]';
      try { byId[d.id] = JSON.parse(json[d.id]); } catch (e) { byId[d.id] = []; }
    });
    return { byId, json };
  }

  /* ================================================================ */
  /* Live subscription (dashboard)                                     */
  /* ================================================================ */

  /**
   * onData(db, info) fires with the latest data; info.status is one of
   *   live      - cloud data, updating in real time
   *   snapshot  - the cloud is empty, showing the bundled snapshot
   *   offline   - the cloud could not be reached, showing bundled/cached data
   *   denied    - the account may not read the cloud copy
   *   local     - Firebase not configured: this browser's data
   * onStatus(status) fires for status-only changes (connecting, signed-out).
   */
  function subscribe(onData, onStatus) {
    let unsubs = [];
    let uid = null;
    let shown = null;           // what's on screen: 'cloud' | 'bundle' | 'local'
    let current = null;         // last db handed out
    const status = (s) => { if (onStatus) onStatus(s); };

    function stop() { unsubs.forEach((u) => { try { u(); } catch (e) { /* ignore */ } }); unsubs = []; }

    function showBundle(st) {
      return bundle().then((d) => {
        if (shown === 'cloud' && current && st === 'offline') { status('offline'); return; } // keep cached cloud data
        shown = 'bundle';
        current = withMedia(d);
        onData(current, { status: st, source: 'bundle' });
      }).catch((e) => { status('offline'); console.error(e); });
    }

    function startLocal() {
      const read = () => {
        let d = null;
        try { d = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null'); } catch (e) { d = null; }
        if (d) { shown = 'local'; current = withMedia(d); onData(current, { status: 'local', source: 'local' }); }
        else bundle().then((b) => { shown = 'bundle'; current = withMedia(b); onData(current, { status: 'local', source: 'bundle' }); }).catch(() => status('offline'));
      };
      read();
      window.addEventListener('storage', (e) => { if (e.key === LOCAL_KEY) read(); });
    }

    function startCloud() {
      stop();
      status('connecting');
      let metaSnap = null, impSnap = null, timer = null, settled = false, holdUntil = 0;
      const timeout = setTimeout(() => { if (!settled) showBundle('offline'); }, SNAPSHOT_TIMEOUT_MS);

      function emit() {
        if (!metaSnap || !impSnap) return;
        settled = true;
        clearTimeout(timeout);
        if (!metaSnap.exists()) { showBundle('snapshot'); return; }
        const x = metaSnap.data();
        let meta;
        try { meta = JSON.parse(x.meta || '{}'); } catch (e) { console.error('stats meta unreadable', e); showBundle('offline'); return; }
        const { byId } = parseImportDocs(impSnap.docs);
        // The two listeners fire independently, so a new import can be listed
        // a moment before its records arrive: hold the redraw up to 1.5s.
        const missing = (meta.imports || []).some((i) => !byId[i.id]);
        if (missing) {
          if (!holdUntil) holdUntil = Date.now() + 1500;
          if (Date.now() < holdUntil) { clearTimeout(timer); timer = setTimeout(emit, holdUntil - Date.now()); return; }
        }
        holdUntil = 0;
        shown = 'cloud';
        current = assemble(meta, byId, x);
        onData(current, { status: 'live', source: 'cloud' });
      }
      const schedule = () => { clearTimeout(timer); timer = setTimeout(emit, 60); };
      const fail = (e) => {
        console.warn('stats snapshot error:', e && e.code, e);
        settled = true;
        clearTimeout(timeout);
        const denied = e && String(e.code || '').includes('permission-denied');
        showBundle(denied ? 'denied' : 'offline');
      };

      unsubs.push(fs().onSnapshot(mainRef(), (s) => { metaSnap = s; schedule(); }, fail));
      unsubs.push(fs().onSnapshot(importsCol(), (s) => { impSnap = s; schedule(); }, fail));
      unsubs.push(() => { clearTimeout(timeout); clearTimeout(timer); });
    }

    onAuth((a) => {
      if (a.failed) { showBundle('offline'); return; }
      if (a.mode === 'local') { if (!shown) startLocal(); return; }
      if (!a.signedIn) { stop(); uid = null; status('signed-out'); return; }
      if (a.user && a.user.uid === uid) return;
      uid = a.user && a.user.uid;
      startCloud();
    });
  }

  /* ================================================================ */
  /* One-shot load (admin console)                                     */
  /* ================================================================ */

  /**
   * Returns { db, base }. `base` remembers exactly what was loaded, so a save
   * can (1) refuse to overwrite a newer cloud version and (2) write only the
   * imports that changed.
   */
  async function load() {
    if (mode() === 'local') {
      let d = null;
      try { d = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null'); } catch (e) { d = null; }
      if (d) return { db: withMedia(d), base: { source: 'local', version: d.version || 0, json: JSON.stringify(strip(d)) } };
      const b = await bundle();
      return { db: withMedia(b), base: { source: 'bundle', version: b.version || 0, json: null } };
    }
    try {
      const [m, imps] = await Promise.all([fs().getDoc(mainRef()), fs().getDocs(importsCol())]);
      if (!m.exists()) {
        const b = await bundle();
        return { db: withMedia(b), base: { source: 'bundle', version: b.version || 0, json: null, importJson: {}, importIds: imps.docs.map((d) => d.id) } };
      }
      const x = m.data();
      const meta = JSON.parse(x.meta || '{}');
      const { byId, json } = parseImportDocs(imps.docs);
      const db = assemble(meta, byId, x);
      return {
        db,
        base: { source: 'cloud', version: x.version, json: JSON.stringify(strip(db)), importJson: json, importIds: imps.docs.map((d) => d.id), backups: x.backups || [] },
      };
    } catch (e) { throw friendly(e); }
  }

  /* ================================================================ */
  /* Save                                                              */
  /* ================================================================ */

  function backupEntry(id, prevDb, by, size) {
    return {
      id, at: new Date().toISOString(), by,
      version: prevDb.version || 0, size,
      tournaments: (prevDb.tournaments || []).length,
      rows: (prevDb.records || []).length,
    };
  }

  /**
   * Saves `next` (a whole db object) on top of `base` from load()/save().
   * Throws err.code 'conflict' if someone else saved in between.
   * Returns { db, base } for the new version.
   */
  async function save(next, base) {
    const clean = strip(Object.assign(E.emptyDb(), next));
    const now = new Date().toISOString();
    const by = who();

    if (mode() === 'local') {
      let cur = null;
      try { cur = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null'); } catch (e) { cur = null; }
      if (cur && (base.source !== 'local' || cur.version !== base.version)) throw CONFLICT();
      const version = (cur ? cur.version : base.version || 0) + 1;
      if (cur) {
        let list = [];
        try { list = JSON.parse(localStorage.getItem(LOCAL_BACKUPS_KEY) || '[]'); } catch (e) { list = []; }
        const json = JSON.stringify(cur);
        list.unshift(Object.assign(backupEntry('b_' + Date.now().toString(36), cur, by, json.length), { json }));
        try { localStorage.setItem(LOCAL_BACKUPS_KEY, JSON.stringify(list.slice(0, MAX_LOCAL_BACKUPS))); } catch (e) { /* quota: skip backups */ }
      }
      const out = Object.assign({}, clean, { version, updatedAt: now, updatedBy: by });
      try { localStorage.setItem(LOCAL_KEY, JSON.stringify(out)); }
      catch (e) { throw err('too-big', 'This browser has no room left to store the stats locally.'); }
      return { db: withMedia(out), base: { source: 'local', version, json: JSON.stringify(out) } };
    }

    const meta = toMeta(clean);
    const metaJson = JSON.stringify(meta);
    const groups = groupRecords(clean);
    const groupJson = {};
    Object.keys(groups).forEach((id) => { groupJson[id] = JSON.stringify(groups[id]); });
    let version = 0, backups = [];

    try {
      await fs().runTransaction(fdb(), async (tx) => {
        const snap = await tx.get(mainRef());
        const cur = snap.exists() ? snap.data() : null;
        if (cur && (base.source !== 'cloud' || cur.version !== base.version)) throw CONFLICT();
        if (!cur && base.source === 'cloud') throw CONFLICT();
        version = (cur ? cur.version : base.version || 0) + 1;
        backups = (cur && cur.backups) ? cur.backups.slice() : [];

        // Backup of the version being replaced (only when there is one in the cloud).
        if (cur && base.json) {
          if (base.json.length <= MAX_BACKUP_CHARS) {
            const id = 'b_' + Date.now().toString(36);
            const prev = JSON.parse(base.json);
            tx.set(backupRef(id), { at: now, by, version: cur.version, size: base.json.length, json: base.json });
            backups.unshift(backupEntry(id, prev, by, base.json.length));
          } else {
            console.warn('stats backup skipped: data is over ' + MAX_BACKUP_CHARS + ' characters');
          }
          backups.slice(MAX_BACKUPS).forEach((b) => tx.delete(backupRef(b.id)));
          backups = backups.slice(0, MAX_BACKUPS);
        }

        // Imports: write new/changed ones, delete removed ones.
        const known = (base.source === 'cloud' && base.importJson) || {};
        Object.keys(groupJson).forEach((id) => {
          if (known[id] === groupJson[id]) return;
          const imp = (clean.imports || []).find((i) => i.id === id) || {};
          tx.set(importRef(id), { tournamentId: imp.tournamentId || '', rows: groups[id].length, records: groupJson[id], savedAt: now });
        });
        (base.importIds || []).forEach((id) => { if (!groupJson[id]) tx.delete(importRef(id)); });

        tx.set(mainRef(), { schemaVersion: clean.schemaVersion || 1, version, updatedAt: now, updatedBy: by, meta: metaJson, backups });
      });
    } catch (e) { throw friendly(e); }

    const db = assemble(meta, groups, { version, updatedAt: now, updatedBy: by });
    return {
      db,
      base: { source: 'cloud', version, json: JSON.stringify(strip(db)), importJson: groupJson, importIds: Object.keys(groupJson), backups },
    };
  }

  /* ================================================================ */
  /* Backups                                                           */
  /* ================================================================ */

  async function listBackups() {
    if (mode() === 'local') {
      try { return JSON.parse(localStorage.getItem(LOCAL_BACKUPS_KEY) || '[]').map((b) => { const c = Object.assign({}, b); delete c.json; return c; }); } catch (e) { return []; }
    }
    try {
      const m = await fs().getDoc(mainRef());
      return m.exists() ? (m.data().backups || []) : [];
    } catch (e) { throw friendly(e); }
  }

  /** Reads one backup's data (does not save it). */
  async function readBackup(id) {
    if (mode() === 'local') {
      const list = JSON.parse(localStorage.getItem(LOCAL_BACKUPS_KEY) || '[]');
      const b = list.find((x) => x.id === id);
      if (!b) throw err('missing', 'That backup no longer exists.');
      return JSON.parse(b.json);
    }
    try {
      const s = await fs().getDoc(backupRef(id));
      if (!s.exists()) throw err('missing', 'That backup no longer exists.');
      return JSON.parse(s.data().json);
    } catch (e) { throw friendly(e); }
  }

  window.StatsStore = {
    mode, onAuth, subscribe, load, save, listBackups, readBackup, bundle, media,
    strip, signOut: () => { const h = H(); return h && h.signOut ? h.signOut() : Promise.resolve(); },
    LIMITS: { MAX_BACKUPS, MAX_BACKUP_CHARS },
  };
})();
