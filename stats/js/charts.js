/**
 * Cricket Stats Hub - lightweight SVG charts (no dependencies)
 * hbar, columns and scatter, each with hover tooltips, keyboard focus and click-through.
 */
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Tooltip ---------------------------------------------------------- */
  let tip;
  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement('div');
    tip.className = 'tooltip';
    tip.setAttribute('role', 'status');
    document.body.appendChild(tip);
    return tip;
  }
  function showTip(html, x, y) {
    const t = ensureTip();
    t.innerHTML = html;
    t.classList.add('on');
    const pad = 14;
    const r = t.getBoundingClientRect();
    let left = x + pad, top = y + pad;
    if (left + r.width > window.innerWidth - 8) left = x - r.width - pad;
    if (top + r.height > window.innerHeight - 8) top = y - r.height - pad;
    t.style.left = Math.max(8, left) + 'px';
    t.style.top = Math.max(8, top) + 'px';
  }
  function hideTip() { if (tip) tip.classList.remove('on'); }
  window.addEventListener('scroll', hideTip, { passive: true });

  /* Helpers ---------------------------------------------------------- */
  function niceStep(range, count) {
    const raw = range / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }
  function ticks(min, max, count) {
    if (max === min) { max = min + 1; }
    const step = niceStep(max - min, count);
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const out = [];
    for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
    return { ticks: out, min: lo, max: hi };
  }
  function tickFmt(v) {
    const a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (a >= 1e4) return (v / 1e3).toFixed(0) + 'K';
    if (a >= 1000) return Math.round(v).toLocaleString('en-US');
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
  }
  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function text(parent, x, y, str, attrs) {
    const t = el('text', Object.assign({ x, y }, attrs || {}), parent);
    t.textContent = str;
    return t;
  }
  const measureCtx = document.createElement('canvas').getContext('2d');
  function textWidth(str, font) {
    measureCtx.font = font || '500 11.5px Manrope, system-ui, sans-serif';
    return measureCtx.measureText(str).width;
  }
  function fit(str, max, font) {
    str = String(str);
    if (textWidth(str, font) <= max) return str;
    while (str.length > 1 && textWidth(str + '…', font) > max) str = str.slice(0, -1);
    return str + '…';
  }
  /** Bar path: square at the baseline, 4px rounded data end. */
  function hbarPath(x0, y, w, h, r) {
    r = Math.min(r, w, h / 2);
    if (w <= 0) return '';
    return `M${x0},${y}H${x0 + w - r}Q${x0 + w},${y} ${x0 + w},${y + r}V${y + h - r}Q${x0 + w},${y + h} ${x0 + w - r},${y + h}H${x0}Z`;
  }
  function colPath(x, yBase, w, h, r) {
    r = Math.min(r, h, w / 2);
    if (h <= 0) return '';
    const top = yBase - h;
    return `M${x},${yBase}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${yBase}Z`;
  }

  function wire(node, item, svg) {
    node.classList.add('mark');
    if (item.label) node.setAttribute('aria-label', item.aria || item.label);
    node.setAttribute('tabindex', '0');
    node.setAttribute('role', item.href ? 'link' : 'img');
    const show = (e) => {
      if (!item.tip) return;
      const r = node.getBoundingClientRect();
      const x = e && e.clientX != null ? e.clientX : r.right;
      const y = e && e.clientY != null ? e.clientY : r.top;
      showTip(item.tip, x, y);
    };
    node.addEventListener('mousemove', show);
    node.addEventListener('focus', () => show(null));
    node.addEventListener('mouseleave', hideTip);
    node.addEventListener('blur', hideTip);
    if (item.href) {
      node.addEventListener('click', () => { hideTip(); location.hash = item.href; });
      node.addEventListener('keydown', (e) => { if (e.key === 'Enter') { hideTip(); location.hash = item.href; } });
    }
  }

  /** Re-renders on container resize. */
  function mount(container, draw) {
    if (!container) return;
    let last = 0;
    const run = () => {
      const w = Math.floor(container.clientWidth);
      if (!w || w === last) return;
      last = w;
      container.innerHTML = '';
      draw(w);
    };
    run();
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(() => requestAnimationFrame(run));
      ro.observe(container);
    }
  }

  function empty(container, msg) {
    container.innerHTML = `<div class="chart-empty">${esc(msg || 'Not enough data for this chart yet.')}</div>`;
  }

  /* Horizontal bar ranking --------------------------------------------
   * items: [{ label, sub, value, display, tip, href }]
   * opts:  { color, rowH, max }                                         */
  function hbar(container, items, opts) {
    opts = opts || {};
    if (!items || !items.length) return empty(container, opts.emptyText);
    mount(container, (W) => {
      const rowH = opts.rowH || 30;
      const barH = Math.min(14, rowH - 12);
      const valW = Math.max(44, ...items.map((d) => textWidth(String(d.display != null ? d.display : d.value), '700 12px Manrope') + 10));
      const labelW = Math.min(Math.max(110, W * 0.34), 200);
      const H = items.length * rowH + 4;
      const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': opts.aria || 'Bar chart' });
      const x0 = labelW + 10;
      const span = Math.max(10, W - x0 - valW);
      const max = opts.max || Math.max(...items.map((d) => d.value || 0)) || 1;
      el('line', { x1: x0, x2: x0, y1: 0, y2: H, class: 'axis-line' }, svg);
      items.forEach((d, i) => {
        const y = i * rowH;
        const cy = y + rowH / 2;
        const g = el('g', {}, svg);
        text(g, 0, cy + 4, fit(d.label, labelW - 4, '600 12px Manrope'), { class: 'lbl-ink' });
        const w = Math.max(2, (Math.max(0, d.value) / max) * span);
        el('path', { d: hbarPath(x0, cy - barH / 2, w, barH, 4), fill: d.color || opts.color || 'var(--s1)' }, g);
        text(g, x0 + w + 6, cy + 4, String(d.display != null ? d.display : d.value), { class: 'lbl-ink' });
        el('rect', { x: 0, y, width: W, height: rowH, class: 'hit' }, g);
        wire(g, d, svg);
      });
      container.appendChild(svg);
    });
  }

  /* Vertical columns ----------------------------------------------------
   * items: [{ label, value, display, tip, href }]
   * opts:  { color, height, yLabel }                                     */
  function columns(container, items, opts) {
    opts = opts || {};
    if (!items || !items.length) return empty(container, opts.emptyText);
    mount(container, (W) => {
      const H = opts.height || 240;
      const twoLine = items.some((d) => d.sub);
      const m = { t: 18, r: 8, b: twoLine ? 44 : 30, l: 44 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const vmax = Math.max(...items.map((d) => d.value || 0)) || 1;
      const sc = ticks(0, vmax, 4);
      const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': opts.aria || 'Column chart' });
      const y = (v) => m.t + ih - (v / sc.max) * ih;
      sc.ticks.forEach((t) => {
        el('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: t === 0 ? 'axis-line' : 'grid-line' }, svg);
        text(svg, m.l - 8, y(t) + 4, tickFmt(t), { 'text-anchor': 'end' });
      });
      const band = iw / items.length;
      const bw = Math.min(24, Math.max(6, band * 0.62));
      const showVals = band >= 30;
      const labelEvery = Math.max(1, Math.ceil(64 / band));
      items.forEach((d, i) => {
        const cx = m.l + band * i + band / 2;
        const h = Math.max(0, (d.value / sc.max) * ih);
        const g = el('g', {}, svg);
        el('path', { d: colPath(cx - bw / 2, m.t + ih, bw, Math.max(h, d.value > 0 ? 2 : 0), 4), fill: d.color || opts.color || 'var(--s1)' }, g);
        if (showVals && d.value > 0) text(g, cx, m.t + ih - h - 6, String(d.display != null ? d.display : d.value), { 'text-anchor': 'middle', class: 'lbl-ink' });
        if (i % labelEvery === 0) {
          text(g, cx, twoLine ? H - 24 : H - 10, fit(d.label, Math.max(band * labelEvery - 6, 30)), { 'text-anchor': 'middle' });
          if (d.sub) text(g, cx, H - 9, fit(d.sub, Math.max(band * labelEvery - 6, 30)), { 'text-anchor': 'middle' });
        }
        el('rect', { x: cx - band / 2, y: m.t, width: band, height: ih, class: 'hit' }, g);
        wire(g, d, svg);
      });
      container.appendChild(svg);
    });
  }

  /* Scatter with median reference lines ---------------------------------
   * points: [{ x, y, label, tip, href, score }]
   * opts: { xLabel, yLabel, height, color, quads: [tl,tr,bl,br], labelTop, xFmt, yFmt } */
  function scatter(container, points, opts) {
    opts = opts || {};
    if (!points || points.length < 3) return empty(container, opts.emptyText || 'Needs at least three qualified players.');
    mount(container, (W) => {
      const H = opts.height || 320;
      const m = { t: 16, r: 18, b: 40, l: 48 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
      const pad = (a, b) => (b - a) * 0.06 || 1;
      const sx = ticks(Math.min(...xs) - pad(Math.min(...xs), Math.max(...xs)), Math.max(...xs) + pad(Math.min(...xs), Math.max(...xs)), 5);
      const sy = ticks(Math.min(...ys) - pad(Math.min(...ys), Math.max(...ys)), Math.max(...ys) + pad(Math.min(...ys), Math.max(...ys)), 4);
      if (sx.min < 0 && Math.min(...xs) >= 0) sx.min = 0;
      if (sy.min < 0 && Math.min(...ys) >= 0) sy.min = 0;
      const X = (v) => m.l + ((v - sx.min) / (sx.max - sx.min)) * iw;
      const Y = (v) => m.t + ih - ((v - sy.min) / (sy.max - sy.min)) * ih;
      const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': opts.aria || 'Scatter chart' });
      sy.ticks.filter((t) => t >= sy.min && t <= sy.max).forEach((t) => {
        el('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), class: 'grid-line' }, svg);
        text(svg, m.l - 8, Y(t) + 4, (opts.yFmt || tickFmt)(t), { 'text-anchor': 'end' });
      });
      sx.ticks.filter((t) => t >= sx.min && t <= sx.max).forEach((t) => {
        text(svg, X(t), m.t + ih + 18, (opts.xFmt || tickFmt)(t), { 'text-anchor': 'middle' });
      });
      el('line', { x1: m.l, x2: W - m.r, y1: m.t + ih, y2: m.t + ih, class: 'axis-line' }, svg);
      el('line', { x1: m.l, x2: m.l, y1: m.t, y2: m.t + ih, class: 'axis-line' }, svg);
      text(svg, m.l + iw / 2, H - 4, opts.xLabel || '', { 'text-anchor': 'middle' });
      text(svg, 12, m.t + ih / 2, opts.yLabel || '', { 'text-anchor': 'middle', transform: `rotate(-90 12 ${m.t + ih / 2})` });

      const med = (arr) => { const s = arr.slice().sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
      const mx = med(xs), my = med(ys);
      el('line', { x1: X(mx), x2: X(mx), y1: m.t, y2: m.t + ih, class: 'median' }, svg);
      el('line', { x1: m.l, x2: W - m.r, y1: Y(my), y2: Y(my), class: 'median' }, svg);
      const boxes = [];
      if (opts.quads && W > 420) {
        const q = opts.quads;
        const quad = (str, x, y, anchor) => {
          if (!str) return;
          text(svg, x, y, str, { class: 'quad', 'text-anchor': anchor });
          const w = textWidth(str, '500 11px Manrope');
          const bx = anchor === 'end' ? x - w : x;
          boxes.push([bx - 2, y - 11, bx + w + 2, y + 3]);
        };
        quad(q[0], m.l + 8, m.t + 12, 'start');
        quad(q[1], W - m.r - 8, m.t + 12, 'end');
        quad(q[2], m.l + 8, m.t + ih - 8, 'start');
        quad(q[3], W - m.r - 8, m.t + ih - 8, 'end');
      }
      // Dots (draw lower scores first so leaders sit on top)
      const sorted = points.slice().sort((a, b) => (a.score || 0) - (b.score || 0));
      const g = el('g', {}, svg);
      sorted.forEach((p) => {
        const node = el('g', {}, g);
        el('circle', { cx: X(p.x), cy: Y(p.y), r: 5, fill: p.color || opts.color || 'var(--s1)', class: 'dot' }, node);
        el('circle', { cx: X(p.x), cy: Y(p.y), r: 11, class: 'hit' }, node);
        wire(node, p, svg);
      });
      // Selective direct labels for the top N, skipping collisions
      const top = points.slice().sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, opts.labelTop || 0);
      top.forEach((p) => {
        const str = p.short || p.label;
        const w = textWidth(str, '600 11.5px Manrope');
        let x = X(p.x) + 9, y = Y(p.y) + 4, anchor = 'start';
        if (x + w > W - m.r) { x = X(p.x) - 9; anchor = 'end'; }
        const bx = anchor === 'start' ? x : x - w;
        const box = [bx - 2, y - 11, bx + w + 2, y + 3];
        if (boxes.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) return;
        boxes.push(box);
        text(svg, x, y, str, { class: 'lbl-ink', 'text-anchor': anchor, 'pointer-events': 'none' });
      });
      container.appendChild(svg);
    });
  }

  window.Charts = { hbar, columns, scatter, showTip, hideTip, esc };
})();
