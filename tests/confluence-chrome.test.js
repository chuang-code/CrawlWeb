const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createContentDOM} = require("./helpers/content-dom");

const page = `<!DOCTYPE html>
<html><head>
<meta name="confluence-request-time" content="1">
<title>测试页面 - 知识库</title>
</head>
<body id="com-atlassian-confluence">
<div class="page-metadata">
    <ul><li class="page-metadata-modification-info">由<span class="author">未知用户 (xuhf)</span>创建, 最终由<span class="editor"><a>黄陈璞</a></span>修改于 <a class="last-modified" aria-label="已于 三月 21, 2023修改">三月 21, 2023</a>, <a>viewed 29 times</a></li></ul>
</div>
<div id="main-content" class="wiki-content">
    <h1>测试页面</h1>
    <p>这是正文的第一段内容，写得足够长，便于 Readability 将其识别为文章正文，而不是页面的导航或元数据。</p>
    <h2>处理方法</h2>
    <p>这是正文的第二段内容，同样需要保留下来。</p>
    <p><img src="https://kb.example/shot.png" width="320" height="52" style="height: 52px; border: 1px solid red" alt="命令截图"></p>
    <div id="tfac-macro-inserter-container">
        <button class="aui-dropdown2-trigger" aria-controls="tfac-macro-inserter">Insert table macros</button>
        <aui-dropdown-menu id="tfac-macro-inserter">
            <a href="#"><span>Filter table data</span></a>
            <a href="#"><span>Create a pivot table</span></a>
            <a href="#"><span>Create a chart from data series</span></a>
            <a href="/users/tfac-settings.action"><span>Configure buttons visibility</span></a>
        </aui-dropdown-menu>
        <div class="tf-inline-btn-container"><button>Filter and export table</button></div>
        <span class="tf-inline-filter" title="Filter column"></span>
    </div>
</div>
<div id="likes-and-labels-container">
    <div id="likes-section"><a class="like-button">赞</a><span class="like-summary">许立强赞了它</span></div>
    <div id="labels-section"><ul><li class="no-labels-message">无标签</li><li><a>编辑标签</a></li></ul></div>
</div>
<div id="comments-section" class="pageSection group">
    <div class="section-header"><h2>3 评论</h2></div>
    <ol class="comment-threads top-level" id="page-comments">
        <li class="comment-thread">
            <div class="comment">
                <p class="comment-user-logo"><a data-username="zengbiao"><img src="avatar.png" alt="用户图标: zengbiao"></a></p>
                <div class="comment-header"><h4 class="author"><span>未知用户 (zengbiao)</span> 发表：</h4></div>
                <div class="comment-body">
                    <div class="comment-content wiki-content">
                        <p>用户在console控制台修改默认密钥<span style="color: rgb(23,43,77);">彩色文字</span></p>
                        <p><img src="comment-image.png" alt=""></p>
                    </div>
                    <div class="comment-actions">
                        <ul><li class="comment-permalink"><a>永久链接</a></li></ul>
                        <ul><li><a>回复</a></li><li class="comment-action-like"><a>赞</a></li>
                        <li class="comment-date"><a title="八月 19, 2023 22:29">八月 19, 2023</a></li></ul>
                    </div>
                </div>
            </div>
        </li>
        <li class="comment-thread">
            <div class="comment">
                <div class="comment-header"><h4 class="author"><span>未知用户 (wangxl)</span> 发表：</h4></div>
                <div class="comment-body">
                    <div class="comment-content wiki-content"><p>案例：console菜单没有重置默认密钥按钮。</p></div>
                    <div class="comment-actions">
                        <ul><li class="comment-date"><a title="六月 17, 2024 15:51">六月 17, 2024</a></li></ul>
                    </div>
                </div>
            </div>
        </li>
        <li class="comment-thread">
            <div class="comment">
                <p class="comment-user-logo"><a data-username="zengbiao"><img src="avatar2.png" alt="用户图标: zengbiao"></a></p>
                <div class="comment-header"><h4 class="author"><span>曾彪</span> 发表：</h4></div>
                <div class="comment-body">
                    <div class="comment-content wiki-content"><p>补充：控制台菜单也有该选项。</p></div>
                    <div class="comment-actions">
                        <ul><li class="comment-date"><a title="八月 20, 2023 09:00:45">八月 20, 2023</a></li></ul>
                    </div>
                </div>
            </div>
        </li>
    </ol>
    <div class="quick-comment-container comment add"><form><div class="quick-comment-prompt"><span>写评论...</span></div></form></div>
</div>
</body></html>`;

async function clip(t, html) {
    const {window, document, messages} = createContentDOM(t, html, {url: "https://kb.example/pages/viewpage.action?pageId=1"});
    await window.clipArticle(1);
    const upload = messages.find(message => message.func === "upload-copy");
    assert.ok(upload, "article clipping sends content for upload");
    const result = document.createElement("div");
    result.innerHTML = upload.data.dom;
    return {document, result, data: upload.data};
}

test("removes Confluence page metadata, likes and labels from the clipped article", async t => {
    const {result, data} = await clip(t, page);
    assert.equal(data.lastModified, "2023-03-21");
    assert.equal(data.lastModifiedDate, "2023-03-21");
    assert.equal(data.lastModifiedTime, "");
    assert.equal(data.lastModifiedBy, "黄陈璞");
    assert.equal(data.lastModifiedRaw, "三月 21, 2023");
    assert.equal(data.created, "");
    assert.equal(data.createdDate, "");
    assert.equal(data.createdBy, "未知用户 (xuhf)");
    const text = result.textContent;
    assert.match(text, /这是正文的第一段内容/);
    assert.match(text, /这是正文的第二段内容/);
    const screenshot = result.querySelector('img[alt="命令截图"]');
    assert.ok(screenshot, "article image is kept");
    assert.equal(screenshot.getAttribute("src"), "https://kb.example/shot.png");
    for (const name of ["width", "height", "style"]) {
        assert.equal(screenshot.hasAttribute(name), false, `image ${name} is removed`);
    }
    for (const junk of ["由创建", "viewed 29 times", "许立强赞了它", "无标签", "编辑标签", "写评论", "永久链接", "回复", "2 评论",
        "Filter table data", "Create a pivot table", "Create a chart from data series", "Configure buttons visibility"]) {
        assert.doesNotMatch(text, new RegExp(junk), junk);
    }
});

test("appends Confluence comments as a separate section and keeps their images", async t => {
    const {result} = await clip(t, page);
    const heading = Array.from(result.querySelectorAll("h2")).find(element => element.textContent === "评论");
    assert.ok(heading, "comments heading is present");

    const metas = Array.from(result.querySelectorAll("h3")).map(element => element.textContent);
    assert.deepEqual(metas, ["用户1 · 2023-08-19 22:29:00", "用户2 · 2024-06-17 15:51:00", "用户1 · 2023-08-20 09:00:45"]);
    assert.doesNotMatch(result.textContent, /未知用户 \(zengbiao\)|未知用户 \(wangxl\)|曾彪|zengbiao|wangxl/);
    assert.match(result.textContent, /用户在console控制台修改默认密钥/);
    assert.match(result.textContent, /案例：console菜单没有重置默认密钥按钮/);

    const image = result.querySelector('img[src="https://kb.example/pages/comment-image.png"]');
    assert.ok(image, "comment image is resolved to an absolute URL");
    assert.equal(result.querySelector('img[alt="用户图标: zengbiao"]'), null, "avatar is not clipped");
    assert.match(result.textContent, /彩色文字/);
    assert.equal(result.querySelector("[style]"), null, "inline styles are removed from comments");
});

test("leaves the live Confluence page untouched", async t => {
    const {document} = await clip(t, page);
    assert.ok(document.querySelector(".page-metadata"));
    assert.ok(document.querySelector("#likes-and-labels-container"));
    assert.ok(document.querySelector("#comments-section"));
    assert.ok(document.querySelector("#tfac-macro-inserter-container"));
    assert.equal(document.querySelectorAll("#comments-section .comment-content").length, 3);
});

test("reads last modified date from standard metadata when Confluence metadata is absent", async t => {
    const html = page.replace(/<div class="page-metadata">[\s\S]*?<\/div>\s*<div id="main-content"/,
        '<meta property="article:modified_time" content="2024-05-06T10:20:30+08:00">' +
        '<meta property="article:published_time" content="2020-01-02T03:04:05Z"><div id="main-content"');
    const {data} = await clip(t, html);
    assert.equal(data.lastModified, "2024-05-06 10:20");
    assert.equal(data.lastModifiedDate, "2024-05-06");
    assert.equal(data.lastModifiedTime, "10:20");
    assert.equal(data.lastModifiedBy, "");
    assert.equal(data.lastModifiedRaw, "2024-05-06T10:20:30+08:00");
    assert.equal(data.createdDate, "2020-01-02");
    assert.equal(data.createdTime, "03:04");
    assert.equal(data.createdRaw, "2020-01-02T03:04:05Z");
});


