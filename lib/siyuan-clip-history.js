// 剪藏记录：思源文档属性为准，chrome.storage.local 作为本地缓存。
// 页面来源 URL 归一化后写入 custom-clip-url，弹窗据此判断是否抓取过。

const SIYUAN_CLIP_HISTORY_KEY = "clipHistoryIndex";
const SIYUAN_CLIP_HISTORY_LIMIT = 5000;
const SIYUAN_CLIP_TRACKING_PARAMS = new Set([
    "gclid", "fbclid", "msclkid", "yclid", "mc_cid", "mc_eid", "_hsenc", "_hsmi", "igshid",
]);

function siyuanNormalizeClipUrl(raw) {
    const value = String(raw || "").trim();
    if (!value) return "";
    try {
        const url = new URL(value);
        if (!["http:", "https:", "file:"].includes(url.protocol)) return value;
        url.hash = "";
        if (url.protocol !== "file:") {
            url.hostname = url.hostname.toLowerCase();
        }
        for (const key of Array.from(url.searchParams.keys())) {
            const lower = key.toLowerCase();
            if (lower.startsWith("utm_") || SIYUAN_CLIP_TRACKING_PARAMS.has(lower)) {
                url.searchParams.delete(key);
            }
        }
        url.searchParams.sort();
        if (url.pathname.length > 1) {
            url.pathname = url.pathname.replace(/\/+$/, "");
        }
        if ((url.protocol === "http:" && url.port === "80") ||
            (url.protocol === "https:" && url.port === "443")) {
            url.port = "";
        }
        return url.toString();
    } catch (e) {
        return value;
    }
}

function siyuanExtractClipPageId({ pageId, url } = {}) {
    const explicit = String(pageId || "").trim();
    if (explicit) return explicit;
    try {
        const parsed = new URL(String(url || ""));
        return parsed.searchParams.get("pageId") || parsed.searchParams.get("contentId") || "";
    } catch (e) {
        return "";
    }
}

function siyuanBuildClipAliases({ url, canonicalUrl, ogUrl, pageId } = {}) {
    const canonical = siyuanNormalizeClipUrl(canonicalUrl);
    const og = siyuanNormalizeClipUrl(ogUrl);
    const primary = siyuanNormalizeClipUrl(url) || canonical || og;
    const aliases = [];
    [primary, canonical, og].forEach((value) => {
        if (value && !aliases.includes(value)) aliases.push(value);
    });
    return {
        primary,
        canonical: canonical && canonical !== primary ? canonical : "",
        ogUrl: og && og !== primary && og !== canonical ? og : "",
        aliases,
        pageId: siyuanExtractClipPageId({ pageId, url: url || canonical || og }),
    };
}

function siyuanClipHistoryEmpty() {
    return { version: 1, byUrl: {} };
}

function siyuanClipHistoryLookupIndex(index, aliases) {
    const byUrl = index?.byUrl;
    if (!byUrl || !Array.isArray(aliases)) return null;
    for (const alias of aliases) {
        if (alias && byUrl[alias]) return byUrl[alias];
    }
    const wanted = new Set(aliases.filter(Boolean));
    for (const record of Object.values(byUrl)) {
        if (Array.isArray(record?.aliases) && record.aliases.some((alias) => wanted.has(alias))) {
            return record;
        }
    }
    return null;
}

async function siyuanClipHistoryLoad() {
    try {
        const stored = await chrome.storage.local.get(SIYUAN_CLIP_HISTORY_KEY);
        const index = stored?.[SIYUAN_CLIP_HISTORY_KEY];
        if (!index || typeof index !== "object" || !index.byUrl || typeof index.byUrl !== "object") {
            return siyuanClipHistoryEmpty();
        }
        return { version: 1, byUrl: { ...index.byUrl } };
    } catch (e) {
        console.warn("Failed to load clip history:", e);
        return siyuanClipHistoryEmpty();
    }
}

async function siyuanClipHistoryLookup(aliases) {
    return siyuanClipHistoryLookupIndex(await siyuanClipHistoryLoad(), aliases);
}

async function siyuanClipHistorySave(record) {
    if (!record || typeof record !== "object" || !record.docId) return null;
    const aliases = Array.from(new Set((record.aliases || []).filter(Boolean)));
    const primary = String(record.primary || aliases[0] || "").trim();
    if (!primary && !aliases.length) return null;
    const index = await siyuanClipHistoryLoad();
    const entry = { ...record, primary: primary || aliases[0], aliases };
    index.byUrl[entry.primary] = entry;
    const entries = Object.entries(index.byUrl);
    if (entries.length > SIYUAN_CLIP_HISTORY_LIMIT) {
        entries.sort((a, b) => String(b[1]?.clippedAt || "").localeCompare(String(a[1]?.clippedAt || "")));
        index.byUrl = Object.fromEntries(entries.slice(0, SIYUAN_CLIP_HISTORY_LIMIT));
    }
    try {
        await chrome.storage.local.set({ [SIYUAN_CLIP_HISTORY_KEY]: index });
    } catch (e) {
        console.warn("Failed to save clip history:", e);
    }
    return entry;
}

function siyuanClipHistoryKeysFor(index, record) {
    const keys = new Set();
    if (!index?.byUrl) return keys;
    if (typeof record === "string") {
        if (index.byUrl[record]) keys.add(record);
        return keys;
    }
    if (!record || typeof record !== "object") return keys;
    if (record.primary && index.byUrl[record.primary]) keys.add(record.primary);
    for (const [key, value] of Object.entries(index.byUrl)) {
        if (record.docId && value?.docId === record.docId) {
            keys.add(key);
            continue;
        }
        if (Array.isArray(record.aliases) && Array.isArray(value?.aliases) &&
            value.aliases.some((alias) => record.aliases.includes(alias))) {
            keys.add(key);
        }
    }
    return keys;
}

async function siyuanClipHistoryRemove(records) {
    const list = Array.isArray(records) ? records : [records];
    const index = await siyuanClipHistoryLoad();
    let removed = 0;
    for (const record of list) {
        for (const key of siyuanClipHistoryKeysFor(index, record)) {
            delete index.byUrl[key];
            removed++;
        }
    }
    if (removed > 0) {
        try {
            await chrome.storage.local.set({ [SIYUAN_CLIP_HISTORY_KEY]: index });
        } catch (e) {
            console.warn("Failed to remove clip records:", e);
        }
    }
    return removed;
}

async function siyuanClipHistoryMarkKept(record, kept) {
    const index = await siyuanClipHistoryLoad();
    let updated = 0;
    for (const key of siyuanClipHistoryKeysFor(index, record)) {
        index.byUrl[key] = { ...index.byUrl[key], kept: !!kept, keptAt: kept ? new Date().toISOString() : "" };
        updated++;
    }
    if (updated > 0) {
        try {
            await chrome.storage.local.set({ [SIYUAN_CLIP_HISTORY_KEY]: index });
        } catch (e) {
            console.warn("Failed to update clip record:", e);
        }
    }
    return updated;
}

async function siyuanClipHistoryClear() {
    try {
        await chrome.storage.local.set({ [SIYUAN_CLIP_HISTORY_KEY]: siyuanClipHistoryEmpty() });
        return true;
    } catch (e) {
        console.warn("Failed to clear clip history:", e);
        return false;
    }
}

function siyuanClipDocUrl(ip, docId) {
    if (!docId) return "";
    const base = String(ip || "").trim();
    if (!base || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(base)) {
        return `siyuan://blocks/${docId}`;
    }
    const normalized = /^https?:\/\//i.test(base) ? base : "http://" + base;
    return normalized.replace(/\/+$/, "") + "?id=" + encodeURIComponent(docId);
}

function siyuanIsClipablePageUrl(url) {
    try {
        return ["http:", "https:", "file:"].includes(new URL(String(url || "")).protocol);
    } catch (e) {
        return false;
    }
}
