// 端到端夹具（侧栏管理浮层）：jsdom 复现面板行 + 槽位注册，加载真实 client.js，
// 验证：1) 插件把条目注册进 sidebar.panellist.actions 槽
//       2) onDismiss + renderManager → 弹出浮层并列出所有面板
//       3) 插件市场为常驻（开关禁用） 4) 拨某行开关 → 触发该行 unpin
// 运行：npm i jsdom --no-save && node test/manager-fixture.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const clientSrc = readFileSync(join(here, '..', 'client.js'), 'utf8');
const LABELS = ['插件', '插件市场', '自动化任务', '灵枢', '上下文洞察', '技能中心', 'Purge', 'SSH'];

function makeRow(D, label, onUnpin) {
  const entry = D.createElement('div');
  const wrap = D.createElement('div');
  const btn = D.createElement('button');
  btn.setAttribute('aria-label', label);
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

const dom = new JSDOM('<!doctype html><html lang="zh-CN"><body></body></html>', { url: 'https://dsh.test/' });
const w = dom.window;
// 最小 React 替身：只需要 createElement，条目组件本身是普通函数
const ReactStub = { createElement: (type, props, ...kids) => ({ type, props: { ...(props ?? {}), children: kids.length > 1 ? kids : kids[0] } }) };
Object.assign(globalThis, {
  window: w, document: w.document, MutationObserver: w.MutationObserver,
  Element: w.Element, HTMLElement: w.HTMLElement, Node: w.Node, localStorage: w.localStorage,
  requestAnimationFrame: (fn) => setTimeout(() => fn(0), 0),
});
const D = w.document;
const scroll = D.createElement('div');
scroll.setAttribute('data-sidebar-scrollport', '');
const nav = D.createElement('nav');
scroll.appendChild(nav);
D.body.appendChild(scroll);
const unpinned = [];
for (const label of LABELS) nav.appendChild(makeRow(D, label, (hit) => unpinned.push(hit)));

// 槽位替身：记录注册的组件
const registered = [];
const slots = {
  inject(name, fn) { fn(); return () => {}; },
  register(options, Component) { registered.push({ options, Component }); return () => {}; },
};

let registration = null;
w.__ModuleLoader__ = { load(module) { registration = module; } };
new w.Function('window', 'require', clientSrc)(w, (id) => (id === 'react' ? ReactStub : undefined));
const ctx = { effect(fn) { fn(); }, get: (name) => (name === 'slots' ? slots : undefined), on() {} };
registration.factory((id) => (id === 'react' ? ReactStub : undefined)).apply(ctx);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
await sleep(200);

const entry = registered.find((r) => r.options?.name === 'sidebar.panellist.actions');
const props = entry === undefined ? null : entry.Component({ onDismiss: () => {} });
const entryText = props === null ? null : (typeof props.props.children === 'string' ? props.props.children : props.props.children);

// 模拟菜单项被选中：直接调 renderManager 的对外入口（通过触发组件 onSelect）
let dismissed = false;
const props2 = entry === undefined ? null : entry.Component({ onDismiss: () => { dismissed = true; } });
if (props2 !== null) {
  if (typeof props2.props.onSelect === 'function') props2.props.onSelect();
  else if (typeof props2.props.onClick === 'function') props2.props.onClick();
}
await sleep(150);

const backdrop = D.getElementById('dsh-sidebar-shrink-manager');
const dialog = backdrop === null ? null : backdrop.querySelector('[role="dialog"]');
const names = dialog === null ? [] : [...dialog.querySelectorAll('.dsh-shrink-row .dsh-shrink-name')].map((n) => n.textContent);
const switches = dialog === null ? [] : [...dialog.querySelectorAll('.dsh-shrink-switch')];
const marketRow = dialog === null ? null : [...dialog.querySelectorAll('.dsh-shrink-row')]
  .find((row) => row.querySelector('.dsh-shrink-name').textContent === '插件市场');
const pluginIndex = names.indexOf('插件');
if (pluginIndex >= 0) switches[pluginIndex].click();
await sleep(150);

console.log(JSON.stringify({
  slotRegistered: entry !== undefined,
  slotId: entry === undefined ? null : entry.options.id,
  entryText,
  onDismissFired: dismissed,
  dialogOpened: dialog !== null,
  dialogLabel: dialog === null ? null : dialog.getAttribute('aria-label'),
  rowsListed: names,
  pluginMarketLocked: marketRow === null ? null : marketRow.querySelector('.dsh-shrink-switch').disabled,
  pluginMarketState: marketRow === null ? null : marketRow.querySelector('.dsh-shrink-state').textContent,
  unpinnedAfterToggle: unpinned,
}, null, 1));
