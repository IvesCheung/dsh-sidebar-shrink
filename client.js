window.__ModuleLoader__.load({
  id: 'dsh-sidebar-shrink',
  factory(require) {
    /**
     * Sidebar shrinking, in three layers.
     *
     * 1. Panels. The shell keeps its pin set in memory (createPanelPins in
     *    dsh-client-ui-sidebar), so every manual unpin is forgotten on reload.
     *    This module re-applies the user's choices on boot by pressing the same
     *    unpin control the shell renders on row hover, and records new choices
     *    from the clicks the user makes. Rows always land in "More", so nothing
     *    becomes unreachable: the More menu still opens and pins them back.
     *
     * 2. Workspaces. The workspace tree (dsh-client-ui-workspace) persists its
     *    expansion flags in the store `dsh.workspace.view.v5`, but only for the
     *    groups the user toggles by hand. This module adds one button to the
     *    workspace toolbar that collapses every group at once, by clicking each
     *    expanded group row the way the user would and recording the flag.
     */
    const STORAGE_KEY = 'dsh.sidebarShrink.hidden.v1';
    const VIEW_STORE_KEY = 'dsh.workspace.view.v5';
    const FOLD_ALL_MARK = 'data-sidebar-fold-all';

    /**
     * Storage can be absent or full (private windows, quota). Every failure
     * degrades to "remember one page load" instead of throwing inside a click
     * handler, which would break the shell's own button.
     */
    function readRaw(key) {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    }

    function writeRaw(key, value) {
      try {
        window.localStorage.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    }

    /** Panel labels the user hid; storage failures degrade to session-only. */
    function readHidden() {
      const raw = readRaw(STORAGE_KEY);
      if (raw === null) return [];
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter(value => typeof value === 'string') : [];
      } catch {
        return [];
      }
    }

    /** Write only a real change, so a refused write cannot look like a success. */
    function writeHidden(labels) {
      writeRaw(STORAGE_KEY, JSON.stringify(labels));
    }

    function remember(label) {
      const current = readHidden();
      if (current.includes(label)) return;
      writeHidden([...current, label]);
    }

    function forget(label) {
      const current = readHidden();
      if (!current.includes(label)) return;
      writeHidden(current.filter(entry => entry !== label));
    }

    /** The panel navigation list, present only while the sidebar is wide. */
    function panelNav() {
      const scrollport = document.querySelector('[data-sidebar-scrollport]');
      return scrollport === null ? null : scrollport.querySelector('nav');
    }

    /** Accessible-name prefixes the shell uses for a row's unpin control. */
    const UNPIN_PREFIXES = ['从侧边栏取消固定', '从左侧栏取消固定', '从侧栏取消固定', 'Unpin from sidebar', 'Unpin from the sidebar'];
    /** English templates put the panel name between these and nothing else. */
    const UNPIN_INFIX = [' from sidebar', ' from the sidebar', ' from left sidebar', ' from the left sidebar'];

    /**
     * The panel name inside an unpin control's accessible name, or null when
     * `button` is not one. Both word orders are accepted:
     *   zh  "从侧边栏取消固定灵枢"
     *   en  "Unpin 灵枢 from sidebar" / "Unpin from sidebar: 灵枢"
     * The localized templates are the only DOM-visible handle on a row's pin
     * state, so a shell that rewords them must be followed here.
     */
    function unpinLabel(button) {
      const label = button.getAttribute('aria-label');
      if (label === null) return null;
      const trimmed = label.trim();
      const prefix = UNPIN_PREFIXES.find(candidate => trimmed.startsWith(candidate));
      if (prefix !== undefined) {
        const rest = trimmed.slice(prefix.length).replace(/^[:：\s]+/, '').trim();
        return rest === '' ? null : rest;
      }
      const infix = UNPIN_INFIX.find(candidate => trimmed.includes(candidate));
      if (infix === undefined) return null;
      const rest = trimmed.split(infix)[0].replace(/^Unpin\s+/i, '').replace(/[:：\s]+$/, '').trim();
      return rest === '' ? null : rest;
    }

    /** Every visible panel entry button: menu triggers and unpin controls excluded. */
    function panelButtons() {
      const nav = panelNav();
      if (nav === null) return [];
      return [...nav.querySelectorAll('button[aria-label]')]
        .filter(button => !button.hasAttribute('aria-haspopup')
          && button.closest('[role="menu"]') === null
          && unpinLabel(button) === null);
    }

    /**
     * The unpin control of `button`'s row: an unpin-named button with the same
     * accessible suffix sitting in the smallest subtree that holds the row.
     */
    function unpinOf(button) {
      const label = button.getAttribute('aria-label');
      if (label === null) return null;
      let container = button.parentElement;
      while (container !== null && container.tagName !== 'NAV') {
        const candidate = [...container.querySelectorAll('button[aria-label]')]
          .find(other => other !== button && unpinLabel(other) === label);
        if (candidate !== undefined) return candidate;
        container = container.parentElement;
      }
      return null;
    }

    /** Every visible panel row keyed by its localized label. */
    function rows() {
      const found = new Map();
      for (const button of panelButtons()) {
        const label = button.getAttribute('aria-label');
        if (label === null || found.has(label)) continue;
        found.set(label, { button, label, unpin: unpinOf(button) });
      }
      return found;
    }

    /** The panel label whose row owns `button` as its unpin control, if any. */
    function ownerLabel(button) {
      for (const row of rows().values()) {
        if (row.unpin === button) return row.label;
      }
      return null;
    }

    /**
     * How many times this page load may re-press one row's unpin control.
     *
     * The shell keeps its pin set in memory, so a re-render can bring a hidden
     * row back and we press again. Two is the useful budget: the second press
     * covers a row that was rendered before our first click landed. Beyond that
     * the row is not responding to our clicks at all (its own unpin control is
     * busy, disabled, or the label belongs to a different panel now), and
     * pressing forever would be a click loop inside the user's sidebar.
     */
    const REAPPLY_BUDGET = 2;
    const applied = new Map();

    /** Re-press the unpin control of every remembered row that is visible now. */
    function reconcile() {
      const hidden = readHidden();
      if (hidden.length === 0) {
        applied.clear();
        return;
      }
      const visible = rows();
      for (const label of hidden) {
        const row = visible.get(label);
        if (row === undefined) continue;
        if (isFixedLabel(label) || row.unpin === null) continue;
        const pressed = applied.get(label) ?? 0;
        if (pressed >= REAPPLY_BUDGET) continue;
        applied.set(label, pressed + 1);
        remember(label);
        row.unpin.click();
      }
    }

    /**
     * Record the user's own pin choice so it survives the next reload.
     *
     * Two controls inside the nav mean opposite things, so they are split here:
     * pressing a row's unpin control hides that row (`remember`), pressing the
     * row itself says the row belongs in the sidebar (`forget`). Menu triggers,
     * the row's own caret and the fixed panel row are none of our business.
     *
     * One physical click reaches both the window and the document capture
     * listener, so the event object itself carries the processed mark.
     */
    const handledEvents = new WeakSet();

    function onClick(event) {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      const target = event.target;
      if (target === null || typeof target !== 'object' || typeof target.closest !== 'function') return;
      const button = target.closest('button');
      if (button === null) return;
      if (button.hasAttribute('aria-haspopup') || button.hasAttribute('aria-expanded')) return;
      const nav = panelNav();
      if (nav === null || nav.contains(button) === false) return;
      const unpinned = unpinLabel(button);
      if (unpinned !== null) {
        if (unpinned === '' || isFixedLabel(unpinned)) return;
        applied.delete(unpinned);
        remember(unpinned);
        return;
      }
      const label = button.getAttribute('aria-label');
      if (label === null || isFixedLabel(label)) return;
      const owner = ownerLabel(button) ?? (rows().has(label) ? label : null);
      if (owner === null || isFixedLabel(owner)) return;
      applied.delete(owner);
      forget(owner);
    }

    /* ---- React half: the "More" menu entry (slot: sidebar.panellist.actions) ---- */

    const requireFn = typeof require === 'function' ? require : () => undefined;

    /** Load an optional module without letting a miss break the whole plugin. */
    function safeRequire(id) {
      try {
        return requireFn(id) ?? null;
      } catch {
        return null;
      }
    }
    const runtimeHooks = safeRequire('react');

    /**
     * The menu entry itself. It renders with the shell's own MenuItemButton so it
     * inherits spacing, hover and keyboard handling; the props the slot provides
     * (onDismiss) let it close the menu before the dialog opens.
     */
    function createMenuEntry(primitives) {
      const h = runtimeHooks.createElement;
      const MenuItemButton = primitives?.MenuItemButton;
      const IconSettings = primitives?.IconSettingsOutlineRegular
        ?? primitives?.IconSlidersOutlineRegular
        ?? primitives?.IconListOutlineRegular;
      return function SidebarShrinkMenuEntry({ onDismiss }) {
        const select = () => {
          onDismiss?.();
          renderManager();
        };
        if (typeof MenuItemButton === 'function') {
          return h(MenuItemButton, {
            onSelect: select,
            icon: typeof IconSettings === 'function'
              ? h(IconSettings, { size: 16 })
              : undefined,
          }, text('entry'));
        }
        return h('button', {
          type: 'button',
          role: 'menuitem',
          className: 'dsh-shrink-menu-entry',
          onClick: select,
        }, text('entry'));
      };
    }


    /* ---- panel manager dialog (the visible control surface) ---- */

    const MANAGER_ID = 'dsh-sidebar-shrink-manager';

    /**
     * FIXED_PANEL_ID is 'plugins': these labels can never be unpinned. The shell
     * renders no unpin control for them, so the label list is a readability aid
     * on top of the structural check in `rows()`, not the only guard.
     */
    const FIXED_LABELS = ['插件市场', 'Plugin market', '插件管理', 'Plugin manager', '插件管理面板'];

    function isFixedLabel(label) {
      return FIXED_LABELS.includes(label);
    }

    function text(key) {
      const lang = (document.documentElement.getAttribute('lang') ?? '').toLowerCase();
      const zh = lang.startsWith('zh');
      const dict = {
        entry: zh ? '侧栏管理…' : 'Manage sidebar…',
        title: zh ? '侧栏面板' : 'Sidebar panels',
        hint: zh ? '关掉的面板会收进「更多」，选择会被记住。' : 'Turned-off panels move into More; the choice is remembered.',
        fixed: zh ? '常驻' : 'Always on',
        pinned: zh ? '侧栏' : 'Sidebar',
        all: zh ? '全部收起' : 'Hide all',
        reset: zh ? '恢复默认' : 'Reset',
        close: zh ? '关闭' : 'Close',
        hidden: zh ? '更多' : 'More',
        bringBack: zh ? '移回侧栏' : 'Pin back',
        empty: zh ? '没有可管理的面板' : 'No panels to manage',
      };
      return dict[key] ?? key;
    }

    function closeManager() {
      const existing = document.getElementById(MANAGER_ID);
      if (existing !== null) existing.remove();
    }

    function styleOnce(id, css) {
      if (document.getElementById(id) !== null) return;
      const tag = document.createElement('style');
      tag.id = id;
      tag.textContent = css;
      (document.head ?? document.documentElement).appendChild(tag);
    }

    function managerStyles() {
      styleOnce('dsh-sidebar-shrink-style', `
        .dsh-shrink-backdrop{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;
          justify-content:center;background:rgba(0,0,0,.28)}
        .dsh-shrink-dialog{width:min(420px,calc(100vw - 32px));max-height:min(70vh,560px);overflow:auto;
          box-sizing:border-box;padding:16px;border-radius:12px;display:flex;flex-direction:column;gap:12px;
          background:var(--dsw-alias-bg-elevated,#26282c);color:var(--dsw-alias-label-primary,#e8e8e8);
          border:.5px solid var(--dsw-alias-border-l4,rgba(255,255,255,.12));
          box-shadow:0 16px 48px rgba(0,0,0,.45);font-size:13px;line-height:20px}
        .dsh-shrink-head strong{font-size:14px;font-weight:600}
        .dsh-shrink-hint{color:var(--dsw-alias-label-caption,#9a9a9a);font-size:12px;line-height:18px}
        .dsh-shrink-rows{display:flex;flex-direction:column;gap:2px}
        .dsh-shrink-row{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px}
        .dsh-shrink-row:hover{background:rgba(255,255,255,.05)}
        .dsh-shrink-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .dsh-shrink-state{font-size:12px;color:var(--dsw-alias-label-caption,#9a9a9a);flex:none}
        .dsh-shrink-switch{flex:none;width:34px;height:18px;border-radius:9px;border:none;padding:0;cursor:pointer;
          background:rgba(255,255,255,.18);position:relative;transition:background-color .15s}
        .dsh-shrink-switch[data-on="true"]{background:var(--dsw-alias-state-business-primary,#4d6bfe)}
        .dsh-shrink-switch::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;
          border-radius:50%;background:#fff;transition:transform .15s}
        .dsh-shrink-switch[data-on="true"]::after{transform:translateX(16px)}
        .dsh-shrink-switch:disabled{opacity:.45;cursor:default}
        .dsh-shrink-foot{display:flex;gap:8px;justify-content:flex-end;padding-top:4px}
        .dsh-shrink-btn{height:28px;padding:0 12px;border-radius:var(--dsw-radius-sm);cursor:pointer;font:inherit;
          color:inherit;background:rgba(255,255,255,.08);border:.5px solid rgba(255,255,255,.14)}
        .dsh-shrink-btn:hover{background:rgba(255,255,255,.14)}
        .dsh-shrink-btn[data-primary="true"]{background:var(--dsw-alias-state-business-primary,#4d6bfe);border-color:transparent}
        .dsh-shrink-menu-entry{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;
          padding:6px 10px;border:none;background:none;border-radius:var(--dsw-radius-sm);cursor:pointer;
          color:inherit;font:inherit;text-align:start}
        .dsh-shrink-menu-entry:hover{background:var(--dsw-alias-interactive-bg-hover)}
      `);
    }

    /** Hide one panel through the shell's own unpin control. */
    function hidePanel(label) {
      const row = rows().get(label);
      if (row === undefined || row.unpin === null) return false;
      applied.delete(label);
      row.unpin.click();
      return true;
    }

    /**
     * Pin every hidden row back from the "More" menu, then drop the record.
     * Clearing the record alone would leave the shell's in-memory pin set with
     * the rows still in More, so the dialog would show them as gone while the
     * sidebar stayed shrunk until the next reload.
     */
    function pinBackAll() {
      const trigger = panelMenuTrigger();
      if (trigger === null) return 0;
      trigger.click();
      const nav = panelNav();
      const menus = nav === null ? [] : [...nav.querySelectorAll('[role="menu"]')];
      let pressed = 0;
      for (const menu of menus) {
        for (const button of [...menu.querySelectorAll('button[aria-label]')]) {
          const label = button.getAttribute('aria-label');
          if (label === null || button.closest('[role="menu"]') === null) continue;
          button.click();
          pressed += 1;
        }
      }
      writeHidden([]);
      applied.clear();
      return pressed;
    }

    function renderManager() {
      managerStyles();
      closeManager();
      if (panelNav() === null) return;

      const backdrop = document.createElement('div');
      backdrop.id = MANAGER_ID;
      backdrop.className = 'dsh-shrink-backdrop';
      backdrop.addEventListener('click', event => {
        if (event.target === backdrop) closeManager();
      });

      const dialog = document.createElement('div');
      dialog.className = 'dsh-shrink-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', text('title'));

      const head = document.createElement('div');
      head.className = 'dsh-shrink-head';
      const title = document.createElement('strong');
      title.textContent = text('title');
      head.appendChild(title);

      const hint = document.createElement('div');
      hint.className = 'dsh-shrink-hint';
      hint.textContent = text('hint');

      const list = document.createElement('div');
      list.className = 'dsh-shrink-rows';
      const visible = rows();
      if (visible.size === 0) {
        const empty = document.createElement('div');
        empty.className = 'dsh-shrink-hint';
        empty.textContent = text('empty');
        list.appendChild(empty);
      }
      const hiddenNow = readHidden().filter(label => !isFixedLabel(label));
      for (const label of hiddenNow) {
        const item = document.createElement('div');
        item.className = 'dsh-shrink-row';
        const name = document.createElement('span');
        name.className = 'dsh-shrink-name';
        name.textContent = label;
        const state = document.createElement('span');
        state.className = 'dsh-shrink-state';
        state.textContent = text('hidden');
        const restore = document.createElement('button');
        restore.type = 'button';
        restore.className = 'dsh-shrink-btn';
        restore.style.height = '22px';
        restore.style.padding = '0 10px';
        restore.setAttribute('aria-label', text('bringBack') + label);
        restore.textContent = text('bringBack');
        restore.addEventListener('click', () => {
          forget(label);
          applied.delete(label);
          renderManager();
        });
        item.append(name, state, restore);
        list.appendChild(item);
      }
      for (const [label, row] of visible) {
        const fixed = isFixedLabel(label);
        if (!fixed && hiddenNow.includes(label)) continue;
        const item = document.createElement('div');
        item.className = 'dsh-shrink-row';
        const name = document.createElement('span');
        name.className = 'dsh-shrink-name';
        name.textContent = label;
        const state = document.createElement('span');
        state.className = 'dsh-shrink-state';
        state.textContent = fixed ? text('fixed') : text('pinned');
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'dsh-shrink-switch';
        toggle.setAttribute('data-on', 'true');
        toggle.setAttribute('aria-label', label);
        toggle.setAttribute('aria-pressed', 'true');
        if (fixed) {
          toggle.disabled = true;
          toggle.title = text('fixed');
        } else {
          toggle.addEventListener('click', () => {
            if (hidePanel(label)) renderManager();
          });
        }
        item.append(name, state, toggle);
        list.appendChild(item);
      }

      const foot = document.createElement('div');
      foot.className = 'dsh-shrink-foot';
      const hideAll = document.createElement('button');
      hideAll.type = 'button';
      hideAll.className = 'dsh-shrink-btn';
      hideAll.textContent = text('all');
      hideAll.addEventListener('click', () => {
        for (const [label] of rows()) {
          if (isFixedLabel(label)) continue;
          hidePanel(label);
        }
        closeManager();
      });
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'dsh-shrink-btn';
      reset.textContent = text('reset');
      reset.addEventListener('click', () => {
        closeManager();
        pinBackAll();
      });
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'dsh-shrink-btn';
      close.setAttribute('data-primary', 'true');
      close.textContent = text('close');
      close.addEventListener('click', closeManager);
      foot.append(hideAll, reset, close);

      dialog.append(head, hint, list, foot);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);
    }

    /** The "More" trigger, so "restore" can reopen the menu that holds the hidden rows. */
    function panelMenuTrigger() {
      const nav = panelNav();
      if (nav === null) return null;
      return [...nav.querySelectorAll('button[aria-haspopup]')]
        .find(button => button.getAttribute('aria-expanded') !== null
          && ['更多', 'More'].includes(button.getAttribute('aria-label'))) ?? null;
    }


    /* ---- workspace tree ---- */

    /**
     * Workspace group rows of the sidebar tree. The row carries
     * `data-row-key="workspace:<key>"`, `role="treeitem"` and the expansion
     * flag in `aria-expanded`; clicking it is the shell's own toggle.
     */
    function groupRows() {
      const listArea = document.querySelector('[data-sidebar-list-area]');
      const scope = listArea === null ? document : listArea;
      return [...scope.querySelectorAll('[data-row-key^="workspace:"]')]
        .filter(row => row.getAttribute('role') === 'treeitem'
          && row.hasAttribute('aria-expanded'));
    }

    function groupKeyOf(row) {
      const key = row.getAttribute('data-row-key');
      return key === null ? null : key.slice('workspace:'.length);
    }

    function isExpanded(row) {
      return row.getAttribute('aria-expanded') === 'true';
    }

    /** Expanded workspace groups, outermost first as the tree renders them. */
    function expandedGroups() {
      return groupRows().filter(isExpanded);
    }

    /**
     * Mirror the collapse into the persisted view store, so the choice holds
     * before React's own setGroupExpanded write lands and never flickers back.
     * Unknown shapes are left alone: the click alone is still correct.
     */
    function recordCollapsed(keys) {
      if (keys.length === 0) return;
      try {
        const raw = window.localStorage.getItem(VIEW_STORE_KEY);
        if (raw === null) return;
        const parsed = JSON.parse(raw);
        const state = parsed !== null && typeof parsed === 'object' && parsed.state !== undefined
          ? parsed.state
          : parsed;
        if (state === null || typeof state !== 'object') return;
        if (state.groupExpansion === undefined || state.groupExpansion === null) state.groupExpansion = {};
        for (const key of keys) state.groupExpansion[key] = false;
        window.localStorage.setItem(VIEW_STORE_KEY, JSON.stringify(parsed));
      } catch {
        /* A shape we do not understand: the row clicks already did the work. */
      }
    }

    function foldAll() {
      const expanded = expandedGroups();
      const keys = expanded.map(groupKeyOf).filter(key => key !== null);
      for (const row of expanded) row.click();
      recordCollapsed(keys);
    }

    /** Lucide-style chevrons-up: the affordance for "fold everything". */
    function foldIcon() {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      for (const d of ['M17 11l-5-5-5 5', 'M17 18l-5-5-5 5']) {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', d);
        svg.appendChild(path);
      }
      return svg;
    }

    /** Locale follows the document language, so the label matches the toolbar. */
    function buttonLabel() {
      const lang = (document.documentElement.getAttribute('lang') ?? '').toLowerCase();
      return lang.startsWith('zh') ? '折叠全部工作区' : 'Collapse all workspaces';
    }

    /**
     * Insert (or refresh) the fold-all control inside the workspace toolbar.
     * The toolbar fades its action cluster while the search field is open, so
     * the button lives in that cluster and inherits the same behaviour.
     */
    function mountButton(header) {
      const actions = header.querySelector('[class*="headerActions"]');
      if (actions === null) return;
      let button = actions.querySelector('[' + FOLD_ALL_MARK + ']');
      if (button === null) {
        button = document.createElement('button');
        button.type = 'button';
        button.setAttribute(FOLD_ALL_MARK, '');
        button.className = 'dsh-sidebar-fold-all';
        button.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;'
          + 'width:28px;height:28px;flex:none;padding:0;border:none;border-radius:var(--dsw-radius-sm);'
          + 'background:none;color:inherit;cursor:pointer;opacity:.75;transition:opacity .12s,background-color .12s';
        button.addEventListener('mouseenter', () => { button.style.opacity = '1'; });
        button.addEventListener('mouseleave', () => { button.style.opacity = '.75'; });
        button.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          foldAll();
        });
        button.appendChild(foldIcon());
        actions.insertBefore(button, actions.firstChild);
      }
      button.setAttribute('aria-label', buttonLabel());
      button.title = button.getAttribute('aria-label');
      button.style.display = expandedGroups().length === 0 ? 'none' : 'inline-flex';
    }

    /** Keep exactly one button, and only while the wide workspace header lives. */
    function syncHeader() {
      const headers = [...document.querySelectorAll('[data-sidebar-workspace-header]')];
      for (const header of headers) mountButton(header);
      if (headers.length === 0) {
        for (const stale of document.querySelectorAll('[' + FOLD_ALL_MARK + ']')) stale.remove();
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        let queued = false;
        const schedule = () => {
          if (queued) return;
          queued = true;
          requestAnimationFrame(() => {
            queued = false;
            reconcile();
            syncHeader();
          });
        };

        /** Register the "More" menu entry; it survives only if react is reachable. */
        const slots = ctx.get?.('slots');
        if (slots !== undefined && slots !== null && typeof slots.inject === 'function' && runtimeHooks !== null) {
          const primitives = safeRequire('@deepseek-ai/dsh-client-ui-primitives');
          const Entry = createMenuEntry(primitives);
          ctx.effect(() => slots.inject('sidebar.panellist.actions', () => slots.register({
            name: 'sidebar.panellist.actions',
            id: 'sidebar-shrink',
            order: -10,
          }, Entry)), 'sidebar-shrink: more menu entry');
        }

        /*
         * Capture on the window, not on the document: the shell mounts its React
         * root in a separate document when it runs in an isolated world or an
         * iframe host, and a bubbled click from that tree reaches the window
         * anyway. The document listener stays as a fallback for hosts where the
         * row's own handler stops propagation before the window is reached.
         */
        ctx.effect(() => {
          const binding = { capture: true };
          window.addEventListener('click', onClick, binding);
          document.addEventListener('click', onClick, binding);
          return () => {
            window.removeEventListener('click', onClick, binding);
            document.removeEventListener('click', onClick, binding);
          };
        }, 'sidebar-shrink: unpin tracking');

        ctx.effect(() => {
          const observer = new MutationObserver(schedule);
          observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['data-sidebar-scrollport', 'aria-expanded', 'data-sidebar-workspace-header'],
          });
          schedule();
          return () => { observer.disconnect(); };
        }, 'sidebar-shrink: reconcile');

        ctx.effect(() => {
          const onKey = event => {
            if (event.key === 'Escape') closeManager();
          };
          document.addEventListener('keydown', onKey);
          return () => { document.removeEventListener('keydown', onKey); };
        }, 'sidebar-shrink: dialog escape');

        ctx.effect(() => {
          window.addEventListener('storage', schedule);
          return () => { window.removeEventListener('storage', schedule); };
        }, 'sidebar-shrink: cross-tab');
      },
    };
  },
});