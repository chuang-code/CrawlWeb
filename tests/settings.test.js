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

async function createSettings(t) {
    const dom = new JSDOM(readFileSync(path.join(root, "settings.html"), "utf8"), {
        url: "https://extension.example/settings.html",
        runScripts: "outside-only",
    });
    t.after(() => dom.window.close());
    const {window} = dom;
    const stored = {
        ip: "http://127.0.0.1:6806/",
        token: "test-token",
        langCode: "en",
        clipTemplate: "CUSTOM ${content}",
        showTip: true,
        expSpan: true,
    };
    const createdTabs = [];
    const calls = [];
    window.console.error = () => {};
    window.chrome = {
        storage: {
            sync: {
                async get() { return {...stored}; },
                async set(values, callback) { Object.assign(stored, values); callback?.(); },
                async remove() {},
            },
        },
        i18n: {getMessage: key => key, getUILanguage: () => "en"},
        runtime: {getURL: value => `https://extension.example/${value}`},
        tabs: {create(options) { createdTabs.push(options); }},
    };
    window.fetch = (url, options) => {
        if (url.includes("/_locales/")) {
            return Promise.resolve({
                ok: true,
                json: async () => JSON.parse(readFileSync(path.join(root, "_locales/en/messages.json"), "utf8")),
            });
        }
        return new Promise(resolve => calls.push({
            url,
            body: options?.body ? JSON.parse(options.body) : null,
            authorization: options?.headers?.Authorization,
            respond(data, status = 200) { resolve({status, json: async () => data}); },
        }));
    };
    for (const file of ["lib/siyuan-storage-defaults.js", "lib/siyuan-api.js", "lib/siyuan-i18n.js", "settings.js"]) {
        vm.runInContext(readFileSync(path.join(root, file), "utf8"), dom.getInternalVMContext(), {filename: file});
    }
    for (let i = 0; i < 200 && !window.document.querySelector(".settings__section"); i++) {
        await new Promise(resolve => setTimeout(resolve, 2));
    }
    const element = id => window.document.getElementById(id);
    return {window, stored, createdTabs, calls, element};
}

test("renders the settings page with connection, template and other switches", async t => {
    const settings = await createSettings(t);
    assert.equal(settings.element("settingsTitle").textContent, "Extension settings");
    assert.equal(settings.element("settingsIp").value, "http://127.0.0.1:6806");
    assert.equal(settings.element("settingsToken").value, "test-token");
    assert.equal(settings.element("settingsTemplate").value, "CUSTOM ${content}");
    assert.equal(settings.element("settingsShowTip").checked, true);
    assert.equal(settings.element("settings-expSpan").checked, true);
    assert.equal(settings.element("settings-expBold").checked, false);
    assert.ok(settings.element("settingsLanguage").options.length > 0);
    assert.equal(settings.element("settingsOpenRecords").textContent, "Open clip records");
});

test("saves connection, template and switch changes", async t => {
    const settings = await createSettings(t);
    const ip = settings.element("settingsIp");
    ip.value = "127.0.0.1:6806/";
    ip.dispatchEvent(new settings.window.Event("change"));
    assert.equal(settings.stored.ip, "http://127.0.0.1:6806");

    const token = settings.element("settingsToken");
    token.value = "new-token";
    token.dispatchEvent(new settings.window.Event("change"));
    assert.equal(settings.stored.token, "new-token");

    const template = settings.element("settingsTemplate");
    template.value = "NEW ${content}";
    settings.element("settingsSaveTemplate").click();
    assert.equal(settings.stored.clipTemplate, "NEW ${content}");

    settings.element("settingsRestoreTemplate").click();
    assert.equal(settings.stored.clipTemplate.includes("${content}"), true);

    const expBold = settings.element("settings-expBold");
    expBold.checked = true;
    expBold.dispatchEvent(new settings.window.Event("change"));
    assert.equal(settings.stored.expBold, true);
});

test("tests the kernel connection", async t => {
    const settings = await createSettings(t);
    settings.element("settingsTest").click();
    await settle();
    const request = settings.calls.find(call => new URL(call.url).pathname === "/api/notebook/lsNotebooks");
    assert.ok(request);
    request.respond({code: 0, data: {notebooks: [{id: "a", name: "A"}, {id: "b", name: "B"}]}});
    await settle();
    assert.match(settings.element("settingsConnectionStatus").textContent, /Connected; 2 notebook/);
});

test("opens the records page from settings", async t => {
    const settings = await createSettings(t);
    settings.element("settingsOpenRecords").click();
    assert.equal(settings.createdTabs[0].url, "https://extension.example/records.html");
});
