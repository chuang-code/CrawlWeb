function settingsMessage(key) {
    return siyuanGetMessage(key) || key;
}

function settingsFormat(key, values) {
    let message = settingsMessage(key);
    for (const [name, value] of Object.entries(values || {})) {
        message = message.replaceAll(`{${name}}`, value == null ? "" : String(value));
    }
    return message;
}

function settingsEscape(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function settingsDebounce(fn, ms) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), ms);
    };
}

function settingsSetStatus(element, text, kind = "") {
    if (!element) return;
    element.textContent = text || "";
    element.classList.toggle("settings__status--ok", kind === "ok");
    element.classList.toggle("settings__status--error", kind === "error");
}

function settingsSwitchRow(key, id) {
    return `<div class="popup__row">
        <span class="popup__row-label u-text-body u-selectable">${settingsEscape(settingsMessage(key))}</span>
        <label class="popup__toggle-wrap">
            <input class="popup__toggle u-focus-ring" id="${id}" type="checkbox">
        </label>
    </div>`;
}

function settingsApplyLayout(langCode) {
    document.documentElement.dir = ["ar", "he"].includes(langCode) ? "rtl" : "ltr";
    document.documentElement.lang = langCode;
}

function settingsOpenRecords() {
    if (chrome.tabs?.create) {
        chrome.tabs.create({ url: chrome.runtime.getURL("records.html") });
    }
}

async function settingsRender(items) {
    const root = document.getElementById("settingsRoot");
    document.title = settingsMessage("settings_title");
    document.getElementById("settingsTitle").textContent = settingsMessage("settings_title");
    document.getElementById("settingsSubtitle").textContent = settingsMessage("settings_subtitle");
    const openRecords = document.getElementById("settingsOpenRecords");
    openRecords.textContent = settingsMessage("settings_open_records");

    root.innerHTML = `
        <section class="settings__section">
            <h2 class="settings__section-title">${settingsEscape(settingsMessage("settings_connection"))}</h2>
            <div class="settings__field">
                <label class="settings__label" for="settingsIp">${settingsEscape(settingsMessage("siyuan_url"))}</label>
                <input class="settings__input u-surface" id="settingsIp" placeholder="${settingsEscape(SIYUAN_DEFAULT_KERNEL_IP)}">
            </div>
            <div class="settings__field">
                <label class="settings__label" for="settingsToken">${settingsEscape(settingsMessage("api_token"))}</label>
                <div class="settings__input-wrap">
                    <input class="settings__input u-surface" id="settingsToken" type="password">
                    <button type="button" class="settings__input-action u-icon-btn u-focus-ring" id="settingsTokenToggle">${settingsEscape(settingsMessage("show_token"))}</button>
                </div>
            </div>
            <div class="settings__inline">
                <button type="button" class="u-btn u-btn--secondary u-focus-ring" id="settingsTest">${settingsEscape(settingsMessage("settings_test_connection"))}</button>
                <span class="settings__status" id="settingsConnectionStatus"></span>
            </div>
            <p class="settings__help">${settingsEscape(settingsMessage("settings_connection_help"))}</p>
        </section>
        <section class="settings__section">
            <h2 class="settings__section-title">${settingsEscape(settingsMessage("settings_template"))}</h2>
            <textarea class="settings__textarea u-surface" id="settingsTemplate"></textarea>
            <p class="settings__help settings__template-help" id="settingsTemplateHelp"></p>
            <div class="settings__actions">
                <button type="button" class="u-btn u-btn--secondary u-focus-ring" id="settingsRestoreTemplate">${settingsEscape(settingsMessage("template_restore_default"))}</button>
                <button type="button" class="u-btn u-btn--primary u-focus-ring" id="settingsSaveTemplate">${settingsEscape(settingsMessage("template_save"))}</button>
                <span class="settings__status" id="settingsTemplateStatus"></span>
            </div>
        </section>
        <section class="settings__section">
            <h2 class="settings__section-title">${settingsEscape(settingsMessage("settings_other"))}</h2>
            <div class="settings__switch-list" id="settingsOtherSwitches"></div>
            <div class="settings__field" style="margin-top: 14px;">
                <label class="settings__label" for="settingsLanguage">${settingsEscape(settingsMessage("language"))}</label>
                <select class="settings__select u-surface" id="settingsLanguage"></select>
            </div>
            <p class="settings__help">${settingsEscape(settingsMessage("clip_record_tips"))}</p>
        </section>
    `;

    const ip = document.getElementById("settingsIp");
    const token = document.getElementById("settingsToken");
    const connectionStatus = document.getElementById("settingsConnectionStatus");
    ip.value = items.ip?.trim() ? siyuanNormalizeBaseInput(items.ip) : "";
    token.value = items.token || "";

    const saveConnection = () => {
        const normalizedIp = siyuanNormalizeBaseInput(ip.value);
        if (ip.value !== normalizedIp) ip.value = normalizedIp;
        chrome.storage.sync.set({ ip: normalizedIp, token: token.value }, () => {
            settingsSetStatus(connectionStatus, settingsMessage("settings_saved"), "ok");
        });
    };
    ip.addEventListener("change", saveConnection);
    token.addEventListener("change", saveConnection);

    const tokenToggle = document.getElementById("settingsTokenToggle");
    tokenToggle.addEventListener("click", () => {
        const show = token.type === "password";
        token.type = show ? "text" : "password";
        tokenToggle.textContent = settingsMessage(show ? "hide_token" : "show_token");
    });

    document.getElementById("settingsTest").addEventListener("click", async () => {
        saveConnection();
        if (!token.value.trim()) {
            settingsSetStatus(connectionStatus, settingsMessage("tip_token_miss"), "error");
            return;
        }
        settingsSetStatus(connectionStatus, settingsMessage("settings_test_connection") + "…");
        const result = await siyuanKernelFetch({
            ip: ip.value,
            token: token.value,
            path: "/api/notebook/lsNotebooks",
            body: {},
        });
        const notebooks = result.data?.data?.notebooks;
        if (result.ok && result.data?.code === 0 && Array.isArray(notebooks)) {
            settingsSetStatus(connectionStatus,
                settingsFormat("settings_connection_ok", { count: notebooks.length }), "ok");
        } else {
            settingsSetStatus(connectionStatus,
                result.error ? settingsMessage(result.error) : settingsMessage("settings_connection_fail"), "error");
        }
    });

    const template = document.getElementById("settingsTemplate");
    const templateStatus = document.getElementById("settingsTemplateStatus");
    template.value = items.clipTemplate || SIYUAN_DEFAULT_CLIP_TEMPLATE;
    const templateHelp = document.getElementById("settingsTemplateHelp");
    templateHelp.textContent = (siyuanLangData?.template_help?.message || "")
        .replace(/<br\s*\/?>/gi, "\n");
    document.getElementById("settingsRestoreTemplate").addEventListener("click", () => {
        template.value = SIYUAN_DEFAULT_CLIP_TEMPLATE;
        chrome.storage.sync.set({ clipTemplate: SIYUAN_DEFAULT_CLIP_TEMPLATE }, () => {
            settingsSetStatus(templateStatus, settingsMessage("settings_saved"), "ok");
        });
    });
    document.getElementById("settingsSaveTemplate").addEventListener("click", () => {
        chrome.storage.sync.set({ clipTemplate: template.value }, () => {
            settingsSetStatus(templateStatus, settingsMessage("settings_saved"), "ok");
        });
    });

    const other = document.getElementById("settingsOtherSwitches");
    other.insertAdjacentHTML("beforeend", settingsSwitchRow("show_tip", "settingsShowTip"));
    other.insertAdjacentHTML("beforeend", `<p class="settings__help">${settingsEscape(settingsMessage("exp_tips"))}</p>`);
    for (const [labelKey, id] of [
        ["exp_span", "expSpan"],
        ["exp_bold", "expBold"],
        ["exp_italic", "expItalic"],
        ["exp_underline", "expUnderline"],
        ["exp_remove_img_link", "expRemoveImgLink"],
        ["exp_list_doc_tree", "expListDocTree"],
        ["exp_open_after_clip", "expOpenAfterClip"],
    ]) {
        other.insertAdjacentHTML("beforeend", settingsSwitchRow(labelKey, "settings-" + id));
    }
    const showTip = document.getElementById("settingsShowTip");
    showTip.checked = !!items.showTip;
    showTip.addEventListener("change", () => chrome.storage.sync.set({ showTip: showTip.checked }));
    for (const id of ["expSpan", "expBold", "expItalic", "expUnderline", "expRemoveImgLink", "expListDocTree", "expOpenAfterClip"]) {
        const input = document.getElementById("settings-" + id);
        input.checked = !!items[id];
        input.addEventListener("change", () => chrome.storage.sync.set({ [id]: input.checked }));
    }

    const language = document.getElementById("settingsLanguage");
    SIYUAN_LANG_OPTIONS.forEach(([value, label]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        if (value === items.langCode) option.selected = true;
        language.appendChild(option);
    });
    language.addEventListener("change", () => {
        chrome.storage.sync.set({ langCode: language.value }, () => window.location.reload());
    });
}

async function settingsInit() {
    const root = document.getElementById("settingsRoot");
    root.innerHTML = `<p class="settings__loading">Loading…</p>`;
    document.getElementById("settingsOpenRecords").addEventListener("click", settingsOpenRecords);
    try {
        const items = await siyuanLoadStorageSettings();
        items.langCode ||= siyuanGetDefaultLangCode();
        items.clipTemplate ||= SIYUAN_DEFAULT_CLIP_TEMPLATE;
        await siyuanLoadLanguageFile(items.langCode);
        settingsApplyLayout(items.langCode);
        await settingsRender(items);
    } catch (e) {
        console.error(e);
        root.innerHTML = `<p class="settings__error">${settingsEscape(settingsMessage("tip_siyuan_kernel_unavailable"))}</p>`;
    }
}

void settingsInit();
