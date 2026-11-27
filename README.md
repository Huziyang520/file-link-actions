# file-link-actions

OpenCode Desktop 的 GUI 插件（`./gui-experimental` 部分）。它给文件树补上右键菜单和悬停 `@` 按钮，并在「首条对话还没发出」时也能打开一个右侧文件栏。

- 插件 ID：`file-link-actions`
- 形态：本地 GUI 插件目录（无构建、零依赖、单文件 `gui-experimental.cjs`）
- 开发环境：OpenCode Desktop **2.4.2**（GUI 插件 API 标记为 experimental）
- 未提交 npm 包；按本地目录安装

## 功能

### 1. 首条消息前也能用的右侧文件栏

官方侧栏（review / files）是 **会话级** 的。首页和草稿（第一条消息发出前）没有会话，官方侧栏没有可挂载的会话，所以按钮不可用。

本插件在窗口标题栏加了一个 **「文件」** 按钮（图标：文件树），点击后从右侧展开一个浮动文件栏：

- 首页、草稿、任意会话都能打开；
- 根目录优先取当前会话目录；首页取最近打开的工程目录；再取服务器 current project；都取不到时弹系统文件夹选择框；
- 目录由 Electron 主进程读取（`node:fs`），逐层懒加载；隐藏 `.git`、`node_modules` 等；
- 标题栏按钮的 `pressed` 状态跟随开关；快捷键 `Ctrl/Cmd + Shift + E`（可通过设置里的快捷键改）。

> 它是本插件自己的右侧栏，不是官方的 review 面板。官方面板在会话建立后照常使用。

### 2. 文件树右键菜单（文件 + 文件夹）

在官方文件树（review 面板、文件面板）以及本插件自己的文件栏里，右键任意一行：

- **添加到对话** —— 文件：作为附件加入 composer；文件夹：在光标处插入 `@目录/`
- **复制相对路径**
- **复制绝对路径**
- **在文件管理器中显示**（桌面端）
- **打开文件 / 展开·折叠文件夹**

相对路径来自文件树行的 `data-item-path`；绝对路径由当前会话目录拼接（本插件文件栏的行直接用主进程返回的绝对路径）。

### 3. 悬停 `@` 按钮

鼠标悬停文件/文件夹行时，行右侧出现 `@` 小按钮；点击即执行「添加到对话」：

- 文件 → `composer.attach({ type: "file", path })`
- 文件夹 → `composer.insert("@目录/ ")`（插到光标处）

在首页/草稿（没有 composer 上下文）时，先尝试聚焦输入框并用 DOM 插入 `@路径`；插入失败则退化为复制并提示粘贴。

## 安装（二选一，装完重启 OpenCode Desktop）

> 官方文档对「只有 GUI 部分」的本地插件给出的加载方式是写进**全局** `opencode.json(c)`；建议优先用方式 A。

### 方式 A：写进全局配置（推荐）

在 `%USERPROFILE%\.config\opencode\opencode.jsonc` 的 `plugins` 数组里加本目录的绝对路径：

```jsonc
{
  "plugins": [
    "D:/浏览器/Myprojects/opencode插件/file-link-actions"
  ]
}
```

路径可以写成 `D:/...` 或 `D:\\...`，也可以写 `file:///D:/...`。相对路径以配置文件所在目录为基准。保存后重启 OpenCode Desktop。

### 方式 B：自动发现目录

把本目录完整复制到：

```text
%USERPROFILE%\.config\opencode\plugins\file-link-actions\
```

最终应存在：

```text
%USERPROFILE%\.config\opencode\plugins\file-link-actions\gui-experimental.cjs
%USERPROFILE%\.config\opencode\plugins\file-link-actions\package.json
```

这样不需要改配置。OpenCode 会自动发现 `~/.config/opencode/plugins/` 下的插件目录；但 GUI 部分在某些版本里只从 `opencode.json(c)` 加载。若方式 B 装完 **Settings → Extensions → Plugins** 里看不到，请改用方式 A。

也可以运行（**本仓库不会替你执行**）：

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\install.ps1
```

它只做「复制到 `%USERPROFILE%\.config\opencode\plugins\file-link-actions`」，不会改配置。

### 确认加载

- 打开 **Settings → Extensions → Plugins**，应能看到 `file-link-actions`；开关只控制它的桌面 UI。
- 标题栏出现「文件」按钮（鼠标悬停显示文字）。
- 官方文件树里右键文件或文件夹，出现本插件的菜单。

如果这里没有出现：先看 **Settings → Extensions → Plugins** 是否报错，再查看 `%APPDATA%\ai.opencode.desktop\logs\` 下最新一次启动的 `renderer.log` / `main.log`。

## 验证清单（安装后）

1. 首页（未发第一条消息）点标题栏「文件」→ 右侧浮出文件栏，能展开目录。
2. 在官方 review 文件树里悬停一行 → 行右侧出现 `@`；点击后 composer 里出现附件或 `@路径`。
3. 右键文件 → 菜单 5 项；右键文件夹 → 菜单同样出现（含展开/折叠）。
4. 「复制相对路径」进剪贴板的是树里的相对路径；「复制绝对路径」是完整路径。
5. 关闭插件开关或移除目录后，上述 UI 消失，官方行为恢复。

## 卸载

- 删除 `%USERPROFILE%\.config\opencode\plugins\file-link-actions`，或从 `opencode.jsonc` 的 `plugins` 里删掉该路径；
- 重启 OpenCode Desktop。

## 开发与自检

```powershell
node --check .\gui-experimental.cjs
node .\tools\smoke.cjs
```

`tools/smoke.cjs` 用桩模块 + 迷你 DOM 跑一遍 `setup()`，覆盖：

- 标题栏按钮 / 命令注册；
- 文件行右键菜单渲染与「复制相对路径」；
- 悬停 `@`：文件 attach、文件夹 insert；
- 文件栏打开、根目录读取、展开子目录、cleanup 移除。

它不是真机测试。**本仓库交付时没有在你机器上安装**（按你的要求），因此以下依赖真实客户端的点需要在安装后确认：

- GUI 插件加载器是否接受单文件 `gui-experimental.cjs`（文档如此，但 API 是 experimental）；
- 官方文件树行是否仍是 `data-item-path` / `data-item-type`（2.4.2 的 `FileTree` 组件如此）；
- `Ipc.define` + `ctx.main/ctx.provide` 的桥接在当前版本能否正常传数组（失败时会自动退回 `ctx.client.file.list`，再失败则文件栏显示错误文本）。

## 已知限制

- 官方侧栏/面板是会话级的，首页与草稿没有会话；因此首条消息前的右侧栏是本插件自己的浮动面板，不是官方 review 面板。
- 官方文件树行原有的右键菜单会被本插件菜单替换；菜单里保留了打开、复制、显示等常用项。
- 文件栏只读展示目录；不监听文件系统变化，点刷新或重新打开获取最新内容。
- FAQ：如果 `data-item-path` 在未来版本改名，右键菜单和 `@` 按钮会整体失效（不会破坏客户端），需要按新属性更新选择器。

## 目录

```text
file-link-actions/
├── gui-experimental.cjs   # 插件本体（窗口 setup + 主进程 main + Ipc）
├── package.json           # 本地插件元数据（name = 插件 ID）
├── tools/
│   ├── smoke.cjs          # 离线冒烟测试（桩 SDK + 迷你 DOM）
│   └── install.ps1        # 复制到 ~/.config/opencode/plugins（需手动运行）
├── README.md
└── LICENSE
```
