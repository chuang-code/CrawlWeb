#!/usr/bin/env node

// 用 content.js 的抽取流程处理本地保存的网页，并调用思源内核转换成 Markdown。
// 用法：node tools/clip-local.js <page.html> [--out <dir>] [--api <url>] [--token <token>]
// 环境变量：SIYUAN_API、SIYUAN_TOKEN

const {readFileSync, writeFileSync, mkdirSync} = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {createContentDOM} = require("../tests/helpers/content-dom.js");

const DEFAULT_API = "http://127.0.0.1:6806";

function parseArgs(argv) {
    const options = {out: "clip-output", api: process.env.SIYUAN_API || DEFAULT_API, token: process.env.SIYUAN_TOKEN || ""};
    const files = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--out") options.out = argv[++i];
        else if (arg === "--api") options.api = argv[++i];
        else if (arg === "--token") options.token = argv[++i];
        else files.push(arg);
    }
    return {options, files};
}

async function extract(file) {
    const html = readFileSync(file, "utf8");
    const {window, messages} = createContentDOM({after() {}}, html, {url: pathToFileURL(file).href});
    window.fetch = async () => ({ok: false, status: 404});
    const startedAt = Date.now();
    try {
        await window.clipArticle(1);
        while (Date.now() - startedAt < 30000) {
            const message = messages.find(item => item.func === "upload-copy");
            if (message) {
                return message.data.dom;
            }
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        const tip = messages.find(item => item.func === "tip" || item.func === "tipKey");
        throw new Error(tip ? `${tip.func}: ${tip.msg}` : "提取超时");
    } finally {
        window.close();
    }
}

async function toMarkdown(api, token, dom, href) {
    const form = new FormData();
    form.append("dom", dom);
    form.append("notebook", "");
    form.append("href", href);
    form.append("tags", "");
    form.append("clipType", "article");
    form.append("assets", "false");
    const response = await fetch(api.replace(/\/+$/, "") + "/api/extension/copy", {
        method: "POST",
        headers: {Authorization: "Token " + token},
        body: form,
    });
    if (!response.ok) throw new Error(`内核返回 HTTP ${response.status}`);
    const result = await response.json();
    if (result.code !== 0) throw new Error(result.msg || "内核转换失败");
    return result.data.md;
}

async function copyAssets(api, token, markdown, outDir) {
    const pattern = /!\[[^\]]*\]\((assets\/[^)\s]+)\)/g;
    const names = new Set();
    for (const match of markdown.matchAll(pattern)) {
        try {
            names.add(decodeURIComponent(match[1]));
        } catch (error) {
            names.add(match[1]);
        }
    }
    let copied = 0;
    for (const relative of names) {
        const response = await fetch(api.replace(/\/+$/, "") + "/api/file/getFile", {
            method: "POST",
            headers: {Authorization: "Token " + token, "Content-Type": "application/json"},
            body: JSON.stringify({path: "data/" + relative}),
        });
        if (!response.ok || (response.headers.get("content-type") || "").includes("application/json")) {
            continue;
        }
        const target = path.join(outDir, relative);
        mkdirSync(path.dirname(target), {recursive: true});
        writeFileSync(target, Buffer.from(await response.arrayBuffer()));
        copied++;
    }
    return copied;
}

async function main() {
    const {options, files} = parseArgs(process.argv.slice(2));
    if (files.length === 0) {
        console.error("用法: node tools/clip-local.js <page.html> [--out <dir>] [--api <url>] [--token <token>]");
        process.exit(1);
    }
    for (const file of files) {
        const base = path.basename(file, path.extname(file));
        try {
            const dom = await extract(file);
            mkdirSync(options.out, {recursive: true});
            const htmlPath = path.join(options.out, base + ".extracted.html");
            writeFileSync(htmlPath, dom);
            const tables = (dom.match(/<table/g) || []).length;
            let summary = `HTML ${dom.length} 字符，表格 ${tables} 个 -> ${htmlPath}`;
            if (options.token) {
                const href = readFileSync(file, "utf8").match(/<base[^>]+href=["']([^"']+)/i)?.[1] || pathToFileURL(file).href;
                const markdown = await toMarkdown(options.api, options.token, dom, href);
                const mdPath = path.join(options.out, base + ".md");
                writeFileSync(mdPath, markdown);
                summary += `\nMarkdown ${markdown.length} 字符 -> ${mdPath}`;
                const copied = await copyAssets(options.api, options.token, markdown, options.out);
                if (0 < copied) {
                    summary += `\n资源文件 ${copied} 个 -> ${path.join(options.out, "assets")}`;
                }
            } else {
                summary += "\n未提供 SIYUAN_TOKEN，跳过 Markdown 转换";
            }
            console.log(summary);
        } catch (error) {
            console.error(base || file, "失败:", error.message);
        }
    }
}

void main();
