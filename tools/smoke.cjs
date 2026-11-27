/**
 * Offline smoke test for gui-experimental.cjs.
 *
 * It stubs the GUI SDK, Solid and a small DOM, then runs `setup()` and exercises
 * the context menu, the hover "@" button and the drawer against fake rows.
 *
 * This is not a substitute for loading the plugin in OpenCode Desktop.
 */

const assert = require("node:assert")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const Module = require("node:module")

/* ---------- DOM ---------- */

class FakeStyle {
  constructor() {
    this.display = "none"
    this.left = ""
    this.top = ""
    this.opacity = ""
    this.position = ""
    this.paddingLeft = ""
  }
}

class FakeClassList {
  constructor() {
    this.values = new Set()
  }
  add(...names) {
    names.forEach((name) => this.values.add(name))
  }
  remove(...names) {
    names.forEach((name) => this.values.delete(name))
  }
  contains(name) {
    return this.values.has(name)
  }
}

class HTMLElement {
  constructor(tag) {
    this.tagName = String(tag || "div").toUpperCase()
    this.dataset = {}
    this.style = new FakeStyle()
    this.classList = new FakeClassList()
    this.attributes = {}
    this.children = []
    this.listeners = new Map()
    this.parentNode = null
    this.isConnected = true
    this._text = ""
    this.innerHTML = ""
    this.title = ""
    this.type = ""
    this.value = ""
    this.className = ""
  }
  get textContent() {
    return this._text
  }
  set textContent(value) {
    this._text = String(value)
    this.children = []
  }
  appendChild(child) {
    this.children.push(child)
    child.parentNode = this
    return child
  }
  removeChild(child) {
    const index = this.children.indexOf(child)
    if (index !== -1) this.children.splice(index, 1)
    child.parentNode = null
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this)
    this.isConnected = false
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value)
  }
  removeAttribute(name) {
    delete this.attributes[name]
  }
  getAttribute(name) {
    return name in this.attributes ? this.attributes[name] : null
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type).add(handler)
  }
  removeEventListener(type, handler) {
    if (this.listeners.has(type)) this.listeners.get(type).delete(handler)
  }
  dispatch(type, event) {
    const handlers = this.listeners.get(type)
    if (!handlers) return
    for (const handler of [...handlers]) handler(event || {})
  }
  click() {
    this.dispatch("click", {
      preventDefault() {},
      stopPropagation() {},
      target: this,
      clientX: 0,
      clientY: 0,
      composedPath: () => [this],
    })
  }
  focus() {}
  select() {}
  contains(node) {
    if (node === this) return true
    return this.children.some((child) => child.contains && child.contains(node))
  }
  closest(selector) {
    if (selector === "[data-item-path]" && this.dataset && this.dataset.itemPath) return this
    return this.parentNode ? this.parentNode.closest(selector) : null
  }
  matches() {
    return false
  }
  querySelectorAll(selector) {
    const out = []
    const want = selector.replace(/^\./, "")
    const walk = (node) => {
      for (const child of node.children) {
        const classes = String(child.className || "").split(/\s+/)
        if (classes.indexOf(want) !== -1) out.push(child)
        walk(child)
      }
    }
    walk(this)
    return out
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null
  }
  getBoundingClientRect() {
    return { width: 220, height: 180, top: 40, left: 40, right: 260, bottom: 220, x: 40, y: 40 }
  }
  get offsetWidth() {
    return 220
  }
  get clientWidth() {
    return 220
  }
}

class FakeDocument {
  constructor() {
    this.head = new HTMLElement("head")
    this.body = new HTMLElement("body")
    this.documentElement = new HTMLElement("html")
    this.listeners = new Map()
    this.elements = new Map()
  }
  createElement(tag) {
    return new HTMLElement(tag)
  }
  getElementById(id) {
    return this.elements.get(id) || null
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type).add(handler)
  }
  removeEventListener(type, handler) {
    if (this.listeners.has(type)) this.listeners.get(type).delete(handler)
  }
  dispatch(type, event) {
    const handlers = this.listeners.get(type)
    if (!handlers) return
    for (const handler of [...handlers]) handler(event)
  }
  execCommand() {
    return true
  }
}

/* ---------- globals ---------- */

global.HTMLElement = HTMLElement
const doc = new FakeDocument()
global.document = doc
const winListeners = new Map()
global.window = {
  innerWidth: 1400,
  innerHeight: 900,
  electron: undefined,
  addEventListener(type, handler) {
    if (!winListeners.has(type)) winListeners.set(type, new Set())
    winListeners.get(type).add(handler)
  },
  removeEventListener(type, handler) {
    if (winListeners.has(type)) winListeners.get(type).delete(handler)
  },
  dispatch(type, event) {
    const handlers = winListeners.get(type)
    if (!handlers) return
    for (const handler of [...handlers]) handler(event)
  },
}
global.navigator = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", clipboard: { writeText: async () => {} } }

/* ---------- module stubs ---------- */

const registered = []
const moduleStubs = {
  "@opencode/plugin/gui": {
    Plugin: { define: (definition) => definition },
    Ipc: { define: (definition) => ({ __ipc: definition.id }) },
    TitlebarItem: { __token: "TitlebarItem" },
    Command: { __token: "Command" },
  },
  effect: { Schema: { Any: { __schema: "any" } } },
  "solid-js": {
    createSignal: (initial) => {
      let value = initial
      return [() => value, (next) => (value = next)]
    },
  },
}
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (moduleStubs[request]) return moduleStubs[request]
  return originalLoad.call(this, request, parent, isMain)
}

/* ---------- context ---------- */

const copied = []
const attached = []
const inserted = []
let fsHandler

const ctx = {
  id: "file-link-actions",
  locale: { locale: () => "zh-CN", direction: () => "ltr" },
  add: (token, factory) => {
    const item = typeof factory === "function" ? factory() : factory
    registered.push({ token, item })
    return () => {
      const index = registered.findIndex((entry) => entry.item === item)
      if (index !== -1) registered.splice(index, 1)
    }
  },
  toast: { show: () => {} },
  system: { copy: async (value) => copied.push(value) },
  desktop: {
    os: "windows",
    reveal: async () => true,
    pick: async () => [],
  },
  sessions: { current: () => undefined },
  screen: {
    current: () => ({
      composer: {
        attach: (part) => attached.push(part),
        insert: (value) => inserted.push(value),
        focus: () => {},
      },
    }),
  },
  client: {},
  main: () => ({
    list: async (input) => fsHandler(input),
  }),
}

/* ---------- run ---------- */

const file = path.join(__dirname, "..", "gui-experimental.cjs")
delete require.cache[require.resolve(file)]
const plugin = require(file)

assert.equal(typeof plugin.setup, "function", "plugin exports setup")
assert.equal(typeof plugin.main, "function", "plugin exports main")

const cleanup = plugin.setup(ctx)
assert.equal(typeof cleanup, "function", "setup returns a cleanup function")

const style = doc.head.children.find((child) => child.id === "fla-style" || child.className === "")
assert.ok(doc.head.children.some((child) => child.tagName === "STYLE"), "style injected")

const title = registered.find((entry) => entry.token.__token === "TitlebarItem")
assert.ok(title, "titlebar item registered")
assert.equal(title.item.icon, "filetree")

const command = registered.find((entry) => entry.token.__token === "Command")
assert.ok(command, "command registered")
assert.equal(command.item.bind, "mod+shift+e")

/* context menu on a file row */
const row = new HTMLElement("button")
row.dataset.itemPath = "src/main.js"
row.dataset.itemType = "file"
const menuEvent = {
  clientX: 100,
  clientY: 100,
  preventDefault: () => {},
  stopPropagation: () => {},
  stopImmediatePropagation: () => {},
  composedPath: () => [row, doc.body],
  target: row,
}
window.dispatch("contextmenu", menuEvent)
const menu = doc.body.children.find((child) => child.className === "fla-menu")
assert.ok(menu, "context menu rendered")
const items = menu.querySelectorAll(".fla-item")
assert.equal(items.length, 6, "menu has 6 items (add, insert, two copies, reveal, open)")

/* click "insert into chat" (second item) */
items[1].click()
assert.deepEqual(inserted, ["@src/main.js "], "relative path inserted into the composer")

/* click "copy relative path" (third item) */
items[2].click()
assert.deepEqual(copied, ["src\\main.js"], "relative path copied with native separators")
inserted.length = 0

/* hover + click @ on a folder row */
const folder = new HTMLElement("button")
folder.dataset.itemPath = "src/components"
folder.dataset.itemType = "folder"
window.dispatch("pointerover", {
  composedPath: () => [folder, doc.body],
  target: folder,
  relatedTarget: null,
})
const at = doc.body.children.find((child) => child.className === "fla-at")
assert.ok(at, "@ button mounted")
assert.equal(at.style.display, "flex", "@ button shown on hover")
at.dispatch("click", {
  preventDefault: () => {},
  stopPropagation: () => {},
  target: at,
})
assert.deepEqual(inserted, ["@src/components/ "], "folder mentions inserted at the cursor")

/* file row + attach */
window.dispatch("pointerover", {
  composedPath: () => [row, doc.body],
  target: row,
  relatedTarget: null,
})
at.dispatch("click", { preventDefault: () => {}, stopPropagation: () => {}, target: at })
assert.deepEqual(inserted, ["@src/components/ ", "@src/main.js "], "@ inserts relative paths for files and folders")

/* drawer opens and lists the root through the fs bridge */
fsHandler = async (input) => {
  assert.equal(input.root, "D:/work")
  if (!input.path) {
    return [
      { name: "src", type: "directory", path: "src", absolute: "D:/work/src" },
      { name: "README.md", type: "file", path: "README.md", absolute: "D:/work/README.md" },
    ]
  }
  return [{ name: "main.js", type: "file", path: "src/main.js", absolute: "D:/work/src/main.js" }]
}

ctx.sessions.current = () => ({ directory: "D:/work" })

/* main-process directory bridge */
;(async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fla-"))
  fs.mkdirSync(path.join(rootDir, "src"))
  fs.mkdirSync(path.join(rootDir, ".git"))
  fs.writeFileSync(path.join(rootDir, "README.md"), "hello")

  let provided
  plugin.main({ id: "file-link-actions", provide: (_token, impl) => (provided = impl) })
  assert.ok(provided, "main provides the fs ipc")

  const rootNodes = await provided.list({ root: rootDir, path: "" })
  assert.deepEqual(
    rootNodes.map((node) => node.name),
    ["src", "README.md"],
    "main lists directories first and hides .git",
  )
  assert.equal(rootNodes[0].type, "directory")
  assert.equal(rootNodes[0].path, "src")

  await assert.rejects(() => provided.list({ root: rootDir, path: "../" }), /outside root/)

  fs.rmSync(rootDir, { recursive: true, force: true })
})().catch((error) => {
  console.error(error)
  process.exit(1)
})

;(async () => {
  title.item.run()
  await new Promise((resolve) => setTimeout(resolve, 20))
  const drawer = doc.body.children.find((child) => child.className === "fla-drawer")
  assert.ok(drawer, "drawer mounted")
  assert.equal(drawer.getAttribute("data-open"), "true", "drawer open")
  const drawerRows = drawer.__body.children.filter((child) => child.className === "fla-row")
  assert.equal(drawerRows.length, 2, "drawer lists two root rows")
  assert.equal(drawerRows[0].dataset.itemPath, "src")

  /* expand src */
  drawerRows[0].click()
  await new Promise((resolve) => setTimeout(resolve, 20))
  const nested = drawer.__body.children.filter((child) => child.className === "fla-row")
  assert.equal(nested.length, 3, "expanded folder shows its child")

  cleanup()
  assert.equal(doc.body.children.some((child) => child.className === "fla-drawer"), false, "drawer removed")
  assert.equal(registered.length, 0, "contributions withdrawn")
  console.log("smoke: ok")
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
