# file-link-actions

OpenCode Desktop 插件：文件树右键菜单、悬停 `@`、以及首条消息前可用的右侧文件栏。

- 插件 ID：`file-link-actions`
- 形态：本地 GUI 插件目录，单文件 `gui-experimental.cjs`，无需构建
- 适配：OpenCode Desktop 2.4.2（GUI 插件 API 为 experimental）

## 功能

- 标题栏「文件」按钮：从右侧打开文件栏（首页、草稿、会话中均可用）。
- 文件树行右键：**添加到对话**、**插入到对话**、**复制相对路径**、**复制绝对路径**、**在文件管理器中显示**、**打开文件 / 展开·折叠文件夹**。
- 悬停文件/文件夹行：行右侧出现 `@`，点击把 `@相对路径` 插入光标处（同「插入到对话」）。

「添加到对话」：文件作为附件加入输入框，文件夹插入 `@目录/`。
「插入到对话」与悬停 `@`：文件/文件夹都把 `@相对路径` 插入光标处。

## 安装

编辑 `%USERPROFILE%\.config\opencode\opencode.jsonc`，在顶层 `plugins` 数组加入本目录的绝对路径：

```jsonc
{
  "plugins": [
    "C:/path/to/file-link-actions"
  ]
}
```

或把本目录复制到：

```text
%USERPROFILE%\.config\opencode\plugins\file-link-actions\
```

保存后重启 OpenCode Desktop，在 **Settings → Extensions → Plugins** 确认已加载。

## 使用

- 标题栏「文件」按钮，或 `Ctrl/Cmd + Shift + E`。
- 右键文件树任意文件/文件夹，或用行右侧的 `@`。

## 注意

- 右键菜单会替换文件树行原有的右键菜单；打开、复制、显示等常用项已保留。
- 官方文件树行的 `data-item-path` 属性若在未来版本改名，右键和 `@` 会失效，需要更新选择器。
- 交付时未在真机安装验证；仅通过语法检查和离线冒烟测试。

## 自检

```powershell
node --check .\gui-experimental.cjs
node .\tools\smoke.cjs
```

## 卸载

从 `opencode.jsonc` 的 `plugins` 删除本目录路径（或删除 `~/.config/opencode/plugins/file-link-actions`），重启 OpenCode Desktop。

## License

MIT
