/**
 * file-link-actions — an OpenCode Desktop GUI plugin.
 *
 * Adds:
 *  1. A right-hand file sidebar that also works on Home / before the first message
 *     (the app's own side panels are session scoped, so they are unavailable there).
 *  2. A context menu for every file-tree row (files *and* folders):
 *     add to chat, copy relative path, copy absolute path, reveal, open/expand.
 *  3. A hover "@" button on every file-tree row that adds the file/folder to the composer.
 *
 * The file rows rendered by the app's own tree carry `data-item-path` and
 * `data-item-type`; the same attributes are put on the rows of our drawer, so one
 * event delegation handles both.
 */

const { Plugin, Ipc, TitlebarItem, Command } = require("@opencode/plugin/gui")
const { Schema } = require("effect")
const { createSignal } = require("solid-js")

const STYLE_ID = "fla-style"
const HIDE_DELAY = 160
const SKIP_NAMES = [".git", "node_modules", ".DS_Store", "Thumbs.db"]

let FsIpc
try {
  FsIpc = Ipc.define({
    id: "file-link-actions.fs",
    methods: {
      // Schema.Any keeps the bridge schema-free; the payload is our own small shape.
      list: { input: Schema.Any, output: Schema.Any },
    },
  })
} catch {
  FsIpc = undefined
}

function isZh(ctx) {
  try {
    return String(ctx.locale.locale() || "").toLowerCase().startsWith("zh")
  } catch {
    return false
  }
}

function makeText(ctx) {
  const zh = isZh(ctx)
  return (cn, en) => (zh ? cn : en)
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function normalizePath(value) {
  if (typeof value !== "string") return ""
  let path = value.trim().replace(/\\/g, "/")
  while (path.startsWith("./")) path = path.slice(2)
  path = path.replace(/\/{2,}/g, "/")
  return path
}

function joinPath(dir, rel) {
  if (!dir) return rel
  if (!rel) return dir
  if (/^[a-zA-Z]:[\\/]/.test(rel) || rel.startsWith("/")) return rel
  return String(dir).replace(/[\\/]+$/, "") + "/" + rel.replace(/^[\\/]+/, "")
}

function elementFromEvent(event) {
  const path = typeof event.composedPath === "function" ? event.composedPath() : []
  for (const node of path) {
    if (typeof HTMLElement !== "undefined" && node instanceof HTMLElement && node.dataset && node.dataset.itemPath) {
      return node
    }
  }
  const target = event.target
  if (target && typeof target.closest === "function") {
    const row = target.closest("[data-item-path]")
    if (row) return row
  }
  return undefined
}

function rowInfo(row) {
  if (!row) return undefined
  const dataset = row.dataset || {}
  const path = normalizePath(dataset.itemPath || "")
  if (!path) return undefined
  const type = dataset.itemType === "folder" ? "folder" : "file"
  return {
    row,
    path,
    type,
    absolute: typeof dataset.absolute === "string" && dataset.absolute ? dataset.absolute : undefined,
    expanded: row.getAttribute ? row.getAttribute("aria-expanded") || dataset.expanded || null : dataset.expanded || null,
  }
}

function safeStorageSnapshot() {
  try {
    const electron = typeof window !== "undefined" ? window.electron : undefined
    if (electron && electron.storageSnapshot) return Promise.resolve(electron.storageSnapshot)
  } catch {}
  return Promise.resolve(undefined)
}

function parseMaybe(value) {
  if (typeof value === "string") {
    try {
      return JSON.parse(value)
    } catch {
      return undefined
    }
  }
  return value
}

function storageGet(items, key) {
  if (!items) return undefined
  if (Array.isArray(items)) {
    const hit = items.find((item) => item && item.key === key)
    return hit ? hit.value : undefined
  }
  if (typeof items === "object") {
    const value = items[key]
    if (value && typeof value === "object" && "value" in value) return value.value
    return value
  }
  return undefined
}

async function directoryFromStorage() {
  const snapshot = parseMaybe(await safeStorageSnapshot())
  const storage = snapshot && snapshot.storage ? snapshot.storage : snapshot
  if (!storage || typeof storage !== "object") return undefined

  const names = Object.keys(storage).filter((name) => name.indexOf("opencode.window.") !== -1)
  for (const name of names) {
    const recent = parseMaybe(storageGet(storage[name], "tabs.recent"))
    const directory = recent && recent.target && recent.target.directory
    if (typeof directory === "string" && directory) return directory
  }
  for (const name of names) {
    const info = parseMaybe(storageGet(storage[name], "tabs.info"))
    if (!info || typeof info !== "object") continue
    const values = Object.values(info)
    for (let index = values.length - 1; index >= 0; index -= 1) {
      const directory = values[index] && values[index].directory
      if (typeof directory === "string" && directory) return directory
    }
  }
  return undefined
}

/* ------------------------------------------------------------------ */
/* main process: directory reading                                     */
/* ------------------------------------------------------------------ */

function mainSetup(ctx) {
  if (!FsIpc) return
  const fs = require("node:fs/promises")
  const path = require("node:path")

  const list = async (input) => {
    const root = input && typeof input.root === "string" ? input.root : ""
    const rel = input && typeof input.path === "string" ? input.path : ""
    if (!root) throw new Error("file-link-actions: missing root")

    const base = path.resolve(root)
    const target = path.resolve(base, rel || ".")
    if (target !== base && target.indexOf(base + path.sep) !== 0) {
      throw new Error("file-link-actions: path outside root")
    }

    let entries
    try {
      entries = await fs.readdir(target, { withFileTypes: true })
    } catch (error) {
      throw new Error("file-link-actions: " + (error && error.message ? error.message : "cannot read directory"))
    }

    const nodes = []
    for (const entry of entries) {
      if (SKIP_NAMES.indexOf(entry.name) !== -1) continue
      const absolute = path.join(target, entry.name)
      nodes.push({
        name: entry.name,
        type: entry.isDirectory() ? "directory" : "file",
        path: path.relative(base, absolute).replace(/\\/g, "/"),
        absolute: absolute,
      })
    }
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "directory" ? -1 : 1
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    })
    return nodes
  }

  try {
    ctx.provide(FsIpc, { list })
  } catch {}
}

/* ------------------------------------------------------------------ */
/* window                                                              */
/* ------------------------------------------------------------------ */

function windowSetup(ctx) {
  const text = makeText(ctx)
  const doc = document
  const host = doc.body || doc.documentElement
  const [drawerOpen, setDrawerOpenSignal] = createSignal(false)

  function displayPath(path) {
    let os = "posix"
    try {
      os = (ctx.desktop && ctx.desktop.os) || (/windows/i.test(navigator.userAgent) ? "windows" : "posix")
    } catch {}
    return os === "windows" ? path.replace(/\//g, "\\") : path
  }

  let style
  let atButton
  let menu
  let drawer
  let hover = { row: undefined, info: undefined, hideTimer: 0 }
  let menuState = { open: false, items: [], index: 0 }
  let drawerState = {
    root: "",
    local: true,
    expanded: new Set(),
    children: new Map(),
    loading: new Set(),
    error: new Map(),
  }

  /* ---------- shared small UI ---------- */

  function ensureStyle() {
    if (style && style.isConnected) return
    style = doc.getElementById(STYLE_ID)
    if (style) return
    style = doc.createElement("style")
    style.id = STYLE_ID
    style.textContent = `
      .fla-menu {
        position: fixed; z-index: 2147483000; min-width: 210px; padding: 4px;
        border-radius: 10px; background: var(--v2-background-bg-base, #ffffff);
        border: 1px solid var(--v2-border-border-base, rgba(0,0,0,.12));
        box-shadow: 0 12px 32px rgba(0,0,0,.18), 0 2px 8px rgba(0,0,0,.08);
        font: 12.5px/1.4 var(--font-family-sans, system-ui, -apple-system, sans-serif);
        color: var(--v2-text-text-base, #16161a); user-select: none; -webkit-user-select: none;
      }
      .fla-item {
        display: flex; align-items: center; gap: 8px; width: 100%; height: 28px;
        padding: 0 8px; border: 0; border-radius: 6px; background: transparent;
        color: inherit; font: inherit; text-align: left; cursor: pointer;
      }
      .fla-item[data-active="true"], .fla-item:hover {
        background: var(--v2-overlay-simple-overlay-hover, rgba(0,0,0,.06));
      }
      .fla-item[data-primary="true"] { color: var(--v2-text-text-strong, #000); }
      .fla-hint { margin-left: auto; opacity: .45; font-size: 11px; }
      .fla-sep { height: 1px; margin: 4px 6px; background: var(--v2-border-border-muted, rgba(0,0,0,.08)); }
      .fla-glyph { width: 14px; height: 14px; display: inline-flex; align-items: center; justify-content: center; opacity: .8; flex: none; }
      .fla-at {
        position: fixed; z-index: 2147483000; width: 20px; height: 20px; border-radius: 6px;
        border: 1px solid var(--v2-border-border-base, rgba(0,0,0,.14));
        background: var(--v2-background-bg-base, #fff); color: var(--v2-text-text-base, #16161a);
        font: 700 12px/1 var(--font-family-sans, system-ui, sans-serif);
        display: none; align-items: center; justify-content: center; cursor: pointer;
        box-shadow: 0 1px 4px rgba(0,0,0,.12);
      }
      .fla-at:hover { background: var(--v2-overlay-simple-overlay-hover, rgba(0,0,0,.06)); }
      .fla-inline-at {
        display: none; position: absolute; right: 30px; top: 50%; transform: translateY(-50%);
        width: 20px; height: 20px; align-items: center; justify-content: center;
        border-radius: 6px; border: 1px solid var(--v2-border-border-base, rgba(0,0,0,.14));
        background: var(--v2-background-bg-base, #fff); color: var(--v2-text-text-base, #16161a);
        font: 700 12px/1 var(--font-family-sans, system-ui, sans-serif);
        cursor: pointer; z-index: 6; user-select: none;
      }
      [data-item-path]:hover > .fla-inline-at, .fla-inline-at:hover { display: flex; }
      .fla-drawer {
        position: fixed; top: 50px; right: 12px; bottom: 16px;
        width: min(350px, calc(100vw - 24px)); z-index: 2147482000;
        display: none; flex-direction: column; overflow: hidden;
        border-radius: 12px; background: var(--v2-background-bg-base, #fff);
        border: 1px solid var(--v2-border-border-base, rgba(0,0,0,.12));
        box-shadow: 0 18px 48px rgba(0,0,0,.20), 0 2px 10px rgba(0,0,0,.08);
        color: var(--v2-text-text-base, #16161a);
        font: 12.5px/1.45 var(--font-family-sans, system-ui, -apple-system, sans-serif);
      }
      .fla-drawer[data-open="true"] { display: flex; }
      .fla-head {
        display: flex; align-items: center; gap: 6px; padding: 10px 10px 8px 12px;
        border-bottom: 1px solid var(--v2-border-border-muted, rgba(0,0,0,.08));
      }
      .fla-title { font-weight: 600; font-size: 12.5px; white-space: nowrap; }
      .fla-sub { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .55; font-size: 11px; }
      .fla-iconbtn {
        flex: none; width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent;
        color: inherit; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
        font: 600 13px/1 var(--font-family-sans, system-ui, sans-serif); opacity: .7;
      }
      .fla-iconbtn:hover { background: var(--v2-overlay-simple-overlay-hover, rgba(0,0,0,.06)); opacity: 1; }
      .fla-body { flex: 1; min-height: 0; overflow: auto; padding: 6px 4px 10px; }
      .fla-row {
        display: flex; align-items: center; gap: 5px; min-height: 26px; padding: 0 8px 0 4px;
        border-radius: 6px; cursor: pointer; white-space: nowrap; position: relative;
      }
      .fla-row:hover { background: var(--v2-overlay-simple-overlay-hover, rgba(0,0,0,.06)); }
      .fla-row[data-selected="true"] { background: var(--v2-overlay-simple-overlay-pressed, rgba(0,0,0,.09)); }
      .fla-caret { width: 14px; flex: none; text-align: center; opacity: .65; font-size: 9px; transition: transform .12s ease; }
      .fla-row[data-expanded="true"] > .fla-caret { transform: rotate(90deg); }
      .fla-caret[data-empty="true"] { visibility: hidden; }
      .fla-name { overflow: hidden; text-overflow: ellipsis; }
      .fla-row[data-type="folder"] > .fla-name { font-weight: 500; }
      .fla-meta { flex: 1; min-width: 0; padding: 10px; opacity: .6; font-size: 11.5px; }
      .fla-meta[data-error="true"] { color: var(--v2-state-fg-danger, #d33); opacity: .9; }
      .fla-loading { padding: 6px 10px; opacity: .5; font-size: 11px; }
    `
    ;(doc.head || host).appendChild(style)
  }

  function toast(title, variant) {
    try {
      if (ctx.toast && ctx.toast.show) {
        ctx.toast.show({ variant: variant || "success", title })
        return
      }
    } catch {}
    try {
      console.info("[file-link-actions]", title)
    } catch {}
  }

  async function copyText(value) {
    try {
      await ctx.system.copy(value)
      return true
    } catch {}
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {}
    try {
      const area = doc.createElement("textarea")
      area.value = value
      area.setAttribute("readonly", "")
      area.style.position = "fixed"
      area.style.opacity = "0"
      host.appendChild(area)
      area.select()
      const ok = doc.execCommand("copy")
      area.remove()
      return !!ok
    } catch {
      return false
    }
  }

  function currentSession() {
    try {
      return ctx.sessions.current()
    } catch {
      return undefined
    }
  }

  function cancelHide() {
    if (hover.hideTimer) {
      clearTimeout(hover.hideTimer)
      hover.hideTimer = 0
    }
  }

  function pointElement(x, y) {
    let element
    try {
      element = doc.elementFromPoint(x, y)
    } catch {
      return undefined
    }
    for (let depth = 0; element && depth < 6; depth += 1) {
      const root = element.shadowRoot
      if (!root) break
      let inner
      try {
        inner = root.elementFromPoint(x, y)
      } catch {
        break
      }
      if (!inner || inner === element) break
      element = inner
    }
    return element
  }

  function rowAtPoint(x, y) {
    const element = pointElement(x, y)
    if (!element) return undefined
    if (atButton && typeof atButton.contains === "function" && atButton.contains(element)) return { overButton: true }
    let node = element
    for (let depth = 0; node && depth < 30; depth += 1) {
      if (node.dataset && node.dataset.itemPath) return { row: node }
      node = node.parentNode || node.host || null
    }
    if (typeof element.closest === "function") {
      const row = element.closest("[data-item-path]")
      if (row) return { row }
    }
    return undefined
  }

  function currentComposer() {
    try {
      const screen = ctx.screen.current()
      return screen ? screen.composer : undefined
    } catch {
      return undefined
    }
  }

  function absoluteFor(info) {
    if (info.absolute) return info.absolute
    if (/^[a-zA-Z]:[\\/]/.test(info.path) || info.path.startsWith("/")) return info.path
    const session = currentSession()
    if (!session || !session.directory) return ""
    return joinPath(session.directory, info.path)
  }

  function tryDomInsert(value) {
    try {
      if (ctx.commands && ctx.commands.run) ctx.commands.run("command.input.focus")
      const active = doc.activeElement
      if (!active) return false
      if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) {
        const proto = active.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
        const descriptor = Object.getOwnPropertyDescriptor(proto, "value")
        if (!descriptor || !descriptor.set) return false
        descriptor.set.call(active, active.value + value)
        active.dispatchEvent(new Event("input", { bubbles: true }))
        return true
      }
      if (active.isContentEditable) {
        return !!doc.execCommand("insertText", false, value)
      }
    } catch {}
    return false
  }

  async function addToChat(info) {
    const composer = currentComposer()
    if (composer) {
      try {
        if (info.type === "file") {
          composer.attach({ type: "file", path: info.path })
        } else {
          const value = "@" + info.path.replace(/\/+$/, "") + "/ "
          composer.insert(value)
        }
        if (composer.focus) composer.focus()
        return true
      } catch {}
    }
    const value = "@" + info.path.replace(/\/+$/, "") + (info.type === "folder" ? "/" : "") + " "
    if (tryDomInsert(value)) {
      toast(text("已插入路径", "Path inserted"), "success")
      return true
    }
    const ok = await copyText(value.trim())
    toast(
      ok
        ? text("已复制路径，请粘贴到输入框", "Path copied — paste it into the composer")
        : text("无法写入输入框", "Could not write to the composer"),
      ok ? "success" : "error",
    )
    return false
  }

  function insertPath(info) {
    const value = "@" + info.path.replace(/\/+$/, "") + (info.type === "folder" ? "/" : "") + " "
    const composer = currentComposer()
    if (composer && composer.insert) {
      try {
        composer.insert(value)
        if (composer.focus) composer.focus()
        return
      } catch {}
    }
    if (tryDomInsert(value)) {
      toast(text("已插入路径", "Path inserted"), "success")
      return
    }
    copyText(value.trim()).then((ok) => {
      toast(
        ok
          ? text("已复制路径，请粘贴到输入框", "Path copied — paste it into the composer")
          : text("无法写入输入框", "Could not write to the composer"),
        ok ? "success" : "error",
      )
    })
  }

  async function copyRelative(info) {
    const ok = await copyText(displayPath(info.path))
    toast(ok ? text("已复制相对路径", "Relative path copied") : text("复制失败", "Copy failed"), ok ? "success" : "error")
  }

  async function copyAbsolute(info) {
    const absolute = absoluteFor(info)
    if (!absolute) {
      toast(text("无法确定绝对路径", "Could not resolve the absolute path"), "error")
      return
    }
    const ok = await copyText(displayPath(absolute))
    toast(ok ? text("已复制绝对路径", "Absolute path copied") : text("复制失败", "Copy failed"), ok ? "success" : "error")
  }

  async function reveal(info) {
    const absolute = absoluteFor(info)
    if (!absolute) {
      toast(text("无法确定绝对路径", "Could not resolve the absolute path"), "error")
      return
    }
    try {
      if (ctx.desktop && ctx.desktop.reveal) {
        const ok = await ctx.desktop.reveal(absolute)
        if (ok) return
      }
    } catch {}
    await copyAbsolute(info)
  }

  /* ---------- context menu ---------- */

  const icon = {
    at: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none"><circle cx="8" cy="8" r="6.2" stroke="currentColor"/><path d="M8 11.2V7.4M8 5.2v.1" stroke="currentColor" stroke-linecap="round"/></svg>',
    copy: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" stroke="currentColor"/></svg>',
    reveal: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.3l1.2 1.5h5A1.5 1.5 0 0 1 13.5 6v5.5A1.5 1.5 0 0 1 12 13H3.5A1.5 1.5 0 0 1 2 11.5v-7Z" stroke="currentColor"/></svg>',
    open: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none"><path d="M9.5 2.5H13.5V6.5M13.5 2.5 7.5 8.5" stroke="currentColor" stroke-linecap="round"/><path d="M12 9.5v3A1.5 1.5 0 0 1 10.5 14h-6A1.5 1.5 0 0 1 3 12.5v-6A1.5 1.5 0 0 1 4.5 5h3" stroke="currentColor" stroke-linecap="round"/></svg>',
  }

  function closeMenu() {
    if (menu) {
      menu.remove()
      menu = undefined
    }
    menuState.open = false
    menuState.items = []
    menuState.index = 0
  }

  function setMenuActive(index) {
    if (!menu) return
    const items = menu.querySelectorAll(".fla-item")
    if (!items.length) return
    const count = items.length
    let next = index
    while (next < 0) next += count
    next %= count
    menuState.index = next
    items.forEach((item, at) => {
      if (at === next) item.setAttribute("data-active", "true")
      else item.removeAttribute("data-active")
      if (at === next && item.focus) item.focus({ preventScroll: true })
    })
  }

  function addMenuItem(options) {
    const button = doc.createElement("button")
    button.type = "button"
    button.className = "fla-item"
    if (options.primary) button.setAttribute("data-primary", "true")
    button.innerHTML = '<span class="fla-glyph">' + options.icon + "</span><span>" + options.label + "</span>"
    if (options.hint) {
      const hint = doc.createElement("span")
      hint.className = "fla-hint"
      hint.textContent = options.hint
      button.appendChild(hint)
    }
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    button.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      try {
        options.run()
      } catch (error) {
        console.error("[file-link-actions]", error)
      }
    })
    menu.appendChild(button)
    menuState.items.push(button)
    return button
  }

  function separator() {
    const line = doc.createElement("div")
    line.className = "fla-sep"
    menu.appendChild(line)
  }

  function showMenu(info, x, y) {
    ensureStyle()
    closeMenu()
    menu = doc.createElement("div")
    menu.className = "fla-menu"
    menu.setAttribute("role", "menu")
    menu.style.left = "0px"
    menu.style.top = "0px"

    const isFolder = info.type === "folder"
    const expanded = info.expanded === "true"

    addMenuItem({
      label: text("添加到对话", "Add to chat"),
      icon: icon.at,
      primary: true,
      run: () => addToChat(info),
    })
    addMenuItem({
      label: text("插入到对话", "Insert into chat"),
      icon: icon.at,
      run: () => insertPath(info),
    })
    addMenuItem({
      label: text("复制相对路径", "Copy relative path"),
      icon: icon.copy,
      run: () => copyRelative(info),
    })
    addMenuItem({
      label: text("复制绝对路径", "Copy absolute path"),
      icon: icon.copy,
      run: () => copyAbsolute(info),
    })
    if (ctx.desktop && ctx.desktop.reveal) {
      addMenuItem({
        label: text("在文件管理器中显示", "Reveal in file manager"),
        icon: icon.reveal,
        run: () => reveal(info),
      })
    }
    separator()
    addMenuItem({
      label: isFolder
        ? expanded
          ? text("折叠文件夹", "Collapse folder")
          : text("展开文件夹", "Expand folder")
        : text("打开文件", "Open file"),
      icon: icon.open,
      run: () => {
        if (info.row && info.row.isConnected && info.row.click) info.row.click()
      },
    })

    host.appendChild(menu)

    const rect = menu.getBoundingClientRect()
    const margin = 6
    let left = x
    let top = y
    if (left + rect.width + margin > window.innerWidth) left = Math.max(margin, window.innerWidth - rect.width - margin)
    if (top + rect.height + margin > window.innerHeight) top = Math.max(margin, window.innerHeight - rect.height - margin)
    menu.style.left = Math.round(left) + "px"
    menu.style.top = Math.round(top) + "px"

    menuState.open = true
    setMenuActive(0)
  }

  function onContextMenu(event) {
    const row = elementFromEvent(event)
    const info = rowInfo(row)
    if (!info) {
      closeMenu()
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation()
    hideAt()
    showMenu(info, event.clientX || 0, event.clientY || 0)
  }

  function onMenuKeyDown(event) {
    if (!menuState.open) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      return
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      event.stopPropagation()
      setMenuActive(menuState.index + 1)
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      event.stopPropagation()
      setMenuActive(menuState.index - 1)
      return
    }
    if (event.key === "Enter" && menuState.items[menuState.index]) {
      event.preventDefault()
      event.stopPropagation()
      menuState.items[menuState.index].click()
    }
  }

  function onPointerDown(event) {
    if (!menuState.open) return
    if (menu && typeof menu.contains === "function" && menu.contains(event.target)) return
    closeMenu()
  }

  /* ---------- hover "@" ---------- */

  function ensureAtButton() {
    if (atButton && atButton.isConnected) return atButton
    ensureStyle()
    atButton = doc.createElement("button")
    atButton.type = "button"
    atButton.className = "fla-at"
    atButton.textContent = "@"
    atButton.title = text("插入到对话", "Insert into chat")
    atButton.setAttribute("aria-label", text("插入到对话", "Insert into chat"))
    atButton.addEventListener("pointerdown", (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    atButton.addEventListener("pointerenter", () => {
      if (hover.hideTimer) {
        clearTimeout(hover.hideTimer)
        hover.hideTimer = 0
      }
    })
    atButton.addEventListener("pointerleave", () => scheduleHide())
    atButton.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      const fresh = rowInfo(hover.row) || hover.info
      hideAt()
      if (fresh) insertPath(fresh)
    })
    host.appendChild(atButton)
    return atButton
  }

  function hideAt() {
    if (hover.hideTimer) {
      clearTimeout(hover.hideTimer)
      hover.hideTimer = 0
    }
    hover.row = undefined
    hover.info = undefined
    if (atButton) atButton.style.display = "none"
  }

  function scheduleHide() {
    if (hover.hideTimer) clearTimeout(hover.hideTimer)
    hover.hideTimer = setTimeout(() => {
      hover.hideTimer = 0
      hideAt()
    }, HIDE_DELAY)
  }

  function placeAt(row, info) {
    const button = ensureAtButton()
    const rect = row.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      atButton.style.display = "none"
      return
    }
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      atButton.style.display = "none"
      return
    }
    const size = 20
    const top = Math.min(Math.max(2, rect.top + (rect.height - size) / 2), window.innerHeight - size - 2)
    const left = Math.min(Math.max(2, rect.right - size - 8), window.innerWidth - size - 2)
    button.style.top = Math.round(top) + "px"
    button.style.left = Math.round(left) + "px"
    button.style.display = "flex"
    button.title = text("添加 ", "Add ") + info.path
  }

  function applyHoverRow(row) {
    const info = rowInfo(row)
    if (!info) {
      if (!hover.hideTimer) scheduleHide()
      return
    }
    try {
      if (row.querySelector && row.querySelector(".fla-inline-at")) {
        hideAt()
        return
      }
    } catch {}
    cancelHide()
    if (hover.row === row && atButton && atButton.style.display === "flex") return
    hover.row = row
    hover.info = info
    placeAt(row, info)
  }

  function onPointerOver(event) {
    if (menuState.open) return
    applyHoverRow(elementFromEvent(event))
  }

  let moveFrame = 0

  function onPointerMove(event) {
    if (menuState.open) return
    const x = event.clientX
    const y = event.clientY
    const apply = () => {
      moveFrame = 0
      const hit = rowAtPoint(x, y)
      if (hit && hit.overButton) {
        cancelHide()
        return
      }
      applyHoverRow(hit ? hit.row : undefined)
    }
    if (typeof requestAnimationFrame !== "function") {
      apply()
      return
    }
    if (moveFrame) return
    moveFrame = requestAnimationFrame(apply)
  }

  function onPointerOut(event) {
    const row = hover.row
    if (!row) return
    const related = event.relatedTarget
    if (related) {
      try {
        if (typeof row.contains === "function" && row.contains(related)) return
      } catch {}
      try {
        if (atButton && typeof atButton.contains === "function" && atButton.contains(related)) return
      } catch {}
    }
    scheduleHide()
  }

  /* ---------- inline "@" on rows (shadow DOM safe) ---------- */

  const inlineObservers = []
  const watchedDocs = new WeakSet()
  let inlineTimer = 0

  function inlineCss() {
    return `
      .fla-inline-at {
        display: none; position: absolute; right: 30px; top: 50%; transform: translateY(-50%);
        width: 20px; height: 20px; align-items: center; justify-content: center;
        border-radius: 6px; border: 1px solid var(--trees-border-color, var(--v2-border-border-base, rgba(0,0,0,.14)));
        background: var(--trees-bg, var(--v2-background-bg-base, #fff));
        color: var(--trees-fg, var(--v2-text-text-base, #16161a));
        font: 700 12px/1 var(--font-family-sans, system-ui, sans-serif);
        cursor: pointer; z-index: 6; user-select: none;
      }
      [data-item-path]:hover > .fla-inline-at, .fla-inline-at:hover { display: flex; }
    `
  }

  function ensureInlineStyle(root, owner) {
    try {
      if (!root) return
      if (root.querySelector && root.querySelector("style[data-fla-inline]")) return
      const element = owner.createElement("style")
      element.setAttribute("data-fla-inline", "")
      element.textContent = inlineCss()
      root.appendChild(element)
    } catch {}
  }

  function addInlineAt(row) {
    if (!row || typeof row.appendChild !== "function") return
    try {
      if (row.querySelector && row.querySelector(".fla-inline-at")) return
    } catch {}
    const owner = row.ownerDocument || doc
    const button = owner.createElement("span")
    button.className = "fla-inline-at"
    button.textContent = "@"
    button.title = text("插入到对话", "Insert into chat")
    button.setAttribute("role", "button")
    button.setAttribute("aria-label", text("插入到对话", "Insert into chat"))
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    button.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      const info = rowInfo(row)
      if (info) insertPath(info)
    })
    try {
      row.appendChild(button)
    } catch {}
  }

  function watchRoot(root) {
    if (!root || root.__flaWatched) return
    root.__flaWatched = true
    try {
      const observer = new MutationObserver(() => scheduleInlineScan())
      observer.observe(root, { childList: true, subtree: true })
      inlineObservers.push(observer)
    } catch {}
  }

  function scanDocument(targetDoc, depth) {
    if (!targetDoc || depth > 2) return
    ensureInlineStyle(targetDoc.head || targetDoc.documentElement, targetDoc)
    if (!watchedDocs.has(targetDoc)) {
      watchedDocs.add(targetDoc)
      try {
        const observer = new MutationObserver(() => scheduleInlineScan())
        observer.observe(targetDoc.body || targetDoc.documentElement, { childList: true, subtree: true })
        inlineObservers.push(observer)
      } catch {}
    }
    try {
      targetDoc.querySelectorAll("[data-item-path]").forEach(addInlineAt)
    } catch {}
    try {
      targetDoc.querySelectorAll("file-tree-container").forEach((container) => {
        const root = container.shadowRoot
        if (!root) return
        ensureInlineStyle(root, targetDoc)
        try {
          root.querySelectorAll("[data-item-path]").forEach(addInlineAt)
        } catch {}
        watchRoot(root)
      })
    } catch {}
    try {
      targetDoc.querySelectorAll("iframe").forEach((frame) => {
        let inner
        try {
          inner = frame.contentDocument
        } catch {
          inner = undefined
        }
        if (inner) scanDocument(inner, depth + 1)
      })
    } catch {}
  }

  function removeInlineButtons() {
    const removeIn = (targetDoc, depth) => {
      if (!targetDoc || depth > 2) return
      try {
        targetDoc.querySelectorAll(".fla-inline-at").forEach((element) => element.remove())
      } catch {}
      try {
        targetDoc.querySelectorAll("file-tree-container").forEach((container) => {
          const root = container.shadowRoot
          if (!root) return
          root.querySelectorAll(".fla-inline-at").forEach((element) => element.remove())
          const styleElement = root.querySelector("style[data-fla-inline]")
          if (styleElement) styleElement.remove()
        })
      } catch {}
      try {
        targetDoc.querySelectorAll("iframe").forEach((frame) => {
          let inner
          try {
            inner = frame.contentDocument
          } catch {}
          if (inner) removeIn(inner, depth + 1)
        })
      } catch {}
    }
    removeIn(doc, 0)
  }

  function scanInline() {
    inlineTimer = 0
    scanDocument(doc, 0)
  }

  function scheduleInlineScan() {
    if (inlineTimer) return
    inlineTimer = setTimeout(scanInline, 250)
  }

  /* ---------- drawer ---------- */

  function ensureDrawer() {
    if (drawer && drawer.isConnected) return drawer
    ensureStyle()
    drawer = doc.createElement("aside")
    drawer.className = "fla-drawer"
    drawer.setAttribute("aria-label", text("文件侧栏", "Files sidebar"))

    const head = doc.createElement("div")
    head.className = "fla-head"
    const title = doc.createElement("span")
    title.className = "fla-title"
    title.textContent = text("文件", "Files")
    const sub = doc.createElement("span")
    sub.className = "fla-sub"
    sub.textContent = ""
    const choose = doc.createElement("button")
    choose.type = "button"
    choose.className = "fla-iconbtn"
    choose.textContent = "…"
    choose.title = text("选择文件夹", "Choose folder")
    choose.addEventListener("click", async (event) => {
      event.preventDefault()
      event.stopPropagation()
      try {
        if (!ctx.desktop || !ctx.desktop.pick) return
        const picked = await ctx.desktop.pick({ directory: true, title: text("选择要浏览的文件夹", "Choose a folder to browse") })
        if (picked && picked[0]) {
          drawerState.root = picked[0]
          drawerState.expanded = new Set()
          drawerState.children = new Map()
          drawerState.error = new Map()
          await loadRoot()
        }
      } catch {}
    })
    const refresh = doc.createElement("button")
    refresh.type = "button"
    refresh.className = "fla-iconbtn"
    refresh.textContent = "↻"
    refresh.title = text("刷新", "Refresh")
    refresh.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      drawerState.children = new Map()
      drawerState.error = new Map()
      loadRoot()
    })
    const close = doc.createElement("button")
    close.type = "button"
    close.className = "fla-iconbtn"
    close.textContent = "×"
    close.title = text("关闭", "Close")
    close.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      setDrawerOpen(false)
      drawer.setAttribute("data-open", "false")
    })

    head.appendChild(title)
    head.appendChild(sub)
    head.appendChild(choose)
    head.appendChild(refresh)
    head.appendChild(close)

    const body = doc.createElement("div")
    body.className = "fla-body"

    drawer.appendChild(head)
    drawer.appendChild(body)
    drawer.__body = body
    drawer.__sub = sub
    host.appendChild(drawer)
    return drawer
  }

  function drawerMessage(value, isError) {
    const body = drawer.__body
    body.textContent = ""
    const meta = doc.createElement("div")
    meta.className = "fla-meta"
    if (isError) meta.setAttribute("data-error", "true")
    meta.textContent = value
    body.appendChild(meta)
  }

  async function fsList(root, rel) {
    if (!FsIpc) throw new Error("fs bridge unavailable")
    const client = ctx.main(FsIpc)
    if (client && client.list) {
      const result = await client.list({ root: root, path: rel || "" })
      if (Array.isArray(result)) return result
      if (result && Array.isArray(result.data)) return result.data
      throw new Error("unexpected result")
    }
    throw new Error("fs bridge unavailable")
  }

  async function clientList(root, rel) {
    const file = ctx.client && ctx.client.file
    if (!file || !file.list) throw new Error("no file api")
    let result
    try {
      result = await file.list({ query: { directory: root, path: rel || "." } })
    } catch {
      result = await file.list({ directory: root, path: rel || "." })
    }
    const data = Array.isArray(result) ? result : result && result.data
    if (!Array.isArray(data)) throw new Error("unexpected file list")
    return data.map((node) => ({
      name: node.name,
      path: node.path,
      absolute: node.absolute,
      type: node.type === "directory" ? "directory" : "file",
    }))
  }

  async function listChildren(root, rel) {
    if (drawerState.local) {
      try {
        return await fsList(root, rel)
      } catch {}
    }
    return clientList(root, rel)
  }

  async function resolveRoot() {
    const session = currentSession()
    if (session && session.directory) return session.directory

    try {
      const project = ctx.client && ctx.client.project
      if (project && project.current) {
        let result
        try {
          result = await project.current({})
        } catch {
          result = await project.current()
        }
        const value = result && result.data ? result.data : result
        const directory = value && (value.worktree || value.directory)
        if (typeof directory === "string" && directory) return directory
      }
    } catch {}

    const stored = await directoryFromStorage()
    if (stored) return stored

    if (ctx.desktop && ctx.desktop.pick) {
      try {
        const picked = await ctx.desktop.pick({ directory: true, title: text("选择要浏览的文件夹", "Choose a folder to browse") })
        if (picked && picked[0]) return picked[0]
      } catch {}
    }
    return undefined
  }

  function renderTree() {
    const body = drawer.__body
    const scrollTop = body.scrollTop
    body.textContent = ""

    if (drawerState.error.get("") && !drawerState.children.get("")) {
      drawerMessage(String(drawerState.error.get("")), true)
      return
    }

    const rootNodes = drawerState.children.get("")
    if (!rootNodes) {
      const loading = doc.createElement("div")
      loading.className = "fla-loading"
      loading.textContent = text("正在读取…", "Loading…")
      body.appendChild(loading)
      return
    }

    if (rootNodes.length === 0) {
      drawerMessage(text("空文件夹", "Empty folder"), false)
      return
    }

    const drawNodes = (nodes, depth) => {
      for (const node of nodes) {
        const isFolder = node.type === "directory"
        const row = doc.createElement("div")
        row.className = "fla-row"
        row.dataset.itemPath = normalizePath(node.path)
        row.dataset.itemType = isFolder ? "folder" : "file"
        if (node.absolute) row.dataset.absolute = node.absolute
        row.style.paddingLeft = 4 + depth * 12 + "px"
        if (isFolder) row.dataset.expanded = drawerState.expanded.has(node.path) ? "true" : "false"

        const caret = doc.createElement("span")
        caret.className = "fla-caret"
        caret.textContent = isFolder ? "▶" : ""
        if (!isFolder) caret.setAttribute("data-empty", "true")
        const name = doc.createElement("span")
        name.className = "fla-name"
        name.textContent = node.name

        row.appendChild(caret)
        row.appendChild(name)

        if (isFolder) {
          row.addEventListener("click", async (event) => {
            event.preventDefault()
            event.stopPropagation()
            const path = node.path
            if (drawerState.expanded.has(path)) {
              drawerState.expanded.delete(path)
              renderTree()
              return
            }
            drawerState.expanded.add(path)
            renderTree()
            if (!drawerState.children.has(path)) {
              drawerState.loading.add(path)
              renderTree()
              try {
                const nodes = await listChildren(drawerState.root, path)
                drawerState.children.set(path, nodes)
              } catch (error) {
                drawerState.error.set(path, error && error.message ? error.message : String(error))
              } finally {
                drawerState.loading.delete(path)
                renderTree()
              }
            }
          })
        } else {
          row.addEventListener("click", (event) => {
            event.preventDefault()
            event.stopPropagation()
            const selected = drawer.__body.querySelectorAll('.fla-row[data-selected="true"]')
            selected.forEach((item) => item.removeAttribute("data-selected"))
            row.setAttribute("data-selected", "true")
          })
        }

        body.appendChild(row)

        if (isFolder && drawerState.expanded.has(node.path)) {
          if (drawerState.loading.has(node.path)) {
            const loading = doc.createElement("div")
            loading.className = "fla-loading"
            loading.style.paddingLeft = 4 + (depth + 1) * 12 + "px"
            loading.textContent = text("正在读取…", "Loading…")
            body.appendChild(loading)
          } else if (drawerState.error.has(node.path)) {
            const failed = doc.createElement("div")
            failed.className = "fla-meta"
            failed.setAttribute("data-error", "true")
            failed.style.paddingLeft = 4 + (depth + 1) * 12 + "px"
            failed.textContent = String(drawerState.error.get(node.path))
            body.appendChild(failed)
          } else {
            drawNodes(drawerState.children.get(node.path) || [], depth + 1)
          }
        }
      }
    }

    drawNodes(rootNodes, 0)
    body.scrollTop = scrollTop
  }

  async function loadRoot() {
    const session = currentSession()
    drawerState.local =
      !session || !session.server || session.server.builtin === true || session.server.id === "sidecar"
    const root = drawerState.root
    if (!root) {
      const resolved = await resolveRoot()
      if (!resolved) {
        drawerMessage(text("没有可浏览的文件夹", "No folder to browse"), true)
        return
      }
      drawerState.root = resolved
    }
    drawerState.children = new Map()
    drawerState.error = new Map()
    drawerState.expanded = new Set()
    drawer.__sub.textContent = displayPath(drawerState.root)
    drawer.__sub.title = drawerState.root
    drawerMessage(text("正在读取…", "Loading…"), false)
    try {
      const nodes = await listChildren(drawerState.root, "")
      drawerState.children.set("", nodes)
    } catch (error) {
      drawerState.error.set("", error && error.message ? error.message : String(error))
    }
    renderTree()
  }

  function setDrawerOpen(value) {
    setDrawerOpenSignal(value)
    const panel = ensureDrawer()
    panel.setAttribute("data-open", value ? "true" : "false")
    if (value) {
      drawerState.root = ""
      drawerState.expanded = new Set()
      drawerState.children = new Map()
      drawerState.error = new Map()
      panel.__sub.textContent = ""
      loadRoot()
    }
  }

  function toggleDrawer() {
    setDrawerOpen(!drawerOpen())
  }

  /* ---------- wiring ---------- */

  ensureStyle()
  const titlebar = ctx.add(TitlebarItem, () => ({
    id: "files",
    label: text("文件", "Files"),
    title: text("打开文件侧栏（首条消息前也可用）", "Open the files sidebar (works before the first message)"),
    icon: "filetree",
    pressed: drawerOpen(),
    run: () => toggleDrawer(),
  }))

  const command = ctx.add(Command, () => ({
    id: "toggle-files",
    title: text("切换文件侧栏", "Toggle files sidebar"),
    bind: "mod+shift+e",
    section: "general",
    run: () => toggleDrawer(),
  }))

  window.addEventListener("contextmenu", onContextMenu, true)
  window.addEventListener("keydown", onMenuKeyDown, true)
  window.addEventListener("pointerdown", onPointerDown, true)
  window.addEventListener("pointerover", onPointerOver, true)
  window.addEventListener("pointermove", onPointerMove, true)
  window.addEventListener("pointerout", onPointerOut, true)

  const onViewportChange = () => {
    closeMenu()
    hideAt()
  }
  window.addEventListener("scroll", onViewportChange, true)
  window.addEventListener("resize", onViewportChange, true)

  let bodyObserver
  try {
    bodyObserver = new MutationObserver(() => scheduleInlineScan())
    bodyObserver.observe(host, { childList: true, subtree: true })
  } catch {}
  scheduleInlineScan()
  const inlineInterval = setInterval(scanInline, 1500)

  const cleanup = () => {
    if (moveFrame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(moveFrame)
    moveFrame = 0
    if (inlineTimer) {
      clearTimeout(inlineTimer)
      inlineTimer = 0
    }
    clearInterval(inlineInterval)
    try {
      if (bodyObserver) bodyObserver.disconnect()
    } catch {}
    inlineObservers.forEach((observer) => {
      try {
        observer.disconnect()
      } catch {}
    })
    inlineObservers.length = 0
    removeInlineButtons()
    window.removeEventListener("contextmenu", onContextMenu, true)
    window.removeEventListener("keydown", onMenuKeyDown, true)
    window.removeEventListener("pointerdown", onPointerDown, true)
    window.removeEventListener("pointerover", onPointerOver, true)
    window.removeEventListener("pointermove", onPointerMove, true)
    window.removeEventListener("pointerout", onPointerOut, true)
    window.removeEventListener("scroll", onViewportChange, true)
    window.removeEventListener("resize", onViewportChange, true)
    closeMenu()
    hideAt()
    try {
      titlebar()
      command()
    } catch {}
    if (atButton) atButton.remove()
    if (drawer) drawer.remove()
    if (style) style.remove()
    atButton = undefined
    drawer = undefined
    style = undefined
  }

  // Hover/selection state survives only while the plugin is active.
  return cleanup
}

module.exports = Plugin.define({
  main: mainSetup,
  setup: windowSetup,
})

