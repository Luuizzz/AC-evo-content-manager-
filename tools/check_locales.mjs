// How much of this UI each language of web/locales knows. They come from
// ACECM's own pages; what they lack shows in English. Spanish is ours
// (js/00-i18n.js, js/00b-es.js) and has to be complete.
//   node tools/check_locales.mjs            tells
//   node tools/check_locales.mjs --strict   and fails when Spanish lacks a text
// Only texts written out in t('...') or tt('...') are seen, not t(variable).
import fs from 'fs';
import path from 'path';

const web = path.join(import.meta.dirname, '..', 'acecm', 'web');
const read = (...p) => fs.readFileSync(path.join(web, ...p), 'utf8');
const texts = new Map();
for (const f of fs.readdirSync(path.join(web, 'js')).filter(f => f.endsWith('.js'))) {
  for (const m of read('js', f).matchAll(/(?<![\w.$])tt?\(\s*('(?:[^'\\\r\n]|\\.)*'|"(?:[^"\\\r\n]|\\.)*")/g)) {
    texts.set(Function('return ' + m[1])(), f);
  }
}
texts.delete('');
const first = read('js', '00-i18n.js');
const ES = Function(first.slice(0, first.indexOf('\n};') + 3) + read('js', '00b-es.js') + '\nreturn ES;')();
const gone = [...texts].filter(([t]) => !Object.hasOwn(ES, t));
gone.forEach(([t, f]) => console.log(`   es, ${f}: ${JSON.stringify(t)}`));

const numbered = s => { const n = []; return s.replace(/\{(\w+)\}/g, (_, k) => `{${n.includes(k) ? n.indexOf(k) : n.push(k) - 1}}`); };
const known = fs.readdirSync(path.join(web, 'locales')).filter(f => f.endsWith('.js')).map(f => {
  const src = read('locales', f).trim();
  const has = JSON.parse(src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1));
  return Math.round(100 * [...texts.keys()].filter(t => Object.hasOwn(has, t) || Object.hasOwn(has, numbered(t))).length / texts.size);
});
console.log(`languages: ${texts.size} texts, Spanish lacks ${gone.length}, the others know ${Math.min(...known)} to ${Math.max(...known)} %`);
process.exit(gone.length && process.argv.includes('--strict') ? 1 : 0);
