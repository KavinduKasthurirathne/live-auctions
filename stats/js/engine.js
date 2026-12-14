/**
 * Cricket Stats Hub - stats engine
 * CSV parsing, header auto-mapping, record normalisation, aggregation and leaderboards.
 * Works in the browser (window.CricketEngine) and in Node (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CricketEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ================================================================ */
  /* Small utilities                                                   */
  /* ================================================================ */

  function slugify(s) {
    return String(s || '')
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  /** Identity key for a player name: case, accents, dots and spacing do not matter. */
  function playerKey(name) {
    return String(name || '')
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function normHeader(h) {
    return String(h || '')
      .replace(/^﻿/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  /* ================================================================ */
  /* CSV parser (RFC 4180, auto-detects , ; and tab)                   */
  /* ================================================================ */

  function detectDelimiter(text) {
    const sample = text.split(/\r?\n/).slice(0, 5).join('\n');
    const cands = [',', ';', '\t', '|'];
    let best = ',', bestCount = 0;
    for (const d of cands) {
      let count = 0, inQ = false;
      for (const ch of sample) {
        if (ch === '"') inQ = !inQ;
        else if (ch === d && !inQ) count++;
      }
      if (count > bestCount) { best = d; bestCount = count; }
    }
    return best;
  }

  function parseCSV(text) {
    text = String(text || '').replace(/^﻿/, '');
    const delim = detectDelimiter(text);
    const rows = [];
    let row = [], field = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQ = false;
        } else field += c;
      } else if (c === '"') {
        inQ = true;
      } else if (c === delim) {
        row.push(field); field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    const clean = rows.filter((r) => r.some((v) => String(v).trim() !== ''));
    if (!clean.length) return { headers: [], rows: [], delimiter: delim };
    const headers = clean[0].map((h) => String(h).trim());
    const width = headers.length;
    const body = clean.slice(1).map((r) => {
      const out = r.slice(0, width).map((v) => String(v).trim());
      while (out.length < width) out.push('');
      return out;
    });
    return { headers, rows: body, delimiter: delim };
  }

  function toCSV(headers, rows) {
    const q = (v) => {
      const s = v == null ? '' : String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [headers.map(q).join(',')].concat(rows.map((r) => r.map(q).join(','))).join('\r\n');
  }

  /* ================================================================ */
  /* Canonical fields + header synonyms                                */
  /* ================================================================ */

  const FIELDS = [
    { key: 'ignore', label: 'Ignore this column', group: 'Skip' },
    { key: 'player', label: 'Player name', group: 'Identity' },
    { key: 'team', label: 'Team', group: 'Identity' },
    { key: 'match', label: 'Match or fixture', group: 'Identity' },
    { key: 'date', label: 'Match date', group: 'Identity' },
    { key: 'opponent', label: 'Opponent', group: 'Identity' },
    { key: 'm', label: 'Matches', group: 'General' },
    { key: 'pom', label: 'Player of the match awards', group: 'General' },
    { key: 'bi', label: 'Batting innings', group: 'Batting' },
    { key: 'r', label: 'Runs scored', group: 'Batting' },
    { key: 'b', label: 'Balls faced', group: 'Batting' },
    { key: 'no', label: 'Not outs', group: 'Batting' },
    { key: 'hs', label: 'Highest score', group: 'Batting' },
    { key: 'bavg', label: 'Batting average (backup only)', group: 'Batting' },
    { key: 'bsr', label: 'Batting strike rate (backup only)', group: 'Batting' },
    { key: 'c100', label: 'Hundreds', group: 'Batting' },
    { key: 'c50', label: 'Fifties', group: 'Batting' },
    { key: 'c30', label: 'Thirties', group: 'Batting' },
    { key: 'd0', label: 'Ducks', group: 'Batting' },
    { key: 'f4', label: 'Fours', group: 'Batting' },
    { key: 'f6', label: 'Sixes', group: 'Batting' },
    { key: 'mx6', label: 'Most sixes in an innings', group: 'Batting' },
    { key: 'mx4', label: 'Most fours in an innings', group: 'Batting' },
    { key: 'fast50', label: 'Fastest fifty', group: 'Batting' },
    { key: 'fast100', label: 'Fastest hundred', group: 'Batting' },
    { key: 'dismissal', label: 'How out (match rows)', group: 'Batting' },
    { key: 'wi', label: 'Bowling innings', group: 'Bowling' },
    { key: 'ov', label: 'Overs bowled', group: 'Bowling' },
    { key: 'bb', label: 'Balls bowled', group: 'Bowling' },
    { key: 'md', label: 'Maidens', group: 'Bowling' },
    { key: 'rc', label: 'Runs conceded', group: 'Bowling' },
    { key: 'w', label: 'Wickets', group: 'Bowling' },
    { key: 'best', label: 'Best bowling figures', group: 'Bowling' },
    { key: 'wavg', label: 'Bowling average (backup only)', group: 'Bowling' },
    { key: 'econ', label: 'Economy (backup only)', group: 'Bowling' },
    { key: 'wsr', label: 'Bowling strike rate (not needed)', group: 'Bowling' },
    { key: 'w3', label: '3-wicket hauls', group: 'Bowling' },
    { key: 'w4', label: '4-wicket hauls', group: 'Bowling' },
    { key: 'w5', label: '5-wicket hauls', group: 'Bowling' },
    { key: 'dots', label: 'Dot balls bowled', group: 'Bowling' },
    { key: 'wd', label: 'Wides', group: 'Bowling' },
    { key: 'nb', label: 'No-balls', group: 'Bowling' },
    { key: 'ct', label: 'Catches', group: 'Fielding' },
    { key: 'st', label: 'Stumpings', group: 'Fielding' },
    { key: 'ro', label: 'Run outs', group: 'Fielding' },
  ];
  const FIELD_LABEL = Object.fromEntries(FIELDS.map((f) => [f.key, f.label]));

  // Unambiguous synonyms (normalised header -> field)
  const SYN = {
    player: ['player', 'player name', 'name', 'players', 'batsman', 'batter', 'bowler', 'full name', 'playername', 'batsman name', 'batter name', 'bowler name', 'fielder'],
    team: ['team', 'team name', 'side', 'club', 'franchise', 'country', 'teams', 'club name'],
    match: ['match', 'match no', 'match id', 'fixture', 'game', 'match name', 'match number', 'match title', 'fixture id'],
    date: ['date', 'match date', 'start date', 'played on'],
    opponent: ['opponent', 'opposition', 'vs', 'against', 'versus', 'opponent team'],
    m: ['matches', 'mat', 'm', 'mts', 'games', 'played', 'matches played', 'match played', 'total matches'],
    pom: ['pom', 'pom awards', 'player of the match', 'mom', 'man of the match', 'potm', 'mom awards', 'player of match', 'pom award'],
    r: ['runs scored', 'bat runs', 'batting runs', 'total runs scored'],
    b: ['balls faced', 'bf', 'balls played'],
    no: ['not outs', 'not out', 'notouts', 'notout', 'n o'],
    hs: ['high score', 'highest score', 'hs', 'highest', 'best score', 'top score', 'highest runs'],
    c100: ['100s', '100', 'hundreds', 'centuries', 'tons'],
    c50: ['50s', '50', 'fifties', 'half centuries', 'half centuries 50s'],
    c30: ['30s', '30', 'thirties'],
    d0: ['ducks', '0s', 'duck'],
    f4: ['4s', 'fours', 'boundaries'],
    f6: ['6s', 'sixes', 'maximums'],
    mx6: ['most 6s by inn', 'most sixes in an innings', 'most 6s in inn', 'most 6s', 'most sixes'],
    mx4: ['most 4s by inn', 'most fours in an innings', 'most 4s in inn', 'most 4s', 'most fours'],
    fast50: ['fastest 50', 'fastest fifty'],
    fast100: ['fastest 100', 'fastest hundred', 'fastest century'],
    dismissal: ['dismissal', 'how out', 'howout', 'out how', 'wicket type', 'mode of dismissal'],
    ov: ['overs', 'o', 'ov', 'overs bowled', 'bowl overs', 'bowling overs'],
    bb: ['balls bowled', 'bowl balls', 'bowling balls', 'deliveries'],
    md: ['maidens', 'maiden', 'mdns', 'mdn', 'md', 'maiden overs'],
    rc: ['runs conceded', 'runs given', 'conceded', 'bowl runs', 'bowling runs', 'runs against'],
    w: ['wickets', 'wkts', 'wkt', 'w', 'wicket', 'total wickets'],
    best: ['best bowl', 'best bowling', 'bbi', 'bb', 'best', 'best figures', 'best bowling figures', 'bbf', 'best bowling innings'],
    econ: ['economy', 'econ', 'eco', 'er', 'economy rate', 'econ rate'],
    w3: ['3 wkts', '3w', '3wi', '3 wickets', '3 fers', '3 wicket hauls', '3 wkt'],
    w4: ['4 wkts', '4w', '4wi', '4 wickets', '4 fers', '4 wicket hauls', '4 wkt'],
    w5: ['5 wkts', '5w', '5wi', '5 wickets', '5 fers', 'fifers', '5 wicket hauls', '5 wkt'],
    dots: ['dots bowled', 'dots', 'dot balls', 'dot balls bowled', 'dot ball', '0s bowled'],
    wd: ['wides', 'wd', 'wide', 'wide balls'],
    nb: ['no balls', 'noballs', 'nb', 'no ball'],
    ct: ['catches', 'ct', 'c', 'catch', 'catches taken'],
    st: ['stumpings', 'st', 'stumping', 'stumped'],
    ro: ['run outs', 'runouts', 'ro', 'run out'],
  };
  // Context-dependent headers: [batting field, bowling field]
  const AMBIG = {
    inns: ['bi', 'wi'], innings: ['bi', 'wi'], inn: ['bi', 'wi'], i: ['bi', 'wi'],
    runs: ['r', 'rc'], r: ['r', 'rc'],
    avg: ['bavg', 'wavg'], ave: ['bavg', 'wavg'], average: ['bavg', 'wavg'], av: ['bavg', 'wavg'],
    sr: ['bsr', 'wsr'], 'strike rate': ['bsr', 'wsr'], 's r': ['bsr', 'wsr'], strikerate: ['bsr', 'wsr'],
    balls: ['b', 'bb'], b: ['b', 'bb'],
  };
  const SERIAL = ['no', '#', 'rank', 'pos', 'position', 'sl no', 's no', 'sr no', 'serial', 'sno', 'sl', 'id', 'row', 'number', 'num', 'rk'];
  const LOOKUP = {};
  for (const [field, list] of Object.entries(SYN)) for (const h of list) if (!LOOKUP[h]) LOOKUP[h] = field;

  const BAT_ONLY = new Set(['b', 'no', 'hs', 'c100', 'c50', 'c30', 'd0', 'f4', 'f6', 'mx6', 'mx4', 'fast50', 'fast100', 'bi', 'bavg', 'bsr', 'r']);
  const BOWL_ONLY = new Set(['ov', 'bb', 'md', 'w', 'best', 'econ', 'w3', 'w4', 'w5', 'dots', 'wd', 'nb', 'rc', 'wi', 'wavg', 'wsr']);
  const STRONG_BOWL = new Set(['ov', 'bb', 'md', 'w', 'best', 'econ', 'w3', 'w4', 'w5', 'dots', 'rc', 'wi']);

  function looksSerial(rows, col) {
    let n = 0, seq = 0;
    for (let i = 0; i < Math.min(rows.length, 30); i++) {
      const v = Number(rows[i][col]);
      if (!Number.isFinite(v)) return false;
      n++;
      if (v === i + 1) seq++;
    }
    return n > 0 && seq / n > 0.8;
  }

  /** Suggests a field for every CSV column. Returns an array of field keys (same order as headers). */
  function autoMap(headers, rows) {
    rows = rows || [];
    const norm = headers.map(normHeader);
    const pre = norm.map((h, i) => {
      let ctx = null, core = h;
      const m = h.match(/^(bat|batting|bowl|bowling)\s+(.*)$/);
      if (m) { ctx = m[1].startsWith('bat') ? 'bat' : 'bowl'; core = m[2]; }
      if (i === 0 && SERIAL.includes(h) && looksSerial(rows, i)) return { field: 'ignore' };
      if (!h) return { field: 'ignore' };
      if (LOOKUP[h]) return { field: LOOKUP[h] };
      if (ctx && AMBIG[core]) return { field: AMBIG[core][ctx === 'bat' ? 0 : 1] };
      if (ctx && LOOKUP[core]) return { field: LOOKUP[core] };
      if (AMBIG[h]) return { ambig: AMBIG[h] };
      if (SERIAL.includes(h) && looksSerial(rows, i)) return { field: 'ignore' };
      if (h === 'no') return { field: 'no' };
      if (/^(4|5|10)$/.test(h)) return { numeric: h };
      return { field: 'ignore' };
    });
    // 'M' straight after 'O' means maidens
    for (let i = 1; i < pre.length; i++) {
      if (pre[i].field === 'm' && norm[i] === 'm' && pre[i - 1].field === 'ov') pre[i].field = 'md';
    }
    const hasBat = pre.some((p) => p.field && BAT_ONLY.has(p.field) && !['r', 'bi'].includes(p.field)) || pre.some((p) => ['b', 'no', 'hs', 'f4', 'f6'].includes(p.field));
    const hasBowl = pre.some((p) => p.field && STRONG_BOWL.has(p.field));
    const firstBowl = pre.findIndex((p) => p.field && STRONG_BOWL.has(p.field));
    const used = new Set();
    const out = [];
    pre.forEach((p, i) => {
      let f = p.field;
      if (p.ambig) {
        let ctx;
        if (hasBowl && !hasBat) ctx = 1;
        else if (hasBat && !hasBowl) ctx = 0;
        else ctx = firstBowl >= 0 && i > firstBowl ? 1 : 0;
        f = p.ambig[ctx];
        if (used.has(f)) f = p.ambig[ctx === 0 ? 1 : 0];
      } else if (p.numeric) {
        const afterBowl = firstBowl >= 0 && i > firstBowl;
        if (afterBowl && p.numeric === '4') f = 'w4';
        else if (afterBowl && p.numeric === '5') f = 'w5';
        else if (!afterBowl && p.numeric === '4') f = 'f4';
        else f = 'ignore';
      }
      if (f !== 'ignore' && used.has(f)) f = 'ignore';
      if (f !== 'ignore') used.add(f);
      out.push(f || 'ignore');
    });
    return out;
  }

  function detectLayout(mapping, rows) {
    const has = (k) => mapping.includes(k);
    if ((has('match') || has('date') || has('opponent')) && !has('m')) return 'match';
    if (has('m')) {
      const idx = mapping.indexOf('m');
      const big = rows.some((r) => Number(r[idx]) > 1);
      return big ? 'summary' : (has('match') || has('date') ? 'match' : 'summary');
    }
    return 'summary';
  }

  /* ================================================================ */
  /* Value parsers                                                     */
  /* ================================================================ */

  const ABSENT = /^(|-|–|—|dnb|tdnb|did not bat|na|n\/a|null|none|absent|sub)$/i;

  function num(v) {
    if (v == null) return null;
    const s = String(v).trim();
    if (ABSENT.test(s)) return null;
    const n = parseFloat(s.replace(/,/g, '').replace(/[*%]/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  function parseHS(v) {
    if (v == null) return null;
    const s = String(v).trim();
    if (ABSENT.test(s)) return null;
    const m = s.match(/(\d+)\s*(\*)?/);
    if (!m) return null;
    return { v: Number(m[1]), no: Boolean(m[2]) || /not\s*out/i.test(s) };
  }

  function parseBest(v) {
    if (v == null) return null;
    const m = String(v).match(/(\d+)\s*[-/]\s*(\d+)/);
    if (!m) return null;
    return { w: Number(m[1]), r: Number(m[2]) };
  }

  /** "3.4" overs -> 22 balls (cricket notation, not decimal). */
  function oversToBalls(v) {
    const n = num(v);
    if (n == null) return null;
    const whole = Math.floor(n + 1e-9);
    let part = Math.round((n - whole) * 10);
    if (part > 5) return Math.round(n * 6); // decimal overs exported by some tools
    return whole * 6 + part;
  }

  function ballsToOvers(b) {
    b = Math.round(b || 0);
    return Math.floor(b / 6) + (b % 6 ? '.' + (b % 6) : '');
  }

  /** "51 (25)" -> { r: 51, b: 25 }. A lone number is read as balls. */
  function parseFastest(v) {
    if (v == null) return null;
    const s = String(v).trim();
    if (ABSENT.test(s) || s === '0') return null;
    let m = s.match(/(\d+)\s*\(\s*(\d+)\s*\)/);
    if (m) return { r: Number(m[1]), b: Number(m[2]) };
    m = s.match(/^(\d+)$/);
    if (m && Number(m[1]) > 0) return { r: null, b: Number(m[1]) };
    return null;
  }

  function truthy(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return 0;
    if (['y', 'yes', 'true', 'pom', 'mom'].includes(s)) return 1;
    const n = num(s);
    return n || 0;
  }

  /* ================================================================ */
  /* Normalise CSV rows into compact records                           */
  /* ================================================================ */

  const NUM_KEYS = ['m', 'pom', 'bi', 'r', 'b', 'no', 'hs', 'c100', 'c50', 'c30', 'd0', 'f4', 'f6', 'mx6', 'mx4', 'f50b', 'f50r', 'f100b', 'f100r', 'wi', 'bb', 'md', 'rc', 'w', 'bbw', 'bbr', 'w3', 'w4', 'w5', 'dots', 'wd', 'nb', 'ct', 'st', 'ro'];
  const SKIP_NAMES = /^(total|totals|extras|grand total|team total|sum)$/i;

  function round(n) { return Math.round(n); }

  /**
   * Converts parsed CSV rows into records.
   * opts: { mapping, layout: 'summary'|'match', importId, tournamentId, defaultTeam }
   * Returns { records, warnings, skipped }
   */
  function normalizeRows(headers, rows, opts) {
    const mapping = opts.mapping;
    const layout = opts.layout === 'match' ? 'match' : 'summary';
    const col = {};
    mapping.forEach((f, i) => { if (f && f !== 'ignore' && col[f] == null) col[f] = i; });
    const get = (row, f) => (col[f] == null ? null : row[col[f]]);
    const warnings = [];
    const records = [];
    let skipped = 0;
    if (col.player == null) {
      return { records, skipped: rows.length, warnings: ['Choose which column holds the player name.'] };
    }
    rows.forEach((row, ri) => {
      const p = String(get(row, 'player') || '').trim().replace(/\s+/g, ' ');
      if (!p || SKIP_NAMES.test(p)) { skipped++; return; }
      const tm = String(get(row, 'team') || opts.defaultTeam || '').trim().replace(/\s+/g, ' ');
      const rec = { imp: opts.importId, t: opts.tournamentId, p, tm, k: layout === 'match' ? 'm' : 's' };

      const pom = col.pom != null ? truthy(get(row, 'pom')) : null;
      if (pom) rec.pom = pom;

      if (layout === 'match') {
        rec.m = 1;
        const mt = String(get(row, 'match') || '').trim();
        const d = String(get(row, 'date') || '').trim();
        const opp = String(get(row, 'opponent') || '').trim();
        if (d) rec.d = d;
        rec.mt = mt || [d, opp].filter(Boolean).join(' v ') || 'row-' + (ri + 1);
        if (opp) rec.op = opp;

        // Batting
        const rawRuns = get(row, 'r');
        const dis = String(get(row, 'dismissal') || '').trim().toLowerCase();
        const dnb = /^(dnb|did not bat|tdnb|absent)$/.test(String(rawRuns || '').trim().toLowerCase()) || /did not bat|^dnb$/.test(dis);
        const r = num(rawRuns);
        if (r != null && !dnb) {
          const notOut = /\*/.test(String(rawRuns)) || /not\s*out|^no$|retired\s*not|^retired hurt/.test(dis);
          rec.bi = 1; rec.r = r; if (notOut) rec.no = 1;
          rec.hs = r; if (notOut) rec.hsno = 1;
          if (r >= 100) rec.c100 = 1; else if (r >= 50) rec.c50 = 1; else if (r >= 30) rec.c30 = 1;
          if (r === 0 && !notOut) rec.d0 = 1;
          const b = num(get(row, 'b')); if (b != null) rec.b = b;
          const f4 = num(get(row, 'f4')); if (f4) { rec.f4 = f4; rec.mx4 = f4; }
          const f6 = num(get(row, 'f6')); if (f6) { rec.f6 = f6; rec.mx6 = f6; }
        }
        // Bowling
        let bb = col.bb != null ? num(get(row, 'bb')) : null;
        if (bb == null && col.ov != null) bb = oversToBalls(get(row, 'ov'));
        const w = num(get(row, 'w'));
        let rc = num(get(row, 'rc'));
        if (rc == null && bb && num(get(row, 'econ')) != null) rc = round(num(get(row, 'econ')) * bb / 6);
        if (bb || w || rc) {
          rec.wi = 1;
          if (bb) rec.bb = bb;
          if (rc) rec.rc = rc;
          if (w) rec.w = w;
          rec.bbw = w || 0; rec.bbr = rc || 0;
          if (w >= 5) rec.w5 = 1; else if (w >= 3) rec.w3 = 1;
          if (w === 4) rec.w4 = 1;
          const md = num(get(row, 'md')); if (md) rec.md = md;
          const dots = num(get(row, 'dots')); if (dots) rec.dots = dots;
          const wd = num(get(row, 'wd')); if (wd) rec.wd = wd;
          const nb = num(get(row, 'nb')); if (nb) rec.nb = nb;
        }
      } else {
        rec.m = num(get(row, 'm'));
        // Batting
        let r = num(get(row, 'r'));
        let bi = num(get(row, 'bi'));
        let no = num(get(row, 'no'));
        let b = num(get(row, 'b'));
        const bavg = num(get(row, 'bavg'));
        const bsr = num(get(row, 'bsr'));
        if (bi == null && r != null && bavg) bi = round(r / bavg) + (no || 0);
        if (bi == null && r != null) bi = rec.m || null;
        if (no == null && bi != null && r != null && bavg) no = Math.max(0, bi - round(r / bavg));
        if (b == null && r && bsr) b = round(r * 100 / bsr);
        if (r != null) rec.r = r;
        if (bi) rec.bi = bi;
        if (no) rec.no = no;
        if (b) rec.b = b;
        const hs = parseHS(get(row, 'hs'));
        if (hs && (hs.v || bi)) { rec.hs = hs.v; if (hs.no) rec.hsno = 1; }
        for (const k of ['c100', 'c50', 'c30', 'd0', 'f4', 'f6', 'mx6', 'mx4']) {
          const v = num(get(row, k)); if (v) rec[k] = v;
        }
        const f50 = parseFastest(get(row, 'fast50'));
        if (f50) { rec.f50b = f50.b; if (f50.r) rec.f50r = f50.r; }
        const f100 = parseFastest(get(row, 'fast100'));
        if (f100) { rec.f100b = f100.b; if (f100.r) rec.f100r = f100.r; }
        // Bowling
        let bb = col.bb != null ? num(get(row, 'bb')) : null;
        if (bb == null && col.ov != null) bb = oversToBalls(get(row, 'ov'));
        const w = num(get(row, 'w'));
        let rc = num(get(row, 'rc'));
        if (rc == null && bb && num(get(row, 'econ')) != null) rc = round(num(get(row, 'econ')) * bb / 6);
        if (rc == null && w && num(get(row, 'wavg')) != null) rc = round(num(get(row, 'wavg')) * w);
        let wi = num(get(row, 'wi'));
        if (wi == null && (bb || w)) wi = rec.m || null;
        if (bb) rec.bb = bb;
        if (rc && (bb || w || wi)) rec.rc = rc;
        if (w) rec.w = w;
        if (wi && (bb || w || rc)) rec.wi = wi;
        const best = parseBest(get(row, 'best'));
        if (best && (best.w || best.r) && (bb || w)) { rec.bbw = best.w; rec.bbr = best.r; }
        for (const k of ['md', 'w3', 'w4', 'w5', 'dots', 'wd', 'nb']) {
          const v = num(get(row, k)); if (v) rec[k] = v;
        }
      }
      for (const k of ['ct', 'st', 'ro']) {
        const v = num(get(row, k)); if (v) rec[k] = v;
      }
      // Clean: drop null / zero numeric noise
      for (const k of NUM_KEYS) if (rec[k] == null || Number.isNaN(rec[k])) delete rec[k];
      if (rec.m == null) rec.m = layout === 'match' ? 1 : (rec.bi || rec.wi || 1);
      records.push(rec);
    });

    if (!rows.length) warnings.push('The file has no data rows.');
    if (col.team == null && !opts.defaultTeam) warnings.push('No team column found. Pick a default team, or players will show without a team.');
    if (col.r == null && col.w == null) warnings.push('No runs or wickets column is mapped yet, so this file will not add any stats.');
    if (layout === 'summary' && col.m == null) warnings.push('No matches column found. Each player will be counted as playing their innings count.');
    if (skipped) warnings.push(skipped + ' row(s) skipped because the player name was blank or a total row.');
    // Duplicate names in the same file
    const seen = {}, dups = new Set();
    if (layout === 'summary') {
      for (const r of records) {
        const k = playerKey(r.p) + '|' + slugify(r.tm);
        if (seen[k]) dups.add(r.p); seen[k] = 1;
      }
      if (dups.size) warnings.push('Listed more than once (will be combined): ' + Array.from(dups).join(', ') + '.');
    }
    return { records, warnings, skipped };
  }

  /* ================================================================ */
  /* Aggregation                                                       */
  /* ================================================================ */

  const SUM_KEYS = ['pom', 'bi', 'r', 'b', 'no', 'c100', 'c50', 'c30', 'd0', 'f4', 'f6', 'wi', 'bb', 'md', 'rc', 'w', 'w3', 'w4', 'w5', 'dots', 'wd', 'nb', 'ct', 'st', 'ro'];

  function newAcc() {
    const a = { hs: null, hsno: 0, bbw: null, bbr: null, f50b: null, f50r: null, f100b: null, f100r: null, mx6: 0, mx4: 0 };
    for (const k of SUM_KEYS) a[k] = 0;
    return a;
  }

  function addInto(a, r) {
    for (const k of SUM_KEYS) if (r[k]) a[k] += r[k];
    if (r.hs != null && (a.hs == null || r.hs > a.hs || (r.hs === a.hs && r.hsno && !a.hsno))) { a.hs = r.hs; a.hsno = r.hsno ? 1 : 0; }
    if (r.bbw != null && (r.bbw > 0 || r.bbr > 0)) {
      if (a.bbw == null || r.bbw > a.bbw || (r.bbw === a.bbw && r.bbr < a.bbr)) { a.bbw = r.bbw; a.bbr = r.bbr; }
    }
    if (r.f50b && (a.f50b == null || r.f50b < a.f50b)) { a.f50b = r.f50b; a.f50r = r.f50r || null; }
    if (r.f100b && (a.f100b == null || r.f100b < a.f100b)) { a.f100b = r.f100b; a.f100r = r.f100r || null; }
    if (r.mx6 > a.mx6) a.mx6 = r.mx6;
    if (r.mx4 > a.mx4) a.mx4 = r.mx4;
  }

  function derive(a) {
    const outs = a.bi - a.no;
    a.outs = outs;
    a.avg = outs > 0 ? a.r / outs : null;
    a.sr = a.b > 0 ? (a.r / a.b) * 100 : null;
    a.rpi = a.bi > 0 ? a.r / a.bi : null;
    a.bndPct = a.r > 0 && (a.f4 || a.f6) ? ((a.f4 * 4 + a.f6 * 6) / a.r) * 100 : null;
    a.ov = ballsToOvers(a.bb);
    a.bavg = a.w > 0 ? a.rc / a.w : null;
    a.econ = a.bb > 0 ? a.rc / (a.bb / 6) : null;
    a.bsr = a.w > 0 ? a.bb / a.w : null;
    a.dotPct = a.bb > 0 && a.dots ? (a.dots / a.bb) * 100 : null;
    a.dis = a.ct + a.st + a.ro;
    a.impact = a.r + 20 * a.w + 10 * a.dis;
    a.hasBat = a.bi > 0 || a.r > 0 || a.b > 0;
    a.hasBowl = a.bb > 0 || a.w > 0 || a.wi > 0;
    return a;
  }

  // Index cache keyed by db object + version
  let idxCache = { db: null, version: null, idx: null };

  function buildIndex(db) {
    if (idxCache.db === db && idxCache.version === db.version) return idxCache.idx;
    const tById = {};
    for (const t of db.tournaments || []) tById[t.id] = t;
    const aliases = db.aliases || {};
    const resolve = (name) => {
      let k = playerKey(name);
      let guard = 0;
      while (aliases[k] && aliases[k] !== k && guard++ < 10) k = aliases[k];
      return k;
    };
    // Display names: profile override, else most frequent spelling
    const spell = {};
    const teamSpell = {};
    for (const r of db.records || []) {
      const k = resolve(r.p);
      (spell[k] = spell[k] || {})[r.p] = (spell[k][r.p] || 0) + 1;
      if (r.tm) {
        const s = slugify(r.tm);
        (teamSpell[s] = teamSpell[s] || {})[r.tm] = (teamSpell[s][r.tm] || 0) + 1;
      }
    }
    const nameOf = {};
    for (const k of Object.keys(spell)) {
      const prof = (db.players || {})[k];
      nameOf[k] = (prof && prof.name) || Object.entries(spell[k]).sort((a, b) => b[1] - a[1])[0][0];
    }
    const teamName = {};
    for (const s of Object.keys(teamSpell)) {
      const t = (db.teams || {})[s];
      teamName[s] = (t && t.name) || Object.entries(teamSpell[s]).sort((a, b) => b[1] - a[1])[0][0];
    }
    const seasons = Array.from(new Set((db.tournaments || []).map((t) => String(t.season || '')).filter(Boolean))).sort().reverse();
    const idx = { tById, resolve, nameOf, teamName, seasons };
    idxCache = { db, version: db.version, idx };
    return idx;
  }

  function tournamentOrder(t) {
    return String(t.startDate || '') + '|' + String(t.season || '') + '|' + String(t.name || '');
  }

  function passes(db, idx, rec, f) {
    const t = idx.tById[rec.t];
    if (!t) return false;
    if (f.format && f.format !== 'all' && t.format !== f.format) return false;
    if (f.t && rec.t !== f.t) return false;
    if (f.season && String(t.season || '') !== String(f.season)) return false;
    if (f.team && slugify(rec.tm) !== f.team) return false;
    if (f.player && idx.resolve(rec.p) !== f.player) return false;
    return true;
  }

  const aggCache = new Map();

  /**
   * Aggregates the database for a filter set.
   * filters: { format: 'all'|'limited'|'test', t, season, team, player }
   * Returns { players: [...], lines: [...], teams: [...], tournaments: [...], totals }
   */
  function aggregate(db, filters) {
    filters = filters || {};
    const key = db.version + '|' + JSON.stringify([filters.format || 'all', filters.t || '', filters.season || '', filters.team || '', filters.player || '']);
    if (aggCache.has(key) && aggCache.get(key).db === db) return aggCache.get(key).res;
    const idx = buildIndex(db);

    // 1. player x tournament lines
    const lineMap = new Map();
    for (const rec of db.records || []) {
      if (!passes(db, idx, rec, filters)) continue;
      const pk = idx.resolve(rec.p);
      const id = pk + '|' + rec.t;
      let L = lineMap.get(id);
      if (!L) {
        L = Object.assign(newAcc(), { key: pk, t: rec.t, impM: {}, matchIds: new Set(), teams: {} });
        lineMap.set(id, L);
      }
      if (rec.k === 'm') L.matchIds.add(rec.mt || rec.d || Math.random());
      else L.impM[rec.imp] = (L.impM[rec.imp] || 0) + (rec.m || 0);
      addInto(L, rec);
      if (rec.tm) {
        const ts = slugify(rec.tm);
        L.teams[ts] = (L.teams[ts] || 0) + (rec.m || 1);
      }
    }
    const lines = [];
    for (const L of lineMap.values()) {
      const impVals = Object.values(L.impM);
      L.m = (impVals.length ? Math.max.apply(null, impVals) : 0) + L.matchIds.size;
      L.team = Object.entries(L.teams).sort((a, b) => b[1] - a[1])[0];
      L.team = L.team ? L.team[0] : '';
      L.name = idx.nameOf[L.key] || L.key;
      L.tournament = idx.tById[L.t];
      delete L.impM; delete L.matchIds;
      lines.push(derive(L));
    }

    // 2. players
    const pMap = new Map();
    for (const L of lines) {
      let P = pMap.get(L.key);
      if (!P) {
        P = Object.assign(newAcc(), { key: L.key, name: L.name, m: 0, tournaments: new Set(), teamM: {}, formats: new Set(), lastT: null });
        pMap.set(L.key, P);
      }
      P.m += L.m;
      addInto(P, L);
      P.tournaments.add(L.t);
      if (L.tournament) P.formats.add(L.tournament.format);
      if (L.team) P.teamM[L.team] = (P.teamM[L.team] || 0) + L.m;
      if (!P.lastT || tournamentOrder(L.tournament) > tournamentOrder(P.lastT)) { P.lastT = L.tournament; P.lastTeam = L.team; }
    }
    const players = [];
    for (const P of pMap.values()) {
      const teamsSorted = Object.entries(P.teamM).sort((a, b) => b[1] - a[1]);
      P.team = P.lastTeam || (teamsSorted[0] ? teamsSorted[0][0] : '');
      P.teamName = idx.teamName[P.team] || '';
      P.teams = teamsSorted.map((x) => x[0]);
      P.tCount = P.tournaments.size;
      P.tournaments = Array.from(P.tournaments);
      P.formats = Array.from(P.formats);
      P.profile = (db.players || {})[P.key] || {};
      players.push(derive(P));
    }

    // 3. teams
    const tmMap = new Map();
    for (const L of lines) {
      if (!L.team) continue;
      let T = tmMap.get(L.team);
      if (!T) {
        T = Object.assign(newAcc(), { slug: L.team, name: idx.teamName[L.team] || L.team, players: new Set(), tournaments: new Set(), mByT: {} });
        tmMap.set(L.team, T);
      }
      addInto(T, L);
      T.players.add(L.key);
      T.tournaments.add(L.t);
      T.mByT[L.t] = Math.max(T.mByT[L.t] || 0, L.m);
    }
    const teams = [];
    for (const T of tmMap.values()) {
      T.m = Object.values(T.mByT).reduce((s, v) => s + v, 0);
      T.playerCount = T.players.size;
      T.players = Array.from(T.players);
      T.tCount = T.tournaments.size;
      T.tournaments = Array.from(T.tournaments);
      delete T.mByT;
      teams.push(derive(T));
    }
    teams.sort((a, b) => b.r - a.r);

    // 4. tournaments
    const tMap = new Map();
    for (const L of lines) {
      let S = tMap.get(L.t);
      if (!S) {
        S = Object.assign(newAcc(), { id: L.t, meta: L.tournament, players: 0, teams: new Set(), topBat: null, topBowl: null, mMax: 0 });
        tMap.set(L.t, S);
      }
      addInto(S, L);
      S.players++;
      if (L.team) S.teams.add(L.team);
      if (!S.topBat || L.r > S.topBat.r) S.topBat = L;
      if (L.w && (!S.topBowl || L.w > S.topBowl.w || (L.w === S.topBowl.w && (L.econ || 99) < (S.topBowl.econ || 99)))) S.topBowl = L;
    }
    const tournaments = [];
    for (const S of tMap.values()) {
      S.teamCount = S.teams.size;
      S.teams = Array.from(S.teams);
      tournaments.push(derive(S));
    }
    tournaments.sort((a, b) => (tournamentOrder(b.meta) > tournamentOrder(a.meta) ? 1 : -1));

    const totals = derive(newAcc());
    for (const L of lines) addInto(totals, L);
    derive(totals);
    totals.players = players.length;
    totals.tournaments = tournaments.length;
    totals.teams = teams.length;

    const res = { players, lines, teams, tournaments, totals, idx };
    if (aggCache.size > 60) aggCache.clear();
    aggCache.set(key, { db, res });
    return res;
  }

  /* ================================================================ */
  /* Leaderboards                                                      */
  /* ================================================================ */

  const fmt = {
    int: (v) => (v == null ? '–' : Math.round(v).toLocaleString('en-US')),
    d1: (v) => (v == null ? '–' : v.toFixed(1)),
    d2: (v) => (v == null ? '–' : v.toFixed(2)),
    pct: (v) => (v == null ? '–' : v.toFixed(1) + '%'),
    hs: (v, no) => (v == null ? '–' : v + (no ? '*' : '')),
    best: (w, r) => (w == null ? '–' : w + '/' + r),
    fast: (b, r) => (b == null ? '–' : (r ? r + ' (' + b + ')' : b + ' balls')),
    compact: (v) => {
      if (v == null) return '–';
      if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
      if (Math.abs(v) >= 1e4) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
      return Math.round(v).toLocaleString('en-US');
    },
  };

  /** Default qualification thresholds per format. */
  function defaultQual(format) {
    if (format === 'test') return { minInns: 5, minBalls: 300, minWkts: 6, minOvers: 40 };
    return { minInns: 4, minBalls: 30, minWkts: 4, minOvers: 6 };
  }

  // value: number used to rank; dir: 'desc' | 'asc'; source: 'players' | 'lines'
  const BOARDS = [
    { id: 'most-runs', field: 'r', group: 'Batting', label: 'Most runs', value: (p) => p.r, display: (p) => fmt.int(p.r), need: (p) => p.r > 0, tie: (p) => p.sr || 0, cols: 'bat' },
    { id: 'best-bat-avg', field: 'avg', group: 'Batting', label: 'Best batting average', value: (p) => p.avg, display: (p) => fmt.d2(p.avg), need: (p, q) => p.avg != null && p.bi >= q.minInns, qual: 'minInns', cols: 'bat' },
    { id: 'best-sr', field: 'sr', group: 'Batting', label: 'Best strike rate', value: (p) => p.sr, display: (p) => fmt.d2(p.sr), need: (p, q) => p.sr != null && p.b >= q.minBalls, qual: 'minBalls', cols: 'bat' },
    { id: 'highest-score', field: 'hs', group: 'Batting', label: 'Highest individual score', source: 'lines', value: (p) => (p.hs == null ? null : p.hs + (p.hsno ? 0.5 : 0)), display: (p) => fmt.hs(p.hs, p.hsno), need: (p) => p.hs != null && p.hs > 0, cols: 'hs' },
    { id: 'most-100s', field: 'c100', group: 'Batting', label: 'Most hundreds', value: (p) => p.c100, display: (p) => fmt.int(p.c100), need: (p) => p.c100 > 0, tie: (p) => p.r, cols: 'bat' },
    { id: 'most-50s', field: 'c50', group: 'Batting', label: 'Most fifties', value: (p) => p.c50, display: (p) => fmt.int(p.c50), need: (p) => p.c50 > 0, tie: (p) => p.r, cols: 'bat' },
    { id: 'most-30s', field: 'c30', group: 'Batting', label: 'Most thirties', value: (p) => p.c30, display: (p) => fmt.int(p.c30), need: (p) => p.c30 > 0, tie: (p) => p.r, cols: 'bat' },
    { id: 'most-6s', field: 'f6', group: 'Batting', label: 'Most sixes', value: (p) => p.f6, display: (p) => fmt.int(p.f6), need: (p) => p.f6 > 0, tie: (p) => p.sr || 0, cols: 'bat' },
    { id: 'most-4s', field: 'f4', group: 'Batting', label: 'Most fours', value: (p) => p.f4, display: (p) => fmt.int(p.f4), need: (p) => p.f4 > 0, tie: (p) => p.r, cols: 'bat' },
    { id: 'fastest-50', field: 'f50b', group: 'Batting', label: 'Fastest fifty', source: 'lines', dir: 'asc', value: (p) => p.f50b, display: (p) => fmt.fast(p.f50b, p.f50r), need: (p) => p.f50b > 0, cols: 'fast' },
    { id: 'most-wickets', field: 'w', group: 'Bowling', label: 'Most wickets', value: (p) => p.w, display: (p) => fmt.int(p.w), need: (p) => p.w > 0, tie: (p) => -(p.econ || 99), cols: 'bowl' },
    { id: 'best-bowl-avg', field: 'bavg', group: 'Bowling', label: 'Best bowling average', dir: 'asc', value: (p) => p.bavg, display: (p) => fmt.d2(p.bavg), need: (p, q) => p.bavg != null && p.w >= q.minWkts, qual: 'minWkts', cols: 'bowl' },
    { id: 'best-econ', field: 'econ', group: 'Bowling', label: 'Best economy', dir: 'asc', value: (p) => p.econ, display: (p) => fmt.d2(p.econ), need: (p, q) => p.econ != null && p.bb >= q.minOvers * 6, qual: 'minOvers', cols: 'bowl' },
    { id: 'best-bowl-sr', field: 'bsr', group: 'Bowling', label: 'Best bowling strike rate', dir: 'asc', value: (p) => p.bsr, display: (p) => fmt.d1(p.bsr), need: (p, q) => p.bsr != null && p.w >= q.minWkts, qual: 'minWkts', cols: 'bowl' },
    { id: 'best-figures', field: 'bbw', group: 'Bowling', label: 'Best bowling figures', source: 'lines', value: (p) => (p.bbw == null ? null : p.bbw * 1000 - p.bbr), display: (p) => fmt.best(p.bbw, p.bbr), need: (p) => p.bbw != null && p.bbw > 0, cols: 'best' },
    { id: 'most-3w', field: 'w3', group: 'Bowling', label: 'Most 3-wicket hauls', value: (p) => p.w3, display: (p) => fmt.int(p.w3), need: (p) => p.w3 > 0, tie: (p) => p.w, cols: 'bowl' },
    { id: 'most-5w', field: 'w5', group: 'Bowling', label: 'Most 5-wicket hauls', value: (p) => p.w5, display: (p) => fmt.int(p.w5), need: (p) => p.w5 > 0, tie: (p) => p.w, cols: 'bowl' },
    { id: 'most-maidens', field: 'md', group: 'Bowling', label: 'Most maidens', value: (p) => p.md, display: (p) => fmt.int(p.md), need: (p) => p.md > 0, tie: (p) => -(p.econ || 99), cols: 'bowl' },
    { id: 'most-dots', field: 'dots', group: 'Bowling', label: 'Most dot balls', value: (p) => p.dots, display: (p) => fmt.int(p.dots), need: (p) => p.dots > 0, tie: (p) => p.dotPct || 0, cols: 'bowl' },
    { id: 'best-dot-pct', field: 'dotPct', group: 'Bowling', label: 'Best dot-ball percentage', value: (p) => p.dotPct, display: (p) => fmt.pct(p.dotPct), need: (p, q) => p.dotPct != null && p.bb >= q.minOvers * 6, qual: 'minOvers', cols: 'bowl' },
    { id: 'most-catches', field: 'ct', group: 'Fielding', label: 'Most catches', value: (p) => p.ct, display: (p) => fmt.int(p.ct), need: (p) => p.ct > 0, cols: 'field' },
    { id: 'most-stumpings', field: 'st', group: 'Fielding', label: 'Most stumpings', value: (p) => p.st, display: (p) => fmt.int(p.st), need: (p) => p.st > 0, cols: 'field' },
    { id: 'most-runouts', field: 'ro', group: 'Fielding', label: 'Most run outs', value: (p) => p.ro, display: (p) => fmt.int(p.ro), need: (p) => p.ro > 0, cols: 'field' },
    { id: 'most-dismissals', field: 'dis', group: 'Fielding', label: 'Most fielding dismissals', value: (p) => p.dis, display: (p) => fmt.int(p.dis), need: (p) => p.dis > 0, cols: 'field' },
    { id: 'impact', field: 'impact', group: 'All-round', label: 'Impact points', value: (p) => p.impact, display: (p) => fmt.int(p.impact), need: (p) => p.impact > 0, cols: 'all', note: 'Impact points = runs + 20 per wicket + 10 per catch, stumping or run out.' },
    { id: 'most-pom', field: 'pom', group: 'All-round', label: 'Most player of the match awards', value: (p) => p.pom, display: (p) => fmt.int(p.pom), need: (p) => p.pom > 0, tie: (p) => p.impact, cols: 'all' },
  ];
  const BOARD_BY_ID = Object.fromEntries(BOARDS.map((b) => [b.id, b]));

  function leaderboard(agg, boardId, opts) {
    opts = opts || {};
    const b = BOARD_BY_ID[boardId];
    if (!b) return [];
    const q = Object.assign(defaultQual(opts.format), opts.qual || {});
    const src = b.source === 'lines' ? agg.lines : agg.players;
    const dir = b.dir === 'asc' ? 1 : -1;
    const rows = src.filter((p) => b.need(p, q) && b.value(p) != null);
    rows.sort((x, y) => {
      const d = (b.value(x) - b.value(y)) * dir;
      if (d) return d;
      if (b.tie) return b.tie(y) - b.tie(x);
      return String(x.name).localeCompare(String(y.name));
    });
    return opts.limit ? rows.slice(0, opts.limit) : rows;
  }

  /* ================================================================ */
  /* Import helpers                                                    */
  /* ================================================================ */

  function emptyDb() {
    return {
      schemaVersion: 1,
      version: 1,
      updatedAt: new Date().toISOString(),
      site: { title: 'Cricket Stats Hub', subtitle: 'Tournament and player statistics', org: '' },
      tournaments: [],
      imports: [],
      records: [],
      players: {},
      teams: {},
      aliases: {},
      media: { tournaments: {}, teams: {}, players: {}, site: {} },
    };
  }

  /** Applies one parsed file to a db object (mutates and returns it). */
  function applyImport(db, file, meta) {
    const importId = uid('imp');
    const res = normalizeRows(file.headers, file.rows, {
      mapping: file.mapping,
      layout: file.layout,
      importId,
      tournamentId: meta.tournamentId,
      defaultTeam: meta.defaultTeam,
    });
    db.imports.push({
      id: importId,
      fileName: file.name,
      tournamentId: meta.tournamentId,
      layout: file.layout,
      rows: res.records.length,
      importedAt: new Date().toISOString(),
      demo: Boolean(meta.demo),
    });
    for (const r of res.records) db.records.push(r);
    return { db, importId, count: res.records.length, warnings: res.warnings };
  }

  function removeImports(db, ids) {
    const set = new Set(ids);
    db.imports = db.imports.filter((i) => !set.has(i.id));
    db.records = db.records.filter((r) => !set.has(r.imp));
    return db;
  }

  return {
    slugify, playerKey, uid, parseCSV, toCSV, autoMap, detectLayout, normalizeRows,
    oversToBalls, ballsToOvers, parseBest, parseHS, parseFastest,
    FIELDS, FIELD_LABEL, BOARDS, BOARD_BY_ID, fmt, defaultQual,
    buildIndex, aggregate, leaderboard, emptyDb, applyImport, removeImports, derive,
  };
});
