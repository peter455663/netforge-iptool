/* NETFORGE report engine — real multi-page PDF documents with zero dependencies.
   One template for every tool: masthead, section rules, fact grid, tables and
   page footers are identical everywhere; only the data changes.
   The generator writes a PDF 1.4 file by hand (base-14 fonts, WinAnsi), so the
   download is a genuine text PDF — selectable, searchable, multi-page — and not
   a screenshot of the screen. */
(function () {
  'use strict';

  const NF = (window.NF = window.NF || {});

  /* ------------------------------------------------------------- geometry */

  const PW = 595.28;          // A4 portrait, points
  const PH = 841.89;
  const M = 48;               // page margin
  const CW = PW - M * 2;      // content width
  const CONTENT_BOTTOM = 78;  // keep clear of the footer

  const C = {
    ink: [0.09, 0.12, 0.10],
    body: [0.17, 0.21, 0.19],
    muted: [0.44, 0.50, 0.46],
    rule: [0.80, 0.86, 0.82],
    soft: [0.93, 0.96, 0.93],
    green: [0.72, 0.95, 0.42],
    greenInk: [0.24, 0.40, 0.14],
  };

  /* -------------------------------------------------------------- text kit */

  // Helvetica advance widths for codes 32..126 (1/1000 em).
  const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];

  // Characters outside WinAnsi are transliterated so the PDF stays readable.
  const SPECIAL = {
    '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135,
    'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145,
    '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152,
    '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159,
    'ő': 246, 'Ő': 214, 'ű': 252, 'Ű': 220,   // double acute has no WinAnsi glyph
    '№': 35, '≤': 60, '≥': 62, '→': 62, '↗': 62, '↻': 62, '✓': 118, '✕': 120,
    '·': 183, '×': 215, '−': 45, '‑': 45, '−': 45, '′': 39, '″': 34,
  };

  function toBytes(str) {
    const out = [];
    for (const ch of String(str == null ? '' : str)) {
      const code = ch.codePointAt(0);
      if (code < 32) { out.push(32); continue; }
      if (code < 127) { out.push(code); continue; }
      if (SPECIAL[ch] !== undefined) { out.push(SPECIAL[ch]); continue; }
      if (code >= 160 && code <= 255) { out.push(code); continue; }
      if (code === 0x2212) { out.push(45); continue; }
      if (code > 255) {
        const base = ch.normalize ? ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : '';
        const ascii = base && base.codePointAt(0) < 127 ? base : '?';
        out.push(ascii.charCodeAt(0));
        continue;
      }
      out.push(63);
    }
    return out;
  }

  function textWidth(str, size, bold) {
    const bytes = toBytes(str);
    let w = 0;
    for (const code of bytes) {
      const adv = code >= 32 && code <= 126 ? WIDTHS[code - 32] : 556;
      w += adv;
    }
    return (w * (bold ? 1.05 : 1) * size) / 1000;
  }

  function pdfString(str) {
    const bytes = toBytes(str);
    let out = '';
    for (const code of bytes) {
      if (code === 40 || code === 41 || code === 92) out += '\\' + String.fromCharCode(code);
      else if (code < 32 || code > 126) out += '\\' + ('000' + code.toString(8)).slice(-3);
      else out += String.fromCharCode(code);
    }
    return '(' + out + ')';
  }

  const num = (v) => (Math.round(v * 100) / 100).toString();
  const color = (c, stroke) => num(c[0]) + ' ' + num(c[1]) + ' ' + num(c[2]) + (stroke ? ' RG' : ' rg');

  function truncate(str, size, maxWidth, bold) {
    const text = String(str == null ? '—' : str);
    if (textWidth(text, size, bold) <= maxWidth) return text;
    let cut = text;
    while (cut.length > 1 && textWidth(cut + '…', size, bold) > maxWidth) cut = cut.slice(0, -1);
    return cut + '…';
  }

  function wrap(str, size, maxWidth, bold) {
    const words = String(str == null ? '' : str).split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (const word of words) {
      const next = line ? line + ' ' + word : word;
      if (textWidth(next, size, bold) <= maxWidth || !line) {
        line = next;
      } else {
        lines.push(line);
        line = word;
      }
      // A single word longer than the column: hard-break it.
      while (textWidth(line, size, bold) > maxWidth && line.length > 1) {
        let cut = line.length;
        while (cut > 1 && textWidth(line.slice(0, cut), size, bold) > maxWidth) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }

  /* ------------------------------------------------------- vector graphics */

  function parseCssColor(value) {
    if (!value) return null;
    const s = String(value).trim();
    if (!s || s === 'none' || s === 'transparent') return null;
    const rgb = s.match(/^rgba?\(([^)]+)\)$/);
    if (rgb) {
      const parts = rgb[1].split(/[ ,/]+/).filter((x) => x !== '').map(Number);
      if (parts.length < 3) return null;
      if (parts.length > 3 && parts[3] === 0) return null;
      return [parts[0] / 255, parts[1] / 255, parts[2] / 255];
    }
    const hex = s.match(/^#([0-9a-f]{3,8})$/i);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      if (h.length < 6) return null;
      return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
    }
    return null;
  }

  /** SVG path data → absolute [m/l/c/z] commands (arcs become straight lines). */
  function parsePathData(d) {
    const tokens = String(d || '').match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
    const out = [];
    let i = 0, cmd = '', x = 0, y = 0, startX = 0, startY = 0, lastCtrl = null;
    const take = () => parseFloat(tokens[i++]);
    while (i < tokens.length) {
      if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
      if (!cmd) break;
      const up = cmd.toUpperCase();
      const rel = cmd !== up;
      if (up === 'M') {
        x = rel ? x + take() : take(); y = rel ? y + take() : take();
        startX = x; startY = y; out.push(['m', x, y]);
        cmd = rel ? 'l' : 'L'; lastCtrl = null;
      } else if (up === 'L') {
        x = rel ? x + take() : take(); y = rel ? y + take() : take(); out.push(['l', x, y]);
        lastCtrl = null;
      } else if (up === 'H') {
        x = rel ? x + take() : take(); out.push(['l', x, y]); lastCtrl = null;
      } else if (up === 'V') {
        y = rel ? y + take() : take(); out.push(['l', x, y]); lastCtrl = null;
      } else if (up === 'C' || up === 'S') {
        let x1, y1;
        if (up === 'C') {
          x1 = rel ? x + take() : take(); y1 = rel ? y + take() : take();
        } else if (lastCtrl) {
          x1 = 2 * x - lastCtrl[0]; y1 = 2 * y - lastCtrl[1];
        } else {
          x1 = x; y1 = y;
        }
        const x2 = rel ? x + take() : take(); const y2 = rel ? y + take() : take();
        const ex = rel ? x + take() : take(); const ey = rel ? y + take() : take();
        out.push(['c', x1, y1, x2, y2, ex, ey]);
        lastCtrl = [x2, y2]; x = ex; y = ey;
      } else if (up === 'Q' || up === 'T') {
        let qx, qy;
        if (up === 'Q') { qx = rel ? x + take() : take(); qy = rel ? y + take() : take(); }
        else if (lastCtrl) { qx = 2 * x - lastCtrl[0]; qy = 2 * y - lastCtrl[1]; }
        else { qx = x; qy = y; }
        const ex = rel ? x + take() : take(); const ey = rel ? y + take() : take();
        out.push(['c', x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey]);
        lastCtrl = [qx, qy]; x = ex; y = ey;
      } else if (up === 'A') {
        take(); take(); take(); take(); take();
        x = rel ? x + take() : take(); y = rel ? y + take() : take();
        out.push(['l', x, y]); lastCtrl = null;
      } else if (up === 'Z') {
        out.push(['z']); x = startX; y = startY; lastCtrl = null;
      } else {
        break;
      }
    }
    return out;
  }

  /** Read an inline SVG into plain shape records (viewBox coordinates). */
  function svgShapes(svg) {
    const rect = svg.getBoundingClientRect();
    const vb = String(svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number).filter((n) => !isNaN(n));
    const vx = vb.length === 4 ? vb[0] : 0;
    const vy = vb.length === 4 ? vb[1] : 0;
    const vw = vb.length === 4 ? vb[2] : rect.width || 640;
    const vh = vb.length === 4 ? vb[3] : rect.height || 240;
    const scale = rect.width ? vw / rect.width : 1;  // CSS px → viewBox units
    const shapes = [];
    const attr = (el, name) => parseFloat(el.getAttribute(name)) || 0;

    function walk(el) {
      const tag = el.tagName ? el.tagName.toLowerCase() : '';
      if (!tag || tag === 'title' || tag === 'desc' || tag === 'defs' || tag === 'style' || tag === 'clippath') return;
      let cs = null;
      try { cs = window.getComputedStyle(el); } catch (_) { cs = null; }
      if (cs) {
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return;
      }
      if (tag !== 'svg' && tag !== 'g') {
        const fill = cs ? parseCssColor(cs.fill) : null;
        const stroke = cs ? parseCssColor(cs.stroke) : null;
        const lw = cs ? (parseFloat(cs['strokeWidth'] || cs.strokeWidth) || 0) * scale : 0;
        if (tag === 'path') {
          const d = el.getAttribute('d');
          if (d) shapes.push({ type: 'path', d, fill, stroke, lw });
        } else if (tag === 'rect') {
          shapes.push({ type: 'rect', x: attr(el, 'x'), y: attr(el, 'y'), w: attr(el, 'width'), h: attr(el, 'height'), fill, stroke, lw });
        } else if (tag === 'circle') {
          shapes.push({ type: 'circle', cx: attr(el, 'cx'), cy: attr(el, 'cy'), r: attr(el, 'r'), fill, stroke, lw });
        } else if (tag === 'ellipse') {
          shapes.push({ type: 'ellipse', cx: attr(el, 'cx'), cy: attr(el, 'cy'), rx: attr(el, 'rx'), ry: attr(el, 'ry'), fill, stroke, lw });
        } else if (tag === 'line') {
          shapes.push({ type: 'line', x1: attr(el, 'x1'), y1: attr(el, 'y1'), x2: attr(el, 'x2'), y2: attr(el, 'y2'), stroke: stroke || [0.5, 0.55, 0.52], lw: lw || 0.5 });
        } else if (tag === 'polyline' || tag === 'polygon') {
          const pts = String(el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number).filter((n) => !isNaN(n));
          if (pts.length >= 4) shapes.push({ type: 'poly', pts, close: tag === 'polygon', fill, stroke, lw });
        } else if (tag === 'text') {
          const text = (el.textContent || '').trim();
          const size = cs ? (parseFloat(cs.fontSize) || 9) * scale : 9;
          if (text) shapes.push({ type: 'text', x: attr(el, 'x'), y: attr(el, 'y'), text, size, fill: fill || [0.28, 0.33, 0.30], anchor: (cs && cs.textAnchor) || 'start' });
        }
      }
      if (tag === 'svg' || tag === 'g') Array.from(el.children || []).forEach(walk);
    }

    walk(svg);
    return { shapes, vx, vy, vw, vh };
  }

  /** Every chart, map and graph inside a rendered panel, ready for the report. */
  NF.pdfVisuals = function (root) {
    const host = typeof root === 'string' ? document.querySelector(root) : root;
    const blocks = [];
    if (!host) return blocks;
    Array.from(host.querySelectorAll('svg')).forEach((svg) => {
      if (svg.parentElement && svg.parentElement.closest('svg')) return;      // nested icon
      const box = svg.getBoundingClientRect();
      if (box.width < 80 || box.height < 34) return;                          // decorative glyph
      let captured;
      try { captured = svgShapes(svg); } catch (_) { return; }
      if (!captured.shapes.length) return;
      const holder = svg.closest('.nf-world-map, .nf-map, .nf-chart, .nf-graph, .panel') || svg.parentElement;
      let background = null;
      try { background = parseCssColor(window.getComputedStyle(holder).backgroundColor); } catch (_) {}
      const label = svg.closest('.nf-world-map, .nf-map') ? 'World map'
        : svg.closest('.nf-graph') ? 'Relationship graph'
          : svg.classList.contains('nf-chart') ? 'Chart'
            : (svg.getAttribute('aria-label') || 'Visual');
      blocks.push({
        type: 'graphic',
        title: label,
        width: captured.vw, height: captured.vh, vx: captured.vx, vy: captured.vy,
        background, shapes: captured.shapes,
      });
    });
    return blocks;
  };

  /** Standalone world map graphic (no tiles, no network) for location reports. */
  NF.pdfWorldMapGraphic = function (points, opts) {
    const o = opts || {};
    const path = window.NF_WORLD_PATH;
    if (!path) return null;
    const W = 720, H = 360;
    const shapes = [
      { type: 'rect', x: 0, y: 0, w: W, h: H, fill: [0.965, 0.975, 0.968], stroke: null, lw: 0 },
      { type: 'path', d: path, fill: [0.815, 0.865, 0.835], stroke: [0.56, 0.63, 0.59], lw: 0.5 },
    ];
    const valid = (points || []).filter((p) => p && !isNaN(p.lat) && !isNaN(p.lon) && Math.abs(Number(p.lat)) <= 90 && Math.abs(Number(p.lon)) <= 180);
    valid.forEach((p) => {
      const x = ((Number(p.lon) + 180) / 360) * W;
      const y = ((90 - Number(p.lat)) / 180) * H;
      shapes.push({ type: 'circle', cx: x, cy: y, r: 5, fill: [0.13, 0.45, 0.26], stroke: [1, 1, 1], lw: 0.9 });
      if (p.label) {
        const label = String(p.label);
        // Keep the caption on the page when the point sits near the right edge.
        const flip = x + 7 + label.length * 5.7 > W - 4;
        shapes.push({ type: 'text', x: flip ? x - 7 : x + 7, y: Math.max(9, Math.min(H - 4, y + 3.2)), text: label, size: 9.5, fill: [0.16, 0.22, 0.18], anchor: flip ? 'end' : 'start' });
      }
    });
    return { type: 'graphic', title: o.title || 'Location map', width: W, height: H, vx: 0, vy: 0, background: null, shapes };
  };

  /* ------------------------------------------------------------- document */

  function build(spec) {
    const s = spec || {};
    const title = String(s.title || 'NETFORGE report');
    const subtitle = s.subtitle ? String(s.subtitle) : '';
    const meta = s.meta || {};
    const stamp = meta.generatedAt ? new Date(meta.generatedAt) : new Date();
    const stampText = isNaN(stamp.getTime()) ? String(meta.generatedAt) : formatStamp(stamp);
    const pages = [];
    let cur = null;
    let y = 0;

    function startPage(first) {
      cur = { ops: [] };
      pages.push(cur);
      if (first) {
        cur.ops.push(color(C.ink) + ' ' + num(0) + ' ' + num(PH - 40) + ' ' + num(PW) + ' 40 re f');
        write(M, PH - 26, 'NETFORGE', 15, 'F2', C.green, null, 1.4);
        write(PW - M, PH - 25, 'NETWORK INTELLIGENCE REPORT', 7, 'F2', [0.70, 0.78, 0.72], 'right', 1.1);
        y = PH - 66;
        y = titleBlock(y);
      } else {
        write(M, PH - 30, 'NETFORGE', 7.5, 'F2', C.ink, null, 1.2);
        write(M + 44, PH - 30, '·  ' + truncate(title, 7.5, CW - 150, false), 7.5, 'F1', C.muted);
        rule(PH - 39);
        y = PH - 58;
      }
    }

    function titleBlock(startY) {
      const lines = wrap(title, 20, CW - 10, true).slice(0, 3);
      let ty = startY;
      for (const line of lines) { write(M, ty, line, 20, 'F2', C.ink); ty -= 24; }
      if (subtitle) {
        for (const line of wrap(subtitle, 9.2, CW - 24, false).slice(0, 3)) {
          write(M, ty + 4, line, 9.2, 'F1', C.body);
          ty -= 13;
        }
      }
      ty -= 3;
      const bits = ['Generated ' + stampText];
      if (meta.tool) bits.push(String(meta.tool));
      if (meta.target) bits.push('Target ' + String(meta.target));
      if (meta.source) bits.push('Source ' + String(meta.source));
      write(M, ty, truncate(bits.join('   ·   '), 7.4, CW, false), 7.4, 'F1', C.muted);
      ty -= 10;
      rule(ty);
      return ty - 22;
    }

    function rule(yPos) {
      cur.ops.push(color(C.rule, true) + ' 0.6 w ' + num(M) + ' ' + num(yPos) + ' m ' + num(PW - M) + ' ' + num(yPos) + ' l S');
    }

    function box(x, yPos, w, h, fill) {
      if (fill) cur.ops.push(color(fill) + ' ' + num(x) + ' ' + num(yPos) + ' ' + num(w) + ' ' + num(h) + ' re f');
      cur.ops.push(color(C.rule, true) + ' 0.5 w ' + num(x) + ' ' + num(yPos) + ' ' + num(w) + ' ' + num(h) + ' re S');
    }

    function write(x, yPos, str, size, font, col, align, spacing) {
      const text = String(str == null ? '' : str);
      const tracked = textWidth(text, size, font === 'F2') + (spacing ? spacing * toBytes(text).length : 0);
      let px = x;
      if (align === 'right') px = x - tracked;
      else if (align === 'center') px = x - tracked / 2;
      // Character spacing lives in the text state, so it must be reset on every
      // run; otherwise a letter-spaced label widens every later line.
      cur.ops.push(color(col || C.ink) + ' BT /' + font + ' ' + num(size) + ' Tf ' +
        num(spacing || 0) + ' Tc ' + num(px) + ' ' + num(yPos) + ' Td ' + pdfString(text) + ' Tj ET');
    }

    function ensure(h) {
      if (y - h < CONTENT_BOTTOM) { startPage(false); return true; }
      return false;
    }

    /* -------------------------------------------------------- block render */

    function section(label, note) {
      ensure(38);
      y -= 4;
      cur.ops.push(color(C.green) + ' ' + num(M) + ' ' + num(y - 7) + ' 7 7 re f');
      write(M + 12, y - 6, truncate(String(label).toUpperCase(), 8.2, CW - 130, true), 8.2, 'F2', C.ink, null, 0.7);
      if (note) write(PW - M, y - 6, truncate(String(note), 7, 120, false), 7, 'F1', C.muted, 'right');
      y -= 14;
      rule(y);
      y -= 12;
    }

    function facts(pairs) {
      const colW = (CW - 8) / 2;
      let i = 0;
      while (i < pairs.length) {
        ensure(34);
        const row = pairs.slice(i, i + 2);
        row.forEach((pair, c) => {
          const x = M + c * (colW + 8);
          box(x, y - 26, colW, 26);
          write(x + 7, y - 10, truncate(pair[0].toUpperCase(), 6, colW - 14, true), 6, 'F2', C.muted, null, 0.5);
          const value = pair[1] === null || pair[1] === undefined || pair[1] === '' ? '—' : pair[1];
          const size = String(value).length > 44 ? 7.4 : 8.6;
          write(x + 7, y - 21, truncate(value, size, colW - 14, false), size, 'F1', C.body);
        });
        y -= 31;
        i += 2;
      }
      y -= 4;
    }

    function table(columns, rows) {
      const cols = columns.slice(0, 8);
      if (!cols.length) return;
      const widths = fitWidths(cols, rows, CW);
      const header = () => {
        cur.ops.push(color(C.soft) + ' ' + num(M) + ' ' + num(y - 15) + ' ' + num(CW) + ' 15 re f');
        let x = M;
        cols.forEach((col, i) => {
          write(x + 4, y - 10, truncate(String(col.title || col).toUpperCase(), 6.6, widths[i] - 8, true), 6.6, 'F2', C.ink, null, 0.4);
          x += widths[i];
        });
        cur.ops.push(color(C.rule, true) + ' 0.5 w ' + num(M) + ' ' + num(y - 15) + ' m ' + num(PW - M) + ' ' + num(y - 15) + ' l S');
        y -= 15;
      };
      ensure(32);
      header();
      rows.forEach((row, idx) => {
        if (ensure(15)) header();
        if (idx % 2 === 1) cur.ops.push(color([0.975, 0.985, 0.975]) + ' ' + num(M) + ' ' + num(y - 15) + ' ' + num(CW) + ' 15 re f');
        let x = M;
        cols.forEach((col, i) => {
          const raw = typeof row === 'object' && row !== null ? row[col.key] : (i === 0 ? row : '');
          const value = raw === null || raw === undefined ? '—' : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
          write(x + 4, y - 10, truncate(value, 7, widths[i] - 8, false), 7, 'F1', C.body);
          x += widths[i];
        });
        y -= 15;
      });
      y -= 8;
    }

    function fitWidths(cols, rows, total) {
      const weights = cols.map((col, i) => {
        let widest = textWidth(String(col.title || col).toUpperCase(), 6.6, true);
        for (const row of rows.slice(0, 40)) {
          const raw = row && row[col.key];
          const value = raw === null || raw === undefined ? '' : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
          widest = Math.max(widest, textWidth(value, 7, false));
        }
        return Math.min(Math.max(widest, 42), 220) + (i === 0 ? 12 : 0);
      });
      const sum = weights.reduce((a, b) => a + b, 0) || 1;
      const widths = weights.map((w) => (w / sum) * total);
      // Guarantee a readable minimum, then re-balance the overflow.
      let over = 0;
      widths.forEach((w, i) => { if (w < 52) { over += 52 - w; widths[i] = 52; } });
      if (over) {
        const wide = widths.map((w, i) => [w, i]).filter(([w]) => w > 60).sort((a, b) => b[0] - a[0]);
        for (const [w, i] of wide) {
          if (over <= 0) break;
          const take = Math.min(over, w - 60);
          widths[i] -= take;
          over -= take;
        }
      }
      return widths;
    }

    function paragraph(text, opts) {
      const o = opts || {};
      const size = o.size || 8.4;
      const lines = wrap(text, size, CW, false);
      for (const line of lines) {
        ensure(size + 5);
        write(M, y - size, line, size, 'F1', C.body);
        y -= size + 3.6;
      }
      y -= 4;
    }

    function pre(text) {
      const size = 7;
      const lines = String(text).replace(/\t/g, '    ').split(/\r?\n/);
      for (const line of lines) {
        ensure(size + 4.5);
        write(M, y - size, truncate(line, size, CW, false), size, 'F4', C.body);
        y -= size + 3.6;
      }
      y -= 4;
    }

    function note(text) {
      const size = 7.6;
      const lines = wrap(text, size, CW - 18, false);
      const height = lines.length * (size + 3) + 10;
      if (height > PH - 160) { paragraph(text, { size: size }); return; }
      ensure(height + 6);
      cur.ops.push(color([0.955, 0.975, 0.945]) + ' ' + num(M) + ' ' + num(y - height) + ' ' + num(CW) + ' ' + num(height) + ' re f');
      cur.ops.push(color(C.green, true) + ' 2 w ' + num(M) + ' ' + num(y - height) + ' m ' + num(M) + ' ' + num(y) + ' l S');
      let ly = y - 9;
      for (const line of lines) { write(M + 10, ly, line, size, 'F1', C.muted); ly -= size + 3; }
      y -= height + 8;
    }

    function hero(block) {
      ensure(64);
      const label = String(block.label || 'TARGET').toUpperCase();
      write(M, y - 8, truncate(label, 6.6, CW, true), 6.6, 'F2', C.muted, null, 0.6);
      const value = String(block.value == null ? '—' : block.value);
      const size = Math.max(15, Math.min(26, (140 / Math.max(1, textWidth(value, 26, true))) * 26));
      write(M, y - 32, truncate(value, size, CW, true), size, 'F2', C.ink);
      if (block.note) write(M, y - 45, truncate(block.note, 8, CW, false), 8, 'F1', C.muted);
      y -= 58;
      rule(y);
      y -= 16;
    }

    /** Charts, maps and graphs are redrawn as PDF vectors (not pasted images). */
    function graphic(block) {
      const bw = Number(block.width) || 640;
      const bh = Number(block.height) || 240;
      const s = Math.min(CW / bw, 300 / bh);
      const w = bw * s;
      const h = bh * s;
      ensure(h + 18);
      const x0 = M;
      const top = y;
      const vx = Number(block.vx) || 0;
      const vy = Number(block.vy) || 0;
      const TX = (v) => x0 + (v - vx) * s;
      const TY = (v) => top - (v - vy) * s;
      if (block.background) cur.ops.push(color(block.background) + ' ' + num(x0) + ' ' + num(top - h) + ' ' + num(w) + ' ' + num(h) + ' re f');
      cur.ops.push(color(C.rule, true) + ' 0.5 w ' + num(x0) + ' ' + num(top - h) + ' ' + num(w) + ' ' + num(h) + ' re S');
      cur.ops.push('1 J 1 j');

      const paint = (shape, closed) => {
        const fill = shape.fill;
        const stroke = shape.stroke;
        if (!fill && !stroke) return;
        cur.ops.push((fill ? color(fill) : '0.5 0.5 0.5 rg') + ' ' +
          (stroke ? color(stroke, true) : color(fill, true)) + ' ' +
          num(Math.max(0.3, (shape.lw || 0.6) * s)) + ' w');
        cur.ops.push(closed ? (fill && stroke ? 'B' : fill ? 'f' : 'S') : (fill ? 'f' : 'S'));
      };

      for (const shape of block.shapes || []) {
        if (!shape) continue;
        if (shape.type === 'rect') {
          cur.ops.push(num(TX(shape.x)) + ' ' + num(TY(shape.y + shape.h)) + ' ' + num(shape.w * s) + ' ' + num(shape.h * s) + ' re');
          paint(shape, true);
        } else if (shape.type === 'circle' || shape.type === 'ellipse') {
          const cx = TX(shape.cx);
          const cy = TY(shape.cy);
          const rx = Math.max(0.2, (shape.r !== undefined ? shape.r : shape.rx) * s);
          const ry = Math.max(0.2, (shape.r !== undefined ? shape.r : shape.ry) * s);
          const k = 0.5523;
          cur.ops.push(num(cx + rx) + ' ' + num(cy) + ' m');
          cur.ops.push(num(cx + rx) + ' ' + num(cy + ry * k) + ' ' + num(cx + rx * k) + ' ' + num(cy + ry) + ' ' + num(cx) + ' ' + num(cy + ry) + ' c');
          cur.ops.push(num(cx - rx * k) + ' ' + num(cy + ry) + ' ' + num(cx - rx) + ' ' + num(cy + ry * k) + ' ' + num(cx - rx) + ' ' + num(cy) + ' c');
          cur.ops.push(num(cx - rx) + ' ' + num(cy - ry * k) + ' ' + num(cx - rx * k) + ' ' + num(cy - ry) + ' ' + num(cx) + ' ' + num(cy - ry) + ' c');
          cur.ops.push(num(cx + rx * k) + ' ' + num(cy - ry) + ' ' + num(cx + rx) + ' ' + num(cy - ry * k) + ' ' + num(cx + rx) + ' ' + num(cy) + ' c');
          cur.ops.push('h');
          paint(shape, true);
        } else if (shape.type === 'line') {
          cur.ops.push(num(TX(shape.x1)) + ' ' + num(TY(shape.y1)) + ' m ' + num(TX(shape.x2)) + ' ' + num(TY(shape.y2)) + ' l');
          paint({ fill: null, stroke: shape.stroke || [0.5, 0.55, 0.52], lw: shape.lw || 0.5 }, false);
        } else if (shape.type === 'poly') {
          const pts = shape.pts || [];
          if (pts.length < 4) continue;
          cur.ops.push(num(TX(pts[0])) + ' ' + num(TY(pts[1])) + ' m');
          for (let i = 2; i + 1 < pts.length; i += 2) cur.ops.push(num(TX(pts[i])) + ' ' + num(TY(pts[i + 1])) + ' l');
          if (shape.close) cur.ops.push('h');
          paint(shape, !!shape.close);
        } else if (shape.type === 'path') {
          const cmds = parsePathData(shape.d);
          if (!cmds.length) continue;
          for (const cmd of cmds) {
            if (cmd[0] === 'm') cur.ops.push(num(TX(cmd[1])) + ' ' + num(TY(cmd[2])) + ' m');
            else if (cmd[0] === 'l') cur.ops.push(num(TX(cmd[1])) + ' ' + num(TY(cmd[2])) + ' l');
            else if (cmd[0] === 'c') cur.ops.push(num(TX(cmd[1])) + ' ' + num(TY(cmd[2])) + ' ' + num(TX(cmd[3])) + ' ' + num(TY(cmd[4])) + ' ' + num(TX(cmd[5])) + ' ' + num(TY(cmd[6])) + ' c');
            else if (cmd[0] === 'z') cur.ops.push('h');
          }
          paint(shape, true);
        } else if (shape.type === 'text') {
          const size = Math.max(4, Math.min(13, (shape.size || 8) * s));
          write(TX(shape.x), TY(shape.y), truncate(shape.text, size, CW, false), size, 'F1', shape.fill || C.body,
            shape.anchor === 'middle' ? 'center' : shape.anchor === 'end' ? 'right' : undefined);
        }
      }
      y = top - h - 12;
    }

    /* ---------------------------------------------------------------- body */

    startPage(true);

    if (!(s.sections || []).length) {
      y -= 6;
      paragraph('No data was recorded for this report.');
    }

    for (const block of s.sections || []) {
      if (!block) continue;
      if (block.type === 'hero') hero(block);
      else if (block.type === 'facts') {
        if (block.title) section(block.title, block.note);
        facts(block.facts || []);
      } else if (block.type === 'table') {
        section(block.title || 'Records', (block.rows || []).length + ' row' + ((block.rows || []).length === 1 ? '' : 's'));
        table(block.columns || [], block.rows || []);
      } else if (block.type === 'text') {
        if (block.title) section(block.title, block.note);
        if (block.mono) pre(block.body || '');
        else paragraph(block.body || '');
      } else if (block.type === 'graphic') {
        section(block.title || 'Visual', 'vector drawing');
        graphic(block);
      } else if (block.type === 'note') {
        note(block.body || '');
      } else if (block.type === 'section') {
        section(block.title || '', block.note);
      }
    }

    if (s.footnote) {
      y -= 4;
      note(s.footnote);
    }

    /* -------------------------------------------------------------- chrome */

    const total = pages.length;
    pages.forEach((page, index) => {
      const saved = cur;
      cur = page;
      cur.ops.push(color(C.rule, true) + ' 0.6 w ' + num(M) + ' 50 m ' + num(PW - M) + ' 50 l S');
      write(M, 38, 'NETFORGE · network workbench · report generated ' + stampText, 6.6, 'F1', C.muted);
      write(PW - M, 38, 'PAGE ' + (index + 1) + ' / ' + total, 6.8, 'F2', C.ink, 'right', 0.6);
      write(M, 28, 'Values were measured or calculated at generation time. Re-check time-sensitive data before relying on it.', 6.2, 'F1', [0.56, 0.61, 0.57]);
      cur = saved;
    });

    return serialize(pages);
  }

  function formatStamp(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
      ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  /* ------------------------------------------------------------- serialize */

  function serialize(pages) {
    const FONTS = [
      ['F1', 'Helvetica'], ['F2', 'Helvetica-Bold'], ['F3', 'Helvetica-Oblique'], ['F4', 'Courier'],
    ];
    const fontIds = {};
    FONTS.forEach(([key], i) => { fontIds[key] = 3 + i; });
    const firstPageId = 3 + FONTS.length;
    const chunks = [];
    let size = 0;
    const offsets = {};

    const put = (text) => { chunks.push(text); size += text.length; };
    const object = (id, body) => { offsets[id] = size; put(id + ' 0 obj\n' + body + '\nendobj\n'); };

    put('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');

    const kids = pages.map((_, i) => (firstPageId + i * 2) + ' 0 R').join(' ');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, '<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>');

    FONTS.forEach(([key, base], i) => {
      const encoding = key === 'F4' ? ' /Encoding /WinAnsiEncoding' : ' /Encoding /WinAnsiEncoding';
      object(3 + i, '<< /Type /Font /Subtype /Type1 /BaseFont /' + base + encoding + ' >>');
    });

    const fontDict = FONTS.map(([key]) => '/' + key + ' ' + fontIds[key] + ' 0 R').join(' ');
    const resources = '<< /Font << ' + fontDict + ' >> /ProcSet [/PDF /Text] >>';

    pages.forEach((page, index) => {
      const pageId = firstPageId + index * 2;
      const contentId = pageId + 1;
      const stream = page.ops.join('\n');
      object(pageId, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + num(PW) + ' ' + num(PH) + '] /Resources ' + resources + ' /Contents ' + contentId + ' 0 R >>');
      object(contentId, '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
    });

    const total = firstPageId + pages.length * 2;
    const xrefOffset = size;
    put('xref\n0 ' + total + '\n');
    put('0000000000 65535 f \n');
    for (let i = 1; i < total; i++) {
      const offset = offsets[i] || 0;
      put(String(offset).padStart(10, '0') + ' 00000 n \n');
    }
    put('trailer\n<< /Size ' + total + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF\n');

    const text = chunks.join('');
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
    return { bytes, blob: new Blob([bytes], { type: 'application/pdf' }), pages: pages.length };
  }

  /* -------------------------------------------------- generic data → spec */

  function fmtValue(v) {
    if (v === null || v === undefined) return '—';
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    if (Array.isArray(v)) return v.length ? v.map(fmtValue).join(', ') : '—';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  function label(key) {
    if (NF.fmt && NF.fmt.label) return NF.fmt.label(key);
    return String(key).replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  }

  function columnsFor(rows) {
    const keys = [];
    rows.slice(0, 40).forEach((row) => {
      Object.keys(row || {}).forEach((k) => { if (!keys.includes(k) && keys.length < 8) keys.push(k); });
    });
    return keys.map((k) => ({ key: k, title: label(k) }));
  }

  function describe(data, out, depth, title) {
    if (data === null || data === undefined) return out;
    if (Array.isArray(data)) {
      if (!data.length) return out;
      if (typeof data[0] !== 'object' || data[0] === null) {
        out.push({ type: 'facts', title: title || 'Records', facts: data.slice(0, 40).map((v, i) => ['#' + (i + 1), fmtValue(v)]) });
        return out;
      }
      out.push({ type: 'table', title: title || 'Records', columns: columnsFor(data), rows: data.slice(0, 200) });
      return out;
    }
    if (typeof data !== 'object') {
      out.push({ type: 'text', title: title || 'Output', body: String(data) });
      return out;
    }

    const scalars = [];
    const arrays = [];
    const objects = [];
    for (const [k, v] of Object.entries(data)) {
      if (v === null || typeof v !== 'object') scalars.push([label(k), fmtValue(v)]);
      else if (Array.isArray(v)) {
        if (v.length && typeof v[0] === 'object' && v[0] !== null) arrays.push([k, v]);
        else scalars.push([label(k), v.length ? v.map(fmtValue).join(', ') : '—']);
      } else objects.push([k, v]);
    }
    if (scalars.length) out.push({ type: 'facts', title: title || 'Summary', facts: scalars.slice(0, 30) });
    for (const [k, rows] of arrays) out.push({ type: 'table', title: title && depth ? label(k) : label(k), columns: columnsFor(rows), rows: rows.slice(0, 200) });
    for (const [k, obj] of objects) {
      if (depth >= 3) {
        out.push({ type: 'text', title: label(k), body: JSON.stringify(obj, null, 2), mono: true });
      } else {
        describe(obj, out, depth + 1, label(k));
      }
    }
    return out;
  }

  NF.pdfSpec = function (title, data, extra) {
    const e = extra || {};
    const sections = [];
    if (e.hero) sections.push({ type: 'hero', label: e.hero.label, value: e.hero.value, note: e.hero.note });
    if (e.map && NF.pdfWorldMapGraphic) {
      const map = NF.pdfWorldMapGraphic(e.map.points, e.map);
      if (map) sections.push(map);
    }
    if (e.lead) sections.push({ type: 'text', body: e.lead });
    describe(data, sections, 0, e.summaryTitle || null);
    if (e.extra) describe(e.extra, sections, 0, 'Additional data');
    return {
      title: title || 'NETFORGE report',
      subtitle: e.subtitle,
      meta: {
        tool: e.tool, target: e.target, source: e.source,
        generatedAt: e.generatedAt || new Date().toISOString(),
      },
      sections: sections,
      footnote: e.footnote,
    };
  };

  NF.pdfBuild = build;

  NF.pdfSave = function (spec) {
    const doc = build(spec);
    const name = (NF.safeName ? NF.safeName(spec.title || 'netforge-report') : 'netforge-report') + '.pdf';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(doc.blob);
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    if (NF.toast) NF.toast('PDF report downloaded · ' + doc.pages + ' page' + (doc.pages === 1 ? '' : 's'));
    return doc;
  };

  /* Legacy print fallback (kept only for exotic payloads and blocked pop-ups). */
  function printFallback(title, html) {
    const w = window.open('', '_blank');
    if (!w) { if (NF.toast) NF.toast('Allow pop-ups to save the report'); return; }
    w.document.write('<!doctype html><meta charset="utf-8"><title>' + String(title).replace(/[<>&]/g, '') + '</title>' +
      '<style>body{font:12px/1.6 system-ui,sans-serif;margin:24px;color:#16201a}h1{font-size:20px}h2{font-size:13px;border-bottom:1px solid #cdd9d1;padding-bottom:3px}</style>' +
      '<h1>' + String(title).replace(/[<>&]/g, '') + '</h1>' + html);
    w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch (_) {} }, 400);
  }

  /** Unified entry point used by every page and tool. */
  NF.exportPDF = function (title, payload, extra) {
    const e = extra || {};
    try {
      if (typeof payload === 'string' && /^\s*</.test(payload)) { printFallback(title, payload); return; }
      const spec = (payload && typeof payload === 'object' && !Array.isArray(payload) && payload.sections)
        ? payload
        : NF.pdfSpec(title, payload === undefined || payload === null ? {} : payload, e);
      if (e.panelId) placeVisuals(spec, NF.pdfVisuals(e.panelId));
      NF.pdfSave(spec);
    } catch (err) {
      if (window.console) console.error('[NETFORGE] PDF generation failed', err);
      if (NF.toast) NF.toast('PDF generation failed: ' + err.message);
    }
  };

  /** Read the rendered result panel back into report sections (labels, facts, tables). */
  NF.pdfScrape = function (container) {
    const root = typeof container === 'string' ? document.querySelector(container) : container;
    const sections = [];
    if (!root) return sections;
    let facts = [];
    let currentTitle = '';
    let currentNote = '';
    const flush = () => {
      if (!facts.length) return;
      sections.push({ type: 'facts', title: currentTitle || 'Result', facts: facts.slice(0, 120), note: currentNote || undefined });
      facts = [];
      currentNote = '';
    };
    const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
    root.querySelectorAll('.nf-sub, .nf-kv > div, .nf-stats > div, table, pre, .nf-note').forEach((el) => {
      if (el.closest('pre') && !el.matches('pre')) return;
      if (el.matches('.nf-sub')) {
        flush();
        currentTitle = text(el).slice(0, 90);
        return;
      }
      if (el.matches('.nf-kv > div, .nf-stats > div')) {
        const label = text(el.querySelector('span')) || text(el.querySelector('b'));
        const value = text(el.querySelector('strong')) || text(el);
        if (label && value && value !== label) facts.push([label.slice(0, 60), value.slice(0, 300)]);
        return;
      }
      if (el.matches('table')) {
        flush();
        const head = Array.from(el.querySelectorAll('thead th')).map(text).filter(Boolean);
        const rows = Array.from(el.querySelectorAll('tbody tr'))
          .map((tr) => Array.from(tr.children).map(text))
          .filter((cells) => cells.length);
        if (!rows.length) return;
        if (head.length) {
          sections.push({
            type: 'table',
            title: currentTitle || 'Table',
            columns: head.slice(0, 8).map((h, i) => ({ key: 'c' + i, title: h })),
            rows: rows.slice(0, 200).map((cells) => Object.fromEntries(cells.slice(0, 8).map((cell, i) => ['c' + i, cell]))),
          });
        } else {
          sections.push({
            type: 'table', title: currentTitle || 'Table',
            columns: [{ key: 'value', title: 'Value' }],
            rows: rows.slice(0, 200).map((cells) => ({ value: cells.join('  ·  ') })),
          });
        }
        return;
      }
      if (el.matches('pre')) {
        flush();
        const body = (el.innerText || el.textContent || '').trim();
        const isPlaceholder = !body || /^(loading|working|please wait)[.…\s]*$/i.test(body);
        if (!isPlaceholder) sections.push({ type: 'text', title: currentTitle || 'Output', body: body.slice(0, 12000), mono: true });
        return;
      }
      if (el.matches('.nf-note')) {
        const body = text(el);
        if (body) { flush(); sections.push({ type: 'note', body: body.slice(0, 600) }); }
      }
    });
    flush();
    return sections;
  };

  /** Report from a rendered panel when no structured result object exists. */
  NF.pdfFromPanel = function (title, container, extra) {
    const e = extra || {};
    const el = typeof container === 'string' ? document.querySelector(container) : container;
    const ownResultBox = el && (el.id === 'nf-out' || el.id === 'result');
    const value = ownResultBox && window.nfLastResult && typeof window.nfLastResult === 'object' ? window.nfLastResult : null;
    const spec = value ? NF.pdfSpec(title, value, e) : NF.pdfSpec(title, {}, e);
    if (!value) {
      const scraped = NF.pdfScrape(el);
      if (scraped.length) {
        spec.sections = spec.sections.concat(scraped);
      } else {
        const body = el ? (el.innerText || '').replace(/\n{3,}/g, '\n\n').trim() : '';
        spec.sections.push({ type: 'text', title: 'Output', body: body || 'The panel was empty when the report was generated.', mono: true });
      }
    }
    try { placeVisuals(spec, NF.pdfVisuals(el)); } catch (_) {}
    NF.pdfSave(spec);
  };

  /* --------------------------------------------- standalone page button */

  /** Visuals belong next to the numbers they illustrate, not after the tables. */
  function placeVisuals(spec, visuals) {
    if (!visuals || !visuals.length) return;
    let at = spec.sections.findIndex((s) => s.type === 'facts');
    at = at === -1 ? Math.min(1, spec.sections.length) : at + 1;
    spec.sections.splice(at, 0, ...visuals);
  }

  function pageTitle(def, slug) {
    return (def && (def.title || def.name)) || slug || 'NETFORGE report';
  }

  // Reference pages have nothing to report; audit and monitoring ship their own buttons.
  const NO_REPORT = ['docs', 'api-docs', 'privacy', 'about', 'audit', 'monitor'];

  function mountPageReportButton() {
    const raw = decodeURIComponent(String(location.hash || '').replace(/^#/, '')).split('?')[0];
    const def = NF.pages.get(raw);
    if (!def || def.exportable === false || NO_REPORT.includes(raw)) return;
    const head = document.querySelector('.nf-head-actions');
    if (!head || head.querySelector('[data-nf-page-pdf]')) return;
    const btn = document.createElement('button');
    btn.className = 'copy-btn';
    btn.type = 'button';
    btn.setAttribute('data-nf-page-pdf', raw);
    // Reuses the existing dictionary entry, so the label follows the active language.
    btn.textContent = 'SAVE REPORT PDF';
    try { if (typeof nfTranslate === 'function') btn.textContent = nfTranslate('SAVE REPORT PDF') || btn.textContent; } catch (_) {}
    head.appendChild(btn);
  }

  const baseMount = NF.mountPage;
  if (typeof baseMount === 'function') {
    NF.mountPage = function (slug) {
      const out = baseMount.apply(this, arguments);
      try { mountPageReportButton(); } catch (e) { if (window.console) console.warn('[NETFORGE] report button', e); }
      return out;
    };
  }

  if (typeof document !== 'undefined') document.addEventListener('click', function (event) {
    const btn = event.target.closest('[data-nf-page-pdf]');
    if (!btn) return;
    event.preventDefault();
    const slug = btn.getAttribute('data-nf-page-pdf');
    const def = NF.pages.get(slug) || {};
    const name = pageTitle(def, slug);
    const firstField = document.querySelector('#nf-page-root input[type="text"], #nf-page-root input:not([type]), #nf-page-root select');
    NF.pdfFromPanel(name + ' — NETFORGE report', '#nf-page-root', {
      tool: name,
      subtitle: def.desc || 'Report generated from the latest output shown on this page.',
      target: firstField && String(firstField.value || '').trim() ? String(firstField.value).trim().slice(0, 90) : undefined,
      source: def.source || 'NETFORGE · rendered page output',
    });
  });
})();
