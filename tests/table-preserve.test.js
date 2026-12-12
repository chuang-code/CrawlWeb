const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createContentDOM} = require("./helpers/content-dom");

const page = `<!DOCTYPE html>
<html><head><title>RIS 内部组件说明 - 知识库</title></head>
<body>
<div id="main-content" class="wiki-content">
    <h1>RIS内部组件说明</h1>
    <p>本文介绍堡垒机内部组件及其相关日志的位置，便于排查问题。</p>
    <div class="table-wrap">
        <table class="relative-table wrapped confluenceTable tablesorter stickyTableHeaders" role="grid">
            <colgroup><col><col></colgroup>
            <thead class="tableFloatingHeaderOriginal">
                <tr><th class="confluenceTh tablesorter-header sortableHeader">组件名称</th><th class="confluenceTh sortableHeader">概念</th></tr>
            </thead>
            <tbody>
                <tr><td class="confluenceTd">ES数据库</td><td class="confluenceTd">分布式数据搜索引擎</td></tr>
                <tr><td class="confluenceTd">PG数据库</td><td class="confluenceTd">关系型数据库</td></tr>
            </tbody>
        </table>
    </div>
    <p>以上组件共同构成堡垒机的运行环境。</p>
</div>
</body></html>`;

async function clip(t, html) {
    const {window, document, messages} = createContentDOM(t, html);
    await window.clipArticle(1);
    const upload = messages.find(message => message.func === "upload-copy");
    assert.ok(upload, "article clipping sends content for upload");
    const result = document.createElement("div");
    result.innerHTML = upload.data.dom;
    return result;
}

test("keeps a data table whose container class matches unlikely candidates", async t => {
    const result = await clip(t, page);
    const table = result.querySelector("table");
    assert.ok(table, "table survives Readability");
    assert.equal(result.querySelectorAll("table").length, 1);
    assert.deepEqual(Array.from(table.querySelectorAll("th")).map(cell => cell.textContent.trim()),
        ["组件名称", "概念"]);
    assert.equal(table.querySelectorAll("tbody tr").length, 2);
    assert.match(table.textContent, /ES数据库/);
    assert.match(table.textContent, /PG数据库/);
});

test("keeps a table whose own class matches unlikely candidates without a wrapper", async t => {
    const html = page.replace('<div class="table-wrap">', "<div>")
        .replace('class="relative-table wrapped confluenceTable tablesorter stickyTableHeaders"',
            'class="stickyTableHeaders"');
    const result = await clip(t, html);
    assert.equal(result.querySelectorAll("table").length, 1);
    assert.match(result.querySelector("table").textContent, /分布式数据搜索引擎/);
});

test("flattens block content and splits merged cells so the kernel emits plain table cells", async t => {
    const html = page.replace(/<div class="table-wrap">[\s\S]*?<\/table>\s*<\/div>/, `
        <div class="table-wrap">
            <table class="stickyTableHeaders" style="width: 100%">
                <colgroup><col><col><col></colgroup>
                <thead><tr><th>步骤</th><th>动作</th><th>说明</th></tr></thead>
                <tbody>
                    <tr>
                        <td><p>1</p><img src="https://example.com/step.png" alt="step" height="100"></td>
                        <td><p>确定现象</p><ul><li>明确现象</li><li>明确<strong>频率</strong></li></ul></td>
                        <td rowspan="2"><p>合并内容</p><ul><li>子项</li></ul></td>
                    </tr>
                    <tr>
                        <td colspan="2"><p>第二行合并</p><p><a href="https://example.com/ref">参考链接</a></p></td>
                    </tr>
                </tbody>
            </table>
        </div>`);
    const result = await clip(t, html);
    const table = result.querySelector("table");
    assert.ok(table, "table survives normalization");

    assert.equal(table.querySelectorAll("p, div, section, article, ul, ol, pre, blockquote, table").length, 0);
    assert.equal(table.querySelectorAll("[colspan], [rowspan], [style], [class]").length, 0);
    assert.equal(table.attributes.length, 0);

    const rows = Array.from(table.rows);
    assert.deepEqual(rows.map(row => row.cells.length), [3, 3, 3]);
    assert.deepEqual(Array.from(rows[0].cells).map(cell => cell.textContent.trim()), ["步骤", "动作", "说明"]);
    assert.deepEqual(Array.from(rows[1].cells).map(cell => cell.textContent.trim().replace(/\s+/g, " ")), [
        "1",
        "确定现象• 明确现象• 明确频率",
        "合并内容• 子项",
    ]);
    assert.equal(rows[2].cells[0].textContent.trim(), "第二行合并参考链接");
    assert.equal(rows[2].cells[1].textContent.trim(), "");
    assert.equal(rows[2].cells[2].textContent.trim(), "");

    const link = table.querySelector('a[href="https://example.com/ref"]');
    assert.equal(link.textContent, "参考链接");
    const image = table.querySelector("img");
    assert.equal(image.getAttribute("src"), "https://example.com/step.png");
    assert.equal(image.getAttribute("alt"), "step");
    assert.equal(image.hasAttribute("height"), false);
});

test("drops the empty Confluence list wrapper instead of emitting a stray bullet", async t => {
    const html = page.replace(/<div class="table-wrap">[\s\S]*?<\/table>\s*<\/div>/, `
        <div class="table-wrap">
            <table>
                <thead><tr><th>版本</th><th>说明</th></tr></thead>
                <tbody>
                    <tr>
                        <td>3.3.11-F1之前版本</td>
                        <td><ul><li style="list-style-type: none;"><ul><li>文件服务器中创建目录</li><li>根据范围筛选会话</li></ul></li></ul></td>
                    </tr>
                </tbody>
            </table>
        </div>`);
    const result = await clip(t, html);
    const cell = result.querySelector("tbody tr td:nth-child(2)");
    assert.equal(cell.innerHTML, "• 文件服务器中创建目录<br>• 根据范围筛选会话");
    assert.doesNotMatch(cell.innerHTML, /•\s*<br/);
});

test("collapses source whitespace and non-breaking spaces in table cells", async t => {
    const html = page.replace(/<div class="table-wrap">[\s\S]*?<\/table>\s*<\/div>/, `
        <div class="table-wrap">
            <table>
                <thead><tr><th>版本</th><th>说明</th></tr></thead>
                <tbody><tr><td>ACA</td><td><ul><li>aca&nbsp; 3.3.12-f3</li></ul></td></tr></tbody>
            </table>
        </div>`);
    const result = await clip(t, html);
    const cell = result.querySelector("tbody tr td:nth-child(2)");
    assert.equal(cell.textContent, "• aca 3.3.12-f3");
});
