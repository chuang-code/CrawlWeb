const RECORDS_PAGE_SIZE = 50;

const recordsState = {
    entries: [],
    counts: { total: 0, ok: 0, missing: 0, unknown: 0, kept: 0 },
    settings: {},
    filter: "all",
    query: "",
    page: 1,
    visible: [],
    notice: "",
    noticeError: false,
};

function recordsMessage(key) {
    return siyuanGetMessage(key) || key;
}

function recordsFormat(key, values) {
    let message = recordsMessage(key);
    for (const [name, value] of Object.entries(values || {})) {
        message = message.replaceAll(`{${name}}`, value == null ? "" : String(value));
    }
    return message;
}

function recordsEscape(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function recordsFormatTime(value) {
    const text = String(value || "").trim();
    return text ? text.replace("T", " ").slice(0, 16) : "";
}

function recordsCategory(status) {
    if (status === "ok" || status === "ok-no-attributes") return "ok";
    if (status === "missing" || status === "kept") return "missing";
    return "unknown";
}

function recordsStatusLabel(entry) {
    switch (entry.status) {
        case "ok":
            return recordsMessage("clip_records_status_ok");
        case "ok-no-attributes":
            return recordsMessage("clip_records_status_ok_no_attributes");
        case "missing":
            return recordsMessage("clip_records_status_missing");
        case "kept":
            return recordsMessage("clip_records_status_kept");
        case "unknown-closed":
            return recordsMessage("clip_records_status_closed");
        default:
            return recordsMessage("clip_records_status_unknown");
    }
}

function recordsStatusClass(entry) {
    if (entry.status === "ok" || entry.status === "ok-no-attributes") return "ok";
    if (entry.status === "missing") return "missing";
    if (entry.status === "kept") return "kept";
    return "unknown";
}

function recordsDocId(entry) {
    return entry?.doc?.id || entry?.record?.docId || "";
}

function recordsComputeCounts(entries) {
    const counts = { total: entries.length, ok: 0, missing: 0, unknown: 0, kept: 0 };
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
    return counts;
}

function recordsSend(message, timeoutMs = 30000) {
    return new Promise((resolve) => {
        if (!chrome.runtime?.sendMessage) return resolve(null);
        let settled = false;
        const finish = (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };
        const timer = setTimeout(() => finish(null), timeoutMs);
        try {
            chrome.runtime.sendMessage(message, (response) => {
                if (chrome.runtime.lastError) return finish(null);
                finish(response || null);
            });
        } catch (e) {
            finish(null);
        }
    });
}

function recordsOpenDoc(docId) {
    if (!docId) return;
    const url = siyuanClipDocUrl(recordsState.settings.ip, docId);
    if (!url) return;
    if (chrome.tabs?.create) chrome.tabs.create({ url });
    else window.open(url, "_blank");
}

function recordsSetNotice(message, isError = false) {
    recordsState.notice = message || "";
    recordsState.noticeError = !!isError;
}

function recordsRenderHeader() {
    document.title = recordsMessage("clip_records_title");
    document.getElementById("recordsTitle").textContent = recordsMessage("clip_records_title");
    document.getElementById("recordsSubtitle").textContent = recordsMessage("clip_records_subtitle");
    document.getElementById("settingsOpen").textContent = recordsMessage("settings_open");
    document.getElementById("syncRecords").textContent = recordsMessage("clip_records_sync");
    document.getElementById("clearAllRecords").textContent = recordsMessage("clip_records_clear_all");
    document.getElementById("clearMissingRecords").textContent = recordsMessage("clip_records_clear_missing");
    document.getElementById("recordsSearch").placeholder = recordsMessage("clip_records_search_placeholder");
    const filters = {
        all: "clip_records_filter_all",
        ok: "clip_records_filter_ok",
        missing: "clip_records_filter_missing",
        unknown: "clip_records_filter_unknown",
    };
    document.querySelectorAll(".records__filter").forEach((button) => {
        button.textContent = recordsMessage(filters[button.dataset.filter]);
        button.classList.toggle("records__filter--active", button.dataset.filter === recordsState.filter);
    });
    document.getElementById("recordsPrev").textContent = recordsMessage("clip_records_prev");
    document.getElementById("recordsNext").textContent = recordsMessage("clip_records_next");
}

function recordsRenderNotice() {
    const notice = document.getElementById("recordsNotice");
    notice.hidden = !recordsState.notice;
    notice.classList.toggle("records__notice--error", recordsState.noticeError);
    notice.textContent = recordsState.notice;
}

function recordsRenderCounts() {
    document.getElementById("recordsCounts").textContent =
        recordsFormat("clip_records_counts", recordsState.counts);
}

function recordsRenderList() {
    const list = document.getElementById("recordsList");
    const query = recordsState.query.trim().toLowerCase();
    const filtered = recordsState.entries.filter((entry) => {
        if (recordsState.filter !== "all" && recordsCategory(entry.status) !== recordsState.filter) {
            return false;
        }
        if (!query) return true;
        const record = entry.record || {};
        return [record.title, record.primary, record.docId, entry.doc?.title,
            ...(record.aliases || [])]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(query));
    });

    const pages = Math.max(1, Math.ceil(filtered.length / RECORDS_PAGE_SIZE));
    recordsState.page = Math.min(Math.max(1, recordsState.page), pages);
    const start = (recordsState.page - 1) * RECORDS_PAGE_SIZE;
    recordsState.visible = filtered.slice(start, start + RECORDS_PAGE_SIZE);

    if (!recordsState.visible.length) {
        const emptyKey = recordsState.entries.length ? "clip_records_no_match" : "clip_records_empty";
        list.innerHTML = `<div class="records__empty">${recordsEscape(recordsMessage(emptyKey))}</div>`;
    } else {
        list.innerHTML = recordsState.visible.map((entry, index) => {
            const record = entry.record || {};
            const title = record.title || entry.doc?.title || record.primary || record.docId || "";
            const url = record.primary || (record.aliases || [])[0] || "";
            const docId = recordsDocId(entry);
            const meta = [recordsFormatTime(record.clippedAt), entry.notebookName || record.notebook, docId]
                .filter(Boolean).join(" · ");
            const canOpen = !!docId && (entry.status === "ok" || entry.status === "ok-no-attributes");
            const canKeep = entry.status === "missing";
            const actions = [
                canOpen ? `<button type="button" class="record__action u-focus-ring" data-action="open" data-index="${index}">${recordsEscape(recordsMessage("clip_records_action_open"))}</button>` : "",
                canKeep ? `<button type="button" class="record__action u-focus-ring" data-action="keep" data-index="${index}">${recordsEscape(recordsMessage("clip_records_action_keep"))}</button>` : "",
                `<button type="button" class="record__action record__action--danger u-focus-ring" data-action="clear" data-index="${index}">${recordsEscape(recordsMessage("clip_records_action_clear"))}</button>`,
            ].join("");
            return `<article class="record">
                <div class="record__main">
                    <div class="record__title">${recordsEscape(title)}</div>
                    <div class="record__url">${recordsEscape(url)}</div>
                    <div class="record__meta">${recordsEscape(meta)}</div>
                </div>
                <div class="record__side">
                    <span class="record__badge record__badge--${recordsStatusClass(entry)}">${recordsEscape(recordsStatusLabel(entry))}</span>
                    <div class="record__actions">${actions}</div>
                </div>
            </article>`;
        }).join("");
    }

    const pager = document.getElementById("recordsPager");
    pager.hidden = pages <= 1;
    document.getElementById("recordsPage").textContent =
        recordsFormat("clip_records_page", { page: recordsState.page, pages });
    document.getElementById("recordsPrev").disabled = recordsState.page <= 1;
    document.getElementById("recordsNext").disabled = recordsState.page >= pages;
}

function recordsRender() {
    recordsRenderHeader();
    recordsRenderNotice();
    recordsRenderCounts();
    recordsRenderList();
}

async function recordsLoad() {
    const syncButton = document.getElementById("syncRecords");
    syncButton.disabled = true;
    try {
        const settings = await siyuanLoadStorageSettings();
        const langCode = settings.langCode || siyuanGetDefaultLangCode();
        await siyuanLoadLanguageFile(langCode);
        recordsState.settings = settings;

        const index = await siyuanClipHistoryLoad();
        const localEntries = Object.values(index.byUrl || {})
            .sort((a, b) => String(b.clippedAt || "").localeCompare(String(a.clippedAt || "")));

        if (!localEntries.length) {
            recordsState.entries = [];
            recordsState.counts = recordsComputeCounts([]);
            recordsSetNotice("");
        } else if (!settings.token?.trim()) {
            recordsState.entries = localEntries.map((record) => ({ record, status: "unknown" }));
            recordsState.counts = recordsComputeCounts(recordsState.entries);
            recordsSetNotice(recordsMessage("clip_records_no_token"), true);
        } else {
            const response = await recordsSend({
                func: "clip-records-sync",
                data: { ip: settings.ip, token: settings.token },
            });
            if (response?.ok) {
                recordsState.entries = response.entries || [];
                recordsState.counts = response.counts || recordsComputeCounts(recordsState.entries);
                const closed = Number(response.closedNotebooks || 0);
                recordsSetNotice(closed > 0
                    ? recordsFormat("clip_records_closed_notice", { count: closed })
                    : "");
            } else {
                recordsState.entries = localEntries.map((record) => ({ record, status: "unknown" }));
                recordsState.counts = recordsComputeCounts(recordsState.entries);
                recordsSetNotice(
                    response?.error === "tip_token_miss"
                        ? recordsMessage("clip_records_no_token")
                        : recordsMessage("clip_records_offline"),
                    true,
                );
            }
        }
        recordsState.page = 1;
        recordsRender();
    } catch (e) {
        console.error(e);
        recordsSetNotice(recordsMessage("clip_records_offline"), true);
        recordsRender();
    } finally {
        syncButton.disabled = false;
    }
}

function recordsBindEvents() {
    document.getElementById("settingsOpen").addEventListener("click", () => {
        if (chrome.runtime?.openOptionsPage) chrome.runtime.openOptionsPage();
    });
    document.getElementById("syncRecords").addEventListener("click", () => void recordsLoad());

    document.getElementById("recordsSearch").addEventListener("input", (event) => {
        recordsState.query = event.target.value;
        recordsState.page = 1;
        recordsRenderList();
    });

    document.getElementById("recordsFilters").addEventListener("click", (event) => {
        const button = event.target.closest(".records__filter[data-filter]");
        if (!button) return;
        recordsState.filter = button.dataset.filter;
        recordsState.page = 1;
        recordsRender();
    });

    document.getElementById("recordsPrev").addEventListener("click", () => {
        recordsState.page = Math.max(1, recordsState.page - 1);
        recordsRenderList();
    });

    document.getElementById("recordsNext").addEventListener("click", () => {
        recordsState.page += 1;
        recordsRenderList();
    });

    document.getElementById("clearMissingRecords").addEventListener("click", async () => {
        const targets = recordsState.entries.filter((entry) => entry.status === "missing");
        if (!targets.length || !confirm(recordsMessage("clip_records_confirm_clear_missing"))) return;
        const removed = await siyuanClipHistoryRemove(targets.map((entry) => entry.record));
        recordsState.entries = recordsState.entries.filter((entry) => entry.status !== "missing");
        recordsState.counts = recordsComputeCounts(recordsState.entries);
        recordsSetNotice(recordsFormat("clip_records_cleared", { count: removed }));
        recordsRender();
    });

    document.getElementById("clearAllRecords").addEventListener("click", async () => {
        if (!recordsState.entries.length || !confirm(recordsMessage("clip_records_confirm_clear_all"))) return;
        const removed = recordsState.entries.length;
        await siyuanClipHistoryClear();
        recordsState.entries = [];
        recordsState.counts = recordsComputeCounts([]);
        recordsSetNotice(recordsFormat("clip_records_cleared", { count: removed }));
        recordsRender();
    });

    document.getElementById("recordsList").addEventListener("click", async (event) => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;
        const entry = recordsState.visible[Number(button.dataset.index)];
        if (!entry) return;
        if (button.dataset.action === "open") {
            recordsOpenDoc(recordsDocId(entry));
            return;
        }
        if (button.dataset.action === "keep") {
            const updated = await siyuanClipHistoryMarkKept(entry.record, true);
            if (!updated) return;
            entry.record = { ...entry.record, kept: true };
            entry.status = "kept";
            recordsState.counts = recordsComputeCounts(recordsState.entries);
            recordsSetNotice(recordsMessage("clip_records_kept"));
            recordsRender();
            return;
        }
        if (button.dataset.action === "clear") {
            const removed = await siyuanClipHistoryRemove(entry.record);
            recordsState.entries = recordsState.entries.filter((item) => item !== entry);
            recordsState.counts = recordsComputeCounts(recordsState.entries);
            recordsSetNotice(recordsFormat("clip_records_cleared", { count: removed }));
            recordsRender();
        }
    });
}

async function recordsInit() {
    recordsBindEvents();
    await recordsLoad();
}

void recordsInit();
