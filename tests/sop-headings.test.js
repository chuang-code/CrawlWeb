const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createContentDOM} = require("./helpers/content-dom");

const page = `<!DOCTYPE html>
<html><head><title>SOP 示例 - 知识库</title></head>
<body>
<div id="main-content" class="wiki-content">
    <h1>SOP 示例</h1>
    <p>这是一段用于让 Readability 识别正文的说明文字，长度足够，内容也需要保留下来。</p>
    <p><strong>场景</strong></p>
    <ul><li>条件一</li><li>条件二</li></ul>
    <p><strong>处理方法：</strong></p>
    <ol><li>第一步</li><li>第二步</li></ol>
    <p><strong>场景说明</strong></p>
    <p>这里的“场景说明”不是标准模块标题，应保持普通正文。</p>
    <p><strong>注意事项</strong></p>
    <ul><li>注意事项一</li></ul>
    <table>
        <tbody><tr><td><p><strong>场景</strong></p></td><td>表格内的场景不是模块标题</td></tr></tbody>
    </table>
</div>
</body></html>`;

test("promotes SOP module labels to headings without changing similar body text", async t => {
    const {window, document, messages} = createContentDOM(t, page);
    await window.clipArticle(1);
    const upload = messages.find(message => message.func === "upload-copy");
    assert.ok(upload, "article clipping sends content for upload");
    const result = document.createElement("div");
    result.innerHTML = upload.data.dom;

    const headings = Array.from(result.querySelectorAll("h2")).map(element => element.textContent.trim());
    assert.ok(headings.includes("场景"));
    assert.ok(headings.includes("处理方法"));
    assert.ok(headings.includes("注意事项"));

    const paragraphs = Array.from(result.querySelectorAll("p")).map(element => element.textContent.trim());
    assert.ok(paragraphs.includes("场景说明"), "similar text remains a paragraph");
    assert.equal(result.querySelector("table h2"), null, "table cell text is not promoted");
    assert.match(result.textContent, /条件一/);
    assert.match(result.textContent, /第一步/);
    assert.match(result.textContent, /注意事项一/);
});
