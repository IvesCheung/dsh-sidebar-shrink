# 实现细节与验证记录

## 为什么是「装饰」而不是「重写」

DSH 的侧栏由 `@deepseek-ai/dsh-client-ui-sidebar` 渲染，行列表来自：

```js
panels.filter(({ id }) => id === `plugins` || !hasEntryActions || !unpinned.includes(id))
```

`unpinned` 来自 `createPanelPins()`，是一个 `createSnapshotStore`，**纯内存**：

```js
const FIXED_PANEL_ID = `plugins`;
const canUnpin = hasEntryActions && id !== `plugins`;
```

所以收起的行会进「更多」（`EntryMenuContent` 的 `moreEntries = entries.filter(entry => !entry.pinned)`），入口不会丢，但**刷新即回弹**。

要彻底改行为，得替换 `sidebar.panellist` 子树——和任何也在该槽位注册的插件冲突。因此本插件选择：**只点用户本来就能点的控件**，把「结果」持久化。

## 三个部分

### 面板行（DOM 侧，无需 React）

| 步骤 | 实现 |
| --- | --- |
| 定位面板列表 | `[data-sidebar-scrollport]` 下的 `nav` |
| 识别面板按钮 | `button[aria-label]`，排除 `aria-haspopup` 与 unpin 控件 |
| 识别 unpin 控件 | `aria-label` 命中 `panels.unpin` 文案：中文前缀 `从侧边栏取消固定` / `从左侧栏取消固定` / `从侧栏取消固定`，英文前缀 `Unpin from sidebar` / `Unpin from the sidebar`；英文另有姓名在前的词序，用 `UNPIN_INFIX`（` from sidebar` / ` from the sidebar` / ` from left sidebar` / ` from the left sidebar`）兜住 |
| 由 unpin 反查面板名 | 去前缀或去中缀即面板显示名，绕开「控件自己和面板按钮长得一样」的歧义 |
| 收起 | 对该行的 unpin 控件 `click()` |
| 记录 | 捕获阶段（window + document 双绑定，同一 `event` 用 `WeakSet` 去重）监听 `click`：点 **unpin 控件** → 写入 `localStorage['dsh.sidebarShrink.hidden.v1']`；点**面板行本身** → 从记录里移除（用户想让它留在侧栏） |
| 刷新恢复 | 每帧 reconcile：仍可见且在记录里的行 → 点它的 unpin，每个标签最多补按 `REAPPLY_BUDGET = 2` 次 |
| 固定项 | `FIXED_LABELS = ['插件市场','Plugin market','插件管理','Plugin manager','插件管理面板']`，永不记录、永不点击 |

**为什么需要 `REAPPLY_BUDGET` 而不是「收过就删记录」**：早先的写法是"本次加载里被我们收过、之后又出现的行 → 从记录里移除"，本意防死循环，实际把「外壳重渲染把行画回来」也当成用户重新固定，于是取消固定永远存不下来。现在的做法是记录只增不减（只在用户点行、点「移回侧栏」、点「恢复默认」时减），回弹由预算封顶：一轮点击最多补两按，之后放手，绝不在用户侧栏里循环点击。

`FIXED_PANEL_ID` 是 `plugins`，其 unpin 控件根本不渲染，所以插件市场天然不受影响。

### 「更多」菜单条目（React 侧，槽位）

`PanelMoreMenu` 的内容是槽位 `sidebar.panellist.actions`：

```js
children: renderSlot(`sidebar.panellist.actions`, { entries, onOpen, onPinnedChange, onDismiss })
```

本插件用同一套注册方式（`dsh-client-ui-entry-customization` 是现成范例）：

```js
inject: ['slots'],
apply(ctx) {
  const slots = ctx.get('slots');
  slots.inject('sidebar.panellist.actions', () => slots.register({
    name: 'sidebar.panellist.actions',
    id: 'sidebar-shrink',
    order: -10,
  }, Entry));
}
```

`order: -10` 让它排在官方「查看更多/创建插件」之前。条目用原生 `MenuItemButton`（拿不到时退回普通 `button[role=menuitem]`），`onSelect` 里先 `onDismiss()` 关菜单，再开浮层。

> 第一版曾用 DOM 注入给 `[role="menu"]` 塞按钮，被废弃：菜单是 portal 渲染且开合即重建，依赖它的 DOM 属于自找麻烦。

### 工作区一键折叠

分组行的渲染：

```js
<div data-row-key={`workspace:${group.key}`} role="treeitem"
     aria-expanded={row.expanded} onClick={onToggle}>
```

`foldAll()` 找所有 `aria-expanded="true"` 的分组行逐个 `click()`，同时把 `localStorage['dsh.workspace.view.v5']` 的 `state.groupExpansion[key]` 写成 `false`——先落盘、刷新不回弹。展开默认值来自：

```js
const expandedGroups = useMemo(() => {
  const ancestorKeys = new Set(parents.values());
  return [...workspaces.map(w => w.workspaceId), ''].filter(key => groupExpansion[key] ?? ancestorKeys.has(key));
});
```

即「没显式设置过 = 展开」，所以写 `false` 是唯一稳的持久化方式。

按钮插在 `[data-sidebar-workspace-header]` 的 `headerActions` 首位，28×28，无分组时 `display:none`；界面语言取自 `document.documentElement.lang`。

## 验证：三个 jsdom 端到端夹具

全部加载**真实的 `client.js`**，不 mock 插件逻辑：

```bash
npm i jsdom --no-save
node test/dom-fixture.mjs
node test/workspace-fixture.mjs
node test/manager-fixture.mjs
```

实测输出（2026-11-20）：

```json
// test/dom-fixture.mjs —— 收起即记 / 刷新自动收 / 重放不毁记录 / 手动取消固定（2026-12-01）
{"storedAfterHiding":"[\"灵枢\",\"上下文洞察\"]",
 "appliedOnReload":["灵枢","上下文洞察","灵枢","SSH"],
 "remainingAfterReload":["插件市场","插件","自动化任务","技能中心","Purge","SSH"],
 "storedAfterRepin":"[\"灵枢\",\"上下文洞察\"]",
 "storedAfterManualSsh":"[\"灵枢\",\"上下文洞察\",\"SSH\"]",
 "checks":{"手动取消固定被记住":true,"刷新后重放过去的行":true,"重放后行不在侧栏":true,
           "重放不会自毁记录":true,"刷新后手动取消固定仍被记录":true,"常驻面板不受影响":true}}

// test/workspace-fixture.mjs —— 按钮挂载 / 三组全折叠 / 状态落盘 / 无分组时隐藏
{"mounted":true,"label":"折叠全部工作区",
 "expandedBefore":["true","true","true"],
 "expandedAfter":["false","false","false"],
 "clicks":["ws-a=false","ws-b=false","ws-c=false"],
 "groupExpansion":{"ws-a":false,"ws-b":false,"ws-c":false},
 "hiddenWhenNothingToFold":true}

// test/manager-fixture.mjs —— 槽位注册 / 浮层 / 插件市场锁定 / 拨开关
{"slotRegistered":true,"slotId":"sidebar-shrink","entryText":"侧栏管理…",
 "onDismissFired":true,"dialogOpened":true,"dialogLabel":"侧栏面板",
 "rowsListed":["插件","插件市场","自动化任务","灵枢","上下文洞察","技能中心","Purge","SSH"],
 "pluginMarketLocked":true,"pluginMarketState":"常驻",
 "unpinnedAfterToggle":["插件"]}
```

## 已知限制

- 面板行以**显示名**为键：切语言后记录对不上，需要重收一次（面板 id 在 DOM 里不可得）。中文与英文 unpin 文案都已覆盖，顺序无关。
- 只在宽侧栏（`wide`）时有意义；窄栏没有 unpin 控件，插件不做任何事。
- 如果上游把 unpin 的 aria-label 文案大改，需要同步 `UNPIN_PREFIXES`（前缀型）与 `UNPIN_INFIX`（英文 `Unpin {name} from sidebar` 型）。
- shell 的 pin 集合仍是内存态；插件只在 `localStorage` 里记「应该收起谁」，单次加载每标签最多补按 `REAPPLY_BUDGET` 次。
