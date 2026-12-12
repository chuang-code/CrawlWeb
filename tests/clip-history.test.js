const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

function loadClipHistory(local = {}) {
    const context = {
        URL,
        console: {warn() {}},
        chrome: {storage: {local: {
            async get(key) { return key ? {[key]: local[key]} : {...local}; },
            async set(values) { Object.assign(local, values); },
        }}},
    };
    vm.createContext(context);
    vm.runInContext(readFileSync(path.join(root, "lib/siyuan-clip-history.js"), "utf8") +
        "\n;globalThis.api = {siyuanNormalizeClipUrl, siyuanBuildClipAliases, siyuanClipHistoryLookupIndex," +
        " siyuanClipHistoryLookup, siyuanClipHistorySave, siyuanClipHistoryRemove, siyuanClipHistoryMarkKept," +
        " siyuanClipHistoryClear, siyuanClipDocUrl, siyuanIsClipablePageUrl};", context);
    return {api: context.api, local};
}

test("normalizes clip URLs for duplicate detection", () => {
    const {api} = loadClipHistory();
    assert.equal(
        api.siyuanNormalizeClipUrl("HTTPS://KB.Example.com:443/pages/viewpage.action?utm_source=x&pageId=123&b=2#top"),
        "https://kb.example.com/pages/viewpage.action?b=2&pageId=123");
    assert.equal(
        api.siyuanNormalizeClipUrl("https://example.com/article/?utm_medium=email"),
        "https://example.com/article");
    assert.equal(api.siyuanNormalizeClipUrl("not a url"), "not a url");
});

test("builds primary, canonical and page id aliases", () => {
    const {api} = loadClipHistory();
    const aliases = api.siyuanBuildClipAliases({
        url: "https://kb.example.com/pages/viewpage.action?pageId=123&utm_campaign=x",
        canonicalUrl: "https://kb.example.com/display/SPACE/Page",
        ogUrl: "https://kb.example.com/display/SPACE/Page#top",
        pageId: "123",
    });
    assert.equal(aliases.primary, "https://kb.example.com/pages/viewpage.action?pageId=123");
    assert.equal(aliases.canonical, "https://kb.example.com/display/SPACE/Page");
    assert.equal(aliases.pageId, "123");
    assert.deepEqual(Array.from(aliases.aliases), [
        "https://kb.example.com/pages/viewpage.action?pageId=123",
        "https://kb.example.com/display/SPACE/Page",
    ]);
});

test("looks up a record by any stored alias", () => {
    const {api} = loadClipHistory();
    const record = {
        docId: "20261205164900-abc",
        primary: "https://example.com/a",
        aliases: ["https://example.com/a", "https://example.com/canonical"],
    };
    const index = {version: 1, byUrl: {"https://example.com/a": record}};
    assert.equal(api.siyuanClipHistoryLookupIndex(index, ["https://example.com/canonical"]), record);
    assert.equal(api.siyuanClipHistoryLookupIndex(index, ["https://example.com/other"]), null);
});

test("saves and reloads a clip record", async () => {
    const {api, local} = loadClipHistory();
    await api.siyuanClipHistorySave({
        docId: "20261205164900-abc",
        title: "示例",
        clippedAt: "2026-12-05 16:49:00",
        primary: "https://example.com/a",
        aliases: ["https://example.com/a"],
        attrsSaved: true,
    });
    const record = await api.siyuanClipHistoryLookup(["https://example.com/a"]);
    assert.equal(record.docId, "20261205164900-abc");
    assert.equal(record.title, "示例");
    assert.ok(local.clipHistoryIndex);
});

test("marks a missing record as kept and then removes it", async () => {
    const {api} = loadClipHistory();
    const record = {
        docId: "20261205164900-abc",
        title: "示例",
        clippedAt: "2026-12-05 16:49:00",
        primary: "https://example.com/a",
        aliases: ["https://example.com/a"],
        attrsSaved: true,
    };
    await api.siyuanClipHistorySave(record);
    assert.equal(await api.siyuanClipHistoryMarkKept(record, true), 1);
    let saved = await api.siyuanClipHistoryLookup(["https://example.com/a"]);
    assert.equal(saved.kept, true);

    assert.equal(await api.siyuanClipHistoryRemove(saved), 1);
    assert.equal(await api.siyuanClipHistoryLookup(["https://example.com/a"]), null);
});

test("clears all local clip records", async () => {
    const {api} = loadClipHistory();
    await api.siyuanClipHistorySave({
        docId: "doc-1", primary: "https://example.com/a", aliases: ["https://example.com/a"],
    });
    await api.siyuanClipHistoryClear();
    assert.equal(await api.siyuanClipHistoryLookup(["https://example.com/a"]), null);
});

test("resolves document links for local and remote kernels", () => {
    const {api} = loadClipHistory();
    assert.equal(api.siyuanClipDocUrl("http://127.0.0.1:6806", "doc-id"), "siyuan://blocks/doc-id");
    assert.equal(api.siyuanClipDocUrl("http://192.168.1.2:6806", "doc-id"), "http://192.168.1.2:6806?id=doc-id");
    assert.equal(api.siyuanIsClipablePageUrl("file:///tmp/page.html"), true);
    assert.equal(api.siyuanIsClipablePageUrl("chrome://extensions"), false);
});
