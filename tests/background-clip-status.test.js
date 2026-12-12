const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

function createBackground() {
    const local = {};
    const calls = [];
    let sqlData = [];
    let sqlHandler = null;
    let notebooks = [{id: "notebook-1", name: "Notebook", closed: false}];
    let kernelStatus = 200;
    const context = {
        URL,
        console: {log() {}, warn() {}, error() {}},
        importScripts() {},
        crypto: globalThis.crypto,
        chrome: {
            runtime: {
                onInstalled: {addListener() {}},
                onMessage: {addListener() {}},
            },
            contextMenus: {
                removeAll() {},
                create() {},
                onClicked: {addListener() {}},
            },
            commands: {onCommand: {addListener() {}}},
            i18n: {getMessage: key => key},
            tabs: {sendMessage() {}, create() {}},
            storage: {
                sync: {get(defaults, callback) { callback(defaults); }},
                local: {
                    async get(key) {
                        return key ? {[key]: local[key]} : {...local};
                    },
                    async set(values) {
                        Object.assign(local, values);
                    },
                },
            },
        },
        fetch: async (url, options) => {
            const pathname = new URL(url).pathname;
            const body = options?.body ? JSON.parse(options.body) : null;
            calls.push({pathname, body});
            if (kernelStatus !== 200) {
                return {status: kernelStatus, json: async () => ({})};
            }
            if (pathname === "/api/query/sql") {
                const data = sqlHandler ? sqlHandler(body.stmt) : sqlData;
                return {status: 200, json: async () => ({code: 0, data})};
            }
            if (pathname === "/api/notebook/lsNotebooks") {
                return {status: 200, json: async () => ({code: 0, data: {notebooks}})};
            }
            return {status: 200, json: async () => ({code: 0, data: null})};
        },
    };
    vm.createContext(context);
    for (const file of ["lib/siyuan-storage-defaults.js", "lib/siyuan-api.js", "lib/siyuan-clip-history.js"]) {
        vm.runInContext(readFileSync(path.join(root, file), "utf8"), context, {filename: file});
    }
    vm.runInContext(readFileSync(path.join(root, "background.js"), "utf8") +
        "\n;globalThis.bg = {siyuanRecordArticleClip, siyuanGetClipStatus, siyuanQueryClipDoc, siyuanSqlQuote," +
        " siyuanSyncClipRecords, siyuanClipHistoryLookup, siyuanClipHistorySave};", context, {filename: "background.js"});
    return {
        bg: context.bg,
        local,
        calls,
        setSqlData(data) { sqlData = data; sqlHandler = null; },
        setSqlHandler(handler) { sqlHandler = handler; },
        setNotebooks(items) { notebooks = items; },
        setKernelStatus(status) { kernelStatus = status; },
    };
}

const requestData = {
    api: "http://127.0.0.1:6806",
    token: "token",
    notebook: "notebook-1",
    href: "https://kb.example.com/pages/viewpage.action?pageId=123",
    clipUrl: "https://kb.example.com/pages/viewpage.action?pageId=123",
    clipAliases: [
        "https://kb.example.com/pages/viewpage.action?pageId=123",
        "https://kb.example.com/display/SPACE/Page",
    ],
    clipCanonical: "https://kb.example.com/display/SPACE/Page",
    clipPageId: "123",
};

test("records clip attributes and updates the local cache", async () => {
    const {bg, local, calls} = createBackground();
    await bg.siyuanRecordArticleClip(requestData, "doc-1", "示例标题");

    const setAttrs = calls.find(call => call.pathname === "/api/attr/setBlockAttrs");
    assert.deepEqual(setAttrs.body, {
        id: "doc-1",
        attrs: {
            "custom-clip-url": "https://kb.example.com/pages/viewpage.action?pageId=123",
            "custom-clip-at": setAttrs.body.attrs["custom-clip-at"],
            "custom-clip-title": "示例标题",
            "custom-clip-canonical": "https://kb.example.com/display/SPACE/Page",
            "custom-clip-page-id": "123",
        },
    });
    assert.match(setAttrs.body.attrs["custom-clip-at"], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.ok(calls.some(call => call.pathname === "/api/sqlite/flushTransaction"));

    const record = await bg.siyuanClipHistoryLookup(requestData.clipAliases);
    assert.equal(record.docId, "doc-1");
    assert.equal(record.attrsSaved, true);
    assert.ok(local.clipHistoryIndex);
});

test("reports a clipped page when the kernel document is found", async () => {
    const {bg, setSqlData} = createBackground();
    await bg.siyuanRecordArticleClip(requestData, "doc-1", "示例标题");
    setSqlData([
        {id: "doc-1", content: "示例标题", box: "notebook-1", updated: "20261205164900",
            name: "custom-clip-url", value: requestData.clipUrl},
        {id: "doc-1", content: "示例标题", box: "notebook-1", updated: "20261205164900",
            name: "custom-clip-at", value: "2026-12-05 16:49:00"},
    ]);
    const status = await bg.siyuanGetClipStatus({
        ip: requestData.api,
        token: requestData.token,
        aliases: requestData.clipAliases,
        pageId: "123",
    });
    assert.equal(status.status, "clipped");
    assert.equal(status.record.docId, "doc-1");
    assert.equal(status.record.clippedAt, "2026-12-05 16:49:00");
});

test("reports a possibly deleted document when the kernel confirms it is missing", async () => {
    const {bg, setSqlData} = createBackground();
    await bg.siyuanRecordArticleClip(requestData, "doc-1", "示例标题");
    setSqlData([]);
    const status = await bg.siyuanGetClipStatus({
        ip: requestData.api,
        token: requestData.token,
        aliases: requestData.clipAliases,
        pageId: "123",
    });
    assert.equal(status.status, "maybe-deleted");
    assert.equal(status.record.docId, "doc-1");
});

test("falls back to the local cache when the kernel is unreachable", async () => {
    const {bg, setKernelStatus} = createBackground();
    await bg.siyuanRecordArticleClip(requestData, "doc-1", "示例标题");
    setKernelStatus(500);
    const status = await bg.siyuanGetClipStatus({
        ip: requestData.api,
        token: requestData.token,
        aliases: requestData.clipAliases,
        pageId: "123",
    });
    assert.equal(status.status, "cached");
    assert.equal(status.kernelOk, false);
    assert.equal(status.record.docId, "doc-1");
});

test("escapes single quotes in SQL values", () => {
    const {bg} = createBackground();
    assert.equal(bg.siyuanSqlQuote("O'Reilly"), "'O''Reilly'");
});

test("temporary clips skip both the cache and document attributes", async () => {
    const {bg, local, calls} = createBackground();
    const result = await bg.siyuanRecordArticleClip({...requestData, skipClipRecord: true}, "doc-1", "标题");
    assert.equal(result, null);
    assert.deepEqual(local, {});
    assert.equal(calls.length, 0);
});

test("disabling local history still allows document attributes", async () => {
    const {bg, local, calls} = createBackground();
    await bg.siyuanRecordArticleClip({...requestData, recordClipHistory: false}, "doc-1", "标题");
    assert.equal(local.clipHistoryIndex, undefined);
    assert.ok(calls.some(call => call.pathname === "/api/attr/setBlockAttrs"));
});

test("disabling document attributes still keeps local history", async () => {
    const {bg, local, calls} = createBackground();
    await bg.siyuanRecordArticleClip({...requestData, writeClipAttributes: false}, "doc-1", "标题");
    assert.ok(local.clipHistoryIndex);
    const record = await bg.siyuanClipHistoryLookup(requestData.clipAliases);
    assert.equal(record.attrsSaved, false);
    assert.ok(!calls.some(call => call.pathname === "/api/attr/setBlockAttrs"));
});

function saveRecord(bg, extra = {}) {
    return bg.siyuanClipHistorySave({
        docId: "doc-1",
        title: "示例",
        clippedAt: "2026-12-05 17:00:00",
        primary: "https://kb.example.com/a",
        aliases: ["https://kb.example.com/a"],
        notebook: "notebook-1",
        attrsSaved: true,
        ...extra,
    });
}

test("syncs records that still exist in SiYuan", async () => {
    const {bg, setSqlHandler} = createBackground();
    await saveRecord(bg);
    setSqlHandler((stmt) => stmt.includes("FROM attributes")
        ? [{id: "doc-1", content: "示例", box: "notebook-1", path: "/doc-1.sy",
            name: "custom-clip-url", value: "https://kb.example.com/a"}]
        : []);
    const result = await bg.siyuanSyncClipRecords({ip: requestData.api, token: requestData.token});
    assert.equal(result.ok, true);
    assert.equal(result.entries[0].status, "ok");
    assert.equal(result.counts.ok, 1);
});

test("syncs a missing document as missing", async () => {
    const {bg, setSqlHandler, setNotebooks} = createBackground();
    await saveRecord(bg);
    setSqlHandler(() => []);
    setNotebooks([{id: "notebook-1", name: "Notebook", closed: false}]);
    const result = await bg.siyuanSyncClipRecords({ip: requestData.api, token: requestData.token});
    assert.equal(result.entries[0].status, "missing");
    assert.equal(result.counts.missing, 1);
});

test("syncs an existing document without attributes separately", async () => {
    const {bg, setSqlHandler} = createBackground();
    await saveRecord(bg);
    setSqlHandler((stmt) => stmt.includes("FROM attributes")
        ? []
        : [{id: "doc-1", content: "示例", box: "notebook-1", path: "/doc-1.sy"}]);
    const result = await bg.siyuanSyncClipRecords({ip: requestData.api, token: requestData.token});
    assert.equal(result.entries[0].status, "ok-no-attributes");
    assert.equal(result.counts.ok, 1);
});

test("does not mark a document missing when its notebook is closed", async () => {
    const {bg, setSqlHandler, setNotebooks} = createBackground();
    await saveRecord(bg);
    setSqlHandler(() => []);
    setNotebooks([{id: "notebook-1", name: "Notebook", closed: true}]);
    const result = await bg.siyuanSyncClipRecords({ip: requestData.api, token: requestData.token});
    assert.equal(result.entries[0].status, "unknown-closed");
    assert.equal(result.counts.unknown, 1);
});

test("keeps user-retained missing records out of the missing count", async () => {
    const {bg, setSqlHandler, setNotebooks} = createBackground();
    await saveRecord(bg, {kept: true});
    setSqlHandler(() => []);
    setNotebooks([{id: "notebook-1", name: "Notebook", closed: false}]);
    const result = await bg.siyuanSyncClipRecords({ip: requestData.api, token: requestData.token});
    assert.equal(result.entries[0].status, "kept");
    assert.equal(result.counts.kept, 1);
    assert.equal(result.counts.missing, 0);
});
