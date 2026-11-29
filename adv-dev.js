/* NETFORGE — Advanced Developer Utilities. Everything here runs locally in the browser. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  const CAT = NF.CATS.dev;
  const LOCAL = 'Processed locally in your browser — nothing is uploaded';

  /* ------------------------------------------------------------- YAML out */

  function yamlScalar(v) {
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    const s = String(v);
    if (s === '') return '""';
    if (/^(true|false|null|~|-?\d+(\.\d+)?)$/i.test(s) || /^[&*!|>%@`{}\[\],#?:-]/.test(s) || /: | #|\n/.test(s) || /\s$/.test(s)) {
      return JSON.stringify(s).replace(/\\n/g, '\\n');
    }
    return s;
  }

  function toYaml(value, indent) {
    const pad = ' '.repeat(indent || 0);
    if (Array.isArray(value)) {
      if (!value.length) return ' []';
      return '\n' + value.map((item) => {
        if (item && typeof item === 'object') {
          const nested = toYaml(item, (indent || 0) + 2).replace(/^\n/, '');
          return pad + '- ' + nested.trimStart().replace(/\n/g, '\n   ');
        }
        return pad + '- ' + yamlScalar(item);
      }).join('\n');
    }
    if (value && typeof value === 'object') {
      const keys = Object.keys(value);
      if (!keys.length) return ' {}';
      return '\n' + keys.map((k) => {
        const v = value[k];
        if (v && typeof v === 'object') return pad + yamlScalar(k) + ':' + toYaml(v, (indent || 0) + 2);
        return pad + yamlScalar(k) + ': ' + yamlScalar(v);
      }).join('\n');
    }
    return ' ' + yamlScalar(value);
  }

  /* -------------------------------------------------------------- YAML in */

  function yamlParse(text) {
    const rawLines = String(text || '').split(/\r?\n/);
    const tokens = [];
    rawLines.forEach((line, i) => {
      if (/^\s*(#|$)/.test(line)) return;
      if (/^\s*\t/.test(line)) throw new Error('Line ' + (i + 1) + ': tabs are not allowed for YAML indentation.');
      const indent = line.match(/^ */)[0].length;
      let textPart = line.trim();
      if (!textPart) return;
      // strip trailing comments that are not inside quotes
      let inS = false, inD = false;
      for (let c = 0; c < textPart.length; c++) {
        const ch = textPart[c];
        if (ch === "'" && !inD) inS = !inS;
        else if (ch === '"' && !inS) inD = !inD;
        else if (ch === '#' && !inS && !inD && (c === 0 || /\s/.test(textPart[c - 1]))) { textPart = textPart.slice(0, c).trim(); break; }
      }
      if (textPart) tokens.push({ indent, text: textPart, line: i + 1 });
    });
    if (!tokens.length) return null;

    let pos = 0;
    function parseValue(rawLine, token) {
      let rest = rawLine.trim();
      if (!rest) return null;
      if (rest === '|' || rest === '>') return null; // block scalars: not supported
      if (rest.startsWith('[') || rest.startsWith('{')) {
        try { return JSON.parse(rest.replace(/'/g, '"')); }
        catch (e) { throw new Error('Line ' + token.line + ': unsupported inline collection (use JSON syntax for flow collections).'); }
      }
      if (/^'/.test(rest)) {
        const m = /^'((?:[^']|'')*)'/.exec(rest);
        if (!m) throw new Error('Line ' + token.line + ': unterminated single-quoted string.');
        return m[1].replace(/''/g, "'");
      }
      if (/^"/.test(rest)) {
        const m = /^"((?:[^"\\]|\\.)*)"/.exec(rest);
        if (!m) throw new Error('Line ' + token.line + ': unterminated double-quoted string.');
        try { return JSON.parse('"' + m[1] + '"'); } catch (_) { return m[1]; }
      }
      if (/^-?\d+$/.test(rest)) return Number(rest);
      if (/^-?\d*\.\d+$/.test(rest)) return Number(rest);
      if (/^(true|yes)$/i.test(rest)) return true;
      if (/^(false|no)$/i.test(rest)) return false;
      if (/^(null|~)$/i.test(rest)) return null;
      if (/^&\S+\s+/.test(rest)) return parseValue(rest.replace(/^&\S+\s+/, ''), token);
      return rest;
    }

    function parseNode(indent) {
      const first = tokens[pos];
      if (!first) return null;
      if (first.text.startsWith('- ') || first.text === '-') return parseSeq(first.indent);
      return parseMap(first.indent);
    }

    function parseSeq(indent) {
      const arr = [];
      while (pos < tokens.length && tokens[pos].indent === indent && (tokens[pos].text === '-' || tokens[pos].text.startsWith('- '))) {
        const t = tokens[pos];
        const rest = t.text.slice(1).trim();
        pos++;
        if (!rest) {
          if (pos < tokens.length && tokens[pos].indent > indent) arr.push(parseNode(tokens[pos].indent));
          else arr.push(null);
        } else if (/^[^:'"]+(?::\s|:$)/.test(rest) && !/^".*":/.test(rest)) {
          // inline mapping start inside a sequence item
          const m = /^([^:]+):\s*(.*)$/.exec(rest);
          const obj = {};
          const val = parseValue(m[2], t);
          if (m[2].trim() === '') {
            if (pos < tokens.length && tokens[pos].indent > indent) obj[m[1].trim()] = parseNode(tokens[pos].indent);
            else obj[m[1].trim()] = null;
          } else obj[m[1].trim()] = val;
          // additional keys of the same item at deeper indent
          if (pos < tokens.length && tokens[pos].indent > indent) {
            const more = parseMap(tokens[pos].indent);
            Object.assign(obj, more);
          }
          arr.push(obj);
        } else arr.push(parseValue(rest, t));
      }
      return arr;
    }

    function parseMap(indent) {
      const obj = {};
      while (pos < tokens.length && tokens[pos].indent === indent && !tokens[pos].text.startsWith('- ')) {
        const t = tokens[pos];
        const m = /^([^:]+):(?:\s+(.*))?$/.exec(t.text);
        if (!m) throw new Error('Line ' + t.line + ': expected "key: value", got "' + t.text.slice(0, 40) + '".');
        const key = m[1].trim().replace(/^["']|["']$/g, '');
        if (Object.prototype.hasOwnProperty.call(obj, key)) throw new Error('Line ' + t.line + ': duplicate key "' + key + '".');
        const rest = (m[2] || '').trim();
        pos++;
        if (!rest) {
          if (pos < tokens.length && tokens[pos].indent > indent) obj[key] = parseNode(tokens[pos].indent);
          else if (pos < tokens.length && tokens[pos].indent === indent && tokens[pos].text.startsWith('- ')) obj[key] = parseSeq(indent);
          else obj[key] = null;
        } else obj[key] = parseValue(rest, t);
      }
      return obj;
    }

    const value = parseNode(tokens[0].indent);
    if (pos < tokens.length) throw new Error('Line ' + tokens[pos].line + ': unexpected indentation.');
    return value;
  }

  /* ------------------------------------------------------------- punycode */

  const BASE = 36, TMIN = 1, TMAX = 26, SKEW = 38, DAMP = 700, INITIAL_BIAS = 72, INITIAL_N = 128;

  function punyAdapt(delta, numPoints, firstTime) {
    let d = firstTime ? Math.floor(delta / DAMP) : delta >> 1;
    d += Math.floor(d / numPoints);
    let k = 0;
    while (d > ((BASE - TMIN) * TMAX) >> 1) { d = Math.floor(d / (BASE - TMIN)); k += BASE; }
    return k + Math.floor(((BASE - TMIN + 1) * d) / (d + SKEW));
  }
  function punyDigit(d) { return String.fromCharCode(d + 22 + (d < 26 ? 75 : 0)); }
  function punyValue(c) {
    if (c >= 48 && c <= 57) return c - 22;
    if (c >= 65 && c <= 90) return c - 65;
    if (c >= 97 && c <= 122) return c - 97;
    return BASE;
  }
  function punyEncodeLabel(input) {
    const chars = Array.from(input);
    let output = '';
    const basic = chars.filter((c) => c.codePointAt(0) < 0x80);
    output += basic.join('');
    let h = basic.length;
    const b = h;
    if (b > 0) output += '-';
    let n = INITIAL_N, delta = 0, bias = INITIAL_BIAS;
    while (h < chars.length) {
      let m = Infinity;
      for (const c of chars) { const v = c.codePointAt(0); if (v >= n && v < m) m = v; }
      delta += (m - n) * (h + 1);
      n = m;
      for (const c of chars) {
        const v = c.codePointAt(0);
        if (v < n) delta++;
        if (v === n) {
          let q = delta;
          for (let k = BASE; ; k += BASE) {
            const t = k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;
            if (q < t) break;
            output += punyDigit(t + ((q - t) % (BASE - t)));
            q = Math.floor((q - t) / (BASE - t));
          }
          output += punyDigit(q);
          bias = punyAdapt(delta, h + 1, h === b);
          delta = 0;
          h++;
        }
      }
      delta++;
      n++;
    }
    return 'xn--' + output;
  }
  function punyDecodeLabel(input) {
    if (!/^xn--/i.test(input)) return input;
    const s = input.slice(4);
    let n = INITIAL_N, i = 0, bias = INITIAL_BIAS;
    let output = [];
    const dash = s.lastIndexOf('-');
    if (dash > 0) {
      for (const ch of s.slice(0, dash)) output.push(ch);
      // consume separator. remaining starts after dash
    }
    let index = dash > 0 ? dash + 1 : 0;
    while (index < s.length) {
      const oldi = i;
      let w = 1;
      for (let k = BASE; ; k += BASE) {
        if (index >= s.length) throw new Error('Invalid punycode label.');
        const digit = punyValue(s.charCodeAt(index++));
        if (digit >= BASE) throw new Error('Invalid punycode character.');
        i += digit * w;
        const t = k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;
        if (digit < t) break;
        w *= BASE - t;
      }
      bias = punyAdapt(i - oldi, output.length + 1, oldi === 0);
      n += Math.floor(i / (output.length + 1));
      i %= output.length + 1;
      output.splice(i, 0, String.fromCodePoint(n));
      i++;
    }
    return output.join('');
  }

  /* --------------------------------------------------------------- ASN.1 */

  function derTree(bytes) {
    let off = 0;
    function read() {
      if (off + 2 > bytes.length) throw new Error('Truncated DER');
      const tag = bytes[off];
      let len = bytes[off + 1];
      let header = 2;
      if (len & 0x80) {
        const n = len & 0x7f;
        if (n === 0 || n > 3) throw new Error('Unsupported DER length');
        len = 0;
        for (let i = 0; i < n; i++) len = len * 256 + bytes[off + 2 + i];
        header = 2 + n;
      }
      const start = off;
      const valueStart = off + header;
      const end = valueStart + len;
      if (end > bytes.length) throw new Error('DER element overruns buffer');
      off = end;
      const constructed = Boolean(tag & 0x20);
      const node = { tag, constructed, start, header, valueStart, end, bytes: bytes.subarray(valueStart, end), children: [] };
      if (constructed) {
        let p = valueStart;
        while (p < end) {
          const save = off;
          off = p;
          const child = read();
          node.children.push(child);
          p = off;
          off = save;
        }
      }
      return node;
    }
    return read();
  }
  const OIDS = { 3: 'CN', 6: 'C', 7: 'L', 8: 'ST', 10: 'O', 11: 'OU', 5: 'serialNumber', 9: 'street', 12: 'title', 42: 'givenName', 4: 'surname' };
  function toHex(bytes) { return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join(''); }
  function decodeString(node) {
    const b = node.bytes;
    if (node.tag === 0x1e) { let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]); return s; }
    if (node.tag === 0x1c) return new TextDecoder('utf-32be').decode(b);
    return new TextDecoder('utf-8').decode(b);
  }
  function oidString(node) {
    if (!node.bytes.length) return '';
    const first = node.bytes[0];
    const parts = [Math.floor(first / 40), first % 40];
    let val = 0;
    for (let i = 1; i < node.bytes.length; i++) {
      val = val * 128 + (node.bytes[i] & 0x7f);
      if (!(node.bytes[i] & 0x80)) { parts.push(val); val = 0; }
    }
    return parts.join('.');
  }
  function parseName(node) {
    const out = [];
    for (const set of node.children || []) {
      for (const seq of set.children || []) {
        const oid = seq.children[0], val = seq.children[1];
        if (!oid || !val) continue;
        const o = oidString(oid);
        const label = OIDS[o] || o;
        const v = decodeString(val);
        if (o === '2.5.4.3') out.push({ key: 'CN', value: v });
        else if (o === '2.5.4.6') out.push({ key: 'C', value: v });
        else if (o === '2.5.4.10') out.push({ key: 'O', value: v });
        else if (o === '2.5.4.11') out.push({ key: 'OU', value: v });
        else if (o === '2.5.4.7') out.push({ key: 'L', value: v });
        else if (o === '2.5.4.8') out.push({ key: 'ST', value: v });
        else out.push({ key: label, value: v });
      }
    }
    return out;
  }
  function decodeTime(node) {
    const s = decodeString(node);
    const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s);
    if (m) { const y = Number(m[1]) < 50 ? 2000 + Number(m[1]) : 1900 + Number(m[1]); return new Date(Date.UTC(y, +m[2] - 1, +m[3], +m[4], +m[5], +m[6])).toISOString(); }
    const g = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s);
    if (g) return new Date(Date.UTC(+g[1], +g[2] - 1, +g[3], +g[4], +g[5], +g[6])).toISOString();
    return s;
  }
  function parseCertificatePem(pem) {
    const b64 = String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    if (bytes[0] !== 0x30) throw new Error('Not a DER certificate (expected SEQUENCE).');
    const root = derTree(bytes);
    const tbs = root.children[0];
    if (!tbs) throw new Error('Certificate has no tbsCertificate.');
    let i = 0;
    if (tbs.children[0] && tbs.children[0].tag === 0xa0) i = 1;
    const serial = tbs.children[i];
    const sigAlg = tbs.children[i + 1];
    const issuer = tbs.children[i + 2];
    const validity = tbs.children[i + 3];
    const subject = tbs.children[i + 4];
    const spki = tbs.children[i + 5];
    const names = tbs.children.slice(i + 6);
    let extensions = {};
    for (const n of names) {
      if (n.tag === 0xa3 && n.children[0]) {
        for (const ext of n.children[0].children || []) {
          const oid = ext.children[0] ? oidString(ext.children[0]) : '';
          let critical = false;
          let valueNode = ext.children[1];
          if (ext.children[1] && ext.children[1].tag === 0x01) { critical = true; valueNode = ext.children[2]; }
          if (!valueNode) continue;
          if (oid === '2.5.29.17') {
            const inner = derTree(valueNode.bytes);
            const dns = [];
            for (const gn of inner.children) if (gn.tag === 0x82) dns.push(new TextDecoder('utf-8').decode(gn.bytes));
            extensions.SAN = dns;
          } else if (oid === '2.5.29.19') {
            extensions.basicConstraints = toHex(valueNode.bytes);
          } else if (oid === '2.5.29.15') {
            extensions.keyUsage = toHex(valueNode.bytes);
          } else if (oid === '1.3.6.1.5.5.7.1.1') {
            extensions.authorityInfoAccess = 'present';
          } else {
            extensions[oid] = critical ? 'critical' : 'present';
          }
        }
      }
    }
    return {
      version: i === 1 ? 3 : 1,
      serial: toHex(serial.bytes).replace(/^0+(?=\w)/, ''),
      signatureAlgorithm: oidString(sigAlg.children[0]),
      issuer: parseName(issuer),
      subject: parseName(subject),
      notBefore: validity.children[0] ? decodeTime(validity.children[0]) : null,
      notAfter: validity.children[1] ? decodeTime(validity.children[1]) : null,
      publicKeyAlgorithm: spki.children[0] && spki.children[0].children[0] ? oidString(spki.children[0].children[0]) : null,
      publicKeyBits: spki.children[1] ? (spki.children[1].bytes.length - 1) * 8 : null,
      san: extensions.SAN || [],
      extensions,
      derBytes: bytes.length,
    };
  }

  /* ----------------------------------------------------------------- cron */

  function cronField(expr, min, max, name) {
    const set = new Set();
    for (const part of String(expr).split(',')) {
      const m = /^(\*|\d+|\d+-\d+)(?:\/(\d+))?$/.exec(part.trim());
      if (!m) throw new Error('Invalid ' + name + ' field: "' + part + '".');
      const step = m[2] ? Number(m[2]) : 1;
      let lo, hi;
      if (m[1] === '*') { lo = min; hi = max; }
      else if (m[1].includes('-')) { const [a, b] = m[1].split('-').map(Number); lo = a; hi = b; }
      else { lo = hi = Number(m[1]); if (m[2]) hi = max; }
      if (lo < min || hi > max || lo > hi) throw new Error(name + ' value out of range (' + min + '–' + max + ').');
      for (let v = lo; v <= hi; v += step) set.add(v);
    }
    return set;
  }

  function cronParse(expr) {
    const parts = String(expr).trim().split(/\s+/);
    if (parts.length < 5 || parts.length > 6) throw new Error('Cron needs 5 fields (minute hour day month weekday) or 6 with seconds.');
    const hasSeconds = parts.length === 6;
    const p = hasSeconds ? parts : ['0'].concat(parts);
    const fields = {
      second: cronField(p[0], 0, 59, 'second'),
      minute: cronField(p[1], 0, 59, 'minute'),
      hour: cronField(p[2], 0, 23, 'hour'),
      day: cronField(p[3], 1, 31, 'day of month'),
      month: cronField(p[4], 1, 12, 'month'),
      weekday: cronField(p[5], 0, 7, 'day of week'),
    };
    // 7 is Sunday too
    if (fields.weekday.has(7)) fields.weekday.add(0);
    return { parts, hasSeconds, fields };
  }

  function cronDescribe(parsed) {
    const f = parsed.fields;
    const list = (s, max) => (s.size === max ? 'every' : Array.from(s).sort((a, b) => a - b).join(', '));
    const dow = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return 'At second ' + list(f.second, 60) + ', minute ' + list(f.minute, 60) + ', hour ' + list(f.hour, 24) +
      ', on day ' + list(f.day, 31) + ' of month, in months ' + list(f.month, 12) +
      ', on ' + (f.weekday.size === 8 || f.weekday.size === 7 ? 'every weekday' : Array.from(f.weekday).sort((a, b) => a - b).map((d) => dow[d % 7]).join(', ')) + '.';
  }

  function cronNext(parsed, count) {
    const f = parsed.fields;
    const out = [];
    const start = new Date();
    start.setMilliseconds(0);
    if (!parsed.hasSeconds) start.setSeconds(0, 0);
    let t = new Date(start.getTime() + (parsed.hasSeconds ? 1000 : 60000));
    let guard = 0;
    while (out.length < count && guard++ < 400000) {
      const ok = f.month.has(t.getMonth() + 1) && f.day.has(t.getDate()) && f.weekday.has(t.getDay()) &&
        f.hour.has(t.getHours()) && f.minute.has(t.getMinutes()) && (!parsed.hasSeconds || f.second.has(t.getSeconds()));
      if (ok) out.push(new Date(t));
      // advance efficiently: jump minute/hour when possible
      if (!f.month.has(t.getMonth() + 1)) { t = new Date(t.getFullYear(), t.getMonth() + 1, 1, 0, 0, 0); continue; }
      if (!f.day.has(t.getDate()) || !f.weekday.has(t.getDay())) { t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1, 0, 0, 0); continue; }
      if (!f.hour.has(t.getHours())) { t = new Date(t.getFullYear(), t.getMonth(), t.getDate(), t.getHours() + 1, 0, 0); continue; }
      if (!f.minute.has(t.getMinutes())) { t = new Date(t.getFullYear(), t.getMonth(), t.getDate(), t.getHours(), t.getMinutes() + 1, 0); continue; }
      if (parsed.hasSeconds && !f.second.has(t.getSeconds())) { t = new Date(t.getTime() + 1000); continue; }
      t = new Date(t.getTime() + (parsed.hasSeconds ? 1000 : 60000));
    }
    return out;
  }

  /* ---------------------------------------------------------------- tools */

  NF.tool({
    slug: 'json-to-yaml', name: 'JSON to YAML Converter', cat: CAT,
    desc: 'Converts JSON to YAML with a validator for the input.', source: LOCAL,
    fields: [{ id: 'json', label: 'JSON input', type: 'textarea', rows: 8, value: '{\n  "service": "netforge",\n  "ports": [80, 443],\n  "tls": { "enabled": true, "minVersion": "1.2" }\n}', required: true }],
    submit: 'Convert to YAML',
    async run(v) {
      let parsed;
      try { parsed = JSON.parse(v.json); } catch (e) { throw new Error('Invalid JSON: ' + e.message); }
      const yaml = ('---' + toYaml(parsed, 0)).replace(/\n---/, '---');
      return { valid: true, type: Array.isArray(parsed) ? 'array' : typeof parsed, keys: parsed && typeof parsed === 'object' ? Object.keys(parsed).length : 0, yaml: yaml.replace(/^\s*\n/, '') };
    },
    render(d) {
      return '<div class="nf-strip">' + ui.badge('Valid JSON', 'ok') + ui.pill(d.type, 'info') + ui.pill(d.keys + ' top-level keys', 'muted') + '</div>' +
        ui.sub('YAML output') + ui.pre(d.yaml) +
        '<button class="nf-mini" data-copy-text="' + encodeURIComponent(d.yaml) + '" style="margin-top:8px">COPY YAML</button>';
    },
  });

  NF.tool({
    slug: 'uuid-generator', name: 'UUID Generator', cat: CAT,
    desc: 'Generates cryptographically random RFC 4122 version 4 UUIDs.', source: LOCAL,
    fields: [{ id: 'count', label: 'How many', type: 'select', options: ['1', '5', '10', '25'], value: '5' }],
    submit: 'Generate UUIDs',
    async run(v) {
      const n = Math.min(50, Number(v.count) || 1);
      const ids = Array.from({ length: n }, () => crypto.randomUUID());
      return { count: n, version: 4, source: 'crypto.randomUUID()', uuids: ids };
    },
    render(d) {
      return ui.kv({ count: d.count, version: d.version, source: d.source }) + ui.sub('UUIDs') +
        d.uuids.map((u) => '<div class="nf-line"><span class="nf-mono" style="font-size:10px">' + u + '</span><button class="nf-mini" data-copy-text="' + encodeURIComponent(u) + '">COPY</button></div>').join('') +
        '<button class="nf-mini" data-copy-text="' + encodeURIComponent(d.uuids.join('\n')) + '" style="margin-top:8px">COPY ALL</button>' +
        ui.note('Version 4 UUIDs contain 122 random bits. Collision probability is negligible, but they are not sortable — use ULIDs or v7 UUIDs if ordering matters.');
    },
  });

  NF.tool({
    slug: 'regex-tester', name: 'Regex Tester', cat: CAT,
    desc: 'Tests a JavaScript regular expression against text and shows every match with capture groups.',
    source: LOCAL,
    note: 'Patterns run in your browser with JavaScript regex semantics. Catastrophic backtracking can freeze the tab; keep patterns bounded when testing untrusted input.',
    fields: [
      { id: 'pattern', label: 'Pattern', value: '(?<scheme>https?):\\/\\/([\\w.-]+)', required: true },
      { id: 'flags', label: 'Flags', value: 'g', placeholder: 'g i m s u y' },
      { id: 'text', label: 'Test text', type: 'textarea', rows: 6, value: 'https://netforge.dev and http://example.com/path', required: true },
    ],
    submit: 'Run regex',
    async run(v) {
      const flags = String(v.flags || '').replace(/[^gimsuyd]/g, '');
      let re;
      try { re = new RegExp(v.pattern, flags.includes('g') ? flags : flags + 'g'); }
      catch (e) { throw new Error('Invalid regular expression: ' + e.message); }
      const matches = [];
      let m;
      let guard = 0;
      while ((m = re.exec(v.text)) && guard++ < 500) {
        matches.push({ index: m.index, match: m[0], groups: m.slice(1), named: m.groups || null });
        if (m[0] === '') re.lastIndex++;
      }
      return { pattern: v.pattern, flags, textLength: v.text.length, matchCount: matches.length, matches, truncated: guard >= 500 };
    },
    render(d) {
      return '<div class="nf-strip">' + ui.badge(d.matchCount ? d.matchCount + ' matches' : 'No matches', d.matchCount ? 'ok' : 'warn') +
        ui.pill('/' + d.pattern + '/' + d.flags, 'info') + ui.pill(d.textLength + ' characters', 'muted') + '</div>' +
        (d.matches.length ? ui.table(d.matches.map((m) => ({
          index: m.index, match: m.match, groups: m.groups.length ? m.groups.join(' | ') : '—',
          named: m.named ? Object.entries(m.named).map(([k, val]) => k + '=' + val).join(', ') : '—',
        })), { limit: 100 }) : '<div class="nf-empty">The pattern did not match anywhere in the text.</div>') +
        (d.truncated ? ui.note('Stopped after 500 matches.') : '');
    },
  });

  NF.tool({
    slug: 'file-checksum', name: 'File Checksum Tool', cat: CAT,
    desc: 'Computes SHA-1, SHA-256, SHA-384 and SHA-512 digests of a local file.',
    source: LOCAL,
    fields: [{ id: 'file', label: 'Choose a file', type: 'file' }, { id: 'text', label: '…or hash text instead', type: 'textarea', rows: 3, value: '' }],
    submit: 'Compute checksums',
    async run(v) {
      let bytes, name, size;
      if (v.file) {
        const buf = await v.file.arrayBuffer();
        bytes = new Uint8Array(buf);
        name = v.file.name;
        size = v.file.size;
      } else if (String(v.text || '').length) {
        bytes = new TextEncoder().encode(v.text);
        name = '(text input)';
        size = bytes.length;
      } else throw new Error('Choose a file or enter text to hash.');
      const hex = async (alg) => {
        const d = await crypto.subtle.digest(alg, bytes);
        return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
      };
      return {
        name, size, sha1: await hex('SHA-1'), sha256: await hex('SHA-256'),
        sha384: await hex('SHA-384'), sha512: await hex('SHA-512'),
      };
    },
    render(d) {
      return ui.kv({ name: d.name, size: NF.fmt.bytes(d.size), note: 'MD5 is intentionally not offered: it is not collision resistant.' }) +
        ui.sub('Digests') + ui.kv({ sha1: d.sha1, sha256: d.sha256, sha384: d.sha384, sha512: d.sha512 }) +
        '<button class="nf-mini" data-copy-text="' + encodeURIComponent(d.sha256) + '" style="margin-top:8px">COPY SHA-256</button>' +
        ui.note('The file never leaves the browser. Compare a SHA-256 value published by the vendor over a trusted channel, not one sent alongside the file.');
    },
  });

  NF.tool({
    slug: 'xml-formatter', name: 'XML Formatter', cat: CAT,
    desc: 'Validates XML syntax and pretty-prints it with indentation.', source: LOCAL,
    fields: [{ id: 'xml', label: 'XML input', type: 'textarea', rows: 8, value: '<config><server host="example.com" port="443"/><rules><rule enabled="true">allow</rule></rules></config>', required: true }],
    submit: 'Format XML',
    async run(v) {
      const doc = new DOMParser().parseFromString(v.xml, 'application/xml');
      const err = doc.querySelector('parsererror');
      if (err) throw new Error('XML parse error: ' + err.textContent.replace(/\s+/g, ' ').slice(0, 240));
      const root = doc.documentElement;
      const count = (el) => 1 + Array.from(el.children).reduce((s, c) => s + count(c), 0);
      const pretty = (node, depth) => {
        const pad = '  '.repeat(depth);
        let out = '';
        for (const child of Array.from(node.childNodes)) {
          if (child.nodeType === 3) {
            const t = child.nodeValue.trim();
            if (t) out += pad + t + '\n';
          } else if (child.nodeType === 1) {
            const attrs = Array.from(child.attributes).map((a) => ' ' + a.name + '="' + a.value + '"').join('');
            const inner = Array.from(child.childNodes).filter((n) => (n.nodeType === 1) || (n.nodeType === 3 && n.nodeValue.trim())).length;
            if (!inner) out += pad + '<' + child.nodeName + attrs + '/>\n';
            else {
              const onlyText = child.children.length === 0;
              out += pad + '<' + child.nodeName + attrs + '>' + (onlyText ? child.textContent : '') + (onlyText ? '</' + child.nodeName + '>\n' : '\n' + pretty(child, depth + 1) + pad + '</' + child.nodeName + '>\n');
            }
          }
        }
        return out;
      };
      return { valid: true, root: root.nodeName, elements: count(root), formatted: '<?xml version="1.0" encoding="UTF-8"?>\n' + pretty(doc, 0).trim() };
    },
    render(d) {
      return '<div class="nf-strip">' + ui.badge('Well-formed XML', 'ok') + ui.pill('root ' + d.root, 'info') + ui.pill(d.elements + ' elements', 'muted') + '</div>' +
        ui.pre(d.formatted) +
        '<button class="nf-mini" data-copy-text="' + encodeURIComponent(d.formatted) + '" style="margin-top:8px">COPY XML</button>' +
        ui.note('"Well-formed" means the parser accepted the nesting and syntax. It does not validate against a DTD or XSD schema.');
    },
  });

  NF.tool({
    slug: 'yaml-validator', name: 'YAML Validator', cat: CAT,
    desc: 'Parses YAML mappings, sequences and scalars and reports syntax errors with line numbers.',
    source: LOCAL,
    note: 'Subset parser: block mappings, sequences, quoted/plain scalars, comments. Anchors, aliases, merge keys and block scalars (| and >) are not supported.',
    fields: [{ id: 'yaml', label: 'YAML input', type: 'textarea', rows: 9, value: 'service: netforge\nports:\n  - 80\n  - 443\ntls:\n  enabled: true\n  minVersion: "1.2"', required: true }],
    submit: 'Validate YAML',
    async run(v) {
      const parsed = yamlParse(v.yaml);
      return { valid: true, type: Array.isArray(parsed) ? 'sequence' : typeof parsed, keys: parsed && typeof parsed === 'object' ? Object.keys(parsed).length : 0, parsed, json: JSON.stringify(parsed, null, 2) };
    },
    render(d) {
      return '<div class="nf-strip">' + ui.badge('Valid YAML', 'ok') + ui.pill(d.type, 'info') + ui.pill(d.keys + ' top-level keys', 'muted') + '</div>' +
        ui.sub('Parsed value (JSON representation)') + ui.pre(d.json);
    },
  });

  NF.tool({
    slug: 'markdown-previewer', name: 'Markdown Previewer', cat: CAT,
    desc: 'Renders Markdown headings, lists, code, emphasis and links in a live preview.', source: LOCAL,
    note: 'A small built-in renderer (common Markdown subset), not a full CommonMark implementation. Raw HTML in the input is escaped.',
    fields: [{ id: 'md', label: 'Markdown', type: 'textarea', rows: 10, value: '# NETFORGE\n\n**Bold**, *italic* and `inline code`.\n\n- DNS\n- TLS\n- Routing\n\n```bash\ncurl -s https://example.com\n```\n\n[Documentation](https://example.com)', required: true }],
    submit: 'Render Markdown',
    async run(v) {
      const html = markdown(v.md);
      return { html, characters: v.md.length, lines: v.md.split('\n').length };
    },
    render(d) {
      return ui.kv({ characters: d.characters, lines: d.lines }) + ui.sub('Preview') + '<div class="nf-preview">' + d.html + '</div>' + ui.sub('HTML') + ui.pre(d.html);
    },
  });

  function markdown(md) {
    const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const blocks = String(md).split(/```/);
    let html = '';
    blocks.forEach((block, i) => {
      if (i % 2 === 1) {
        const lines = block.replace(/^\n/, '').split('\n');
        const lang = lines[0].trim().match(/^[\w+-]+$/) ? lines.shift() : '';
        html += '<pre><code data-lang="' + escape(lang) + '">' + escape(lines.join('\n')) + '</code></pre>';
        return;
      }
      const lines = block.split('\n');
      let inList = false;
      let inQuote = false;
      for (let line of lines) {
        if (inList && !/^\s*[-*+] /.test(line) && line.trim()) { html += '</ul>'; inList = false; }
        if (inQuote && !/^>\s?/.test(line)) { html += '</blockquote>'; inQuote = false; }
        if (/^#{1,6}\s/.test(line)) {
          const level = line.match(/^#+/)[0].length;
          html += '<h' + level + '>' + inline(line.replace(/^#{1,6}\s+/, '')) + '</h' + level + '>';
        } else if (/^\s*[-*+] /.test(line)) {
          if (!inList) { html += '<ul>'; inList = true; }
          html += '<li>' + inline(line.replace(/^\s*[-*+] /, '')) + '</li>';
        } else if (/^>\s?/.test(line)) {
          if (!inQuote) { html += '<blockquote>'; inQuote = true; }
          html += '<p>' + inline(line.replace(/^>\s?/, '')) + '</p>';
        } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) html += '<hr>';
        else if (line.trim()) html += '<p>' + inline(line) + '</p>';
      }
      if (inList) html += '</ul>';
      if (inQuote) html += '</blockquote>';
    });
    function inline(s) {
      return escape(s)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noopener noreferrer" target="_blank">$1</a>');
    }
    return html;
  }

  NF.tool({
    slug: 'uuid-validator', name: 'UUID Validator', cat: CAT,
    desc: 'Validates UUID syntax and reports version, variant and embedded timestamp.',
    source: LOCAL,
    fields: [{ id: 'uuid', label: 'UUID', value: 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6', required: true }],
    submit: 'Validate UUID',
    async run(v) {
      const s = String(v.uuid).trim();
      const m = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/i.exec(s);
      if (!m) throw new Error('Not a canonical UUID (8-4-4-4-12 hex digits).');
      const version = parseInt(m[3][0], 16);
      const variantNibble = parseInt(m[4][0], 16);
      const variant = variantNibble >= 8 && variantNibble <= 0xb ? 'RFC 4122 / RFC 9562' : variantNibble >= 0xc ? 'Microsoft GUID' : 'NCS (reserved)';
      let time = null;
      if (version === 1) {
        const ticks = BigInt('0x' + m[3].slice(1) + m[2] + m[1]) - 0x01b21dd213814000n;
        time = new Date(Number(ticks / 10000n)).toISOString();
      } else if (version === 7) {
        time = new Date(parseInt(m[1], 16)).toISOString();
      }
      return {
        uuid: s.toLowerCase(), valid: true, version, variant,
        canonical: s.toLowerCase(), uppercase: s.toUpperCase(),
        urn: 'urn:uuid:' + s.toLowerCase(), simple: s.replace(/-/g, ''),
        nil: /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(s), max: /^f{8}-f{4}-f{4}-f{4}-f{12}$/i.test(s),
        timestamp: time,
      };
    },
    render(d) {
      return '<div class="nf-strip">' + ui.badge('Valid UUID', 'ok') + ui.pill('version ' + d.version, 'info') + ui.pill(d.variant, 'muted') + (d.nil ? ui.badge('Nil UUID', 'warn') : '') + '</div>' +
        ui.kv({ uuid: d.uuid, version: d.version, variant: d.variant, timestamp: d.timestamp || 'not time-based', urn: d.urn, simple: d.simple, uppercase: d.uppercase }) +
        ui.note('Version 4 carries no timestamp. Version 1 timestamps are reconstructed from the 60-bit clock sequence; they reflect the generating machine clock, not the event time.');
    },
  });

  NF.tool({
    slug: 'jwt-expiration-checker', name: 'JWT Expiration Checker', cat: CAT,
    desc: 'Decodes exp, iat and nbf claims and reports whether the token is within its validity window.',
    source: LOCAL,
    note: 'The signature is not verified — this is a claims/timing inspection, not authentication. Never trust an unverified token for authorization.',
    fields: [{ id: 'jwt', label: 'JWT', type: 'textarea', rows: 4, value: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6Ik5FVEZPUkdFIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjE3MDAwMDM2MDB9.invalidsignature', required: true }],
    submit: 'Check expiry',
    async run(v) {
      const parts = String(v.jwt).trim().split('.');
      if (parts.length < 2) throw new Error('A JWT needs at least a header and payload segment.');
      const dec = (s) => {
        const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
        try { return JSON.parse(decodeURIComponent(Array.from(atob(b64), (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''))); }
        catch (e) { throw new Error('Segment is not valid base64url JSON.'); }
      };
      const header = dec(parts[0]);
      const payload = dec(parts[1]);
      const now = Math.floor(Date.now() / 1000);
      const exp = typeof payload.exp === 'number' ? payload.exp : null;
      const iat = typeof payload.iat === 'number' ? payload.iat : null;
      const nbf = typeof payload.nbf === 'number' ? payload.nbf : null;
      return {
        header, payload, algorithm: header.alg || 'none',
        signaturePresent: Boolean(parts[2]),
        exp, iat, nbf,
        expired: exp !== null ? exp < now : null,
        expiresIn: exp !== null ? exp - now : null,
        notBeforeOk: nbf !== null ? nbf <= now : null,
        issuedAt: iat, now,
        serverTime: new Date().toISOString(),
      };
    },
    render(d) {
      const tone = d.expired === null ? 'warn' : d.expired ? 'err' : 'ok';
      const label = d.expired === null ? 'No expiry claim' : d.expired ? 'Expired' : 'Valid window';
      return '<div class="nf-strip">' + ui.badge(label, tone) + ui.pill('alg ' + d.algorithm, /none/i.test(d.algorithm) ? 'err' : 'info') +
        (d.signaturePresent ? ui.pill('signature present (not verified)', 'warn') : ui.pill('unsigned', 'err')) + '</div>' +
        ui.kv({
          exp: d.exp ? NF.fmt.date(new Date(d.exp * 1000)) : 'not set',
          expiresIn: d.expiresIn !== null ? (d.expiresIn > 0 ? Math.floor(d.expiresIn / 60) + ' minutes' : Math.abs(d.expiresIn) + ' seconds ago') : '—',
          iat: d.iat ? NF.fmt.date(new Date(d.iat * 1000)) : 'not set',
          nbf: d.nbf ? NF.fmt.date(new Date(d.nbf * 1000)) : 'not set',
          notBeforeOk: d.notBeforeOk,
          checkedAgainst: d.serverTime + ' (server clock)',
          subject: d.payload.sub || '—', issuer: d.payload.iss || '—', audience: d.payload.aud || '—',
        }) +
        ui.sub('Header') + ui.pre(JSON.stringify(d.header, null, 2)) +
        ui.sub('Payload') + ui.pre(JSON.stringify(d.payload, null, 2));
    },
  });

  NF.tool({
    slug: 'cron-expression-parser', name: 'Cron Expression Parser', cat: CAT,
    desc: 'Explains a cron schedule and calculates the next runs in your local timezone.',
    source: LOCAL,
    note: 'Standard 5-field cron (minute hour day month weekday) or 6-field with seconds. Supports *, lists, ranges and /steps. Named months/weekdays, @reboot and L/W/# syntax are not supported.',
    fields: [{ id: 'expr', label: 'Cron expression', value: '*/15 9-17 * * 1-5', required: true }],
    submit: 'Parse cron',
    async run(v) {
      const parsed = cronParse(v.expr);
      const next = cronNext(parsed, 6);
      return { expression: v.expr.trim(), fields: parsed.parts, hasSeconds: parsed.hasSeconds, description: cronDescribe(parsed), next: next.map((d) => d.toISOString()), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    },
    render(d) {
      return '<div class="nf-strip">' + ui.badge(d.hasSeconds ? '6 fields (seconds)' : '5 fields', 'ok') + ui.pill(d.timezone, 'info') + '</div>' +
        ui.kv({ expression: d.expression, fields: d.fields.length, description: d.description }) +
        ui.sub('Next runs (local time)') + (d.next.length ? d.next.map((t) => '<div class="nf-line"><span class="nf-mono">' + NF.fmt.date(t) + '</span><span style="color:var(--muted);font-size:9px">' + NF.fmt.ago(t) + '</span></div>').join('') : '<div class="nf-empty">No upcoming run found within the search window.</div>') +
        ui.note('Day-of-month and day-of-week are combined with OR in classic cron. Times are calculated in ' + NF.esc(d.timezone) + ', so servers in another timezone can fire at a different absolute time — check the cron daemon\'s TZ.');
    },
  });

  NF.tool({
    slug: 'url-query-builder', name: 'URL Query Builder', cat: CAT,
    desc: 'Builds an encoded URL from a base address and parameter rows.', source: LOCAL,
    wide: false,
    fields: [
      { id: 'base', label: 'Base URL', value: 'https://api.example.com/v1/search', required: true },
      { id: 'params', label: 'Parameters (one key=value per line)', type: 'textarea', rows: 5, value: 'q=network tools\npage=2\nsort=relevance' },
    ],
    submit: 'Build URL',
    async run(v) {
      let url;
      try { url = new URL(v.base); } catch (e) { throw new Error('Base URL is not valid. Include https:// and a hostname.'); }
      const rows = [];
      for (const line of String(v.params || '').split(/\r?\n/)) {
        if (!line.trim()) continue;
        const idx = line.indexOf('=');
        if (idx < 0) throw new Error('Parameter line "' + line.slice(0, 30) + '" needs key=value.');
        const key = line.slice(0, idx).trim();
        const value = line.slice(idx + 1);
        if (!key) throw new Error('Empty parameter key.');
        url.searchParams.append(key, value);
        rows.push({ key, value });
      }
      return { base: v.base, url: url.href, encoded: url.search, origin: url.origin, path: url.pathname, parameters: rows, count: rows.length };
    },
    render(d) {
      return ui.sub('Built URL') + '<div class="nf-mono" style="font-size:10.5px;word-break:break-all;color:var(--text);padding:9px;border:1px solid var(--line);background:var(--panel2);border-radius:6px">' + NF.esc(d.url) + '</div>' +
        '<button class="nf-mini" data-copy-text="' + encodeURIComponent(d.url) + '" style="margin-top:8px">COPY URL</button>' +
        ui.kv({ origin: d.origin, path: d.path, encodedQuery: d.encoded, parameters: d.count }) +
        ui.table(d.parameters) +
        ui.note('Values are percent-encoded by URLSearchParams. Repeated keys are preserved in insertion order.');
    },
  });

  NF.tool({
    slug: 'punycode-converter', name: 'Punycode Converter', cat: CAT,
    desc: 'Converts internationalised domain names between Unicode and xn-- (punycode) form.',
    source: LOCAL,
    fields: [{ id: 'input', label: 'Domain or label', value: 'münchen.de', required: true, hint: 'Works per label; the full domain is converted label by label.' }],
    submit: 'Convert',
    async run(v) {
      const input = String(v.input).trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      const labels = input.split('.');
      const toAscii = labels.map((l) => (/^[\x00-\x7f]+$/.test(l) ? l : punyEncodeLabel(l))).join('.');
      const toUnicode = labels.map((l) => (/^xn--/i.test(l) ? punyDecodeLabel(l) : l)).join('.');
      const mixed = /xn--/i.test(input) ? 'punycode (ASCII)' : /[^\x00-\x7f]/.test(input) ? 'Unicode' : 'ASCII';
      return { input, detected: mixed, ascii: toAscii, unicode: toUnicode, labels: labels.map((l, i) => ({ input: l, ascii: toAscii.split('.')[i], unicode: toUnicode.split('.')[i] })) };
    },
    render(d) {
      return ui.kv({ input: d.input, detected: d.detected, ascii: d.ascii, unicode: d.unicode }) +
        ui.table(d.labels) +
        ui.note('Punycode is how DNS carries non-ASCII names. Lookalike domains (homographs) can abuse Unicode; compare the punycode form before trusting a domain.');
    },
  });

  NF.tool({
    slug: 'certificate-pem-decoder', name: 'Certificate PEM Decoder', cat: CAT,
    desc: 'Decodes a PEM/DER X.509 certificate locally: subject, issuer, validity, SANs and fingerprints.',
    source: LOCAL,
    fields: [{ id: 'pem', label: 'PEM or base64 certificate', type: 'textarea', rows: 7, value: '', placeholder: '-----BEGIN CERTIFICATE-----…', required: true }],
    submit: 'Decode certificate',
    async run(v) {
      const info = parseCertificatePem(v.pem);
      const b64 = String(v.pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
      const der = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const hex = async (alg) => Array.from(new Uint8Array(await crypto.subtle.digest(alg, der))).map((b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
      return Object.assign({}, info, { sha256: await hex('SHA-256'), sha1: await hex('SHA-1') });
    },
    render(d) {
      const flat = (arr) => (arr || []).map((x) => x.key + '=' + x.value).join(', ');
      return ui.kv({
        version: 'v' + d.version, serial: d.serial, subject: flat(d.subject), issuer: flat(d.issuer),
        notBefore: NF.fmt.date(d.notBefore), notAfter: NF.fmt.date(d.notAfter),
        publicKeyAlgorithm: d.publicKeyAlgorithm, publicKeyBits: d.publicKeyBits,
        signatureAlgorithm: d.signatureAlgorithm, derBytes: d.derBytes,
        sha256: d.sha256, sha1: d.sha1,
      }) +
        ui.sub('Subject Alternative Names') + (d.san.length ? d.san.map((s) => ui.pill(s, 'ok')).join('') : '<span style="color:var(--muted);font-size:10px">none</span>') +
        ui.sub('Extensions') + ui.kv(Object.fromEntries(Object.entries(d.extensions).filter(([k]) => k !== 'SAN').map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v]))) +
        ui.note('Decoding proves the certificate is readable DER. It does not validate the chain, the hostname or revocation.');
    },
  });

  NF.tool({
    slug: 'file-mime-detector', name: 'File MIME Type Detector', cat: CAT,
    desc: 'Identifies a file type from magic bytes, compares it with the extension and browser guess.',
    source: LOCAL + ' · first 8 KB read locally',
    fields: [{ id: 'file', label: 'Choose a file', type: 'file', required: true }],
    submit: 'Detect type',
    async run(v) {
      if (!v.file) throw new Error('Choose a file first.');
      const head = new Uint8Array(await v.file.slice(0, 8192).arrayBuffer());
      const ascii = Array.from(head.slice(0, 16)).map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
      const magic = [
        { sig: [0x89, 0x50, 0x4e, 0x47], mime: 'image/png', label: 'PNG image' },
        { sig: [0xff, 0xd8, 0xff], mime: 'image/jpeg', label: 'JPEG image' },
        { sig: [0x47, 0x49, 0x46, 0x38], mime: 'image/gif', label: 'GIF image' },
        { sig: [0x25, 0x50, 0x44, 0x46], mime: 'application/pdf', label: 'PDF document' },
        { sig: [0x50, 0x4b, 0x03, 0x04], mime: 'application/zip', label: 'ZIP archive (or docx/xlsx/apk/jar)' },
        { sig: [0x1f, 0x8b], mime: 'application/gzip', label: 'gzip archive' },
        { sig: [0x42, 0x5a, 0x68], mime: 'application/x-bzip2', label: 'bzip2 archive' },
        { sig: [0x37, 0x7a, 0xbc, 0xaf], mime: 'application/x-7z-compressed', label: '7-Zip archive' },
        { sig: [0x52, 0x61, 0x72, 0x21], mime: 'application/vnd.rar', label: 'RAR archive' },
        { sig: [0x7f, 0x45, 0x4c, 0x46], mime: 'application/x-elf', label: 'ELF executable' },
        { sig: [0x4d, 0x5a], mime: 'application/x-msdownload', label: 'Windows PE executable' },
        { sig: [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], mime: 'video/mp4', label: 'MP4 media' },
        { sig: [0x49, 0x44, 0x33], mime: 'audio/mpeg', label: 'MP3 audio (ID3)' },
        { sig: [0x4f, 0x67, 0x67, 0x53], mime: 'audio/ogg', label: 'Ogg media' },
        { sig: [0x1a, 0x45, 0xdf, 0xa3], mime: 'video/webm', label: 'Matroska/WebM media' },
        { sig: [0x49, 0x49, 0x2a, 0x00], mime: 'image/tiff', label: 'TIFF image' },
      ];
      let found = null;
      for (const m of magic) if (m.sig.every((b, i) => head[i] === b)) { found = m; break; }
      if (!found && head.length >= 12 && String.fromCharCode(...head.slice(4, 8)) === 'ftyp') found = { mime: 'video/mp4', label: 'ISO base media (MP4 family)' };
      if (!found && head.length >= 5 && String.fromCharCode(...head.slice(0, 5)) === '<?xml') found = { mime: 'application/xml', label: 'XML document' };
      if (!found && head.length >= 5 && String.fromCharCode(...head.slice(0, 5)) === '%PDF-') found = { mime: 'application/pdf', label: 'PDF document' };
      if (!found) {
        const text = new TextDecoder('utf-8', { fatal: false }).decode(head);
        const printable = Array.from(text).filter((c) => c >= ' ' || c === '\n' || c === '\t' || c === '\r').length / Math.max(1, text.length);
        if (printable > 0.95) {
          if (/^\s*(<!doctype html|<html)/i.test(text)) found = { mime: 'text/html', label: 'HTML document' };
          else if (/^\{|^\[/.test(text.trim())) found = { mime: 'application/json', label: 'JSON text' };
          else found = { mime: 'text/plain', label: 'Plain text' };
        }
      }
      const ext = (v.file.name.split('.').pop() || '').toLowerCase();
      const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await v.file.arrayBuffer()))).map((b) => b.toString(16).padStart(2, '0')).join('');
      return {
        name: v.file.name, size: v.file.size, extension: ext,
        browserType: v.file.type || 'not reported',
        detectedMime: found ? found.mime : 'application/octet-stream',
        detectedLabel: found ? found.label : 'Unrecognised binary',
        matchesBrowser: found ? v.file.type === found.mime || (found.mime === 'text/plain' && v.file.type.startsWith('text/')) : false,
        magicHex: Array.from(head.slice(0, 8)).map((b) => b.toString(16).padStart(2, '0')).join(' '),
        preview: ascii, sha256: sha,
      };
    },
    render(d) {
      return '<div class="nf-strip">' + ui.badge(d.detectedLabel, 'ok') + ui.pill(d.detectedMime, 'info') +
        (d.browserType && !d.matchesBrowser ? ui.badge('Browser guess differs', 'warn') : '') + '</div>' +
        ui.kv({ name: d.name, size: NF.fmt.bytes(d.size), extension: d.extension || 'none', detected: d.detectedMime, browserReported: d.browserType, magicBytes: d.magicHex, sha256: d.sha256 }) +
        ui.sub('First bytes (ASCII)') + ui.pre(d.preview) +
        ui.note('File type is inferred from magic bytes. Archives and containers can hold other formats; extensions are advisory only. Do not execute a file because it claims to be a document.');
    },
  });

  NF.tool({
    slug: 'binary-hex-converter', name: 'Binary / Hex Converter', cat: CAT,
    desc: 'Converts UTF-8 text to hex or binary and back, with byte counts.',
    source: LOCAL,
    fields: [
      { id: 'mode', label: 'Direction', type: 'select', options: [
        { value: 'text-hex', label: 'Text → Hex' }, { value: 'hex-text', label: 'Hex → Text' },
        { value: 'text-bin', label: 'Text → Binary' }, { value: 'bin-text', label: 'Binary → Text' }] },
      { id: 'input', label: 'Input', type: 'textarea', rows: 5, value: 'NETFORGE', required: true },
    ],
    submit: 'Convert',
    async run(v) {
      const input = String(v.input);
      let output, bytes;
      if (v.mode === 'text-hex') { bytes = new TextEncoder().encode(input); output = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join(' '); }
      else if (v.mode === 'text-bin') { bytes = new TextEncoder().encode(input); output = Array.from(bytes).map((b) => b.toString(2).padStart(8, '0')).join(' '); }
      else if (v.mode === 'hex-text') {
        const clean = input.replace(/0x/gi, '').replace(/[\s,:;-]/g, '');
        if (!/^[0-9a-f]*$/i.test(clean)) throw new Error('Hex input contains non-hex characters.');
        if (clean.length % 2) throw new Error('Hex input has an odd number of digits.');
        bytes = Uint8Array.from(clean.match(/.{2}/g) || [], (h) => parseInt(h, 16));
        output = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      } else {
        const clean = input.replace(/[^01]/g, '');
        if (!clean.length) throw new Error('Binary input contains no 0/1 digits.');
        if (clean.length % 8) throw new Error('Binary input length is not a multiple of 8 bits.');
        bytes = Uint8Array.from(clean.match(/.{8}/g), (b) => parseInt(b, 2));
        output = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      }
      return { mode: v.mode, inputBytes: new TextEncoder().encode(input).length, outputBytes: bytes.length, output, hexPreview: Array.from(bytes.slice(0, 32)).map((b) => b.toString(16).padStart(2, '0')).join(' ') };
    },
    render(d) {
      return ui.kv({ mode: d.mode, outputBytes: d.outputBytes, firstBytes: d.hexPreview }) + ui.sub('Output') + ui.pre(d.output) +
        '<button class="nf-mini" data-copy-text="' + encodeURIComponent(d.output) + '" style="margin-top:8px">COPY OUTPUT</button>' +
        ui.note('Conversion is byte-based UTF-8. Multi-byte characters produce several bytes per character, which is why byte counts can exceed character counts.');
    },
  });

  NF.tool({
    slug: 'text-diff-checker', name: 'Text Diff Checker', cat: CAT,
    desc: 'Line-by-line diff between two texts with additions and removals highlighted.',
    source: LOCAL,
    fields: [
      { id: 'a', label: 'Original', type: 'textarea', rows: 7, value: 'server 10.0.0.1\nport 80\nproxy off\nlog info', required: true },
      { id: 'b', label: 'Changed', type: 'textarea', rows: 7, value: 'server 10.0.0.2\nport 443\nproxy on\nlog info\nmtu 1500', required: true },
    ],
    submit: 'Compare text',
    async run(v) {
      const A = String(v.a).split(/\r?\n/), B = String(v.b).split(/\r?\n/);
      // LCS table (bounded for performance)
      const n = A.length, m = B.length;
      if (n * m > 400000) throw new Error('Text is too large for an in-browser diff (max ~600 lines each).');
      const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      const rows = [];
      let i = 0, j = 0;
      while (i < n && j < m) {
        if (A[i] === B[j]) { rows.push({ type: 'same', a: A[i], b: B[j], lineA: i + 1, lineB: j + 1 }); i++; j++; }
        else if (dp[i + 1][j] >= dp[i][j + 1]) { rows.push({ type: 'del', a: A[i], b: '', lineA: i + 1 }); i++; }
        else { rows.push({ type: 'add', a: '', b: B[j], lineB: j + 1 }); j++; }
      }
      while (i < n) { rows.push({ type: 'del', a: A[i], b: '', lineA: i + 1 }); i++; }
      while (j < m) { rows.push({ type: 'add', a: '', b: B[j], lineB: j + 1 }); j++; }
      return { added: rows.filter((r) => r.type === 'add').length, removed: rows.filter((r) => r.type === 'del').length, unchanged: rows.filter((r) => r.type === 'same').length, rows };
    },
    render(d) {
      return ui.stats([{ label: 'Added', value: d.added }, { label: 'Removed', value: d.removed }, { label: 'Unchanged', value: d.unchanged }]) +
        '<div class="nf-diff" style="margin-top:10px"><pre>' + d.rows.map((r) => '<span class="' + (r.type === 'del' ? 'del' : 'same') + '">' + (r.type === 'add' ? '' : (r.lineA || '') + '  ' + NF.esc(r.a)) + '</span>').join('\n') + '</pre>' +
        '<pre>' + d.rows.map((r) => '<span class="' + (r.type === 'add' ? 'add' : 'same') + '">' + (r.type === 'del' ? '' : (r.lineB || '') + '  ' + NF.esc(r.b)) + '</span>').join('\n') + '</pre></div>' +
        ui.note('Line diff uses a longest-common-subsequence algorithm. Whitespace differences count as changes.');
    },
  });
})();
