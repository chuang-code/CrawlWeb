const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createContentDOM} = require("./helpers/content-dom");

const page = `<!DOCTYPE html>
<html><head>
<meta name="confluence-request-time" content="1">
<title>架构图页面 - 知识库</title>
</head>
<body id="com-atlassian-confluence">
<div id="main-content" class="wiki-content">
    <h1>架构图页面</h1>
    <p>这里是正文介绍，内容足够长，便于 Readability 识别为文章正文。</p>
    <div class="conf-macro output-block" data-macro-name="drawio">
        <script type="text/javascript">var drawioConfig = {id: "test"};</script>
        <div id="drawio-macro-content-test" style="position: relative; display: inline-block; width: 640px; height: 360px; overflow: hidden;">
            <svg style="left: 0; top: 0; width: 100%; height: 100%; min-width: 640px; min-height: 360px;">
                <rect x="10" y="10" width="120" height="50" fill="#dae8fc" stroke="#6c8ebf"></rect>
                <foreignObject x="10" y="80" width="300" height="40">
                    <div xmlns="http://www.w3.org/1999/xhtml">RIS内部组件架构图</div>
                </foreignObject>
            </svg>
        </div>
    </div>
    <p>这里是正文结尾，同样需要保留。</p>
</div>
</body></html>`;

async function clip(t, html) {
    const {window, document, messages} = createContentDOM(t, html, {url: "https://kb.example/pages/viewpage.action?pageId=1"});
    await window.clipArticle(1);
    const upload = messages.find(message => message.func === "upload-copy");
    assert.ok(upload, "article clipping sends content for upload");
    const result = document.createElement("div");
    result.innerHTML = upload.data.dom;
    return {document, result};
}

test("converts draw.io inline SVG diagrams to images that survive the kernel", async t => {
    const {result} = await clip(t, page);
    assert.equal(result.querySelectorAll("svg").length, 0, "inline SVG is replaced");
    const image = result.querySelector('img[alt="drawio-diagram"]');
    assert.ok(image, "diagram image is present");

    const source = image.getAttribute("src");
    assert.match(source, /^data:image\/svg\+xml;base64,/);
    const svg = Buffer.from(source.split(",")[1], "base64").toString("utf8");
    assert.match(svg, /^<\?xml[^>]*\?><svg /);
    assert.match(svg, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.match(svg, /width="640"/);
    assert.match(svg, /height="360"/);
    assert.match(svg, /RIS内部组件架构图/);

    assert.match(result.textContent, /这里是正文介绍/);
    assert.match(result.textContent, /这里是正文结尾/);
});

test("only leaves the live page diagram untouched while clipping its copy", async t => {
    const {document} = await clip(t, page);
    assert.ok(document.querySelector("#drawio-macro-content-test svg"));
    assert.equal(document.querySelectorAll('img[alt="drawio-diagram"]').length, 0);
});
