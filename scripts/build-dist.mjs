#!/usr/bin/env node

import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");

const runtimeFiles = [
    "manifest.json",
    "content.js",
    "background.js",
    "popup.js",
    "options.html",
    "popup.css",
    "settings.html",
    "settings.js",
    "settings.css",
    "records.html",
    "records.js",
    "records.css",
    "LICENSE",
];

const runtimeDirs = ["lib", "icons", "_locales"];

async function build() {
    await rm(dist, { recursive: true, force: true });
    await mkdir(dist, { recursive: true });

    for (const file of runtimeFiles) {
        await cp(path.join(root, file), path.join(dist, file));
    }
    for (const dir of runtimeDirs) {
        await cp(path.join(root, dir), path.join(dist, dir), { recursive: true });
    }

    const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
    delete manifest.browser_specific_settings;
    await writeFile(path.join(dist, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

    console.log(`Built ${path.relative(root, dist)}/ (${runtimeFiles.length} files, ${runtimeDirs.length} directories)`);
}

build().catch((error) => {
    console.error(error);
    process.exit(1);
});
