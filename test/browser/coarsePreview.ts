import assert from "node:assert/strict";
import { parseDesign, serializeDesign } from "../../src/core/design/model.ts";
import { Project } from "../../src/core/project.ts";
import { rect, syntheticDesign, fixtureConstruction } from "../scenarios.ts";
import { startChromium } from "./chromium.ts";
import { installPickers } from "./filePickers.ts";

declare global {
    interface Window { previewFrames: { step: number; height: number }[] }
}

export async function checkCoarsePreview(url: string): Promise<void> {
    const design = syntheticDesign();
    design.grid.step = .2;
    design.geoNodes[0].construction = fixtureConstruction(design, rect(-60, -60, 60, 60));
    const browser = await startChromium(), { cdp, click, evaluate, mouse, wait, idle, saved, fileAction } = browser;
    try {
        await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "(" + installPickers.toString() + ")()" });
        await cdp("Page.navigate", { url });
        await wait(() => !!document.querySelector(".empty-state"));
        await evaluate(async ({ bytes, url }) => {
            const mapModule = new URL("src/render/map.ts", url).href;
            const { ProjectMap } = await import(mapModule) as typeof import("../../src/render/map.ts");
            const draw = ProjectMap.prototype.draw;
            window.previewFrames = [];
            ProjectMap.prototype.draw = function (view, theme) {
                const canvas = document.querySelector<HTMLCanvasElement>("#map")!;
                canvas.dataset.terrainCells = String(view.project.terrain.grid.size);
                const { grid, fields } = view.project.terrain;
                canvas.dataset.terrainStep = String(grid.step);
                window.previewFrames.push({ step: grid.step, height: fields.height.values[grid.index(-14, -8)] });
                draw.call(this, view, theme);
            };
            window.probe.openName = "preview.json";
            const root = await navigator.storage.getDirectory(), file = await root.getFileHandle(window.probe.openName, { create: true });
            const stream = await file.createWritable();
            await stream.write(bytes);
            await stream.close();
        }, { bytes: serializeDesign(design), url });
        await fileAction("open");
        await idle();
        await wait(() => document.querySelector<HTMLCanvasElement>("#map")?.dataset.terrainCells === "360000");
        await click("[data-tab=inputs]");
        const [x, y] = await evaluate(() => {
            const face = document.querySelector<HTMLButtonElement>("[data-input=A] .numeric-face")!;
            Object.defineProperty(face, "requestPointerLock", { value: undefined });
            const r = face.getBoundingClientRect();
            return [r.left + r.width / 2, r.top + r.height / 2];
        });
        await mouse("mousePressed", x, y);
        for (const dx of [16, 32, 48]) await mouse("mouseMoved", x + dx, y);
        await wait(() => document.querySelector("#mode-hint .hint-text")?.textContent === "拖动中按 0.4 m 间距预览");
        assert(await evaluate(async () => {
            const bar = document.querySelector("#mode-hint")!, box = bar.getBoundingClientRect();
            window.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: box.x + 5, clientY: box.y + 5 }));
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
            return !bar.hasAttribute("aria-describedby") && !document.querySelector("[data-mode-hint-details]:popover-open");
        }));
        const live = await evaluate(() => Number(document.querySelector("[data-input=A] .numeric-face")?.textContent?.trim()));
        await wait(value => document.querySelector<HTMLCanvasElement>("#map")?.dataset.terrainCells === "90000" &&
            window.previewFrames.at(-1)?.height === value, live);
        assert.equal(await evaluate(() => document.querySelector<HTMLCanvasElement>("#map")?.dataset.terrainStep), "0.4");
        const lastPreview = await evaluate(() => {
            const last = window.previewFrames.at(-1)!;
            window.previewFrames = [];
            return last;
        });
        await mouse("mouseReleased", x + 48, y);
        await saved();
        await wait(() => !document.querySelector("#mode-hint .hint-text")?.textContent?.includes("间距预览") &&
            document.querySelector<HTMLCanvasElement>("#map")?.dataset.terrainCells === "360000");
        assert.equal(await evaluate(() => document.querySelector<HTMLCanvasElement>("#map")?.dataset.terrainStep), "0.2");
        const committed = parseDesign(await evaluate(() => window.disk("preview.json")));
        assert.notEqual(committed.inputs.A.value, design.inputs.A.value);
        const { grid, fields } = new Project(committed).terrain, expected = fields.height.values[grid.index(-14, -8)];
        assert.equal(lastPreview.height, expected);
        const frames = await evaluate(() => window.previewFrames);
        assert.equal(frames.at(-1)?.height, expected);
        assert(frames.every(frame => frame.step === .4 || frame.height === expected), "Releasing the gesture must not draw the old terrain");
    }
    finally {
        await browser.close();
    }
}