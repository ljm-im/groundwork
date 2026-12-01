import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseDesign, serializeDesign } from "../../src/core/design/model.ts";
import { fixtureSection, addLayer, rect, syntheticDesign } from "../scenarios.ts";
import { startChromium } from "./chromium.ts";
import { installPickers } from "./filePickers.ts";
import { withCurveMap } from "./curveMapFixture.ts";

type Draws = {
    map: number;
    section: number;
    terrain: number;
    grid: string;
    raster: number;
};

declare global {
    interface Window {
        initialAppearance?: { theme: string; mounted: boolean };
        appearanceDraws: Draws;
    }
}

function recordInitialAppearance(): void {
    const observer = new MutationObserver(() => {
        const theme = document.documentElement.dataset.theme;
        if (!theme) return;
        window.initialAppearance = { theme, mounted: !!document.querySelector("#app .topbar") };
        observer.disconnect();
    });
    observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["data-theme"] });
}

async function observeDraws(): Promise<void> {
    const draws: Draws = { map: 0, section: 0, terrain: 0, grid: "", raster: 0 };
    window.appearanceDraws = draws;
    const computeModule = "/src/app/state/terrainClient.ts";
    const { TerrainClient } = await import(computeModule) as typeof import("../../src/app/state/terrainClient.ts");
    const generate = TerrainClient.prototype.generate;
    TerrainClient.prototype.generate = function (...args) {
        draws.terrain++;
        return generate.apply(this, args);
    };

    const map = document.querySelector<HTMLCanvasElement>("#map")!.getContext("2d")!;
    const fill = map.fillRect.bind(map), image = map.drawImage;
    const rasters = new Map<CanvasImageSource, number>();
    map.fillRect = (x, y, w, h) => {
        if (x === 0 && y === 0) draws.map++;
        fill(x, y, w, h);
    };
    map.drawImage = (raster, ...args: number[]) => {
        draws.raster = rasters.get(raster) ?? rasters.size + 1;
        rasters.set(raster, draws.raster);
        Reflect.apply(image, map, [raster, ...args]);
    };

    const prototype = CanvasRenderingContext2D.prototype;
    const clear = prototype.clearRect, stroke = prototype.stroke;
    prototype.clearRect = function (...rect) {
        if (this.canvas.closest("#plots")) draws.section++;
        clear.apply(this, rect);
    };
    prototype.stroke = function (...args: [] | [Path2D]) {
        if (this.canvas.closest("#plots") && Math.abs(this.lineWidth - .7) < 1e-6) draws.grid = String(this.strokeStyle);
        Reflect.apply(stroke, this, args);
    };
}

function mapPixels(): { outside: string; center: string; left: string; } {
    const canvas = document.querySelector<HTMLCanvasElement>("#map")!;
    const context = canvas.getContext("2d")!;
    const pixel = (x: number, y: number): string => "#" + [...context.getImageData(x, y, 1, 1).data].slice(0, 3)
        .map(value => value.toString(16).padStart(2, "0")).join("");
    const midX = Math.floor(canvas.width / 2), y = Math.floor(canvas.height / 2) - 11;
    return { outside: pixel(2, 2), center: pixel(midX + 9, y), left: pixel(midX - 80, y) };
}

function colorsOutsideTokens(): string[] {
    const root = getComputedStyle(document.documentElement);
    const swatch = document.body.appendChild(document.createElement("span"));
    const allowed = new Set(["rgba(0, 0, 0, 0)", "none"]);
    for (const name of root) {
        if (!name.startsWith("--")) continue;
        const color = root.getPropertyValue(name).trim();
        if (!CSS.supports("color", color)) continue;
        swatch.style.color = color;
        allowed.add(getComputedStyle(swatch).color);
    }
    swatch.remove();

    const violations = new Set<string>();
    for (const element of document.querySelectorAll("#app, #app *")) {
        const style = getComputedStyle(element);
        if (!element.getClientRects().length || style.visibility !== "visible") continue;
        const properties = ["color", "background-color"];
        for (const side of ["top", "right", "bottom", "left"])
            if (parseFloat(style.getPropertyValue("border-" + side + "-width"))) properties.push("border-" + side + "-color");
        if (element.matches("svg.icon path")) properties.push("stroke");
        for (const property of properties) {
            const value = style.getPropertyValue(property);
            if (!allowed.has(value)) violations.add(element.tagName + (element.id ? "#" + element.id : "") + " " + property + " " + value);
        }
    }
    return [...violations];
}

export async function checkAppearance(url: string): Promise<void> {
    const design = syntheticDesign();
    design.sections.push(fixtureSection(design, { id: "A", label: "剖面线 1", points: [[-36, 0], [36, 0]] }));
    design.fields.F = { label: "场 F", unit: "m" };
    design.geoNodes.push(addLayer(design, "F", rect(-36, -36, 36, 36), { type: "ground", value: 2 }, "F"));
    design.geoNodes.push(addLayer(design, "H", rect(-32, -30, -8, 30), { type: "flat", amount: 4 }, "F"));
    const browser = await startChromium();
    const { cdp, click, evaluate, key, wait, saved, fileAction } = browser;
    const button = "#menu-view", menu = ".topbar-menu[aria-label=视图]";
    const emulate = (mode: "light" | "dark"): Promise<unknown> => cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: mode }] });
    const paint = (): Promise<void> => evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const ready = (): Promise<void> => wait(() => !!document.querySelector("#menu-view"));
    const openMenu = async (): Promise<void> => {
        await click(button);
        await wait(sel => !!document.querySelector(sel + ":popover-open"), menu);
    };
    const closed = (): Promise<void> => wait(() => !document.querySelector(".topbar-menu[aria-label=视图]") &&
        document.querySelector("#menu-view")?.getAttribute("aria-expanded") === "false");
    const choose = async (id: "light" | "dark"): Promise<void> => {
        await openMenu();
        await click(menu + " [data-option=" + id + "]");
        await closed();
    };
    const focused = (): Promise<string | undefined> => evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.option);
    const drawn = (): Promise<Draws> => evaluate(() => window.appearanceDraws);
    async function expectTheme(theme: "light" | "dark"): Promise<void> {
        await wait(theme => document.documentElement.dataset.theme === theme, theme);
        await paint();
        const style = await evaluate(() => {
            const root = getComputedStyle(document.documentElement);
            return { scheme: root.colorScheme, panel: root.getPropertyValue("--bg-panel").trim(), sunken: root.getPropertyValue("--bg-sunken").trim(),
                meta: document.querySelector<HTMLMetaElement>("meta[name=theme-color]")?.content };
        });
        assert.equal(style.scheme, theme);
        assert.equal(style.panel, theme === "dark" ? "#1d2422" : "#fffefa");
        assert.equal(style.meta, style.sunken);
    }
    async function expectRedraw(before: Draws, grid: string): Promise<Draws> {
        const after = await drawn();
        assert.deepEqual(after, { map: before.map + 1, section: before.section + 1, terrain: before.terrain, grid, raster: after.raster });
        return after;
    }

    try {
        await emulate("light");
        await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "(" + installPickers.toString() + ")()" });
        await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "(" + recordInitialAppearance.toString() + ")()" });
        await cdp("Page.navigate", { url });
        await ready();
        await expectTheme("light");
        await key("Tab");
        assert.equal(await evaluate(() => document.activeElement?.id), "menu-file");
        await key("ArrowDown");
        await wait(() => document.activeElement?.getAttribute("data-option") === "new");
        assert.deepEqual(await evaluate(() => [...document.querySelectorAll<HTMLButtonElement>(".topbar-menu button:disabled")]
            .map(item => item.dataset.option)), ["save", "save-as", "export", "grayscale", "relief"]);
        await key("Escape");
        assert.equal(await evaluate(() => document.activeElement?.id), "menu-file");
        await evaluate(observeDraws);
        const bytes = serializeDesign(design);
        await evaluate(async text => {
            window.probe.openName = "appearance.json";
            const root = await navigator.storage.getDirectory(), file = await root.getFileHandle(window.probe.openName, { create: true });
            const stream = await file.createWritable();
            await stream.write(text);
            await stream.close();
        }, bytes);
        await fileAction("open");
        await saved();
        await wait(() => !!document.querySelector("#plots canvas"));
        await wait(() => window.appearanceDraws.terrain > 0 && window.appearanceDraws.map > 0 && window.appearanceDraws.section > 0);
        await paint();
        const light = await evaluate(mapPixels), lightDraws = await drawn();
        assert.equal(light.outside, "#f9faf6");
        assert.notEqual(light.center, light.outside);
        assert(lightDraws.terrain > 0 && lightDraws.map > 0 && lightDraws.section > 0);
        assert.equal(lightDraws.grid, "#d9dfd7");
        assert.deepEqual(await evaluate(colorsOutsideTokens), [], "Light UI colors come from tokens");

        await openMenu();
        assert.equal(await evaluate(() => document.querySelector("#menu-view")?.getAttribute("aria-expanded")), "true");
        assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".topbar-menu[aria-label=视图] [role=menuitemradio]")]
            .map(option => [option.textContent?.trim(), option.getAttribute("aria-checked"), !!option.querySelector("svg")])),
        [["跟随系统", "true", false], ["浅色", "false", false], ["深色", "false", false]]);
        await click(menu + " [data-option=dark]");
        await closed();
        await expectTheme("dark");
        const dark = await evaluate(mapPixels), darkDraws = await expectRedraw(lightDraws, "#323d39");
        assert.equal(dark.outside, "#171d1b");
        assert.notEqual(dark.center, dark.outside);
        assert.notEqual(dark.center, light.center);
        assert.notEqual(darkDraws.raster, lightDraws.raster);

        await choose("light");
        await expectTheme("light");
        assert.deepEqual(await evaluate(mapPixels), light);
        assert.equal((await expectRedraw(darkDraws, "#d9dfd7")).raster, lightDraws.raster);

        await click("[data-tab=layers]");
        await click("button.choice-face[aria-label=显示的场]");
        await click(".choices[aria-label=显示的场] [data-option=F]");
        await paint();
        const field = await evaluate(mapPixels), fieldDraws = await drawn();
        assert.equal(field.center, "#eef2e6", "Light field low value");
        assert.equal(field.left, "#688c80", "Light field high value");
        assert.notEqual(field.center, light.center);
        assert.notEqual(fieldDraws.raster, lightDraws.raster);
        await choose("dark");
        await expectTheme("dark");
        const darkField = await evaluate(mapPixels), darkFieldDraws = await expectRedraw(fieldDraws, "#323d39");
        assert.equal(darkField.outside, "#171d1b");
        assert.equal(darkField.center, "#202b28", "Dark field low value");
        assert.equal(darkField.left, "#4a4b47", "Dark field high value");
        assert.notEqual(darkField.center, darkField.outside);
        assert.notEqual(darkField.center, field.center);
        assert.notEqual(darkFieldDraws.raster, fieldDraws.raster);

        await choose("light");
        await expectTheme("light");
        assert.deepEqual(await evaluate(mapPixels), field);
        const restoredFieldDraws = await expectRedraw(darkFieldDraws, "#d9dfd7");
        assert.equal(restoredFieldDraws.raster, fieldDraws.raster);
        await choose("dark");
        await expectTheme("dark");
        assert.deepEqual(await evaluate(mapPixels), darkField);
        assert.equal((await expectRedraw(restoredFieldDraws, "#323d39")).raster, darkFieldDraws.raster);
        await click("[data-tab=layers]");
        await openMenu();
        assert.deepEqual(await evaluate(colorsOutsideTokens), [], "Dark UI colors come from tokens");
        await key("Escape");
        await closed();

        await click("[data-tab=terrain]");
        await click("button[aria-label=新建地件]");
        await click(".creation-menu [data-option=pen]");
        await wait(() => !!document.querySelector(".drawing-status"));
        await openMenu();
        await key("Escape");
        await closed();
        assert(await evaluate(() => !!document.querySelector(".drawing-status")), "Closing the appearance menu preserves the drawing");
        await key("Escape");
        await wait(() => !document.querySelector(".drawing-status"));

        assert.deepEqual(await evaluate(async () => ({
            state: document.querySelector("#dirty-dot")?.getAttribute("aria-label"),
            undo: document.querySelector<HTMLButtonElement>("#undo")!.disabled,
            redo: document.querySelector<HTMLButtonElement>("#redo")!.disabled,
            writes: window.probe.writes, bytes: await window.disk("appearance.json")
        })), { state: "已保存", undo: true, redo: true, writes: 0, bytes });

        const beforeReload = await evaluate(() => performance.timeOrigin);
        await cdp("Page.reload");
        await wait(before => performance.timeOrigin !== before && !!document.querySelector("#menu-view"), beforeReload);
        assert.deepEqual(await evaluate(() => window.initialAppearance), { theme: "dark", mounted: false });
        await expectTheme("dark");

        await openMenu();
        assert(await evaluate(() => document.activeElement?.matches(".topbar-menu[aria-label=视图]")));
        await key("ArrowDown");
        assert.equal(await focused(), "dark");
        await key("ArrowDown");
        assert.equal(await focused(), "system");
        await key("Enter");
        await closed();
        await expectTheme("light");

        const documentStart = await evaluate(() => performance.timeOrigin);
        await emulate("dark");
        await expectTheme("dark");
        assert.equal(await evaluate(() => performance.timeOrigin), documentStart);

        await key("Enter");
        await wait(() => document.querySelector(".topbar-menu[aria-label=视图]")?.matches(":popover-open"));
        assert.equal(await focused(), "system");
        await key("ArrowDown");
        assert.equal(await focused(), "light");
        await key("Enter");
        await closed();
        await expectTheme("light");
        await emulate("light");
        await emulate("dark");
        await expectTheme("light");

        await key("Enter");
        await wait(() => document.querySelector(".topbar-menu[aria-label=视图]")?.matches(":popover-open"));
        assert.equal(await focused(), "system");
        await key("Escape");
        await closed();
        assert.equal(await evaluate(() => document.activeElement?.id), "menu-view");
    }
    finally {
        await browser.close();
    }
}

export function checkFileMenu(url: string): Promise<void> {
    return withCurveMap(url, "round46-file-menu", async ({ cdp, click, evaluate, fileAction, key, saved, wait }) => {
        const file = "#menu-file", edit = "#menu-edit";
        assert.deepEqual(await evaluate(() => [document.querySelector(".topbar h1")?.textContent, document.title, document.documentElement.lang]),
            ["Groundwork", "Groundwork", "zh-CN"]);
        const topbar = await evaluate(() => {
            const bar = document.querySelector(".topbar")!, style = getComputedStyle(bar);
            return [style.height, style.paddingLeft, style.paddingRight, style.getPropertyValue("-webkit-app-region")];
        });
        assert.deepEqual(topbar, ["40px", "12px", "12px", "none"]);
        await click(file);
        assert(await evaluate(() => document.querySelector(".topbar-menu[aria-label=文件]")?.matches(":popover-open")));
        assert.equal(await evaluate(() => document.querySelector(".topbar-menu [data-option=export]")?.textContent?.trim()), "建模资料（.zip）…");
        const readings = await evaluate(() => [...document.querySelectorAll(".topbar-menu .menu-reading")].map(item => item.textContent));
        assert.deepEqual(readings, ["Ctrl+O", "Ctrl+S", "Ctrl+Shift+S"]);
        await click(file);
        assert(!await evaluate(() => document.querySelector(".topbar-menu")));
        await click(file);
        const [x, y] = await evaluate(s => {
            const box = document.querySelector(s)!.getBoundingClientRect();
            return [box.left + box.width / 2, box.top + box.height / 2];
        }, edit);
        await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        await wait(() => document.querySelector(".topbar-menu[aria-label=编辑]")?.matches(":popover-open"));
        assert.deepEqual(await evaluate(() => {
            const menu = document.querySelector(".topbar-menu")!;
            return { role: menu.getAttribute("role"), items: [...menu.querySelectorAll<HTMLButtonElement>("button")].map(item => ({
                id: item.dataset.option, role: item.getAttribute("role"), disabled: item.disabled
            })), empty: !!menu.querySelector(".list-empty") };
        }), { role: "menu", items: ["undo", "redo"].map(id => ({ id, role: "menuitem", disabled: true })), empty: false });
        assert.equal(await evaluate(() => document.querySelector(".topbar-menu [data-option=redo] .menu-reading")?.textContent), "Ctrl+Y");
        await key("ArrowRight");
        await wait(() => document.activeElement?.getAttribute("data-option") === "system");
        await key("ArrowRight");
        await wait(() => document.activeElement?.getAttribute("data-option") === "about");
        await key("ArrowRight");
        await wait(() => document.activeElement?.getAttribute("data-option") === "new");
        await key("ArrowLeft");
        await wait(() => document.activeElement?.getAttribute("data-option") === "about");
        await key("ArrowLeft");
        await wait(() => document.activeElement?.getAttribute("data-option") === "system");
        await key("Escape");
        assert.equal(await evaluate(() => document.activeElement?.id), "menu-view");
        await key(" ");
        await wait(() => document.activeElement?.getAttribute("data-option") === "system");
        await key("ArrowDown");
        assert.equal(await evaluate(() => document.activeElement?.getAttribute("data-option")), "light");
        await key("Escape");

        const center = await evaluate(() => {
            const head = document.querySelector(".topbar")!.getBoundingClientRect(), box = document.querySelector(".file-info")!.getBoundingClientRect();
            return { height: head.height, offset: (box.left + box.right - head.left - head.right) / 2 };
        });
        assert.equal(center.height, 40);
        assert(Math.abs(center.offset) < 1);
        for (const { state, label, token } of [
            { state: "saved", label: "已保存", token: "--accent" }, { state: "dirty", label: "未保存", token: "--warning" },
            { state: "saving", label: "正在保存", token: "--text-secondary" }, { state: "failed", label: "保存失败", token: "--danger" }
        ] as const) {
            await evaluate(state => window.curveMapProbe.editor!.saveState = state, state);
            const dot = await evaluate(token => {
                const dot = document.querySelector("#dirty-dot")!, reference = document.createElement("span");
                reference.style.backgroundColor = "var(" + token + ")";
                document.body.append(reference);
                const actual = { state: dot.getAttribute("aria-label"), color: getComputedStyle(dot).backgroundColor,
                    expected: getComputedStyle(reference).backgroundColor, tip: dot.getAttribute("data-tip"),
                    items: [...dot.parentElement!.children].map(element => element.id), text: dot.parentElement!.textContent?.trim() };
                reference.remove();
                return actual;
            }, token);
            assert.deepEqual(dot, { state: label, color: dot.expected, expected: dot.expected, tip: null, items: ["dirty-dot", "filename"],
                text: "round46-file-menu.json" });
        }
        await evaluate(() => window.curveMapProbe.editor!.saveState = "saved");

        const before = await evaluate(() => window.probe.opens);
        await key("o", 2);
        await wait(n => window.probe.opens === n + 1, before);
        await saved();
        await evaluate(() => window.probe.cancel = true);
        await fileAction("save-as");
        assert.deepEqual(await evaluate(() => [window.probe.suggestions.at(-1), window.probe.writes, window.curveMapProbe.editor!.filename]),
            ["round46-file-menu.json", 0, "round46-file-menu.json"]);

        await evaluate(() => Object.assign(window.probe, { cancel: false, hold: true, saveName: "B.json" }));
        await key("s", 10);
        await wait(() => window.probe.release !== null);
        assert.equal(await evaluate(() => window.curveMapProbe.editor!.filename), "round46-file-menu.json");
        await evaluate(() => {
            window.curveMapProbe.editor!.describe({ group: "design" }, "在另存时改动");
            window.probe.release!();
        });
        await saved();
        assert.equal(await evaluate(() => window.curveMapProbe.editor!.filename), "B.json");
        const read = (name: string): Promise<{ prompt?: string }> => evaluate(async filename => JSON.parse(await window.disk(filename)), name);
        assert.equal((await read("B.json")).prompt, "在另存时改动");
        await evaluate(() => window.curveMapProbe.editor!.describe({ group: "design" }, "在另存后改动"));
        await saved();
        assert.equal((await read("B.json")).prompt, "在另存后改动");
        assert.notEqual((await read("round46-file-menu.json")).prompt, "在另存时改动");
        assert.notEqual((await read("round46-file-menu.json")).prompt, "在另存后改动");
    });
}

export async function checkAbout(url: string, commit: string): Promise<void> {
    const metadata = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8")) as { version: string; license: string };
    const license = await readFile(new URL("../../LICENSE", import.meta.url), "utf8");
    const browser = await startChromium();
    const { cdp, click, evaluate, key, mouse, screenshot, wait } = browser;
    const help = "#menu-help", item = ".topbar-menu [data-option=about]";
    const dialog = "#about-dialog", toggle = dialog + " [aria-controls=about-license]";
    const resize = (width: number): Promise<unknown> =>
        cdp("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    const open = async (): Promise<void> => {
        await click(help);
        await click(item);
        await wait(() => !!document.querySelector("#about-dialog:modal"));
    };
    const closed = (): Promise<void> => wait(() => !document.querySelector("#about-dialog") && document.activeElement?.id === "menu-help");
    async function checkShellFocus(selector: string): Promise<void> {
        assert.deepEqual(await evaluate(selector => {
            const shell = document.querySelector(selector)!;
            return [document.activeElement === shell, getComputedStyle(shell).outlineStyle];
        }, selector), [false, "none"]);
    }
    async function clickPadding(selector: string): Promise<void> {
        const [x, y, hitsShell] = await evaluate(selector => {
            const shell = document.querySelector(selector)!;
            const { left, top } = shell.getBoundingClientRect();
            return [left + 8, top + 8, document.elementFromPoint(left + 8, top + 8) === shell] as const;
        }, selector);
        assert(hitsShell);
        await mouse("mousePressed", x, y);
        await mouse("mouseReleased", x, y);
    }
    const legalLayout = (): Promise<{ rows: number; centered: boolean; overflow: boolean }> => evaluate(() => {
        const shell = document.querySelector("#about-dialog")!, legal = shell.querySelector(".legal")!;
        const { left, width } = legal.getBoundingClientRect();
        const spans = [...legal.children].map(span => span.getBoundingClientRect());
        return {
            rows: new Set(spans.map(span => span.top)).size,
            centered: spans.every(span => Math.abs(span.left + span.width / 2 - left - width / 2) < 1),
            overflow: shell.scrollWidth > shell.clientWidth || document.documentElement.scrollWidth > innerWidth
        };
    });
    try {
        await resize(1280);
        await cdp("Page.navigate", { url });
        await wait(() => !!document.querySelector("#menu-help") && !!document.querySelector(".empty-state"));
        await click(help);
        const menu = await evaluate(() => {
            const popup = document.querySelector(".topbar-menu")!;
            return {
                label: popup.getAttribute("aria-label"), shortcut: !!popup.querySelector(".menu-reading"),
                items: [...popup.querySelectorAll<HTMLButtonElement>("button")].map(button => [button.textContent?.trim(), button.disabled, button.getAttribute("role")])
            };
        });
        assert.deepEqual(menu, { label: "帮助", shortcut: false, items: [["关于", false, "menuitem"]] });
        await click(item);
        await wait(() => !!document.querySelector("#about-dialog:modal"));
        const info = await evaluate(() => {
            const dialog = document.querySelector<HTMLDialogElement>("#about-dialog")!;
            const name = document.getElementById(dialog.getAttribute("aria-labelledby")!)!;
            const image = dialog.querySelector("img")!;
            return {
                name: name.textContent, description: name.nextElementSibling?.textContent,
                version: dialog.querySelector("[data-about-version]")?.textContent,
                image: [image.getAttribute("src"), image.alt],
                headings: dialog.querySelectorAll("h2").length,
                links: [...dialog.querySelectorAll("a")].map(a => [a.href, a.target, a.rel, a.textContent]),
                copyright: dialog.querySelector(".legal > span")?.textContent,
                selectable: getComputedStyle(name).userSelect
            };
        });
        assert.equal(info.name, "Groundwork（石出）");
        assert.equal(info.description, "户外场地编辑器，为 agent 建模整理资料。");
        assert.equal(info.version, "v" + metadata.version + (commit ? "（" + commit.slice(0, 7) + "）" : ""));
        assert.deepEqual(info.image, ["./groundwork.svg", "Groundwork Logo"]);
        assert.equal(info.headings, 0);
        assert.deepEqual(info.links, [
            ["https://github.com/ljm-im/groundwork", "_blank", "noopener noreferrer", "https://github.com/ljm-im/groundwork"],
            ["https://github.com/ljm12914", "_blank", "noopener noreferrer", "LJM12914"]
        ]);
        assert.equal(info.copyright, "Copyright © " + new Date().getFullYear() + " LJM12914");
        assert.equal(info.selectable, "text");
        assert.equal(await evaluate(() => document.querySelector(".license-link")?.parentElement?.textContent), "以 " + metadata.license + " 协议开源");
        await checkShellFocus(dialog);
        assert.equal(await evaluate(() => document.activeElement?.textContent), info.links[0][3]);
        await clickPadding(dialog);
        await checkShellFocus(dialog);
        assert.equal((await legalLayout()).rows, 1);
        await screenshot("about-zh-CN-1280");
        for (const label of [info.links[0][3], "LJM12914", metadata.license, "关闭"]) {
            await key("Tab");
            assert.deepEqual(await evaluate(() => {
                const active = document.activeElement!;
                return [active.textContent, active.matches(":focus-visible") && getComputedStyle(active).boxShadow !== "none"];
            }), [label, true]);
        }
        const licenseState = (): Promise<{
            expanded: string | null;
            hidden: boolean | "until-found";
            scrollable: boolean;
        }> => evaluate(() => {
            const pane = document.querySelector<HTMLPreElement>("#about-license")!;
            const control = document.querySelector("[aria-controls=about-license]")!;
            return { expanded: control.getAttribute("aria-expanded"), hidden: pane.hidden,
                scrollable: pane.scrollHeight > pane.clientHeight && getComputedStyle(pane).overflowY === "auto" };
        });
        assert.deepEqual(await licenseState(), { expanded: "false", hidden: true, scrollable: false });
        await click(toggle);
        assert.deepEqual(await licenseState(), { expanded: "true", hidden: false, scrollable: true });
        assert.equal(await evaluate(() => document.querySelector("#about-license")!.textContent), license);
        await click(toggle);
        assert.deepEqual(await licenseState(), { expanded: "false", hidden: true, scrollable: false });
        await key("Escape");
        await closed();

        await open();
        await mouse("mousePressed", 12, 120);
        await mouse("mouseReleased", 12, 120);
        await closed();

        await resize(360);
        await open();
        assert.deepEqual(await legalLayout(), { rows: 2, centered: true, overflow: false });
        await screenshot("about-zh-CN-360");
        await click(dialog + " form button");
        await closed();

        await resize(1280);
        const discard = "#discard-changes";
        await evaluate(selector => document.querySelector<HTMLDialogElement>(selector)!.showModal(), discard);
        assert.equal(await evaluate(selector => document.querySelector(selector)!.getBoundingClientRect().width, discard), 350);
        await clickPadding(discard);
        await checkShellFocus(discard);
        await key("Escape");
        await wait(() => !document.querySelector("#discard-changes:modal"));
    }
    finally {
        await browser.close();
    }
}

export function checkCompactSave(url: string): Promise<void> {
    const design = parseDesign(syntheticDesign());
    const source = "\uFEFF" + JSON.stringify(JSON.parse(serializeDesign(design)), null, 2).replaceAll("\n", "\r\n") + "\r\n";
    const name = "A.json", prompt = "A  B\nC";
    return withCurveMap(url, "round46-compact-save", async ({ evaluate, fileAction, key, saved, wait }) => {
        await evaluate(async ({ name, source }) => {
            window.probe.openName = name;
            const file = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
            const stream = await file.createWritable();
            await stream.write(source);
            await stream.close();
        }, { name, source });
        const open = async (): Promise<void> => {
            const count = await evaluate(() => window.probe.opens);
            await fileAction("open");
            await wait(count => window.probe.opens > count && document.querySelector("#filename")?.textContent === "A.json", count);
            await saved();
        };
        const read = (): Promise<string> => evaluate(async name => {
            const file = await (await navigator.storage.getDirectory()).getFileHandle(name);
            return new TextDecoder("utf-8", { ignoreBOM: true }).decode(await (await file.getFile()).arrayBuffer());
        }, name);
        await open();
        const writes = await evaluate(() => window.probe.writes);
        await key("s", 2);
        await wait(writes => window.probe.writes > writes, writes);
        await saved();
        assert.equal(await read(), source);
        await evaluate(prompt => window.curveMapProbe.editor!.describe({ group: "design" }, prompt), prompt);
        await saved();
        await fileAction("save");
        await saved();
        const compact = await read();
        assert.equal(JSON.stringify(JSON.parse(compact)), compact);
        assert.equal(compact, serializeDesign({ ...design, prompt }));
        await open();
        assert.deepEqual(await evaluate(() => window.curveMapProbe.editor!.project.design), parseDesign(compact, true));
    }, design);
}