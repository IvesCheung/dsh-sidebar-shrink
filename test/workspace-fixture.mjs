// 端到端夹具（工作区折叠）：用 jsdom 复现侧边栏工作区树 + 工具栏，加载真实 client.js，
// 验证：1) 工具栏出现「折叠全部」按钮  2) 点一下所有分组 aria-expanded=false
//       3) 折叠结果写进 dsh.workspace.view.v5 的 groupExpansion
// 运行：npm i jsdom --no-save && node test/workspace-fixture.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const clientSrc = readFileSync(join(here, '..', 'client.js'), 'utf8');
const VIEW_KEY = 'dsh.workspace.view.v5';

function scene(seed) {
  const dom = new JSDOM('<!doctype html><html lang="zh-CN"><body></body></html>', { url: 'https://dsh.test/' });
  const w = dom.window;
  globalThis.window = w;
  globalThis.document = w.document;
  globalThis.MutationObserver = w.MutationObserver;
  globalThis.Element = w.Element;
  globalThis.HTMLElement = w.HTMLElement;
  globalThis.Node = w.Node;
  globalThis.localStorage = w.localStorage;
  globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(0), 0);
  if (seed !== null) w.localStorage.setItem(VIEW_KEY, seed);

  const D = w.document;
  const scroll = D.createElement('div');
  scroll.setAttribute('data-sidebar-scrollport', '');
  const root = D.createElement('div');
  root.className = 'bhn1Oq_root';
  const header = D.createElement('div');
  header.className = 'bhn1Oq_sectionHeader';
  header.setAttribute('data-sidebar-workspace-header', '');
  const label = D.createElement('span');
  label.className = 'bhn1Oq_sectionLabel bhn1Oq_wide';
  label.textContent = '工作区';
  const actions = D.createElement('div');
  actions.className = 'bhn1Oq_headerActions';
  const sliders = D.createElement('button');
  sliders.type = 'button';
  sliders.className = 'bhn1Oq_iconButton';
  sliders.setAttribute('aria-label', '视图选项');
  actions.appendChild(sliders);
  header.append(label, actions);
  const listArea = D.createElement('div');
  listArea.className = 'bhn1Oq_listArea';
  listArea.setAttribute('data-sidebar-list-area', '');
  const toggles = [];
  for (const key of ['ws-a', 'ws-b', 'ws-c']) {
    const row = D.createElement('div');
    row.className = 'YDXeBa_projectRow';
    row.setAttribute('role', 'treeitem');
    row.setAttribute('data-row-key', 'workspace:' + key);
    row.setAttribute('aria-expanded', 'true');
    row.addEventListener('click', () => {
      const next = row.getAttribute('aria-expanded') !== 'true';
      row.setAttribute('aria-expanded', String(next));
      toggles.push(key + '=' + next);
    });
    const title = D.createElement('span');
    title.textContent = key;
    row.appendChild(title);
    listArea.appendChild(row);
  }
  root.append(header, listArea);
  scroll.appendChild(root);
  D.body.appendChild(scroll);

  let registration = null;
  w.__ModuleLoader__ = { load(module) { registration = module; } };
  new w.Function('window', clientSrc)(w);
  const ctx = { effect(fn) { const dispose = fn(); return () => dispose?.(); }, on() {} };
  registration.factory(() => ({ ctx })).apply(ctx);
  return { w, D, header, actions, listArea, toggles };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const seed = JSON.stringify({ state: { groupBy: 'workspace', orderBy: 'updated', groupExpansion: {}, sessionOrderByAccount: {}, archivedFilter: 'default' }, version: 5 });
const s = scene(seed);
await sleep(200);

const button = s.actions.querySelector('[data-sidebar-fold-all]');
const mounted = button !== null;
const labelBefore = mounted ? button.getAttribute('aria-label') : null;
const expandedBefore = [...s.listArea.querySelectorAll('[data-row-key^="workspace:"]')].map((r) => r.getAttribute('aria-expanded'));

if (mounted) button.click();
await sleep(200);

// 第二拍：折叠后按钮应被隐藏（没有可折叠的分组），并且要能再次点开
const stillThere = s.actions.querySelector('[data-sidebar-fold-all]');
const expandedAfter = [...s.listArea.querySelectorAll('[data-row-key^="workspace:"]')].map((r) => r.getAttribute('aria-expanded'));
const storedRaw = s.w.localStorage.getItem(VIEW_KEY);
const groupExpansion = JSON.parse(storedRaw).state.groupExpansion;

console.log(JSON.stringify({
  mounted,
  label: labelBefore,
  sliderStillFirst: s.actions.firstElementChild === s.actions.querySelector('button[aria-label="视图选项"]'),
  expandedBefore,
  expandedAfter,
  clicks: s.toggles,
  groupExpansion,
  hiddenWhenNothingToFold: stillThere !== null && stillThere.style.display === 'none',
}, null, 1));