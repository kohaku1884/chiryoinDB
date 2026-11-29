// 体験版（単一HTML）を作る: public/style.css + artifact/local-api.js + public/app.js
// 使い方: node artifact/build.mjs [出力先]   既定: dist/sheet.html
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2] || 'dist/sheet.html';
const css = fs.readFileSync('public/style.css', 'utf8');
const body = css.slice(css.indexOf('* { box-sizing')) // 色トークンは下で定義し直す
  .replace('button.btn { background: var(--accent); color: #fff;', 'button.btn { background: var(--accent); color: var(--on-accent);')
  .replace(/@media \(prefers-color-scheme: dark\) \{ button\.btn \{[^}]*\} \}\n/, '');
const light = '--bg: #f5f6f8; --card: #fff; --text: #1f2937; --muted: #6b7280; --line: #e5e7eb; --accent: #0f766e; --accent-bg: #ccfbf1; --warn: #b45309; --warn-bg: #fef3c7; --danger: #b91c1c; --calc: #f3f4f6; --miss: #fde8e8; --miss-line: #f0b3b3; --on-accent: #fff;';
const dark = '--bg: #111827; --card: #1f2937; --text: #f3f4f6; --muted: #9ca3af; --line: #374151; --accent: #2dd4bf; --accent-bg: #134e4a; --warn: #fbbf24; --warn-bg: #451a03; --danger: #f87171; --calc: #273244; --miss: #4a2323; --miss-line: #7d3a3a; --on-accent: #042f2e; color-scheme: dark;';
const styles = `:root { ${light} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${dark} } }
:root[data-theme="dark"] { ${dark} }
${body}
header, nav, main { padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
.login button { white-space: normal; }`;

const api = fs.readFileSync('artifact/local-api.js', 'utf8').replace('export function createLocalApi', 'function createLocalApi');
const app = fs.readFileSync('public/app.js', 'utf8');
const html = `<title>患者管理シート</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700&display=swap">
<style>
${styles}
</style>
<div id="app"></div>
<script type="module">
${api}
const mem = new Map();
const storage = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return mem.get(k) ?? null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { mem.set(k, v); } },
  remove: (k) => { try { localStorage.removeItem(k); } catch { mem.delete(k); } },
};
globalThis.__localApi = createLocalApi(storage);
${app}
</script>
`;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`${out} (${(html.length / 1024).toFixed(0)} KB)`);
