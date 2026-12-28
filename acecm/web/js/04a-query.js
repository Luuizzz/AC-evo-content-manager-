/* ACECM UI - the filter language. Pure: no DOM, no API, no translation.

     brand:bmw power>400 drive:rwd,awd #gt3 fav:yes "m4 gt3"

   A space means "and", a comma inside a value means "or", ! or - in front
   means "not". Numbers take : = > < >= <= and ranges (power:400-600).
   `key:none` finds what has no data. Anything else is plain text to look for.
   ⚠ What is unknown never matches a comparison, negated or not: a car without
   specs is not a light car, and not a heavy one either. */
const Query = (() => {
  const OPS = /^(!|-)?([\p{L}\d_-]+?)(>=|<=|[:=<>])(.*)$/su;
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const YES = ['yes', 'y', 'si', '1', 'true', '+'], NO = ['no', 'n', '0', 'false', '-'];
  const NONE = ['none', '?'];

  /* Words, with quotes kept together. */
  function split(text) {
    const out = [];
    let cur = '', q = false, start = 0;
    const s = String(text || '');
    for (let i = 0; i <= s.length; i++) {
      const c = s[i];
      if (c === '"') { q = !q; cur += c; continue; }
      if (i === s.length || (!q && /\s/.test(c))) {
        if (cur) out.push({ raw: cur, start, end: i, open: q || i === s.length });
        cur = '';
        start = i + 1;
        continue;
      }
      cur += c;
    }
    return out;
  }
  /* Out of its quotes; "" inside them is a quote. */
  function unquote(s) {
    let out = '', q = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== '"') out += s[i];
      else if (q && s[i + 1] === '"') { out += '"'; i++; }
      else q = !q;
    }
    return out;
  }

  function number(s) {
    const v = String(s).trim().replace(',', '.');
    return /^\d*\.?\d+$/.test(v) ? Number(v) : null;
  }

  function resolve(schema, key) {
    const k = norm(key);
    if (schema[k]) return k;
    return Object.keys(schema).find(n => (schema[n].alias || []).includes(k)) || null;
  }

  /* One word into a term: {raw, text} for plain words, {raw, key, op, ...}
     for filters. state: 'ok', 'open' (still being typed) or 'bad'. */
  function term(raw, schema) {
    const tag = /^(!|-)?#(.*)$/s.exec(raw);
    if (tag && resolve(schema, 'tag')) {
      const v = norm(unquote(tag[2]));
      return { raw, key: 'tag', op: ':', neg: !!tag[1], values: v ? [v] : [], state: v ? 'ok' : 'open' };
    }
    const m = OPS.exec(raw);
    if (!m || !/^\p{L}/u.test(m[2])) return { raw, text: norm(unquote(raw)), state: 'ok' };
    const key = resolve(schema, m[2]);
    const val = unquote(m[4]).trim();
    const out = { raw, key: key || m[2], op: m[3] === '=' ? ':' : m[3], neg: !!m[1], value: val, values: [], state: 'ok' };
    if (!key) return { ...out, state: 'bad' };
    if (!val) return { ...out, state: 'open' };
    if (out.op === ':' && NONE.includes(norm(val))) return { ...out, none: true };
    const type = schema[key].type;
    if (type === 'num') {
      // (a field may take more than one unit: read() makes them the same)
      const read = schema[key].read || (n => n), num = v => { const n = number(v); return n == null ? n : read(n); };
      if (out.op !== ':') {
        const n = num(val);
        return n == null ? { ...out, state: 'bad' } : { ...out, num: n };
      }
      const r = /^([\d.,]*\d)?\s*(?:-|\.\.)\s*([\d.,]*\d)?$/.exec(val);
      const one = num(val);
      if (one != null) return { ...out, min: one, max: one, exact: true };
      if (!r || (r[1] === undefined && r[2] === undefined)) return { ...out, state: 'bad' };
      const lo = r[1] === undefined ? -Infinity : num(r[1]), hi = r[2] === undefined ? Infinity : num(r[2]);
      return lo == null || hi == null ? { ...out, state: 'bad' } : { ...out, min: Math.min(lo, hi), max: Math.max(lo, hi) };
    }
    if (out.op !== ':') return { ...out, state: 'bad' };
    if (type === 'bool') {
      const v = norm(val);
      return YES.includes(v) ? { ...out, yes: true } : NO.includes(v) ? { ...out, yes: false } : { ...out, state: 'bad' };
    }
    out.values = val.split(',').map(norm).filter(Boolean);
    return out.values.length ? out : { ...out, state: 'open' };
  }

  /* `power> 400` and `brand: bmw` are what people type: a filter that ends in
     its operator takes the next word. */
  function parse(text, schema) {
    const words = split(text), out = [];
    for (let i = 0; i < words.length; i++) {
      let w = words[i], x = term(w.raw, schema);
      const next = words[i + 1];
      if (x.state === 'open' && x.key !== 'tag' && next && !term(next.raw, schema).key) {
        w = { raw: w.raw + next.raw, start: w.start, end: next.end, open: next.open };
        x = term(w.raw, schema);
        i++;
      }
      out.push({ ...x, start: w.start, end: w.end, last: w.open });
    }
    return out;
  }

  /* true, false, or null for "not known". */
  function test(x, get, schema) {
    const v = get(x.key);
    const empty = v == null || v === '' || (Array.isArray(v) && !v.length);
    if (x.none) return empty;
    const type = schema[x.key].type;
    if (type === 'bool') return !!v === x.yes;
    if (type === 'list') return (Array.isArray(v) ? v : []).some(one => x.values.some(w => norm(one).startsWith(w)));
    if (empty) return null;
    if (type === 'num') {
      const n = Number(v);
      if (x.op === '>') return n > x.num;
      if (x.op === '<') return n < x.num;
      if (x.op === '>=') return n >= x.num;
      if (x.op === '<=') return n <= x.num;
      return x.exact && Number.isInteger(x.min) ? Math.round(n) === x.min : n >= x.min && n <= x.max;
    }
    const s = norm(v);
    return x.values.some(w => (type === 'enum' ? s.startsWith(w) : s.includes(w)));
  }

  /* get(item, key) reads one field; text(item) is what plain words look in. */
  function matcher(text, schema, get, plain) {
    const terms = parse(text, schema).filter(x => x.state === 'ok');
    if (!terms.length) return () => true;
    return item => terms.every(x => {
      if (x.text !== undefined) return !x.text || norm(plain(item)).includes(x.text);
      const r = test(x, k => get(item, k), schema);
      return r === null ? false : r !== x.neg;
    });
  }

  const quote = v => (/[\s,"]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  /* The same filter written the same way, to compare a filter with a saved view. */
  const canon = (text, schema) => parse(text, schema)
    .map(x => (x.text !== undefined ? x.text : norm(x.raw))).filter(Boolean).sort().join(' ');

  return { parse, matcher, quote, canon, norm };
})();
if (typeof module !== 'undefined') module.exports = Query;
