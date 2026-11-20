// 端到端夹具：用 jsdom 复现侧边栏行结构，加载仓库里真实的 client.js，验证
//   1) 手动收起会被记住   2) 刷新后自动收起   3) 手动重新固定会清除记录
// 运行：npm i jsdom --no-save && node test/dom-fixture.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const clientSrc = readFileSync(join(here, '..', 'client.js'), 'utf8');
const KEY = 'dsh.sidebarFold.hidden.v1';
const LABELS = ['插件市场', '插件', '自动化任务', '灵枢', '上下文洞察', '技能中心', 'Purge', 'SSH'];

function makeRow(D, label, onUnpin) {
  const entry = D.createElement('div');
  const wrap = D.createElement('div');
  const btn = D.createElement('button');
  btn.setAttribute('aria-label', label);
  if (label === '插件市场') btn.setAttribute('aria-haspopup', 'menu');
  wrap.appendChild(btn);
  if (label !== '插件市场') {
    const un = D.createElement('button');
    un.setAttribute('aria-label', '从侧边栏取消固定' + label);
    un.addEventListener('click', () => { onUnpin(label); entry.remove(); });
    wrap.appendChild(un);
  }
  entry.appendChild(wrap);
  return entry;
}

function scene(seed) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://dsh.test/' });
  const w = dom.window;
  globalThis.window = w;
  globalThis.document = w.document;
  globalThis.MutationObserver = w.MutationObserver;
  globalThis.Element = w.Element;
  globalThis.HTMLElement = w.HTMLElement;
  globalThis.Node = w.Node;
  globalThis.localStorage = w.localStorage;
  globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(0), 0);
  if (seed !== null) w.localStorage.setItem(KEY, seed);
  const clicks = [];
  const D = w.document;
  const scroll = D.createElement('div');
  scroll.setAttribute('data-sidebar-scrollport', '');
  const nav = D.createElement('nav');
  scroll.appendChild(nav);
  D.body.appendChild(scroll);
  for (const label of LABELS) nav.appendChild(makeRow(D, label, (hit) => clicks.push(hit)));
  let registration = null;
  w.__ModuleLoader__ = { load(module) { registration = module; } };
  new w.Function('window', clientSrc)(w);
  const ctx = { effect(fn) { const dispose = fn(); return () => dispose?.(); }, on() {} };
  registration.factory(() => ({ ctx })).apply(ctx);
  return { w, D, nav, clicks };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const first = scene(null);
await sleep(150);
first.nav.querySelector('button[aria-label="从侧边栏取消固定灵枢"]').click();
first.nav.querySelector('button[aria-label="从侧边栏取消固定上下文洞察"]').click();
await sleep(250);
const stored = first.w.localStorage.getItem(KEY);

const second = scene(stored);
await sleep(400);
const remaining = [...second.nav.querySelectorAll('button[aria-label]')]
  .map((b) => b.getAttribute('aria-label'))
  .filter((label) => label && !label.startsWith('从侧边栏'));

second.nav.appendChild(makeRow(second.D, '灵枢', (hit) => second.clicks.push(hit)));
await sleep(400);
const afterRepin = second.w.localStorage.getItem(KEY);

[...second.nav.querySelectorAll('button')]
  .find((b) => b.getAttribute('aria-label') === '从侧边栏取消固定SSH')
  .click();
await sleep(250);

console.log(JSON.stringify({
  storedAfterHiding: stored,
  appliedOnReload: second.clicks,
  remainingAfterReload: remaining,
  storedAfterRepin: afterRepin,
  storedAfterManualSsh: second.w.localStorage.getItem(KEY),
}, null, 1));
