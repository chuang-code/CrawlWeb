# CrawlWeb

> A customized fork of [siyuan-note/siyuan-chrome](https://github.com/siyuan-note/siyuan-chrome),
> focused on archiving internal Confluence SOP / KB pages with high fidelity.
>
> 基于思源官方 Chrome 剪藏扩展的定制版，重点适配 Confluence SOP / 知识库页面。
> 本项目不是思源官方项目。

## 功能

- 保留并便携化 Confluence 表格：单元格拍平、合并单元格拆分、避免专有单元格 IAL
- 清理 Confluence 页面元数据、点赞、标签、评论工具栏、表格插件菜单
- 单独提取评论：作者匿名、日期统一为 `YYYY-MM-DD HH:mm:ss`
- draw.io 架构图：测量标签布局 → 原生 SVG 文本 → PNG
- SOP 标题提升：`场景` / `处理方法` / `注意事项` → `h2`
- 页面日期变量：最后修改时间/修改人、创建时间/创建人
- 移除图片宽高和样式，避免图片 IAL
- 抓取记录：重复检测、独立记录管理页、保留/清除失效记录
- 独立设置页：思源 URL、API token、剪藏模板、实验选项
- 剪藏弹窗只保留高频配置：保存位置、标签、资源、数据库、记录开关

## 安装

1. 安装思源桌面端，在“设置 → 关于”中获取 API token
2. 构建运行版：

   ```bash
   npm ci
   npm run build
   ```

3. 打开 `chrome://extensions`，开启开发者模式
4. “加载已解压的扩展程序”选择项目下的 `dist/`
5. 在扩展“插件设置”中填写思源 URL 和 API token
6. 更新代码后重新构建，并在扩展卡片上点击“重新加载”，再刷新网页

本地 `file://` 页面需要在扩展详情中开启“允许访问文件网址”。

## 开发

要求 Node.js 18+。

```bash
npm ci
npm test
npm run build
```

- `npm test`：运行 jsdom 回归测试，不需要启动思源内核
- `npm run build`：生成干净的 `dist/`，用于 Chrome 加载或发布
- `二次开发说明.md`：记录定制改动、模板变量、测试方式、发布流程和已知限制

### 目录

```text
content.js                 页面抽取与预处理
background.js              内核调用、模板渲染、建文档、记录同步
popup.js / options.html    剪藏弹窗
settings.html/js/css       独立插件设置页
records.html/js/css        独立抓取记录管理页
lib/                       内核 API、i18n、图片、默认配置、剪藏记录
tests/                     Node + jsdom 回归测试
tools/clip-local.js        本地 HTML → Markdown 调试工具
scripts/build-dist.mjs     构建 Chrome 运行版
```

## 许可证

本项目沿用上游的 [木兰宽松许可证，第 2 版](LICENSE)。

上游项目：[siyuan-note/siyuan-chrome](https://github.com/siyuan-note/siyuan-chrome)。

## 中文说明

更详细的安装、使用和开发说明见 [README_zh_CN.md](README_zh_CN.md) 和 [二次开发说明.md](二次开发说明.md)。
