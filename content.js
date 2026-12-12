let siyuanLangReady = siyuanInitLanguageFromStorage();

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.langCode) {
        siyuanLangReady = siyuanLoadLanguageFile(changes.langCode.newValue);
    }
});

const eventDispatcher = async (request, sender, sendResponse) => {
    if ("clip-page-info" === request.func) {
        sendResponse(siyuanGetClipPageInfo());
        return;
    }

    if ("tip" === request.func && request.tip) {
        siyuanShowTip(request.msg, undefined, request.timeout);
        return;
    }

    if ("tipKey" === request.func && request.tip) {
        void siyuanShowTipByKey(request.msg, request.timeout,
            message => request.documentID ? `${message} [${request.documentID}]` : message);
        return;
    }

    if ("copy2Clipboard" === request.func) {
        await copyToClipboard(request.data);
        return;
    }

    if ("reload" === request.func) {
        window.location.reload();
        return;
    }

    if ("siyuanGetReadability" === request.func) {
        siyuanGetReadability(request.tabId, { skipClipRecord: request.skipClipRecord });
        return;
    }

    if ("copy" !== request.func) {
        return;
    }

    const clipSettings = await siyuanEnsureClipReady();
    if (!clipSettings) {
        return;
    }

    const selection = window.getSelection();
    if (selection && 0 < selection.rangeCount) {
        const range = selection.getRangeAt(0);
        const tempElement = document.createElement("div");
        tempElement.appendChild(range.cloneContents());
        const sourceImages = Array.from(document.querySelectorAll("img")).filter(image => range.intersectsNode(image));
        siyuanNormalizePictureImages(tempElement, document.baseURI, sourceImages);
        siyuanCleanZhihu(tempElement, document.URL);
        siyuanSendUpload(tempElement, request.tabId, request.srcUrl, "part", undefined, undefined, clipSettings);
    } else {
        void siyuanShowTipByKey("tip_no_selection", 3000);
    }
};

// 立即注册，避免内容脚本在 DOMContentLoaded 之后注入时永远收不到消息。
chrome.runtime.onMessage.removeListener(eventDispatcher);
chrome.runtime.onMessage.addListener(eventDispatcher);

/**
 * 页面顶部提示（#siyuanmessage）状态机。
 *
 * 模式（{@link TIP_BEHAVIOR}）：
 * - progress：保持显示，直到下一个状态替换
 * - transient：超时后自动隐藏（默认 5000 ms）
 *
 * 动画：首次弹出 / 收起时有 transition；progress 状态下仅更新 innerHTML，保持连贯。
 *
 * 剪藏典型流转：tip_clipping → tip_clip_img → tip_clipping → tip_clip_ok
 *
 * @typedef {'progress' | 'transient'} TipModeValue
 * @typedef {'tip_clipping' | 'tip_clip_img' | 'tip_clip_ok' | 'tip_clip_database_incomplete' | 'tip_token_miss' | 'tip_token_invalid' | 'tip_save_path_miss' | 'tip_siyuan_kernel_unavailable' | 'tip_no_selection' | 'tip_readability_failed'} TipKey
 */

const TIP_MODE = {
    PROGRESS: "progress",
    TRANSIENT: "transient",
};

/** @type {Record<TipKey, TipModeValue>} */
const TIP_BEHAVIOR = {
    tip_clipping: TIP_MODE.PROGRESS,
    tip_clip_img: TIP_MODE.PROGRESS,
    tip_clip_ok: TIP_MODE.TRANSIENT,
    tip_clip_database_incomplete: TIP_MODE.TRANSIENT,
    tip_token_miss: TIP_MODE.TRANSIENT,
    tip_token_invalid: TIP_MODE.TRANSIENT,
    tip_save_path_miss: TIP_MODE.TRANSIENT,
    tip_siyuan_kernel_unavailable: TIP_MODE.TRANSIENT,
    tip_no_selection: TIP_MODE.TRANSIENT,
    tip_readability_failed: TIP_MODE.TRANSIENT,
};

/** @type {ReturnType<typeof setTimeout> | null} */
let tipTimeoutId;
/** @type {ReturnType<typeof setTimeout> | null} */
let tipHideAnimTimeoutId;

const siyuanCancelTipHideAnimation = () => {
    if (tipHideAnimTimeoutId) {
        clearTimeout(tipHideAnimTimeoutId);
        tipHideAnimTimeoutId = null;
    }
};

/** @param {HTMLElement} tip */
const siyuanAnimateTipIn = (tip) => {
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            tip.style.transform = "translate3d(-50%, 0, 0) scale(0.8)";
            tip.style.opacity = "1";
        });
    });
};

/**
 * @param {string} msg
 * @returns {HTMLElement}
 */
const siyuanMountTipElement = (msg) => {
    siyuanCancelTipHideAnimation();
    document.getElementById("siyuanmessage")?.remove();

    const tip = document.createElement("div");
    tip.id = "siyuanmessage";
    tip.style.cssText =
        "position:fixed;top:16px;left:50%;z-index:999999999;line-height:20px;border-radius:4px;padding:8px 16px;color:#fff;font-size:inherit;background-color:#4285f4;box-sizing:border-box;box-shadow:0 3px 5px -1px rgba(0,0,0,0.2),0 6px 10px 0 rgba(0,0,0,0.14),0 1px 18px 0 rgba(0,0,0,0.12);transition:opacity 0.15s cubic-bezier(0,0,0.2,1) 0ms,transform 0.15s cubic-bezier(0,0,0.2,1) 0ms;word-break:break-word;max-width:80vw;";
    tip.innerHTML = msg;
    tip.style.transform = "translate3d(-50%, -100px, 0) scale(0.8)";
    tip.style.opacity = "0";
    document.body.appendChild(tip);
    siyuanAnimateTipIn(tip);
    return tip;
};

/**
 * @param {string} msg 提示文案（HTML）
 * @param {TipKey | string} [key] 查 {@link TIP_BEHAVIOR}，省略时为 transient
 * @param {number} [timeout] transient 隐藏延迟（毫秒）
 */
const siyuanShowTip = (msg, key, timeout) => {
    const isProgress = key && TIP_BEHAVIOR[key] === TIP_MODE.PROGRESS;
    const existingTip = document.getElementById("siyuanmessage");

    siyuanCancelTipHideAnimation();

    if (existingTip && existingTip.style.opacity !== "0") {
        // progress 或 tip_clip_ok 等：同一轮展示中只换文案，不重新弹出
        existingTip.innerHTML = msg;
    } else {
        siyuanMountTipElement(msg);
    }

    if (tipTimeoutId) {
        clearTimeout(tipTimeoutId);
        tipTimeoutId = null;
    }

    if (isProgress) {
        return;
    }

    tipTimeoutId = setTimeout(() => {
        siyuanClearTip();
    }, timeout || 5000);
};

// Add i18n support https://github.com/siyuan-note/siyuan/issues/13559
/**
 * @param {TipKey | string} msgKey
 * @param {number} [timeout]
 * @param {(msg: string) => string} [format]
 */
const siyuanShowTipByKey = async (msgKey, timeout, format) => {
    await siyuanLangReady;
    const msg = format ? format(siyuanGetMessage(msgKey)) : siyuanGetMessage(msgKey);
    siyuanShowTip(msg, msgKey, timeout);
};

/** 收起动画结束后移除元素，并清除 transient 定时器 */
const siyuanClearTip = () => {
    if (tipTimeoutId) {
        clearTimeout(tipTimeoutId);
        tipTimeoutId = null;
    }

    const tip = document.getElementById("siyuanmessage");
    if (!tip) {
        return;
    }

    siyuanCancelTipHideAnimation();
    tip.style.transform = "translate3d(-50%, -100px, 0) scale(0.8)";
    tip.style.opacity = "0";
    tipHideAnimTimeoutId = setTimeout(() => {
        tip.remove();
        tipHideAnimTimeoutId = null;
    }, 150);
};

const siyuanConvertBlobToBase64 = (blob) =>
    new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(blob);
    });

const SIYUAN_CLIP_IMAGE_INDEX_ATTR = "data-siyuan-clip-image-index";

const siyuanIsYuquePage = () => {
    return window.location.hostname === "yuque.com" || window.location.hostname.endsWith(".yuque.com");
};

const siyuanGetImageSource = (image) => {
    const source = image.getAttribute("src") ||
        image.currentSrc ||
        image.getAttribute("data-src") ||
        image.getAttribute("data-original") ||
        image.getAttribute("data-origin-src") ||
        image.getAttribute("data-lazy-src");
    if (!source) {
        return "";
    }
    try {
        return new URL(source, document.baseURI).href;
    } catch (e) {
        return source;
    }
};

const siyuanIsYuqueCardReady = (card) => {
    if (card.getAttribute("data-card-name") === "codeblock") {
        return !!card.querySelector(".cm-content");
    }
    const image = card.querySelector("img");
    return !!image && "" !== siyuanGetImageSource(image);
};

const siyuanWaitForYuqueCard = (card, timeout = 2000) => {
    if (siyuanIsYuqueCardReady(card)) {
        return Promise.resolve(true);
    }
    return new Promise((resolve) => {
        let completed = false;
        const complete = (ready) => {
            if (completed) {
                return;
            }
            completed = true;
            observer.disconnect();
            clearTimeout(timer);
            resolve(ready);
        };
        const observer = new MutationObserver(() => {
            if (siyuanIsYuqueCardReady(card)) {
                complete(true);
            }
        });
        const timer = setTimeout(() => complete(siyuanIsYuqueCardReady(card)), timeout);
        observer.observe(card, {
            attributes: true,
            attributeFilter: ["src", "data-src", "data-original", "data-origin-src", "data-lazy-src"],
            childList: true,
            subtree: true,
        });
        card.scrollIntoView({behavior: "auto", block: "center", inline: "nearest"});
    });
};

const siyuanPrepareYuqueCards = async (doc) => {
    if (!siyuanIsYuquePage()) {
        return {cards: 0, initiallyReady: 0, rendered: 0, unresolved: 0};
    }

    const cards = Array.from(doc.querySelectorAll(
        'ne-card[data-card-name="image"], ne-card[data-card-name="codeblock"]'
    ));
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    let initiallyReady = 0;
    let rendered = 0;

    try {
        for (const card of cards) {
            if (siyuanIsYuqueCardReady(card)) {
                initiallyReady++;
                continue;
            }
            if (await siyuanWaitForYuqueCard(card)) {
                rendered++;
            }
        }
    } finally {
        window.scrollTo(scrollX, scrollY);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }

    return {
        cards: cards.length,
        initiallyReady,
        rendered,
        unresolved: cards.filter((card) => !siyuanIsYuqueCardReady(card)).length,
    };
};

const siyuanPrepareYuqueImages = (sourceDoc, clonedDoc) => {
    if (!siyuanIsYuquePage()) {
        return [];
    }

    const selector = ".yuque-doc-content img";
    const sourceImages = Array.from(sourceDoc.querySelectorAll(selector));
    const clonedImages = Array.from(clonedDoc.querySelectorAll(selector));
    return sourceImages.map((sourceImage, index) => {
        const src = siyuanGetImageSource(sourceImage);
        const clonedImage = clonedImages[index];
        if (clonedImage) {
            clonedImage.setAttribute(SIYUAN_CLIP_IMAGE_INDEX_ATTR, index.toString());
            if (src) {
                clonedImage.setAttribute("src", src);
            }
        }
        return {
            src,
            alt: sourceImage.getAttribute("alt") || "",
        };
    });
};

const siyuanNormalizeYuqueCodeBlocks = (doc) => {
    if (!siyuanIsYuquePage()) {
        return {normalized: 0, unresolved: 0};
    }

    let normalized = 0;
    let unresolved = 0;
    doc.querySelectorAll('ne-card[data-card-name="codeblock"]').forEach((card) => {
        const content = card.querySelector(".cm-content");
        if (!content) {
            unresolved++;
            return;
        }

        const lines = Array.from(content.querySelectorAll(".cm-line"));
        const codeText = 0 < lines.length
            ? lines.map((line) => line.textContent).join("\n")
            : content.textContent;
        const pre = doc.createElement("pre");
        const code = doc.createElement("code");
        code.textContent = codeText;
        pre.appendChild(code);
        card.replaceWith(pre);
        normalized++;
    });
    return {normalized, unresolved};
};

const siyuanRestoreYuqueImages = (root, imageSources) => {
    if (!siyuanIsYuquePage() || 0 === imageSources.length) {
        return 0;
    }

    const sourcesByAlt = new Map();
    imageSources.forEach((source, index) => {
        if (!source.src || !source.alt) {
            return;
        }
        const sources = sourcesByAlt.get(source.alt) || [];
        sources.push({index, src: source.src});
        sourcesByAlt.set(source.alt, sources);
    });

    const usedSourceIndexes = new Set();
    let restored = 0;
    root.querySelectorAll("img").forEach((image) => {
        if (siyuanGetImageSource(image)) {
            image.removeAttribute(SIYUAN_CLIP_IMAGE_INDEX_ATTR);
            return;
        }

        const sourceIndex = Number.parseInt(image.getAttribute(SIYUAN_CLIP_IMAGE_INDEX_ATTR), 10);
        let source = Number.isInteger(sourceIndex) ? imageSources[sourceIndex] : undefined;
        if (!source?.src) {
            const altSources = sourcesByAlt.get(image.getAttribute("alt") || "") || [];
            const altSource = altSources.find((item) => !usedSourceIndexes.has(item.index));
            if (altSource) {
                source = altSource;
                usedSourceIndexes.add(altSource.index);
            }
        } else {
            usedSourceIndexes.add(sourceIndex);
        }

        if (source?.src) {
            image.setAttribute("src", source.src);
            restored++;
        }
        image.removeAttribute(SIYUAN_CLIP_IMAGE_INDEX_ATTR);
    });
    return restored;
};

// 网页换行用 span 样式 word-break 的特殊处理 https://github.com/siyuan-note/siyuan/issues/13195
function siyuanIsSpanTextProtected(element) {
    return ["PRE", "CODE", "MATH", "SCRIPT", "STYLE", "TEXTAREA"].includes(element.tagName.toUpperCase()) ||
        element.hasAttribute("data-formula") ||
        /math|latex|katex|mjx|equation|formula/i.test(String(element.className || ""));
}

function isIgnoredElement(element) {
    // 递归查找父元素直到找到 pre、code、span、math 或 math相关标签
    while (element) {
        if (siyuanIsSpanTextProtected(element)) {
            return true;
        }

        element = element.parentElement; // 移动到父元素
        if (!element) {
            break;
        }

        const tagName = element.tagName.toLowerCase();

        // 如果父元素是 pre、code、span、math 或与数学相关的类名
        if (["pre", "code", "span", "section"].includes(tagName)) {
            return true;
        } else if (["div", "p"].includes(tagName)) {
            return siyuanIsSpanTextProtected(element);
        }
    }
    return false; // 没找到时返回 false
}

// span元素的换行处理优化：https://github.com/siyuan-note/siyuan/issues/14775
// 规范：https://developer.mozilla.org/zh-CN/docs/Web/CSS/white-space
function siyuanProcessTextByWhiteSpace(element) {
    const doc = element.ownerDocument;
    const visit = (parent) => {
        // 代码、公式和非正文节点中的换行由各自的转换流程处理。
        if (siyuanIsSpanTextProtected(parent)) {
            return;
        }
        Array.from(parent.childNodes).forEach((node) => {
            if (node.nodeType === Node.ELEMENT_NODE) {
                visit(node);
                return;
            }
            if (node.nodeType !== Node.TEXT_NODE || !node.textContent.includes("\n")) {
                return;
            }
            let text = node.textContent;
            const whiteSpace = window.getComputedStyle(parent).whiteSpace;
            if (!["pre", "pre-wrap", "break-spaces"].includes(whiteSpace)) {
                text = text.replace(/[ \t\r\f\v]+/g, " ").replace(/[ \t]+\n/g, "\n");
            }
            if (!["pre", "break-spaces"].includes(whiteSpace)) {
                text = text.replace(/\n+/g, "\n");
            }
            // 按文本节点插入换行，保留行内元素、节点间空格和字面 HTML 文本。
            const fragment = doc.createDocumentFragment();
            text.split("\n").forEach((line, index) => {
                if (index > 0) {
                    fragment.appendChild(doc.createElement("br"));
                }
                fragment.appendChild(doc.createTextNode(line));
            });
            parent.replaceChild(fragment, node);
        });
    };
    visit(element);
}

// 处理会换行的 span 后添加 <br>，让内核能识别到换行
function siyuanSpansAddBr(tempElement) {
    const spans = tempElement.querySelectorAll("span");
    if (!spans || spans.length === 0) {
        console.log("No span elements found.");
        return;
    }

    // 用于存储符合条件的 span 元素
    const matchedSpans = [];

    spans.forEach((span) => {
        const style = window.getComputedStyle(span);

        // 现有的条件判断，判断是否满足换行条件
        if (
            (style.whiteSpace.trim().toLowerCase() === "normal" ||
                style.whiteSpace.trim().toLowerCase() === "pre-wrap") &&
            (style.wordWrap.trim().toLowerCase() === "break-word" ||
                style.overflowWrap.trim().toLowerCase() === "break-word" ||
                style.wordBreak.trim().toLowerCase() === "break-word")
        ) {
            // 检查父元素是否是 pre、code 或 span
            if (isIgnoredElement(span)) {
                console.log("Skipping span due to parent being pre, code or span.");
                return; // 如果父元素是 pre、code 或 span 或者数学公式，跳过该 span
            }

            siyuanProcessTextByWhiteSpace(span);

            // 添加到符合条件的数组中
            matchedSpans.push(span);
        }
    });

    if (matchedSpans.length > 0) {
        console.log(`Added <br> for ${matchedSpans.length} span elements.(Total span: ${spans.length})`);
        console.log("Matched span elements:", matchedSpans);
    } else {
        console.log("No span elements matched the criteria.");
    }
}

// 替换粗体样式为内核可识别<b>标签 https://github.com/siyuan-note/siyuan/issues/13306
function siyuanProcessBoldStyle(tempElement) {
    // 遍历元素，根据计算字重识别粗体样式
    const boldElements = tempElement.querySelectorAll("*");

    boldElements.forEach((element) => {
        const style = window.getComputedStyle(element);
        if (["B", "STRONG"].includes(element.tagName)) {
            return; // 如果元素本身是 <b> 或 <strong> 标签，跳过
        }

        if (parentContainsBold(element)) {
            return; // 如果元素的父元素是 <b> 或 <strong> 标签，跳过
        }

        // 将半粗体及更高字重转换为粗体标签
        if (style.fontWeight === "bold" || Number(style.fontWeight) >= 600) {
            // 将 element 中的各个元素使用 <b> 标签包裹
            const children = element.childNodes;
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                if (child.nodeType === Node.TEXT_NODE) {
                    // 如果是文本节点，直接包裹在 <b> 标签中
                    const text = child.nodeValue;
                    const textElement = document.createElement("b");
                    textElement.textContent = text;
                    element.replaceChild(textElement, child);
                } else if (child.nodeType === Node.ELEMENT_NODE) {
                    // 如果是元素节点，递归处理
                    const childElement = child;
                    const childTagName = childElement.tagName.toLowerCase();
                    if (["b", "strong"].includes(childTagName)) {
                        continue; // 如果是 <b> 或 <strong> 标签，跳过
                    }
                    if (parentContainsBold(childElement)) {
                        continue; // 如果元素的父元素是 <b> 或 <strong> 标签，跳过
                    }
                    // 递归处理
                    siyuanProcessBoldStyle(childElement);
                }
            }
        }
    });
}

function parentContainsBold(element) {
    let parent = element.parentElement;
    while (parent) {
        if (["B", "STRONG", "H1", "H2", "H3", "H4", "H5", "H6"].includes(parent.tagName)) {
            return true;
        }
        parent = parent.parentElement;
    }
    return false;
}

// 替换斜体样式为内核可识别 <i> 标签 https://github.com/siyuan-note/siyuan/issues/13306
function siyuanProcessItalicStyle(tempElement) {
    // 获取所有元素
    const allElements = tempElement.querySelectorAll("*");

    allElements.forEach((element) => {
        const style = window.getComputedStyle(element);
        if (["I", "EM"].includes(element.tagName)) {
            return; // 如果元素本身是 <i> 或 <em> 标签，跳过
        }

        if (parentContainsItalic(element)) {
            return; // 如果元素的父元素是 I 或 EM 标签，跳过
        }

        // 判断是否具有 font-style: italic
        if (style.fontStyle === "italic") {
            // 将 element 中的各个元素使用 <i> 标签包裹
            const children = element.childNodes;
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                if (child.nodeType === Node.TEXT_NODE) {
                    // 如果是文本节点，直接包裹在 <i> 标签中
                    const text = child.nodeValue;
                    const textElement = document.createElement("i");
                    textElement.textContent = text;
                    element.replaceChild(textElement, child);
                } else if (child.nodeType === Node.ELEMENT_NODE) {
                    // 如果是元素节点，递归处理
                    const childElement = child;
                    const childTagName = childElement.tagName.toLowerCase();
                    if (["i", "em"].includes(childTagName)) {
                        continue; // 如果是 <i> 或 <em> 标签，跳过
                    }
                    if (parentContainsItalic(childElement)) {
                        continue; // 如果元素的父元素是 I 或 EM 标签，跳过
                    }
                    // 递归处理
                    siyuanProcessItalicStyle(childElement);
                }
            }
        }
    });
}

function parentContainsItalic(element) {
    let parent = element.parentElement;
    while (parent) {
        if (["I", "EM"].includes(parent.tagName)) {
            return true;
        }
        parent = parent.parentElement;
    }
    return false;
}

function siyuanProcessUnderlineStyle(tempElement) {
    // 获取所有元素
    const allElements = tempElement.querySelectorAll("*");

    allElements.forEach((element) => {
        const style = window.getComputedStyle(element);
        if (element.tagName === "U") {
            return; // 如果元素本身是 <u> 标签，跳过
        }

        if (parentContainsUnderline(element)) {
            return; // 如果元素的父元素是 U 标签，跳过
        }

        // 判断是否具有 text-decoration: underline
        if (style.textDecorationLine.includes("underline")) {
            // 将 element 中的各个元素使用 <u> 标签包裹
            const children = element.childNodes;
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                if (child.nodeType === Node.TEXT_NODE) {
                    // 如果是文本节点，直接包裹在 <u> 标签中
                    const text = child.nodeValue;
                    const textElement = document.createElement("u");
                    textElement.textContent = text;
                    element.replaceChild(textElement, child);
                } else if (child.nodeType === Node.ELEMENT_NODE) {
                    // 如果是元素节点，递归处理
                    const childElement = child;
                    const childTagName = childElement.tagName.toLowerCase();
                    if (childTagName === "u") {
                        continue; // 如果是 <u> 标签，跳过
                    }
                    if (parentContainsUnderline(childElement)) {
                        continue; // 如果元素的父元素是 U 标签，跳过
                    }
                    // 递归处理
                    siyuanProcessUnderlineStyle(childElement);
                }
            }
        }
    });

    function parentContainsUnderline(element) {
        let parent = element.parentElement;
        while (parent) {
            if (parent.tagName === "U") {
                return true;
            }
            parent = parent.parentElement;
        }
        return false;
    }
}

const FORMULA_SELECTOR = "[data-formula]";

function simplifyNestedTags(root, tagName) {
    let elements = root.querySelectorAll(tagName);
    let hasNested = true;

    while (hasNested) {
        hasNested = false;
        elements.forEach((element) => {
            if (!element.closest(FORMULA_SELECTOR) && simplifyElement(element, tagName)) {
                hasNested = true;
            }
        });
        elements = root.querySelectorAll(tagName);
    }

    function simplifyElement(element, tagName) {
        let nestedFound = false;

        Array.from(element.children).forEach((child) => {
            if (child.matches(FORMULA_SELECTOR)) {
                return;
            }

            if (child.tagName === tagName) {
                nestedFound = true;
                while (child.firstChild) {
                    element.insertBefore(child.firstChild, child);
                }
                child.remove();
            } else {
                nestedFound = simplifyElement(child, tagName) || nestedFound;
            }
        });

        return nestedFound;
    }
}

// 移除图片链接 https://github.com/siyuan-note/siyuan/issues/13941
function siyuanRemoveImgLink(tempElement) {
    const images = tempElement.querySelectorAll("img");
    images.forEach((image) => {
        const parent = image.parentElement;
        if (!parent) {
            return;
        }

        if (parent.tagName === "A") {
            const grandParent = parent.parentElement;
            if (!grandParent) {
                return;
            }
            grandParent.insertBefore(image, parent);
            parent.remove();
        }
    });
}

// 将 SVG 转换为 Base64 编码的 Data URI https://github.com/siyuan-note/siyuan/issues/14523
// 修复网页内嵌SVG包含非Latin字符导致剪藏报错 https://github.com/siyuan-note/siyuan/issues/14669
async function siyuanSvgToBase64(svgNode) {
    const serializer = new XMLSerializer();
    let svgStr = serializer.serializeToString(svgNode);

    if (!/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svgStr)) {
        svgStr = svgStr.replace(/<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
    }

    if (!svgStr.startsWith("<?xml")) {
        svgStr = '<?xml version="1.0" encoding="UTF-8"?>' + svgStr;
    }

    const svgBlob = new Blob([svgStr], {type: "image/svg+xml"});

    const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(svgBlob);
    });

    return dataUrl; // 返回 base64 编码的 data URL
}


// draw.io 宏渲染为内联 SVG，内核转 Markdown 时会丢弃，先转成 data URI 图片交给内核落成资源。
const SIYUAN_DRAWIO_CONTAINER_SELECTOR =
    'div.conf-macro[data-macro-name="drawio"], div.conf-macro[data-macro-name="drawio-sketch"], div.conf-macro[data-macro-name="inc-drawio"]';

const siyuanGetDrawioSize = (container, svg) => {
    const parsePx = (value) => {
        const match = String(value || "").match(/^([\d.]+)px$/);
        return match ? Number.parseFloat(match[1]) : 0;
    };
    const rect = container.getBoundingClientRect?.() || {};
    const width = parsePx(container.style?.width) ||
        parsePx(svg.style?.minWidth) ||
        rect.width ||
        parsePx(svg.getAttribute("width")) ||
        800;
    const height = parsePx(container.style?.height) ||
        parsePx(svg.style?.minHeight) ||
        rect.height ||
        parsePx(svg.getAttribute("height")) ||
        600;
    return {width: Math.round(width), height: Math.round(height)};
};

const siyuanCollectDrawioSvgs = (root) => {
    if (!root?.querySelectorAll) {
        return [];
    }
    const svgs = new Set([
        ...root.querySelectorAll('div[id^="drawio-macro-content-"] svg'),
        ...root.querySelectorAll(`:is(${SIYUAN_DRAWIO_CONTAINER_SELECTOR}) svg`),
    ]);
    return Array.from(svgs)
        .filter((svg) => !svg.parentElement?.closest("svg"))
        .map((svg) => ({
            svg,
            container: svg.closest('div[id^="drawio-macro-content-"]') ||
                svg.closest(SIYUAN_DRAWIO_CONTAINER_SELECTOR) ||
                svg.parentElement,
        }))
        .filter((item) => item.container);
};

// draw.io 的标签在 foreignObject 中，思源的 SVG 渲染器不显示；按真实布局测出每行位置后改写为 <text>。
const siyuanMeasureDrawioLabels = (root) => {
    return siyuanCollectDrawioSvgs(root).map(({svg}) => {
        try {
            const ctm = svg.getScreenCTM?.();
            if (!ctm) {
                return null;
            }
            const inverse = ctm.inverse();
            const scale = Math.hypot(ctm.a, ctm.b) || 1;
            const view = svg.ownerDocument?.defaultView || window;
            return Array.from(svg.querySelectorAll("foreignObject")).map((foreignObject) => {
                let label = null;
                let fontSize = 0;
                foreignObject.querySelectorAll("div").forEach((div) => {
                    const size = Number.parseFloat(view.getComputedStyle(div).fontSize) || 0;
                    if (size > fontSize) {
                        fontSize = size;
                        label = div;
                    }
                });
                if (!label) {
                    return null;
                }
                const computed = view.getComputedStyle(label);
                const labelSize = Number.parseFloat(computed.fontSize) || 12;
                const lines = [];
                const range = view.document.createRange();
                const walker = view.document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
                let node;
                while (node = walker.nextNode()) {
                    for (let index = 0; index < node.nodeValue.length; index++) {
                        range.setStart(node, index);
                        range.setEnd(node, index + 1);
                        const rect = range.getBoundingClientRect();
                        if (!rect.width && !rect.height) {
                            continue;
                        }
                        let line = lines.find((item) => Math.abs(item.top - rect.top) < labelSize * 0.5);
                        if (!line) {
                            line = {top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, text: ""};
                            lines.push(line);
                        }
                        line.text += node.nodeValue[index];
                        line.top = Math.min(line.top, rect.top);
                        line.bottom = Math.max(line.bottom, rect.bottom);
                        line.left = Math.min(line.left, rect.left);
                        line.right = Math.max(line.right, rect.right);
                    }
                }
                const align = /center/.test(computed.textAlign) ? "middle" :
                    (/right|end/.test(computed.textAlign) ? "end" : "start");
                const weight = 600 <= Number.parseInt(computed.fontWeight, 10) || label.querySelector("b, strong") ? "bold" : "normal";
                const fontStyle = /italic|oblique/.test(computed.fontStyle) ? "italic" : "normal";
                const textLines = lines.sort((a, b) => a.top - b.top).map((line) => {
                    const text = line.text.replace(/\s+/g, " ").trim();
                    if (!text) {
                        return null;
                    }
                    const screenX = "middle" === align ? (line.left + line.right) / 2 :
                        ("end" === align ? line.right : line.left);
                    const screenY = line.top + labelSize * 0.8;
                    const point = new DOMPoint(screenX, screenY).matrixTransform(inverse);
                    return {text, x: point.x, y: point.y, anchor: align, size: labelSize / scale};
                }).filter(Boolean);
                if (0 === textLines.length) {
                    return null;
                }
                return {lines: textLines, family: computed.fontFamily, color: computed.color, weight, style: fontStyle};
            });
        } catch (error) {
            return null;
        }
    });
};

const siyuanApplyDrawioText = (svg, entries) => {
    if (!entries) {
        return;
    }
    const doc = svg.ownerDocument;
    Array.from(svg.querySelectorAll("foreignObject")).forEach((foreignObject, index) => {
        const entry = entries[index];
        if (!entry) {
            return;
        }
        foreignObject.remove();
        entry.lines.forEach((line) => {
            const text = doc.createElementNS("http://www.w3.org/2000/svg", "text");
            text.setAttribute("x", String(Number(line.x.toFixed(2))));
            text.setAttribute("y", String(Number(line.y.toFixed(2))));
            text.setAttribute("font-family", entry.family);
            text.setAttribute("font-size", String(Number(line.size.toFixed(2))));
            text.setAttribute("fill", entry.color);
            text.setAttribute("font-weight", entry.weight);
            text.setAttribute("font-style", entry.style);
            text.setAttribute("text-anchor", line.anchor);
            text.textContent = line.text;
            svg.appendChild(text);
        });
    });
};

const siyuanRasterizeDrawioSvg = async (svg, width, height) => {
    const svgDataUrl = await siyuanSvgToBase64(svg);
    try {
        const doc = svg.ownerDocument;
        const canvas = doc.createElement("canvas");
        const context = canvas.getContext?.("2d");
        if (!context) {
            return svgDataUrl;
        }
        const image = new Image();
        image.src = svgDataUrl;
        await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = reject;
        });
        const scale = Math.max(1, Math.min(2, 4000 / Math.max(width, height, 1)));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        context.scale(scale, scale);
        context.drawImage(image, 0, 0, width, height);
        return canvas.toDataURL("image/png");
    } catch (error) {
        return svgDataUrl;
    }
};

const siyuanConvertDrawioDiagrams = async (root, measurements) => {
    const doc = root.ownerDocument || root;
    const items = siyuanCollectDrawioSvgs(root);
    for (let index = 0; index < items.length; index++) {
        const {svg, container} = items[index];
        siyuanApplyDrawioText(svg, measurements?.[index]);
        const {width, height} = siyuanGetDrawioSize(container, svg);
        const clone = svg.cloneNode(true);
        clone.removeAttribute("style");
        clone.setAttribute("width", String(width));
        clone.setAttribute("height", String(height));
        const image = doc.createElement("img");
        image.setAttribute("src", await siyuanRasterizeDrawioSvg(clone, width, height));
        image.setAttribute("alt", "drawio-diagram");
        container.replaceWith(image);
    }
};

// 知乎附加的搜索推荐和直答跳转不属于作者正文，仅清理剪藏副本。
function siyuanCleanZhihu(root, sourceURL) {
    let hostname;
    try {
        hostname = new URL(sourceURL).hostname;
    } catch {
        return;
    }
    if (hostname !== "zhihu.com" && !hostname.endsWith(".zhihu.com")) {
        return;
    }
    root.querySelectorAll(".HotSearchCard").forEach((card) => card.remove());
    root.querySelectorAll("a.RichContent-EntityWord").forEach((link) => {
        // 直答图标可能已由 SVG 实验选项转换为图片。
        link.querySelectorAll("svg, img").forEach((icon) => icon.remove());
        while (link.firstChild) {
            link.parentNode.insertBefore(link.firstChild, link);
        }
        link.remove();
    });
}

const siyuanIsConfluenceDocument = (doc) =>
    !!doc?.querySelector?.('body#com-atlassian-confluence, meta[name="confluence-request-time"], meta[name="confluence-base-url"]');

const SIYUAN_CHINESE_MONTHS = {
    "一月": 1, "二月": 2, "三月": 3, "四月": 4, "五月": 5, "六月": 6,
    "七月": 7, "八月": 8, "九月": 9, "十月": 10, "十一月": 11, "十二月": 12,
};
const SIYUAN_ENGLISH_MONTHS = {jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12};

const siyuanFormatModifiedParts = (year, month, day, hours, minutes) => {
    if (!Number.isInteger(year) || year < 1000 || !Number.isInteger(month) || month < 1 || month > 12 ||
        !Number.isInteger(day) || day < 1 || day > 31) {
        return null;
    }
    const pad = (value) => String(value).padStart(2, "0");
    const hasTime = Number.isInteger(hours) && hours >= 0 && hours < 24 &&
        Number.isInteger(minutes) && minutes >= 0 && minutes < 60;
    return {date: `${year}-${pad(month)}-${pad(day)}`, time: hasTime ? `${pad(hours)}:${pad(minutes)}` : ""};
};

const siyuanParseModifiedDate = (value) => {
    const raw = String(value || "").trim();
    if (!raw) {
        return null;
    }
    let year, month, day, hours, minutes;
    let match = raw.match(/([一二三四五六七八九十]{1,2}月)\s*(\d{1,2})\s*,?\s*(\d{4})/);
    if (match) {
        month = SIYUAN_CHINESE_MONTHS[match[1]];
        day = Number(match[2]);
        year = Number(match[3]);
    }
    if (!month) {
        match = raw.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
        if (match) {
            year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
        }
    }
    if (!month) {
        match = raw.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})/i);
        if (match) {
            month = SIYUAN_ENGLISH_MONTHS[match[1].toLowerCase()]; day = Number(match[2]); year = Number(match[3]);
        }
    }
    if (!month) {
        match = raw.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
        if (match) {
            year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
        }
    }
    const timeMatch = raw.match(/(?:T|\s)(\d{1,2}):(\d{2})(?::\d{2})?/);
    if (timeMatch) {
        hours = Number(timeMatch[1]);
        minutes = Number(timeMatch[2]);
    }
    let parts = siyuanFormatModifiedParts(year, month, day, hours, minutes);
    if (!parts) {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) {
            parts = siyuanFormatModifiedParts(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate(),
                parsed.getHours(), parsed.getMinutes());
        }
    }
    return parts ? {date: parts.date, time: parts.time, raw} : null;
};

const siyuanFormatCommentDate = (value) => {
    const raw = String(value || "").trim();
    if (!raw) {
        return "";
    }
    const parsed = siyuanParseModifiedDate(raw);
    if (!parsed) {
        return raw;
    }
    const match = raw.match(/(?:T|\s)(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    const time = parsed.time || (match ? `${String(match[1]).padStart(2, "0")}:${match[2]}` : "00:00");
    const seconds = match?.[3] ? String(match[3]).padStart(2, "0") : "00";
    return `${parsed.date} ${time}:${seconds}`;
};

const siyuanReadMetaDate = (sourceDoc, selectors) => {
    for (const selector of selectors) {
        const element = sourceDoc.querySelector(selector);
        const value = (element?.getAttribute("content") || element?.getAttribute("datetime") ||
            element?.textContent || "").trim();
        if (value) {
            return value;
        }
    }
    return "";
};

const siyuanReadJsonLdDate = (sourceDoc, field) => {
    const findDate = (value) => {
        if (!value || "object" !== typeof value) {
            return "";
        }
        if ("string" === typeof value[field]) {
            return value[field];
        }
        if (Array.isArray(value)) {
            for (const item of value) {
                const found = findDate(item);
                if (found) {
                    return found;
                }
            }
            return "";
        }
        for (const item of Object.values(value)) {
            const found = findDate(item);
            if (found) {
                return found;
            }
        }
        return "";
    };
    for (const script of sourceDoc.querySelectorAll('script[type="application/ld+json"]')) {
        try {
            const value = findDate(JSON.parse(script.textContent));
            if (value) {
                return String(value).trim();
            }
        } catch (error) {
            // 忽略无效 JSON-LD
        }
    }
    return "";
};

const siyuanFormatPageDate = (raw) => {
    const parsed = siyuanParseModifiedDate(raw);
    return parsed
        ? {value: parsed.time ? `${parsed.date} ${parsed.time}` : parsed.date, date: parsed.date, time: parsed.time}
        : {value: raw, date: "", time: ""};
};

const siyuanGetClipPageInfo = () => {
    const canonical = document.querySelector('link[rel="canonical"]')?.href || "";
    const ogUrl = document.querySelector('meta[property="og:url"]')?.content || "";
    const metaPageId = document.querySelector(
        'meta[name="ajs-page-id"], meta[name="confluence-page-id"], meta[name="page-id"]')?.getAttribute("content") || "";
    const aliases = siyuanBuildClipAliases({
        url: window.location.href,
        canonicalUrl: canonical,
        ogUrl,
        pageId: metaPageId,
    });
    return {
        url: window.location.href,
        canonicalUrl: canonical,
        ...aliases,
    };
};

const siyuanReadPageDates = (sourceDoc) => {
    const empty = {
        lastModified: "", lastModifiedDate: "", lastModifiedTime: "", lastModifiedBy: "", lastModifiedRaw: "",
        created: "", createdDate: "", createdTime: "", createdBy: "", createdRaw: "",
    };
    if (!sourceDoc?.querySelector) {
        return empty;
    }
    let modifiedRaw = "";
    let modifiedBy = "";
    let createdRaw = "";
    let createdBy = "";
    const pageMetadata = sourceDoc.querySelector(".page-metadata, #page-metadata");
    if (pageMetadata) {
        modifiedRaw = (pageMetadata.querySelector(".last-modified")?.textContent || "").trim();
        createdBy = (pageMetadata.querySelector(".author")?.textContent || "").replace(/\s+/g, " ").trim();
        modifiedBy = (pageMetadata.querySelector(".editor a, .editor")?.textContent || "").trim();
        const metadataText = (pageMetadata.querySelector(".page-metadata-modification-info")?.textContent || "")
            .replace(/\s+/g, " ").trim();
        const isModified = /修改于|最后修改|modified|updated|edited/i.test(metadataText) ||
            !!pageMetadata.querySelector(".editor");
        if (!isModified) {
            // 仅显示“创建于”时，页面上的日期就是创建日期。
            createdRaw = modifiedRaw;
            if (!modifiedBy) {
                modifiedBy = createdBy;
            }
        }
    }
    if (!modifiedRaw) {
        modifiedRaw = siyuanReadMetaDate(sourceDoc, [
            'meta[property="article:modified_time"]',
            'meta[property="og:updated_time"]',
            'meta[name="last-modified"]',
            'meta[http-equiv="last-modified"]',
            'meta[itemprop="dateModified"]',
            'time[itemprop="dateModified"]',
            '[itemprop="dateModified"]',
        ]) || siyuanReadJsonLdDate(sourceDoc, "dateModified");
        if (!modifiedRaw) {
            const protocol = sourceDoc.defaultView?.location?.protocol || "";
            if ("http:" === protocol || "https:" === protocol) {
                modifiedRaw = sourceDoc.lastModified || "";
            }
        }
    }
    if (!createdRaw) {
        createdRaw = siyuanReadMetaDate(sourceDoc, [
            'meta[property="article:published_time"]',
            'meta[name="publish-date"]',
            'meta[name="pubdate"]',
            'meta[itemprop="datePublished"]',
            'time[itemprop="datePublished"]',
            '[itemprop="datePublished"]',
        ]) || siyuanReadJsonLdDate(sourceDoc, "datePublished");
        if (!createdBy) {
            createdBy = siyuanReadMetaDate(sourceDoc, ['meta[name="author"]', 'meta[property="article:author"]']);
        }
    }
    if (!modifiedRaw && !createdRaw) {
        return empty;
    }
    const modified = siyuanFormatPageDate(modifiedRaw);
    const created = siyuanFormatPageDate(createdRaw);
    return {
        lastModified: modified.value,
        lastModifiedDate: modified.date,
        lastModifiedTime: modified.time,
        lastModifiedBy: modifiedBy.replace(/\s+/g, " ").trim(),
        lastModifiedRaw: modifiedRaw,
        created: created.value,
        createdDate: created.date,
        createdTime: created.time,
        createdBy: createdBy.replace(/\s+/g, " ").trim(),
        createdRaw,
    };
};


// 页面元数据、点赞和标签不属于正文；评论单独整理，先整体移出正文抽取范围。
const SIYUAN_CONFLUENCE_CHROME_SELECTORS = [
    ".page-metadata",
    "#page-metadata",
    "#likes-and-labels-container",
    "#likes-section",
    "#labels-section",
    "#comments-section",
    "#comments-actions",
    "#tfac-macro-inserter-container",
    ".tf-inline-btn-container",
    ".tf-inline-filter",
];

const siyuanCleanConfluenceChrome = (doc) => {
    if (!siyuanIsConfluenceDocument(doc)) {
        return;
    }
    SIYUAN_CONFLUENCE_CHROME_SELECTORS.forEach((selector) => {
        doc.querySelectorAll(selector).forEach((element) => element.remove());
    });
};

const siyuanCleanCommentContent = (root) => {
    root.querySelectorAll("*").forEach((element) => {
        const keep = "IMG" === element.tagName ? ["src", "alt", "title"] :
            ("A" === element.tagName ? ["href", "title"] : []);
        Array.from(element.attributes).forEach((attr) => {
            if (!keep.includes(attr.name)) {
                element.removeAttribute(attr.name);
            }
        });
    });
    // 去掉仅用于承载样式的 span，避免内核生成 {: style=...}。
    root.querySelectorAll("span").forEach((span) => span.replaceWith(...Array.from(span.childNodes)));
};

const SIYUAN_SOP_HEADINGS = new Set(["场景", "处理方法", "注意事项"]);

const siyuanPromoteSopHeadings = (root) => {
    root.querySelectorAll("p, div, section").forEach((element) => {
        if (element.closest("table, pre, code, li, ul, ol, blockquote")) {
            return;
        }
        if (element.querySelector("img, a, table, ul, ol, li, pre, code")) {
            return;
        }
        const text = (element.textContent || "").replace(/\s+/g, " ").trim().replace(/[：:]$/, "");
        if (!SIYUAN_SOP_HEADINGS.has(text)) {
            return;
        }
        const heading = (root.ownerDocument || root).createElement("h2");
        heading.textContent = text;
        element.replaceWith(heading);
    });
};

const siyuanAppendConfluenceComments = (sourceDoc, target) => {
    if (!siyuanIsConfluenceDocument(sourceDoc)) {
        return 0;
    }
    const comments = Array.from(sourceDoc.querySelectorAll("#comments-section .comment"))
        .filter((comment) => comment.querySelector(".comment-content"));
    if (0 === comments.length) {
        return 0;
    }

    const doc = target.ownerDocument;
    const heading = doc.createElement("h2");
    heading.textContent = "评论";
    target.appendChild(heading);

    const authorLabels = new Map();
    let authorIndex = 0;
    const anonymizeAuthor = (key) => {
        if (!authorLabels.has(key)) {
            authorLabels.set(key, `用户${++authorIndex}`);
        }
        return authorLabels.get(key);
    };

    comments.forEach((comment) => {
        const author = (comment.querySelector(".comment-header .author")?.textContent || "")
            .replace(/\s+/g, " ").trim().replace(/\s*发表[:：]?\s*$/, "");
        const username = comment.querySelector(".comment-user-logo [data-username]")?.getAttribute("data-username") || "";
        const dateElement = comment.querySelector(".comment-date");
        const dateLink = dateElement?.querySelector("a");
        const date = siyuanFormatCommentDate(dateLink?.getAttribute("title") ||
            dateElement?.getAttribute("title") || dateElement?.textContent || "");
        const sourceContent = comment.querySelector(".comment-content");
        const content = sourceContent.cloneNode(true);
        const sourceImages = sourceContent.querySelectorAll("img");
        content.querySelectorAll("img").forEach((image, index) => {
            const source = sourceImages[index]?.src;
            if (source) {
                image.setAttribute("src", source);
            }
        });
        content.querySelectorAll(".comment-actions, .comment-user-logo, script, style")
            .forEach((element) => element.remove());
        siyuanCleanCommentContent(content);

        const authorLabel = (username || author) ? anonymizeAuthor(username || author) : "匿名";
        const meta = doc.createElement("h3");
        meta.textContent = [authorLabel, date].filter(Boolean).join(" · ");
        target.appendChild(meta);
        target.appendChild(content);
    });
    return comments.length;
};

function adaptMSN(tempDoc) {
    if (tempDoc.documentURI.indexOf("msn.cn") !== -1) {
        // 删除掉其他不相关文章
        const articles = tempDoc.querySelectorAll(".consumption-page-gridarea_content");
        articles.forEach((article) => {
            const shadowHost = article.querySelector("views-header-wc");
            if (!shadowHost) {
                return;
            }
            if (!shadowHost.shadowRoot) {
                return;
            }

            const titleEle = shadowHost.shadowRoot.querySelector("h1");
            if (!titleEle) {
                return;
            }

            if (titleEle.innerText.indexOf(tempDoc.title) === -1) {
                article.remove();
            }
        });

        // 将 Shadow DOM 展开
        const shadowHosts = tempDoc.querySelectorAll("cp-article");
        shadowHosts.forEach((element) => {
            const shadowRoot = element.shadowRoot;
            if (!shadowRoot) {
                return;
            }

            const slots = shadowRoot.querySelectorAll("slot");
            slots.forEach((slot) => {
                const slotName = slot.getAttribute("name");
                element.querySelectorAll(`[slot="${slotName}"]`).forEach((slotElement) => {
                    const imgEle = slotElement.querySelector("cp-article-image");
                    if (!imgEle) {
                        return;
                    }
                    const imgShadowRoot = imgEle.shadowRoot;
                    if (!imgShadowRoot) {
                        return;
                    }
                    const imgs = imgShadowRoot.querySelectorAll("img");
                    if (!imgs || imgs.length === 0) {
                        return;
                    }
                    slotElement.innerHTML = "";
                    imgs.forEach((img) => {
                        slotElement.appendChild(img.cloneNode(true));
                    });
                    slot.innerHTML = slotElement.innerHTML;
                });
            });

            const shadowContent = shadowRoot.innerHTML;
            const newDiv = tempDoc.createElement("div");
            newDiv.innerHTML = shadowContent;
            element.parentNode.replaceChild(newDiv, element);
        });
    }
}

// Readability 前处理 https://github.com/siyuan-note/siyuan/issues/13306
async function siyuanGetCloneNode(tempDoc) {
    let items;
    try {
        items = await new Promise((resolve, reject) => {
            chrome.storage.sync.get(siyuanStorageDefaultsFor(SIYUAN_EXP_STORAGE_KEYS), (result) => {
                if (chrome.runtime.lastError) {
                    reject(chrome.runtime.lastError);
                } else {
                    resolve(result);
                }
            });
        });
    } catch (error) {
        console.error("获取失败，错误信息：", error);
        items = siyuanStorageDefaultsFor(SIYUAN_EXP_STORAGE_KEYS);
    }

    // 适配 MSN 页面 https://github.com/siyuan-note/siyuan/issues/14197
    adaptMSN(tempDoc);

    if (items.expBold) {
        // 替换粗体样式为内核可识别 <b> 标签 https://github.com/siyuan-note/siyuan/issues/13306
        siyuanProcessBoldStyle(tempDoc);
    }

    if (items.expItalic) {
        // 替换斜体样式为内核可识别 <i> 标签 https://github.com/siyuan-note/siyuan/issues/13306
        siyuanProcessItalicStyle(tempDoc);
    }

    if (items.expUnderline) {
        // 替换下划线样式为内核可识别 <u> 标签
        siyuanProcessUnderlineStyle(tempDoc);
    }

    if (items.expRemoveImgLink) {
        // 移除图片链接 https://github.com/siyuan-note/siyuan/issues/13941
        siyuanRemoveImgLink(tempDoc);
    }

    if (items.expSpan) {
        // 网页换行用 span 样式 word-break 的特殊处理 https://github.com/siyuan-note/siyuan/issues/13195
        // 处理会换行的 span 后添加 <br>，让内核能识别到换行
        siyuanSpansAddBr(tempDoc);
    }

    // 合并嵌套的标签
    simplifyNestedTags(tempDoc, "STRONG");
    simplifyNestedTags(tempDoc, "B");
    simplifyNestedTags(tempDoc, "I");
    simplifyNestedTags(tempDoc, "EM");

    // 如果公式被嵌套包裹，则去掉外层包裹 https://github.com/siyuan-note/siyuan/issues/14382
    const mathElements = tempDoc.querySelectorAll(".ztext-math");
    mathElements.forEach((mathElement) => {
        const mathParent = mathElement.parentElement;
        if (mathParent && ["B", "STRONG", "I", "EM"].includes(mathParent.tagName)) {
            const parent = mathParent;
            while (parent.firstChild) {
                parent.parentNode.insertBefore(parent.firstChild, parent);
            }
            parent.remove();
        }
    });

    // 如果行级标签包含了块级标签，则将该行级标签改为 div
    fixInvalidNesting(tempDoc);

    const drawioMeasurements = siyuanMeasureDrawioLabels(document);
    const clonedDoc = document.cloneNode(true);
    siyuanNormalizePictureImages(clonedDoc, document.baseURI, Array.from(document.querySelectorAll("img")));
    siyuanCleanConfluenceChrome(clonedDoc);
    await siyuanConvertDrawioDiagrams(clonedDoc, drawioMeasurements);
    return clonedDoc;
}

/**
 * 修复 HTML 结构：将包含块级元素的行级标签改为 div
 * @param {Document|Element} doc - 需要处理的 DOM 文档或元素节点
 */
function fixInvalidNesting(doc) {
    const inlineTags = ["span", "strong", "b", "i", "em", "a"];
    // 注意：code 建议移出行内标签列表，因为它通常被视为行内元素
    const blockTags = [
        "div",
        "p",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "ul",
        "ol",
        "li",
        "table",
        "tr",
        "td",
        "th",
        "blockquote",
        "section",
        "article",
    ];

    const ownerDocument = doc.ownerDocument || doc;
    const inlineSelector = inlineTags.join(",");
    const blockSelector = blockTags.join(",");

    // 标题元素只能包含行内内容，先将第一个块级后代及其后续内容移到标题外
    const invalidHeadings = Array.from(doc.querySelectorAll("h1, h2, h3, h4, h5, h6"))
        .filter((heading) => heading.querySelector(blockSelector));
    invalidHeadings.forEach((heading) => {
        const firstBlock = heading.querySelector(blockSelector);
        if (!firstBlock || !heading.parentNode) {
            return;
        }

        const range = ownerDocument.createRange();
        range.selectNodeContents(heading);
        range.setEndBefore(firstBlock);

        const normalizedHeading = heading.cloneNode(false);
        normalizedHeading.appendChild(range.extractContents());

        const trailingContent = ownerDocument.createDocumentFragment();
        while (heading.firstChild) {
            trailingContent.appendChild(heading.firstChild);
        }

        const parent = heading.parentNode;
        parent.insertBefore(normalizedHeading, heading);
        parent.insertBefore(trailingContent, heading);
        heading.remove();
    });

    // 1. 获取所有可能是行内的元素
    const allInlines = Array.from(doc.querySelectorAll(inlineSelector));

    // 2. 过滤出真正包含块级子元素的行内元素
    // 使用 reverse() 从 DOM 树的最深层开始处理，防止父级先被替换导致子级丢失
    const targets = allInlines.filter((el) => el.querySelector(blockSelector)).reverse();

    targets.forEach((oldEl) => {
        // 再次检查 oldEl 是否还在 DOM 树中（防止在之前的循环中已被父级替换）
        if (!oldEl.parentNode) return;

        const newDiv = ownerDocument.createElement("div");

        // 复制属性
        for (const attr of oldEl.attributes) {
            newDiv.setAttribute(attr.name, attr.value);
        }

        // 转移子节点
        while (oldEl.firstChild) {
            newDiv.appendChild(oldEl.firstChild);
        }

        // 替换
        oldEl.parentNode.replaceChild(newDiv, oldEl);
    });
}

const setMathJaxDataFormula = () => {
    return new Promise((resolve) => {
        const script = document.createElement("script");
        script.src = chrome.runtime.getURL("lib/mathjax.js");
        (document.head || document.documentElement).appendChild(script);

        const cleanUp = () => {
            try {
                script.remove();
            } catch (e) {
            }
            resolve();
        };

        script.onload = cleanUp;
        script.onerror = () => {
            console.warn("MathJax load failed");
            cleanUp();
        };
    });
};

const siyuanGetClipSettings = async () => {
    const items = await siyuanLoadStorageSettings();
    return { ...items, ...siyuanGetActiveSavePathSettings(items) };
};

/** @returns {Promise<object | null>} 配置与内核均就绪时返回 settings */
const siyuanEnsureClipReady = async () => {
    const items = await siyuanGetClipSettings();

    let result;
    try {
        result = await chrome.runtime.sendMessage({
            func: "check-kernel",
            data: {
                ip: items.ip,
                token: items.token,
                notebook: items.notebook,
                savePathTemplate: items.savePathTemplate,
                databaseID: items.selectedDatabaseID,
                databaseBlockID: items.selectedDatabaseBlockID,
                databaseTemplateID: items.selectedDatabaseTemplateID,
            },
        });
    } catch (e) {
        result = {ok: false, error: "tip_siyuan_kernel_unavailable"};
    }

    if (!result.ok) {
        void siyuanShowTipByKey(result.error);
        return null;
    }

    return items;
};

// 表格单元格含段落、列表或合并单元格时，内核会生成思源专有的单元格 IAL（{: table-cell-rich=...}），
// 通用 Markdown 中会原样显示。这里把单元格拍平成纯行内内容，并拆开合并单元格。
const SIYUAN_TABLE_BULLETS = ["•", "◦", "▪", "·"];

const siyuanTableAppendBreak = (target, doc) => {
    if (!target.lastChild) {
        return;
    }
    const last = target.lastChild;
    if (last.nodeType === Node.ELEMENT_NODE && "BR" === last.tagName) {
        return;
    }
    target.appendChild(doc.createElement("br"));
};

const siyuanTableCollectList = (list, target, doc, depth) => {
    const ordered = "OL" === list.tagName;
    let index = 1;
    Array.from(list.children).forEach((item) => {
        if ("LI" !== item.tagName) {
            return;
        }
        // Confluence 用空 <li> 包裹一层 <ul> 做缩进，这种空项不产生符号和换行。
        const hasDirectContent = Array.from(item.childNodes).some((child) => {
            if (child.nodeType === Node.TEXT_NODE) {
                return "" !== child.nodeValue.trim();
            }
            return child.nodeType === Node.ELEMENT_NODE && !["UL", "OL"].includes(child.tagName);
        });
        if (hasDirectContent) {
            const marker = ordered ? `${index++}. ` : `${SIYUAN_TABLE_BULLETS[depth % SIYUAN_TABLE_BULLETS.length]} `;
            target.appendChild(doc.createTextNode(marker));
            Array.from(item.childNodes).forEach((child) => {
                if (child.nodeType === Node.ELEMENT_NODE && ["UL", "OL"].includes(child.tagName)) {
                    return;
                }
                siyuanTableCollectInline(child, target, doc, depth);
            });
            siyuanTableAppendBreak(target, doc);
        }
        // 没有正文的列表项只是缩进容器，子列表沿用当前层级。
        const nestedDepth = hasDirectContent ? depth + 1 : depth;
        Array.from(item.children).forEach((child) => {
            if (["UL", "OL"].includes(child.tagName)) {
                siyuanTableCollectList(child, target, doc, nestedDepth);
            }
        });
    });
};

const siyuanTableCollectNestedTable = (table, target, doc) => {
    Array.from(table.rows).forEach((row) => {
        siyuanTableAppendBreak(target, doc);
        target.appendChild(doc.createTextNode(
            Array.from(row.cells).map((cell) => cell.textContent.replace(/\s+/g, " ").trim()).join(" | ")));
    });
};

const siyuanTableCollectInline = (node, target, doc, depth) => {
    if (node.nodeType === Node.TEXT_NODE) {
        const text = node.nodeValue.replace(/[ \t\r\n\f\v\u00a0]+/g, " ");
        if (text) {
            target.appendChild(doc.createTextNode(text));
        }
        return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
        return;
    }
    const tagName = node.tagName;
    if ("BR" === tagName) {
        target.appendChild(doc.createElement("br"));
        return;
    }
    if ("IMG" === tagName) {
        const image = doc.createElement("img");
        ["src", "alt", "title"].forEach((name) => {
            if (node.hasAttribute(name)) {
                image.setAttribute(name, node.getAttribute(name));
            }
        });
        target.appendChild(image);
        return;
    }
    if ("TABLE" === tagName) {
        siyuanTableCollectNestedTable(node, target, doc);
        siyuanTableAppendBreak(target, doc);
        return;
    }
    if ("PRE" === tagName) {
        node.textContent.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").forEach((line, index) => {
            if (0 < index) {
                target.appendChild(doc.createElement("br"));
            }
            const code = doc.createElement("code");
            code.textContent = line;
            target.appendChild(code);
        });
        siyuanTableAppendBreak(target, doc);
        return;
    }
    if (["UL", "OL"].includes(tagName)) {
        siyuanTableCollectList(node, target, doc, depth);
        siyuanTableAppendBreak(target, doc);
        return;
    }
    if (["P", "DIV", "SECTION", "ARTICLE", "HEADER", "FOOTER", "FIGURE", "FIGCAPTION", "BLOCKQUOTE",
        "ADDRESS", "DL", "DT", "DD", "CAPTION", "H1", "H2", "H3", "H4", "H5", "H6"].includes(tagName)) {
        node.childNodes.forEach((child) => siyuanTableCollectInline(child, target, doc, depth));
        siyuanTableAppendBreak(target, doc);
        return;
    }
    if (["A", "B", "STRONG", "EM", "I", "U", "CODE", "SPAN", "SUB", "SUP", "MARK", "SMALL",
        "DEL", "INS", "S"].includes(tagName)) {
        const element = doc.createElement(tagName.toLowerCase());
        if ("A" === tagName) {
            ["href", "title"].forEach((name) => {
                if (node.hasAttribute(name)) {
                    element.setAttribute(name, node.getAttribute(name));
                }
            });
        }
        node.childNodes.forEach((child) => siyuanTableCollectInline(child, element, doc, depth));
        target.appendChild(element);
        return;
    }
    node.childNodes.forEach((child) => siyuanTableCollectInline(child, target, doc, depth));
};

const siyuanTableTrimCellFragment = (fragment) => {
    const isBreak = (node) => node && node.nodeType === Node.ELEMENT_NODE && "BR" === node.tagName;
    Array.from(fragment.childNodes).forEach((node) => {
        if (node.nodeType !== Node.TEXT_NODE) {
            return;
        }
        const prev = node.previousSibling;
        const next = node.nextSibling;
        const atStart = !prev;
        const atEnd = !next;
        const afterBreak = isBreak(prev);
        const beforeBreak = isBreak(next);
        const prevSpace = prev && prev.nodeType === Node.TEXT_NODE && /[ \u00a0]$/.test(prev.nodeValue);
        const nextSpace = next && next.nodeType === Node.TEXT_NODE && /^[ \u00a0]/.test(next.nodeValue);
        if ("" === node.nodeValue.trim()) {
            if (atStart || atEnd || afterBreak || beforeBreak || prevSpace || nextSpace) {
                fragment.removeChild(node);
            } else {
                node.nodeValue = " ";
            }
            return;
        }
        if (atStart || afterBreak || prevSpace) {
            node.nodeValue = node.nodeValue.replace(/^[ \u00a0]+/, "");
        }
        if (atEnd || beforeBreak || nextSpace) {
            node.nodeValue = node.nodeValue.replace(/[ \u00a0]+$/, "");
        }
        if ("" === node.nodeValue) {
            fragment.removeChild(node);
        }
    });
    Array.from(fragment.childNodes).forEach((node) => {
        if (isBreak(node) && isBreak(node.previousSibling)) {
            fragment.removeChild(node);
        }
    });
};

const siyuanFlattenTableCell = (cell, doc) => {
    const fragment = doc.createDocumentFragment();
    cell.childNodes.forEach((child) => siyuanTableCollectInline(child, fragment, doc, 0));
    while (fragment.firstChild && fragment.firstChild.nodeType === Node.ELEMENT_NODE && "BR" === fragment.firstChild.tagName) {
        fragment.removeChild(fragment.firstChild);
    }
    while (fragment.lastChild && fragment.lastChild.nodeType === Node.ELEMENT_NODE && "BR" === fragment.lastChild.tagName) {
        fragment.removeChild(fragment.lastChild);
    }
    siyuanTableTrimCellFragment(fragment);
    cell.replaceChildren(fragment);
    Array.from(cell.attributes).forEach((attr) => cell.removeAttribute(attr.name));
};

// 合并单元格无法用 GFM 表格表达，拆成等宽网格：内容保留在起始格，被覆盖的格子留空。
const siyuanUnmergeTableSpans = (table, doc) => {
    const rows = Array.from(table.rows);
    const headerRows = rows.map((row) => null !== row.closest("thead"));
    const layout = rows.map(() => []);
    const occupied = new Set();
    let width = 0;
    rows.forEach((row, rowIndex) => {
        let columnIndex = 0;
        Array.from(row.cells).forEach((cell) => {
            while (occupied.has(`${rowIndex}:${columnIndex}`)) {
                columnIndex++;
            }
            const colspan = Math.max(1, Number.parseInt(cell.getAttribute("colspan") || "1", 10) || 1);
            const rowspan = Math.max(1, Number.parseInt(cell.getAttribute("rowspan") || "1", 10) || 1);
            layout[rowIndex][columnIndex] = cell;
            width = Math.max(width, columnIndex + colspan);
            for (let dr = 0; dr < rowspan; dr++) {
                for (let dc = 0; dc < colspan; dc++) {
                    occupied.add(`${rowIndex + dr}:${columnIndex + dc}`);
                    width = Math.max(width, columnIndex + dc + 1);
                }
            }
            columnIndex += colspan;
        });
    });

    const appendSection = (header) => {
        const section = doc.createElement(header ? "thead" : "tbody");
        rows.forEach((row, rowIndex) => {
            if (headerRows[rowIndex] !== header) {
                return;
            }
            const tr = doc.createElement("tr");
            for (let columnIndex = 0; columnIndex < width; columnIndex++) {
                tr.appendChild(layout[rowIndex][columnIndex] || doc.createElement(header ? "th" : "td"));
            }
            section.appendChild(tr);
        });
        if (0 < section.children.length) {
            table.appendChild(section);
        }
    };

    table.replaceChildren();
    appendSection(true);
    appendSection(false);
};

const siyuanNormalizeTables = (root) => {
    const doc = root.ownerDocument;
    root.querySelectorAll("table").forEach((table) => {
        const caption = table.caption;
        if (caption?.textContent.trim() && table.parentNode) {
            const paragraph = doc.createElement("p");
            Array.from(caption.childNodes).forEach((child) => paragraph.appendChild(child.cloneNode(true)));
            table.parentNode.insertBefore(paragraph, table);
        }
        siyuanUnmergeTableSpans(table, doc);
        table.querySelectorAll("th, td").forEach((cell) => siyuanFlattenTableCell(cell, doc));
        table.querySelectorAll("colgroup").forEach((group) => group.remove());
        Array.from(table.attributes).forEach((attr) => table.removeAttribute(attr.name));
    });
};

// 图片的宽高和行内样式会被内核写成 {: style=...}，原始显示尺寸不属于正文内容。
const SIYUAN_IMAGE_PRESENTATION_ATTRIBUTES = ["width", "height", "style", "border", "align", "hspace", "vspace"];

const siyuanCleanImageAttributes = (root) => {
    root.querySelectorAll("img").forEach((image) => {
        SIYUAN_IMAGE_PRESENTATION_ATTRIBUTES.forEach((name) => image.removeAttribute(name));
    });
};

const siyuanSendUpload = async (tempElement, tabId, srcUrl, type, article, href, clipItems, options = {}) => {
    siyuanNormalizePictureImages(tempElement, document.baseURI);
    siyuanCleanImageAttributes(tempElement);
    siyuanNormalizeTables(tempElement);
    const items = clipItems || (await siyuanGetClipSettings());

    if (type !== "article") {
        void siyuanShowTipByKey("tip_clipping");
    }

    let srcList = [];
    if (srcUrl) {
        srcList.push(srcUrl);
    }
    const images = tempElement.querySelectorAll("img");
    images.forEach((item) => {
        let src = item.getAttribute("src");
        if (!src || src.startsWith("data:")) {
            // 内联 data URI 图片由内核直接转为资源，无需在此下载上传。
            return;
        }

        const itemClassName = String(item.className || "");
        if (itemClassName.includes("emoji") && "" !== item.getAttribute("alt")) {
            // 图片 Emoji 直接使用 alt https://github.com/siyuan-note/siyuan/issues/13342
            return;
        }

        // 处理使用 data-original 属性的情况 https://github.com/siyuan-note/siyuan/issues/11826
        let dataOriginal = item.getAttribute("data-original");
        if (dataOriginal && !dataOriginal.startsWith("/")) {
            if (!src || !src.endsWith(".gif")) {
                src = dataOriginal;
            }
        }

        if ("https:" === window.location.protocol) {
            if (src.startsWith("http:")) {
                src = src.replace("http:", "https:");
            } else if (src.startsWith("//")) {
                src = "https:" + src;
            }
            item.setAttribute("src", src);
        }

        if (-1 < itemClassName.indexOf("ztext-gif") && -1 < src.indexOf("zhimg.com")) {
            // 处理知乎动图
            src = src.replace(".jpg", ".webp");
        }

        srcList.push(src);
    });

    let files = {};
    srcList = [...new Set(srcList)];

    if (!items.assets) {
        // 不剪藏资源文件 https://github.com/siyuan-note/siyuan/issues/12583
        srcList = [];
    }

    let fetchFileErr = false;
    let filesSize = 0;
    for (let i = 0; i < srcList.length; i++) {
        let src = srcList[i];
        void siyuanShowTipByKey("tip_clip_img", undefined, (msg) => `${msg} [${i}/${srcList.length}]...`);
        let response;
        try {
            // Wikipedia 使用图片原图 https://github.com/siyuan-note/siyuan/issues/11640
            if (-1 !== src.indexOf("wikipedia/commons/thumb/")) {
                let idx = src.lastIndexOf(".");
                let ext = src.substring(idx);
                if (0 < src.indexOf(".svg.png")) {
                    ext = ".svg";
                }
                idx = src.indexOf(ext + "/");
                if (0 < idx) {
                    src = src.substring(0, idx + ext.length);
                    src = src.replace("/commons/thumb/", "/commons/");
                }
            }
            response = await fetch(src, {
                headers: {
                    accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
                    "sec-fetch-dest": "image",
                },
            });
        } catch (e) {
            console.warn("fetch [" + src + "] failed", e);
            fetchFileErr = true;
            continue;
        }
        if (!response.ok) {
            console.warn("fetch [" + src + "] HTTP " + response.status);
            fetchFileErr = true;
            continue;
        }
        const image = await response.blob();
        const data = await siyuanConvertBlobToBase64(image);
        files[escape(src)] = {
            type: image.type,
            data: data,
        };

        filesSize += data.length;
        if (1000 * 1000 * 60 < filesSize) {
            // 下载图片总大小超过 60MB 时走内核剪藏
            fetchFileErr = true;
            files = {};
            console.warn("Total image size exceeds 60MB, fallback to kernel netImg2LocalAssets");
            break;
        }
    }

    let title = article && article.title ? article.title : document.title || "";
    let siteName = article && article.siteName ? article.siteName : "";
    let excerpt = article && article.excerpt ? article.excerpt : "";
    let url = href || window.location.href;
    const clipPageInfo = siyuanGetClipPageInfo();

    const msgJSON = {
        fetchFileErr,
        files: files,
        dom: tempElement.innerHTML,
        api: items.ip,
        token: items.token,
        savePathMode: items.savePathMode,
        notebook: items.notebook,
        parentDoc: items.parentDoc,
        savePathTemplate: items.savePathTemplate,
        tags: items.tags,
        assets: items.assets,
        tip: items.showTip,
        title: title,
        siteName: siteName,
        excerpt: excerpt,
        lastModified: article?.lastModified || "",
        lastModifiedDate: article?.lastModifiedDate || "",
        lastModifiedTime: article?.lastModifiedTime || "",
        lastModifiedBy: article?.lastModifiedBy || "",
        lastModifiedRaw: article?.lastModifiedRaw || "",
        created: article?.created || "",
        createdDate: article?.createdDate || "",
        createdTime: article?.createdTime || "",
        createdBy: article?.createdBy || "",
        createdRaw: article?.createdRaw || "",
        clipUrl: clipPageInfo.primary || siyuanNormalizeClipUrl(url),
        clipAliases: clipPageInfo.aliases || [],
        clipCanonical: clipPageInfo.canonical || "",
        clipPageId: clipPageInfo.pageId || "",
        skipClipRecord: !!options.skipClipRecord,
        recordClipHistory: items.recordClipHistory !== false,
        writeClipAttributes: items.writeClipAttributes !== false,
        listDocTree: items.expListDocTree,
        href: url,
        type,
        tabId,
        selectedDatabaseID: items.selectedDatabaseID,
        selectedDatabaseBlockID: items.selectedDatabaseBlockID,
        selectedDatabaseViewID: items.selectedDatabaseViewID,
        selectedDatabaseTemplateID: items.selectedDatabaseTemplateID,
    };
    if (srcList.length > 0) {
        void siyuanShowTipByKey("tip_clipping");
    }
    chrome.runtime.sendMessage({func: "upload-copy", data: msgJSON});
};

const copyToClipboard = async (textToCopy) => {
    // 修复无焦点的未捕获异常：https://github.com/siyuan-note/siyuan/issues/13208
    await new Promise((resolve) => requestAnimationFrame(resolve));

    if (navigator.clipboard && window.isSecureContext) {
        try {
            return await navigator.clipboard.writeText(textToCopy);
        } catch (error) {
            //console.warn('Failed to copy text: ', error);
        }
    }

    let textArea = document.createElement("textarea");
    textArea.value = textToCopy;
    textArea.style.position = "fixed";
    textArea.style.left = "-999999px";
    textArea.style.top = "-999999px";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    return new Promise((res, rej) => {
        document.execCommand("copy") ? res() : rej();
        textArea.remove();
    });
};

const siyuanGetReadability = async (tabId, options = {}) => {
    try {
        chrome.i18n.getMessage("tip_clipping");
    } catch (e) {
        await siyuanLangReady;
        const shouldRefresh = confirm(siyuanGetMessage("tip_first_time"));
        if (shouldRefresh) {
            window.location.reload();
        }
    }

    const clipSettings = await siyuanEnsureClipReady();
    if (!clipSettings) {
        return;
    }

    const pageDates = siyuanReadPageDates(document);
    void siyuanShowTipByKey("tip_clipping");

    try {
        // 处理 MathJax 公式 https://github.com/siyuan-note/siyuan/issues/13543
        await setMathJaxDataFormula();

        // 浏览器剪藏扩展剪藏某些网页代码块丢失注释 https://github.com/siyuan-note/siyuan/issues/5676
        document.querySelectorAll(".hljs-comment").forEach((item) => {
            item.classList.remove("hljs-comment");
            item.classList.add("hljs-cmt");
        });

        // 重构并合并 Readability 前处理 https://github.com/siyuan-note/siyuan/issues/13306
        await siyuanPrepareYuqueCards(document);
        const clonedDoc = await siyuanGetCloneNode(document);
        siyuanCleanZhihu(clonedDoc, document.URL);
        const yuqueImageSources = siyuanPrepareYuqueImages(document, clonedDoc);
        siyuanNormalizeYuqueCodeBlocks(clonedDoc);

        const article = new Readability(clonedDoc, {
            keepClasses: true,
            charThreshold: 16,
            debug: true,
        }).parse();
        if (!article?.content) {
            void siyuanShowTipByKey("tip_readability_failed", 7000);
            return;
        }
        Object.assign(article, pageDates);
        const tempElement = document.createElement("div");
        tempElement.innerHTML = article.content;
        siyuanPromoteSopHeadings(tempElement);
        siyuanRestoreYuqueImages(tempElement, yuqueImageSources);
        siyuanAppendConfluenceComments(document, tempElement);
        simplifyNestedTags(tempElement, "DIV");
        simplifyNestedTags(tempElement, "SPAN");
        simplifyNestedTags(tempElement, "SECTION");
        simplifyNestedTags(tempElement, "ARTICLE");
        simplifyNestedTags(tempElement, "P");
        // console.log(article)
        siyuanSendUpload(tempElement, tabId, undefined, "article", article, window.location.href, clipSettings, options);
    } catch (e) {
        console.error(e);
        siyuanShowTip(e.message, undefined, 7 * 1000);
    }
};
