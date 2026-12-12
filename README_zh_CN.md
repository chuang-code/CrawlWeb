## SiYuan Chrome 扩展

[English](https://github.com/siyuan-note/siyuan-chrome/blob/main/README.md)

### 💡 简介

思源笔记 Chrome 浏览器扩展。

### 🛠️ 安装

* Chrome：[SiYuan - Chrome Web Store](https://chrome.google.com/webstore/detail/siyuan/hkcgjbeblifaincobbcfiffbpgoafepk)
* Edge：[SiYuan - Microsoft Edge Addons](https://microsoftedge.microsoft.com/addons/detail/siyuan/lclhdlhleinlppggbbgimbekofanbkcf)
* GitHub：[siyuan-note/siyuan-chrome](https://github.com/siyuan-note/siyuan-chrome)

### ✨  使用

1. 安装扩展，在扩展的选项中配置 API token（token 可在思源设置 - 关于中查看）
2. 在 Web 页面上选择需要剪藏的内容，然后在右键菜单中选择 "Copy to SiYuan"
3. 在思源中粘贴

剪藏整页时，可在保存位置选择器中选择笔记本根目录，或搜索并选择父文档。对于支持结构化文档寻址的内核，扩展按选定文档的 ID 保存，即使祖先标题包含 `/` 或所选文档已改名也能定位。如果已保存的位置提示需要重新选择，请在扩展中再次选择。旧版内核保留原有保存行为；模板路径沿用现有规则。

### 抓取记录与设置

- 打开扩展弹窗会显示当前页面是否已抓取过，避免重复剪藏
- 弹窗“下载资源”下方可分别关闭“保留本地抓取记录”和“写入文档来源属性”
- 点击弹窗底部的“插件设置”可打开独立设置页，配置思源 URL、API token、剪藏模板和实验选项
- 在设置页点击“打开抓取记录”可查看、保留或清除本地记录，并同步思源文档状态

### ⌨️ 快捷键

扩展支持以下快捷键：

| 快捷键 | 功能 |
|--------|------|
| `Ctrl+Shift+C` (Windows/Linux) / `Cmd+Shift+C` (Mac) | 复制选中文本到思源 |
| `Ctrl+Shift+S` (Windows/Linux) / `Cmd+Shift+S` (Mac) | 剪藏整页到思源 |

请在浏览器的扩展设置中自定义这些快捷键。

### 🔒 隐私条款

* 所有数据都保存在用户自己完全控制的设备上
* 不会收集任何使用数据

### 开发测试

使用 Node.js 18 或更高版本运行 `npm ci` 和 `npm test`。测试覆盖剪藏行为，并使用 jsdom 验证 DOM 回归用例，无需启动思源内核。

构建 Chrome 运行版：

```bash
npm ci
npm run build
```

生成 `dist/` 后，在 `chrome://extensions` 中选择“加载已解压的扩展程序”并选择 `dist/`。

本地调试可用 `tools/clip-local.js` 对保存好的 HTML 运行同一套抽取流程，并调用思源内核转换为 Markdown：

```bash
SIYUAN_TOKEN=<token> node tools/clip-local.js "page.html" --api http://127.0.0.1:6806 --out clip-output
```

输出 `*.extracted.html`（Readability 抽取结果）和 `*.md`（内核转换结果），便于检查表格、图片等内容是否完整。内核生成的资源会复制到 `assets/` 子目录，Markdown 中的相对链接可直接预览。

draw.io 宏渲染的内联 SVG 会自动转换为图片资源（通常为保留文字的 PNG），避免内核在 HTML→Markdown 转换时丢弃架构图。

本仓库的定制改动、模板变量、测试方式、发布流程和已知限制见 [二次开发说明.md](二次开发说明.md)。
