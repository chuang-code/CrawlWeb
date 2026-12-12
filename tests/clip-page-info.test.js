const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createContentDOM} = require("./helpers/content-dom");

const page = `<!DOCTYPE html>
<html><head>
<title>Confluence 页面</title>
<link rel="canonical" href="https://kb.example.com/display/SPACE/Page">
<meta property="og:url" content="https://kb.example.com/pages/viewpage.action?pageId=123">
<meta name="ajs-page-id" content="123">
</head>
<body>
<div id="main-content" class="wiki-content">
    <h1>Confluence 页面</h1>
    <p>这是一段足够长的正文，用于让 Readability 识别并保留页面内容。</p>
</div>
</body></html>`;

test("reports the canonical URL, aliases and Confluence page id", t => {
    const {window} = createContentDOM(t, page, {
        url: "https://kb.example.com/pages/viewpage.action?pageId=123&utm_source=test#top",
    });
    const info = window.clipPageInfo();
    assert.equal(info.primary, "https://kb.example.com/pages/viewpage.action?pageId=123");
    assert.equal(info.canonical, "https://kb.example.com/display/SPACE/Page");
    assert.equal(info.pageId, "123");
    assert.deepEqual(Array.from(info.aliases), [
        "https://kb.example.com/pages/viewpage.action?pageId=123",
        "https://kb.example.com/display/SPACE/Page",
    ]);
});

test("answers clip-page-info messages and includes aliases in article upload", async t => {
    const {window, messages, messageListeners} = createContentDOM(t, page, {
        url: "https://kb.example.com/pages/viewpage.action?pageId=123",
    });
    let response;
    messageListeners[0]({func: "clip-page-info"}, {}, value => { response = value; });
    assert.equal(response.pageId, "123");

    await window.clipArticle(1);
    const upload = messages.find(message => message.func === "upload-copy");
    assert.ok(upload);
    assert.equal(upload.data.clipPageId, "123");
    assert.equal(upload.data.skipClipRecord, false);
    assert.equal(upload.data.recordClipHistory, true);
    assert.equal(upload.data.writeClipAttributes, true);
    assert.ok(upload.data.clipAliases.includes("https://kb.example.com/display/SPACE/Page"));
});

test("temporary clipping asks the background to skip records", async t => {
    const {window, messages} = createContentDOM(t, page, {
        url: "https://kb.example.com/pages/viewpage.action?pageId=123",
    });
    await window.clipArticle(1, {skipClipRecord: true});
    const upload = messages.find(message => message.func === "upload-copy");
    assert.ok(upload);
    assert.equal(upload.data.skipClipRecord, true);
});
