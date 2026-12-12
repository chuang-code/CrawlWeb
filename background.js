importScripts("lib/siyuan-storage-defaults.js", "lib/siyuan-api.js", "lib/siyuan-clip-history.js");

chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(function () {
        chrome.contextMenus.create({
            id: "copy-to-siyuan",
            title: chrome.i18n.getMessage("copy_to_siyuan"),
            contexts: ["selection", "image"],
        });

        chrome.contextMenus.create({
            id: "send",
            title: chrome.i18n.getMessage("send"),
            contexts: ["page"],
        });
    });
});

chrome.contextMenus.onClicked.addListener(function (info, tab) {
    if (info.menuItemId === "copy-to-siyuan") {
        safeTabsSendMessage(tab && tab.id, {
            func: "copy",
            tabId: tab && tab.id,
            srcUrl: info.srcUrl,
        });
    } else if (info.menuItemId === "send") {
        safeTabsSendMessage(tab && tab.id, {
            func: "siyuanGetReadability",
            tabId: tab && tab.id,
        });
    }
});

chrome.commands.onCommand.addListener(function (command) {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        const tab = tabs[0];
        if (!tab) return;

        if (command === "copy-to-siyuan") {
            safeTabsSendMessage(tab.id, {
                func: "copy",
                tabId: tab.id,
                srcUrl: undefined,
            });
        } else if (command === "send-to-siyuan") {
            safeTabsSendMessage(tab.id, {
                func: "siyuanGetReadability",
                tabId: tab.id,
            });
        }
    });
});

function safeTabsSendMessage(tabId, message) {
    if (!tabId) return;
    try {
        chrome.tabs.sendMessage(tabId, message, () => {
            void chrome.runtime.lastError;
        });
    } catch (e) {
        // ignore
    }
}

/** @param {string} excerpt */
function formatClipExcerpt(excerpt) {
    let text = (excerpt || "").trim();
    if (text === "") return "";
    // 将连续的三个换行符替换为两个换行符
    text = text.replace(/\n{3,}/g, "\n\n");
    // 从第二行开始，每行前面加两个空格 https://github.com/siyuan-note/siyuan/issues/11315
    text = text.replace(/\n/g, "\n  ");
    return text.trim();
}

/** @param {string} href */
function decodeClipUrl(href) {
    try {
        return decodeURIComponent(href);
    } catch (e) {
        console.warn(e);
        return href;
    }
}

// 获取当前日期时间格式化函数
function getClipDateTime() {
    const now = new Date();
    const year = now.getFullYear();
    let month = now.getMonth() + 1;
    let day = now.getDate();
    let hour = now.getHours();
    let minute = now.getMinutes();
    let second = now.getSeconds();
    if (month.toString().length === 1) {
        month = "0" + month;
    }
    if (day.toString().length === 1) {
        day = "0" + day;
    }
    if (hour.toString().length === 1) {
        hour = "0" + hour;
    }
    if (minute.toString().length === 1) {
        minute = "0" + minute;
    }
    if (second.toString().length === 1) {
        second = "0" + second;
    }
    return year + "-" + month + "-" + day + " " + hour + ":" + minute + ":" + second;
}

// 获取简单日期时间
function getClipSimpleDateTime() {
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const time = now.toTimeString().slice(0, 5);
    return { date, time };
}

// 添加模板渲染函数
function renderClipTemplate(template, data) {
    return template.replace(/\${([^}]+)}/g, function (match, key) {
        // 检查是否为条件表达式
        const conditionalMatch = key.match(/(.+?)\s*\?\s*(.*?)\s*:\s*(.*)/);
        if (conditionalMatch) {
            const conditionKey = conditionalMatch[1].trim();
            const trueValueString = conditionalMatch[2].trim();
            const falseValueString = conditionalMatch[3].trim();
            const condition = conditionKey.split(".").reduce((obj, prop) => obj && obj[prop], data);

            // 辅助函数，用于解析值中的变量或字符串
            const getValue = (valueStr) => {
                if (
                    (valueStr.startsWith("'") && valueStr.endsWith("'")) ||
                    (valueStr.startsWith('"') && valueStr.endsWith('"'))
                ) {
                    return valueStr.slice(1, -1); // 字符串字面量
                }
                // 尝试解析为变量
                const parts = valueStr.split("+").map((part) => part.trim());
                let result = "";
                for (const part of parts) {
                    if ((part.startsWith("'") && part.endsWith("'")) || (part.startsWith('"') && part.endsWith('"'))) {
                        result += part.slice(1, -1);
                    } else {
                        const variableValue = part.split(".").reduce((obj, prop) => obj && obj[prop], data);
                        result += variableValue !== undefined ? variableValue : "";
                    }
                }
                return result;
            };

            if (condition) {
                return getValue(trueValueString);
            } else {
                return getValue(falseValueString);
            }
        } else {
            // 普通变量替换
            const value = key.split(".").reduce((obj, prop) => obj && obj[prop], data);
            return value !== undefined ? value : "";
        }
    });
}

// 默认剪藏格式的处理函数（当模板渲染失败时使用）
function getDefaultClipMarkdown(requestData, contentMd) {
    let markdown = "---\n\n* " + (requestData.title || "Untitled");
    const siteName = requestData.siteName || "";
    if ("" !== siteName) {
        markdown += " - " + siteName;
    }
    markdown += "\n";
    const href = requestData.href;
    markdown += "* " + "[" + decodeClipUrl(href) + "](" + href + ")\n";
    const excerpt = formatClipExcerpt(requestData.excerpt);
    if ("" !== excerpt) {
        markdown += "* " + excerpt + "\n";
    } else {
        markdown += "\n";
    }
    markdown += "* " + getClipDateTime() + "\n\n---\n\n" + contentMd;
    return markdown;
}

function buildClipMarkdown(requestData, contentMd, clipTemplate) {
    const excerpt = formatClipExcerpt(requestData.excerpt);
    const { date, time } = getClipSimpleDateTime();
    const templateData = {
        title: requestData.title || "Untitled",
        siteName: requestData.siteName || "",
        excerpt: excerpt || "",
        url: requestData.href,
        urlDecoded: decodeClipUrl(requestData.href),
        date,
        time,
        lastModified: requestData.lastModified || "",
        lastModifiedDate: requestData.lastModifiedDate || "",
        lastModifiedTime: requestData.lastModifiedTime || "",
        lastModifiedBy: requestData.lastModifiedBy || "",
        lastModifiedRaw: requestData.lastModifiedRaw || "",
        created: requestData.created || "",
        createdDate: requestData.createdDate || "",
        createdTime: requestData.createdTime || "",
        createdBy: requestData.createdBy || "",
        createdRaw: requestData.createdRaw || "",
        tags: requestData.tags,
        content: contentMd,
    };

    // 渲染模板
    try {
        return renderClipTemplate(clipTemplate || SIYUAN_DEFAULT_CLIP_TEMPLATE, templateData);
    } catch (e) {
        console.error("Template rendering error:", e);
        // 如果模板渲染失败，使用默认格式
        return getDefaultClipMarkdown(requestData, contentMd);
    }
}

/** 在 background 中检测内核连通性，避免 content script 访问 localhost 触发 LNA 权限弹窗 */
async function siyuanCheckKernel({ ip, token, notebook, savePathTemplate, databaseID, databaseBlockID, databaseTemplateID }) {
    const prereq = siyuanValidateClipPrereqs({
        token,
        notebook,
        savePathTemplate,
        databaseID,
        databaseBlockID,
        databaseTemplateID,
    });
    if (!prereq.ok) {
        return prereq;
    }

    const result = await siyuanKernelFetch({
        ip,
        token,
        path: "/api/notebook/lsNotebooks",
        body: {},
    });
    if (!result.ok) {
        return result;
    }
    const notebooks = result.data?.data?.notebooks;
    if (!databaseTemplateID && (!Array.isArray(notebooks) || !notebooks.some((item) => item.id === notebook && !item.closed))) {
        return { ok: false, error: "tip_save_path_miss" };
    }
    return { ok: true };
}

function normalizeClipDocumentPath(parentPath, title) {
    let path = String(parentPath || "").trim().replaceAll("\\", "/");
    path = path.replace(/\/{2,}/g, "/");
    if (!path.startsWith("/")) path = "/" + path;
    if (path.length > 1) path = path.replace(/\/+$/, "");
    return (path === "/" ? "" : path) + "/" + title;
}

async function renderClipDocumentPath(requestData, title) {
    const result = await siyuanKernelFetch({
        ip: requestData.api,
        token: requestData.token,
        path: "/api/template/renderSprig",
        body: { template: requestData.savePathTemplate || SIYUAN_DEFAULT_SAVE_PATH_TEMPLATE },
    });
    if (!result.ok) return result;
    if (!result.data || result.data.code !== 0) {
        if (result.data?.msg) return { ok: false, message: result.data.msg };
        return { ok: false, error: "tip_siyuan_kernel_unavailable" };
    }
    return { ok: true, path: normalizeClipDocumentPath(result.data.data, title) };
}

async function resolveClipDocumentPath(requestData, title) {
    if (requestData.savePathMode !== "template") {
        return { ok: true, path: normalizeClipDocumentPath(requestData.savePathTemplate, title) };
    }
    return renderClipDocumentPath(requestData, title);
}

function newClipDocumentID() {
    const now = new Date();
    const timestamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(),
        now.getHours(), now.getMinutes(), now.getSeconds()]
        .map((value, index) => String(value).padStart(index === 0 ? 4 : 2, "0")).join("");
    const suffix = Array.from(crypto.getRandomValues(new Uint8Array(7)), value =>
        "0123456789abcdefghijklmnopqrstuvwxyz"[value % 36]).join("");
    return timestamp + "-" + suffix;
}

function normalizeClipDocumentTitle(title) {
    // Match the kernel's plain-title cleanup, retaining ZWJ for joined emoji.
    return title.replaceAll("\u00a0", " ")
        .replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S} \u3000\u200d]/gu, "").trim();
}

async function createClippedDocument(requestData, title, markdown, withMath) {
    const options = { ip: requestData.api, token: requestData.token };
    const content = { tags: requestData.tags, markdown, withMath,
        clippingHref: requestData.href, listDocTree: requestData.listDocTree };
    if (requestData.savePathMode !== "template") {
        // Probe before writing: a failed query or creation must never trigger a legacy retry.
        const result = await siyuanKernelFetch({ ...options,
            path: "/api/notebook/getNotebookConf", body: { notebook: requestData.notebook } });
        if (!result.ok || result.data?.code !== 0) return result;
        const data = result.data.data;
        if (data?.box !== requestData.notebook || !data.conf || typeof data.conf !== "object" || Array.isArray(data.conf)) {
            return { ok: false, error: "tip_siyuan_kernel_unavailable" };
        }
        if (Object.prototype.hasOwnProperty.call(data, "documentCapabilities")) {
            if (data.documentCapabilities?.structuredPaths !== true ||
                !Array.isArray(data.documentCapabilities.titleFormats) ||
                !data.documentCapabilities.titleFormats.includes("plain")) {
                return { ok: false, error: "tip_siyuan_kernel_unavailable" };
            }
            // Only an explicitly selected notebook root can be represented by null.
            if (!requestData.parentDoc && requestData.savePathTemplate !== "/") {
                return { ok: false, error: "tip_save_path_miss" };
            }
            const id = newClipDocumentID();
            const created = await siyuanKernelFetch({ ...options,
                path: "/api/filetree/createDocByParent",
                body: { ...content, notebook: requestData.notebook, parentID: requestData.parentDoc || null,
                    id, title: { format: "plain", text: normalizeClipDocumentTitle(title) } } });
            // Normalize only successful results; retain structured failure details unchanged.
            if (created.ok && created.data?.code === 0) {
                if (created.data.data?.id !== id) return { ok: false, error: "tip_siyuan_kernel_unavailable" };
                return { ...created, data: { ...created.data, data: id } };
            }
            return created;
        }
    }
    const renderedPath = await resolveClipDocumentPath(requestData, title);
    if (!renderedPath.ok) return renderedPath;
    return siyuanKernelFetch({ ...options, path: "/api/filetree/createDocWithMd",
        body: { ...content, notebook: requestData.notebook, parentID: requestData.parentDoc, path: renderedPath.path } });
}

function storageSyncGet(defaults) {
    return new Promise((resolve) => {
        chrome.storage.sync.get(defaults, resolve);
    });
}

async function addClippedDocToDatabase(apiBase, token, docId, databaseID) {
    // 先刷新 SQL 数据库
    const flushResult = await siyuanKernelFetch({
        ip: apiBase,
        token,
        path: "/api/sqlite/flushTransaction",
        body: {},
    });
    if (!flushResult.ok || flushResult.data?.code !== 0) {
        console.warn("flushTransaction failed:", flushResult);
        return false;
    }

    // 刷新完成后再添加到数据库
    const addResult = await siyuanKernelFetch({
        ip: apiBase,
        token,
        path: "/api/av/addAttributeViewBlocks",
        body: {
            avID: databaseID,
            srcs: [{ id: docId, isDetached: false }],
        },
    });
    if (!addResult.ok || addResult.data?.code !== 0) {
        console.warn("addAttributeViewBlocks failed:", addResult);
        return false;
    }
    return true;
}

async function createClippedDocWithDatabaseTemplate(requestData, title, markdown, withMath) {
    return siyuanKernelFetch({
        ip: requestData.api,
        token: requestData.token,
        path: "/api/av/createAttributeViewItemWithMarkdown",
        body: {
            avID: requestData.selectedDatabaseID,
            blockID: requestData.selectedDatabaseBlockID,
            viewID: requestData.selectedDatabaseViewID,
            templateID: requestData.selectedDatabaseTemplateID,
            title,
            markdown,
            tags: requestData.tags,
            withMath,
            clippingHref: requestData.href,
            listDocTree: requestData.listDocTree,
        },
    });
}

function siyuanSqlQuote(value) {
    return "'" + String(value || "").replace(/'/g, "''") + "'";
}

async function siyuanQueryClipDoc({ ip, token, aliases, pageId }) {
    const urlValues = Array.from(new Set((aliases || []).filter(Boolean))).map(siyuanSqlQuote);
    const clauses = [];
    if (urlValues.length) {
        clauses.push(`(a.name IN ('custom-clip-url', 'custom-clip-canonical') AND a.value IN (${urlValues.join(", ")}))`);
    }
    if (pageId) {
        clauses.push(`(a.name = 'custom-clip-page-id' AND a.value = ${siyuanSqlQuote(pageId)})`);
    }
    if (!clauses.length) {
        return { ok: true, doc: null };
    }
    // 不限制 b.type：数据库条目模板创建的对象不一定是普通文档块。
    const stmt = "SELECT b.id, b.content, b.box, b.updated, a.name, a.value FROM attributes a " +
        "JOIN blocks b ON b.id = a.block_id WHERE (" + clauses.join(" OR ") + ") " +
        "ORDER BY b.updated DESC LIMIT 50";
    const result = await siyuanKernelFetch({ ip, token, path: "/api/query/sql", body: { stmt } });
    if (!result.ok) {
        return result;
    }
    if (result.data?.code !== 0 || !Array.isArray(result.data.data)) {
        return { ok: false, error: "tip_siyuan_kernel_unavailable" };
    }
    const docs = new Map();
    for (const row of result.data.data) {
        if (!row?.id) continue;
        let doc = docs.get(row.id);
        if (!doc) {
            doc = {
                id: row.id,
                title: row.content || "",
                notebook: row.box || "",
                updated: row.updated || "",
                clippedAt: "",
            };
            docs.set(row.id, doc);
        }
        if (row.name === "custom-clip-at" && row.value) doc.clippedAt = row.value;
        if (row.name === "custom-clip-title" && row.value) doc.title = row.value;
    }
    return { ok: true, doc: docs.values().next().value || null };
}

async function siyuanRecordArticleClip(requestData, docId, title) {
    if (requestData.skipClipRecord) {
        return null;
    }
    const saveLocal = requestData.recordClipHistory !== false;
    const saveAttrs = requestData.writeClipAttributes !== false;
    if (!saveLocal && !saveAttrs) {
        return null;
    }
    const aliases = Array.from(new Set((requestData.clipAliases || []).filter(Boolean)));
    const primary = requestData.clipUrl || aliases[0] || "";
    const pageId = String(requestData.clipPageId || "").trim();
    const record = {
        docId,
        title: title || "",
        clippedAt: getClipDateTime(),
        aliases,
        primary,
        pageId,
        notebook: requestData.notebook || "",
        attrsSaved: false,
    };
    if (!primary && !aliases.length) {
        return record;
    }
    if (saveLocal) {
        try {
            await siyuanClipHistorySave(record);
        } catch (e) {
            console.warn("Failed to cache clip record:", e);
        }
    }

    if (!saveAttrs || !requestData.token || !primary) {
        return record;
    }
    const attrs = {
        "custom-clip-url": primary,
        "custom-clip-at": record.clippedAt,
        "custom-clip-title": record.title,
    };
    if (requestData.clipCanonical && requestData.clipCanonical !== primary) {
        attrs["custom-clip-canonical"] = requestData.clipCanonical;
    }
    if (pageId) {
        attrs["custom-clip-page-id"] = pageId;
    }
    const result = await siyuanKernelFetch({
        ip: requestData.api,
        token: requestData.token,
        path: "/api/attr/setBlockAttrs",
        body: { id: docId, attrs },
    });
    if (!result.ok || result.data?.code !== 0) {
        console.warn("Failed to save clip attributes:", result);
        return record;
    }
    record.attrsSaved = true;
    if (saveLocal) {
        try {
            await siyuanClipHistorySave(record);
        } catch (e) {
            console.warn("Failed to update clip record:", e);
        }
    }
    void siyuanKernelFetch({
        ip: requestData.api,
        token: requestData.token,
        path: "/api/sqlite/flushTransaction",
        body: {},
    });
    return record;
}

async function siyuanGetClipStatus(data = {}) {
    const aliases = Array.from(new Set((data.aliases || []).filter(Boolean)));
    const pageId = String(data.pageId || "").trim();
    let cached = null;
    try {
        cached = await siyuanClipHistoryLookup(aliases);
    } catch (e) {
        console.warn("Failed to read clip record:", e);
    }
    if (!data.token || (!aliases.length && !pageId)) {
        return { status: cached ? "cached" : "unknown", kernelOk: false, record: cached };
    }
    if (cached) {
        // 刚写入的属性可能还没进入 SQL 索引，先刷新再查。
        await siyuanKernelFetch({
            ip: data.ip,
            token: data.token,
            path: "/api/sqlite/flushTransaction",
            body: {},
        });
    }
    const found = await siyuanQueryClipDoc({ ip: data.ip, token: data.token, aliases, pageId });
    if (!found.ok) {
        return { status: cached ? "cached" : "unknown", kernelOk: false, record: cached };
    }
    if (!found.doc) {
        if (cached && !cached.attrsSaved) {
            return { status: "cached", kernelOk: true, record: cached };
        }
        return { status: cached ? "maybe-deleted" : "not-clipped", kernelOk: true, record: cached };
    }
    const record = {
        docId: found.doc.id,
        title: found.doc.title || cached?.title || "",
        clippedAt: found.doc.clippedAt || cached?.clippedAt || "",
        aliases: aliases.length ? aliases : cached?.aliases || [],
        primary: aliases[0] || cached?.primary || "",
        pageId: pageId || cached?.pageId || "",
        notebook: found.doc.notebook || cached?.notebook || "",
        attrsSaved: true,
    };
    try {
        await siyuanClipHistorySave(record);
    } catch (e) {
        console.warn("Failed to update clip record:", e);
    }
    return { status: "clipped", kernelOk: true, record };
}

async function siyuanLoadAllClipAttributeDocs({ ip, token }) {
    const stmt = "SELECT b.id, b.content, b.box, b.path, a.name, a.value FROM attributes a " +
        "JOIN blocks b ON b.id = a.block_id WHERE a.name IN " +
        "('custom-clip-url', 'custom-clip-canonical', 'custom-clip-at', 'custom-clip-title', 'custom-clip-page-id')";
    const result = await siyuanKernelFetch({ ip, token, path: "/api/query/sql", body: { stmt } });
    if (!result.ok) {
        return result;
    }
    if (result.data?.code !== 0 || !Array.isArray(result.data.data)) {
        return { ok: false, error: "tip_siyuan_kernel_unavailable" };
    }
    const docs = new Map();
    for (const row of result.data.data) {
        if (!row?.id) continue;
        let doc = docs.get(row.id);
        if (!doc) {
            doc = {
                id: row.id,
                title: row.content || "",
                notebook: row.box || "",
                path: row.path || "",
                attrs: {},
            };
            docs.set(row.id, doc);
        }
        doc.attrs[row.name] = row.value;
        if (row.name === "custom-clip-title" && row.value) {
            doc.title = row.value;
        }
    }
    return { ok: true, docs };
}

async function siyuanFindDocsByIds({ ip, token, ids }) {
    const docs = new Map();
    const unique = Array.from(new Set((ids || []).filter(Boolean)));
    for (let index = 0; index < unique.length; index += 200) {
        const chunk = unique.slice(index, index + 200).map(siyuanSqlQuote).join(", ");
        const stmt = `SELECT id, content, box, path FROM blocks WHERE id IN (${chunk})`;
        const result = await siyuanKernelFetch({ ip, token, path: "/api/query/sql", body: { stmt } });
        if (!result.ok) {
            return result;
        }
        if (result.data?.code !== 0 || !Array.isArray(result.data.data)) {
            return { ok: false, error: "tip_siyuan_kernel_unavailable" };
        }
        for (const row of result.data.data) {
            if (row?.id) {
                docs.set(row.id, {
                    id: row.id,
                    title: row.content || "",
                    notebook: row.box || "",
                    path: row.path || "",
                });
            }
        }
    }
    return { ok: true, docs };
}

async function siyuanLoadNotebookStates({ ip, token }) {
    const result = await siyuanKernelFetch({ ip, token, path: "/api/notebook/lsNotebooks", body: {} });
    if (!result.ok) {
        return result;
    }
    const notebooks = result.data?.data?.notebooks;
    if (result.data?.code !== 0 || !Array.isArray(notebooks)) {
        return { ok: false, error: "tip_siyuan_kernel_unavailable" };
    }
    return {
        ok: true,
        notebooks: new Map(notebooks.map((item) => [item.id, { name: item.name || "", closed: !!item.closed }])),
    };
}

async function siyuanSyncClipRecords(data = {}) {
    const index = await siyuanClipHistoryLoad();
    const records = Object.values(index.byUrl || {});
    const counts = { total: records.length, ok: 0, missing: 0, unknown: 0, kept: 0 };
    if (!records.length) {
        return { ok: true, entries: [], counts, closedNotebooks: 0 };
    }
    if (!data.token) {
        counts.unknown = records.length;
        return {
            ok: false,
            error: "tip_token_miss",
            entries: records.map((record) => ({ record, status: "unknown" })),
            counts,
        };
    }
    const [attrResult, notebookResult] = await Promise.all([
        siyuanLoadAllClipAttributeDocs(data),
        siyuanLoadNotebookStates(data),
    ]);
    if (!attrResult.ok || !notebookResult.ok) {
        counts.unknown = records.length;
        return {
            ok: false,
            error: attrResult.error || notebookResult.error || "tip_siyuan_kernel_unavailable",
            entries: records.map((record) => ({ record, status: "unknown" })),
            counts,
        };
    }
    const missingIds = records.filter((record) => !attrResult.docs.has(record.docId)).map((record) => record.docId);
    const idResult = missingIds.length
        ? await siyuanFindDocsByIds({ ip: data.ip, token: data.token, ids: missingIds })
        : { ok: true, docs: new Map() };
    if (!idResult.ok) {
        counts.unknown = records.length;
        return {
            ok: false,
            error: idResult.error || "tip_siyuan_kernel_unavailable",
            entries: records.map((record) => ({ record, status: "unknown" })),
            counts,
        };
    }
    const closedNotebooks = Array.from(notebookResult.notebooks.values()).filter((item) => item.closed).length;
    const entries = records.map((record) => {
        const attrDoc = attrResult.docs.get(record.docId);
        const idDoc = idResult.docs.get(record.docId);
        const currentNotebookId = attrDoc?.notebook || idDoc?.notebook || record.notebook;
        const notebook = notebookResult.notebooks.get(currentNotebookId);
        let status;
        if (attrDoc) {
            status = "ok";
        } else if (idDoc) {
            status = "ok-no-attributes";
        } else if (record.kept) {
            status = "kept";
        } else if (notebook?.closed) {
            status = "unknown-closed";
        } else {
            status = "missing";
        }
        return {
            record,
            status,
            doc: attrDoc || idDoc || null,
            notebookName: notebook?.name || "",
            notebookClosed: !!notebook?.closed,
        };
    }).sort((a, b) => String(b.record.clippedAt || "").localeCompare(String(a.record.clippedAt || "")));
    for (const entry of entries) {
        if (entry.status === "ok" || entry.status === "ok-no-attributes") {
            counts.ok++;
        } else if (entry.status === "missing") {
            counts.missing++;
        } else if (entry.status === "kept") {
            counts.kept++;
        } else {
            counts.unknown++;
        }
    }
    return { ok: true, entries, counts, closedNotebooks };
}

async function handleArticleClip(requestData, apiBase, copyData, fetchFileErr) {
    let title = requestData.title ? requestData.title : "Untitled";
    title = title.replace(/[\\/]/g, "／");

    const { clipTemplate } = await storageSyncGet({ clipTemplate: SIYUAN_DEFAULT_CLIP_TEMPLATE });
    const markdown = buildClipMarkdown(requestData, copyData.md, clipTemplate);

    let createResult;
    let templateCreated = false;
    if (requestData.selectedDatabaseTemplateID) {
        createResult = await createClippedDocWithDatabaseTemplate(requestData, title, markdown, copyData.withMath);
        templateCreated = true;
    } else {
        createResult = await createClippedDocument(requestData, title, markdown, copyData.withMath);
    }
    if (!createResult.ok) {
        safeTabsSendMessage(requestData.tabId, {
            func: createResult.error ? "tipKey" : "tip",
            msg: createResult.error || createResult.message,
            tip: requestData.tip,
        });
        return;
    }

    const createResponse = createResult.data;
    if (createResponse?.code !== 0) {
        safeTabsSendMessage(requestData.tabId, createResponse?.msg ? {
            func: "tip",
            msg: createResponse.msg,
            tip: requestData.tip,
        } : {
            func: "tipKey",
            msg: createResponse?.code === 1 ? "tip_save_path_miss" : "tip_siyuan_kernel_unavailable",
            tip: requestData.tip,
        });
        return;
    }

    const docId = templateCreated ? createResponse.data?.blockID : createResponse.data;
    if (typeof docId !== "string" || !docId) {
        safeTabsSendMessage(requestData.tabId, {
            func: "tipKey",
            msg: "tip_siyuan_kernel_unavailable",
            tip: requestData.tip,
        });
        return;
    }

    await siyuanRecordArticleClip(requestData, docId, title);

    let databaseAdded = true;
    if (!templateCreated && requestData.selectedDatabaseID) {
        const dbOk = await addClippedDocToDatabase(apiBase, requestData.token, docId, requestData.selectedDatabaseID);
        databaseAdded = dbOk;
        if (!dbOk) {
            console.warn("Failed to add clipped doc to database:", docId, requestData.selectedDatabaseID);
        }
    }

    safeTabsSendMessage(requestData.tabId, {
        func: "tipKey",
        msg: databaseAdded ? "tip_clip_ok" : "tip_clip_database_incomplete",
        documentID: databaseAdded ? undefined : docId,
        timeout: databaseAdded ? undefined : 15000,
        tip: requestData.tip,
    });

    // 检查是否需要打开文档
    const { expOpenAfterClip } = await storageSyncGet({ expOpenAfterClip: false });
    if (expOpenAfterClip && docId) {
        let documentUrl = apiBase + "?id=" + docId;
        if (apiBase.startsWith("http://localhost:") || apiBase.startsWith("http://127.0.0.1:")) {
            documentUrl = `siyuan://blocks/${docId}`;
        }
        chrome.tabs.create({ url: documentUrl });
    }

    if (fetchFileErr) {
        // 可能因为跨域问题导致下载图片失败，这里调用内核接口 `网络图片转换为本地图片` https://github.com/siyuan-note/siyuan/issues/7224
        void fetch(apiBase + "/api/format/netImg2LocalAssets", {
            method: "POST",
            headers: { Authorization: "Token " + requestData.token },
            body: JSON.stringify({
                id: docId,
                url: requestData.href, // 改进浏览器剪藏扩展转换本地图片成功率 https://github.com/siyuan-note/siyuan/issues/7464
            }),
        });
    }

    // Keep partial-completion feedback visible instead of immediately reloading the page.
    if (databaseAdded) {
        safeTabsSendMessage(requestData.tabId, { func: "reload" });
    }
}

async function handleUploadCopy(requestData) {
    const apiBase = siyuanNormalizeBase(requestData.api);
    const fetchFileErr = requestData.fetchFileErr;

    const formData = new FormData();
    formData.append("dom", requestData.dom);
    for (const key of Object.keys(requestData.files)) {
        const base64Response = await fetch(requestData.files[key].data);
        formData.append(key, await base64Response.blob());
    }
    formData.append("notebook", requestData.notebook);
    formData.append("href", requestData.href);
    formData.append("tags", requestData.tags);
    formData.append("clipType", requestData.type);
    // 透传“下载资源”开关，链滴/流云整页剪藏时由内核按此开关决定是否下载网络资源到本地
    formData.append("assets", requestData.assets);

    try {
        const copyHttpResponse = await fetch(apiBase + "/api/extension/copy", {
            method: "POST",
            headers: { Authorization: "Token " + requestData.token },
            body: formData,
        });

        if (copyHttpResponse.redirected) {
            safeTabsSendMessage(requestData.tabId, {
                func: "tipKey",
                msg: "tip_token_invalid",
                tip: "tip",
            });
            return;
        }

        const copyResult = await copyHttpResponse.json();
        if (copyResult.code < 0) {
            safeTabsSendMessage(requestData.tabId, {
                func: "tip",
                msg: copyResult.msg,
                tip: requestData.tip,
            });
            return;
        }

        safeTabsSendMessage(requestData.tabId, {
            func: "copy2Clipboard",
            data: copyResult.data.md,
        });

        if ("" !== copyResult.msg && requestData.type !== "article") {
            safeTabsSendMessage(requestData.tabId, {
                func: "tip",
                msg: copyResult.msg,
                tip: requestData.tip,
            });
        }

        if (requestData.type === "article") {
            await handleArticleClip(requestData, apiBase, copyResult.data, fetchFileErr);
        }
    } catch (e) {
        console.error(e);
        safeTabsSendMessage(requestData.tabId, {
            func: "tipKey",
            msg: "tip_siyuan_kernel_unavailable",
            tip: "tip",
        });
    }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.func === "check-kernel") {
        siyuanCheckKernel(request.data).then(sendResponse);
        return true;
    }
    if (request.func === "upload-copy") {
        void handleUploadCopy(request.data);
    }
    if (request.func === "clip-status") {
        siyuanGetClipStatus(request.data)
            .then(sendResponse)
            .catch(() => sendResponse({ status: "unknown", kernelOk: false, record: null }));
        return true;
    }
    if (request.func === "clip-records-sync") {
        siyuanSyncClipRecords(request.data)
            .then(sendResponse)
            .catch(() => sendResponse({ ok: false, error: "tip_siyuan_kernel_unavailable", entries: [] }));
        return true;
    }
});
