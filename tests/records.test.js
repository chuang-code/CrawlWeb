const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");
const {JSDOM} = require("jsdom");

const root = path.join(__dirname, "..");

async function settle() {
    await new Promise(resolve => setTimeout(resolve, 5));
}

async function createRecords(t) {
    const dom = new JSDOM(readFileSync(path.join(root, "records.html"), "utf8"), {
        url: "https://extension.example/records.html",
        runScripts: "outside-only",
    });
    t.after(() => dom.window.close());
    const {window} = dom;
    const recordA = {
        docId: "doc-1",
        title: "Record A",
        clippedAt: "2026-12-05 17:00:00",
        primary: "https://example.com/a",
        aliases: ["https://example.com/a"],
        notebook: "nb-1",
        attrsSaved: true,
    };
    const recordB = {
        docId: "doc-2",
        title: "Record B",
        clippedAt: "2026-12-05 17:01:00",
        primary: "https://example.com/b",
        aliases: ["https://example.com/b"],
        notebook: "nb-1",
        attrsSaved: true,
    };
    const stored = {ip: "http://127.0.0.1:6806", token: "token", langCode: "en"};
    const local = {
        clipHistoryIndex: {
            version: 1,
            byUrl: {
                "https://example.com/a": recordA,
                "https://example.com/b": recordB,
            },
        },
    };
    const createdTabs = [];
    let openedOptions = 0;
    const syncResponse = {
        ok: true,
        closedNotebooks: 0,
        counts: {total: 2, ok: 1, missing: 1, unknown: 0, kept: 0},
        entries: [
            {record: recordA, status: "ok", doc: {id: "doc-1"}, notebookName: "NB"},
            {record: recordB, status: "missing", doc: null, notebookName: "NB"},
        ],
    };
    window.console.error = () => {};
    window.chrome = {
        storage: {
            sync: {
                async get() { return {...stored}; },
                async set(values) { Object.assign(stored, values); },
                async remove() {},
            },
            local: {
                async get(key) { return key ? {[key]: local[key]} : {...local}; },
                async set(values) { Object.assign(local, values); },
            },
        },
        i18n: {getMessage: key => key, getUILanguage: () => "en"},
        runtime: {
            getURL: value => `https://extension.example/${value}`,
            lastError: undefined,
            openOptionsPage() { openedOptions++; },
            sendMessage(message, callback) {
                callback?.(message?.func === "clip-records-sync"
                    ? syncResponse
                    : {ok: true});
            },
        },
        tabs: {create(options) { createdTabs.push(options); }},
    };
    window.fetch = (url) => {
        if (url.includes("/_locales/")) {
            return Promise.resolve({
                ok: true,
                json: async () => JSON.parse(readFileSync(path.join(root, "_locales/en/messages.json"), "utf8")),
            });
        }
        return Promise.reject(new Error("unexpected fetch"));
    };
    for (const file of ["lib/siyuan-storage-defaults.js", "lib/siyuan-api.js", "lib/siyuan-clip-history.js",
        "lib/siyuan-i18n.js", "records.js"]) {
        vm.runInContext(readFileSync(path.join(root, file), "utf8"), dom.getInternalVMContext(), {filename: file});
    }
    for (let i = 0; i < 200 && !window.document.querySelector(".record"); i++) {
        await new Promise(resolve => setTimeout(resolve, 2));
    }
    const element = id => window.document.getElementById(id);
    return {window, stored, local, createdTabs, element, get openedOptions() { return openedOptions; }};
}

test("renders synced records with status and counts", async t => {
    const records = await createRecords(t);
    assert.equal(records.element("recordsTitle").textContent, "Clip records");
    assert.match(records.element("recordsCounts").textContent, /Total 2: OK 1, missing 1/);
    const items = records.window.document.querySelectorAll(".record");
    assert.equal(items.length, 2);
    assert.equal(items[0].querySelector(".record__badge").textContent, "OK");
    assert.equal(items[1].querySelector(".record__badge").textContent, "Not found in SiYuan");
});

test("filters records by search text", async t => {
    const records = await createRecords(t);
    const search = records.element("recordsSearch");
    search.value = "Record B";
    search.dispatchEvent(new records.window.Event("input"));
    assert.equal(records.window.document.querySelectorAll(".record").length, 1);
});

test("keeps and clears a missing record", async t => {
    const records = await createRecords(t);
    records.window.document.querySelector('[data-action="keep"]').click();
    await settle();
    assert.equal(records.local.clipHistoryIndex.byUrl["https://example.com/b"].kept, true);
    assert.match(records.element("recordsCounts").textContent, /kept 1/);

    records.window.document.querySelectorAll(".record")[1].querySelector('[data-action="clear"]').click();
    await settle();
    assert.equal(records.local.clipHistoryIndex.byUrl["https://example.com/b"], undefined);
    assert.match(records.element("recordsCounts").textContent, /Total 1/);
});

test("opens the settings page from records", async t => {
    const records = await createRecords(t);
    records.element("settingsOpen").click();
    assert.equal(records.openedOptions, 1);
});
