# dsh-sidebar-shrink

插件一个个装进来，侧边栏一行一行长下去；可每天真正点开的，翻来覆去也就那几行。

其余的并不冗余，只是很久没被想起——却依然排在每一次滚动的路上。

**dsh-sidebar-shrink 不删它们，只让它们退到「更多」里待着。**

![默认与收起后的侧边栏](assets/before-after.png)

## 它做什么

- **面板收起会记住**：把不常用的面板（灵枢、上下文洞察、技能中心……）从侧栏挪进「更多」，刷新、重启都还在「更多」里，入口一个不丢。
- **「侧栏管理…」**：在「更多」菜单顶部开一个面板列表，用开关直接决定去留，不必去追浮现的图钉。「插件市场」是 shell 的固定项，标为「常驻」不可关。
- **一键折叠全部工作区**：工作区标题栏多一个按钮，把展开的分组一次收干净，状态同样落盘。
- **不改 shell 任何实现**：它只点用户本来就能点的控件，把结果记下来。所以升级 DSH 不会把它冲掉，也不会和其他插件抢渲染。

![侧栏管理浮层](assets/manager.png)

## 安装

### 从 awesome-dsh-plugin 列表

条目在 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 的 `ui` 分类下，收录后可直接用列表里的 `dsh plugin add` 命令安装。

### 本地目录

```
插件 → 添加插件 → 选本地目录 dsh-sidebar-shrink
```

### 命令行

```bash
dsh plugin add git+https://github.com/IvesCheung/dsh-sidebar-shrink.git
```

### 无 install 的挂载

profile 的依赖树不适合重装时，用链接 + patch 行也能挂：

```bash
node -e "require('fs').symlinkSync('C:/path/to/dsh-sidebar-shrink','C:/Users/<you>/.dsh/profiles/web/node_modules/dsh-sidebar-shrink','junction')"
```

然后在同目录 `cordis.patch.yml` 末尾加：

```yaml
- insert:
    - id: sidebar-shrink
      name: dsh-sidebar-shrink
      config: {}
```

`patchReload: live` 时刷新页面即生效。

## 用法

1. 「更多」→ **侧栏管理…**，用开关关掉不常用的面板；或直接悬停某个面板行点图钉。
2. 工作区标题栏点 **折叠全部工作区**，一次收干净。
3. 想反悔：在「更多」里点该行的**图钉**把面板放回侧栏（插件自动清除记录）；或打开浮层，在「更多」一栏里点 **移回侧栏**；浮层里的 **恢复默认** 会把所有已收起的行一次点回来。

## 平台

Windows / macOS / Linux 同一套代码：只用 DOM、`localStorage` 和原生事件，无 `process`、无路径拼接、无平台分支。挂载点全部是 shell 自己的 `data-sidebar-scrollport`、`data-row-key`、`data-sidebar-workspace-header` 与 `aria-label`。

已实测：Windows 桌面版 + jsdom 端到端夹具。macOS 未在真机跑过。

## 已知限制

- 面板以**显示名**为键记录，切换界面语言后需要重新收一次（中英两种 unpin 文案都已支持，顺序无关）。
- 只在宽侧栏（带文字的那一栏）有意义；窄栏没有 unpin 控件，插件在窄栏不做任何事。
- 若上游把 unpin 控件的 `aria-label` 换成完全不同的说法，需要同步 `UNPIN_PREFIXES` 与 `UNPIN_INFIX`。
- shell 的 pin 集合本身仍是内存态：插件用 `localStorage` 记「应该收起谁」，每次加载最多补按两轮（`REAPPLY_BUDGET`），超预算就停手，不会在侧栏里点个没完。

## 开发

```bash
npm i jsdom --no-save
node test/dom-fixture.mjs        # 收起即记 / 刷新自动收 / 重放不毁记录 / 手动取消固定
node test/workspace-fixture.mjs  # 折叠全部 / 状态落盘 / 无分组时隐藏
node test/manager-fixture.mjs    # 槽位注册 / 浮层 / 插件市场锁定
```

实现细节与夹具实测输出见 [docs/DETAIL.md](docs/DETAIL.md)。

## License

MIT © IvesCheung
