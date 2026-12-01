import { placedPoint } from "../../src/core/design/curveReferences.ts";
import assert from "node:assert/strict";
import { addLayer, fixtureMark, fixtureSection, rect, syntheticDesign } from "../scenarios.ts";
import { type Mark, type Point, type Design } from "../../src/core/design/v5.ts";
import { distance, type Box } from "../../src/core/math/geometry.ts";
import { mapColors } from "../../src/render/palette.ts";
import { withLayeredMap } from "./layeredMapFixture.ts";
import { withCurveMap } from "./curveMapFixture.ts";

export async function checkMapOverlays(url: string): Promise<void> {
    await checkOverlayPointers(url);
    await checkTextMarks(url);
    await checkTextAvoidance(url);
    await checkDisabledContours(url);
    await checkKeycaps(url);
    await withLayeredMap(url, "screen-mark-resizing", async ({ authored, d, disk, drag, evaluate, frame, mouse, paint, point, saved, show, tap, undo, wait }) => {
        const screenMark = "[data-mark=R]";
        console.log("shorter canvas, mark bounds and list reveal");
        const markBefore = (await frame()).marks.find(m => m.id === "R")!;
        assert.deepEqual(markBefore.point, d.marks[0].screen);
        await evaluate(() => window.layeredMapProbe.resized = []);
        const split = await point("[data-split=bottom]");
        await mouse("mousePressed", ...split);
        for (let i = 1; i <= 6; i++) {
            await mouse("mouseMoved", split[0], split[1] - i * 40);
            await wait(i => window.layeredMapProbe.resized.length >= i, i);
        }
        await mouse("mouseReleased", split[0], split[1] - 240);
        await paint();
        const resized = await evaluate(() => window.layeredMapProbe.resized);
        assert(resized.every(r => r.alpha === 255));
        assert(new Set(resized.map(r => r.height)).size >= 6);
        const smaller = await frame(), clipped = smaller.marks.find(m => m.id === "R")!;
        assert(clipped.point[1] < markBefore.point[1]);
        assert(clipped.box[0] >= 0 && clipped.box[1] >= 0 && clipped.box[2] <= smaller.width && clipped.box[3] <= smaller.height);
        assert(clipped.box[2] - clipped.point[0] > 80);
        assert.deepEqual((await authored()).marks[0].point, d.marks[0].point);
        const markClient = await evaluate(([x, y]): Point => {
            const box = document.querySelector("#map")!.getBoundingClientRect();
            return [x + box.left + 22, y + box.top];
        }, clipped.point);
        await tap(markClient);
        assert.equal(await evaluate(() => document.querySelector("[data-mark=R]")?.getAttribute("aria-pressed")), "true");
        await drag(markClient, [markClient[0] + 10, markClient[1] - 28]);
        await saved();
        assert(distance((await authored()).marks[0].screen, [clipped.point[0] + 10, clipped.point[1] - 28]) < .01);
        await undo();
        await show(screenMark);
        assert.deepEqual((await authored()).marks[0].point, d.marks[0].point);
        const afterReveal = await disk(), writes = await evaluate(() => window.probe.writes);
        await show(screenMark);
        assert.equal(await disk(), afterReveal);
        assert.equal(await evaluate(() => window.probe.writes), writes);
    });
    await withCurveMap(url, "bottom-map-overlays", async ({ cdp, evaluate, idle, moveOverMap, paint, pointer: mouse, saved, screenshot, wait }) => {
        for (const width of [1440, 375]) {
            await cdp("Emulation.setDeviceMetricsOverride", { width, height: 960, deviceScaleFactor: 1, mobile: false });
            await wait(width => innerWidth === width, width);
            await paint();
            await moveOverMap();
            await evaluate(() => window.curveMapProbe.editor!.message("已恢复未保存的草稿"));
            await paint();
            const boxes = await evaluate(() => {
                const rect = (s: string): DOMRect => document.querySelector(s)!.getBoundingClientRect().toJSON() as DOMRect;
                const reading = document.querySelector("#position")!, hint = getComputedStyle(document.querySelector("#mode-hint")!);
                const percent = getComputedStyle(document.querySelector("#zoom-value .number-box")!);
                return { canvas: rect("#map"), map: rect(".map-wrap"), hint: rect("#mode-hint"),
                    position: rect("#position"), zoom: rect(".zoom-tools"), toast: rect("#toast"),
                    percent: rect("#zoom-value .number-box"), font: percent.fontSize, percentBorder: percent.borderColor,
                    hintPadding: [hint.paddingLeft, hint.paddingRight], hintGap: hint.columnGap,
                    readingWidth: { content: reading.scrollWidth, available: reading.clientWidth },
                    readingPadding: [getComputedStyle(reading).paddingLeft, getComputedStyle(reading).paddingRight],
                    zoomPadding: getComputedStyle(document.querySelector(".zoom-tools")!).padding,
                    buttons: [...document.querySelectorAll(".zoom-tools .icon-button")].map(el => ({
                        box: el.getBoundingClientRect().toJSON() as DOMRect,
                        border: getComputedStyle(el).borderLeftWidth,
                        radius: getComputedStyle(el).borderTopLeftRadius,
                        background: getComputedStyle(el).backgroundColor
                    })),
                    status: !!document.querySelector(".coords"), gap: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--space-2")) };
            });
            const { canvas, map, hint, position, zoom, toast, gap } = boxes;
            assert(!boxes.status);
            assert.equal(canvas.bottom, map.bottom);
            assert.equal(map.right - zoom.right, 12);
            assert.equal(map.bottom - zoom.bottom, 12);
            assert.equal(zoom.left - position.right, gap);
            assert.equal(zoom.bottom, position.bottom);
            assert.equal(toast.bottom, zoom.bottom);
            assert(Math.abs((toast.left + toast.right - map.left - map.right) / 2) < 1);
            for (const box of [hint, position, zoom]) assert.equal(box.height, 28);
            assert.deepEqual([boxes.percent.width, boxes.percent.height], [48, 22]);
            assert.equal(boxes.font, "13px");
            assert.equal(boxes.percentBorder, "rgba(0, 0, 0, 0)");
            assert.deepEqual(boxes.hintPadding, ["8px", "8px"]);
            assert.equal(boxes.hintGap, "12px");
            assert.deepEqual(boxes.readingPadding, ["8px", "8px"]);
            assert.equal(boxes.zoomPadding, "3px");
            assert(boxes.readingWidth.content <= boxes.readingWidth.available, JSON.stringify({ width, reading: boxes.readingWidth }));
            assert.equal(boxes.buttons.length, 3);
            assert.equal(boxes.buttons[0].box.left - zoom.left, 3);
            assert.equal(zoom.right - boxes.buttons[2].box.right, 3);
            for (const { box, border, radius } of boxes.buttons) {
                assert.equal(box.top - zoom.top, 3);
                assert.equal(zoom.bottom - box.bottom, 3);
                assert.deepEqual([box.width, box.height, border, radius], [22, 22, "0px", "4px"]);
            }
            if (width === 375) {
                assert.equal(position.top - hint.bottom, gap);
                assert.equal(hint.right, zoom.right);
            }
            else {
                assert.equal(hint.left - map.left, 12);
                assert.equal(hint.bottom, zoom.bottom);
                assert(hint.right < position.left);
            }
            await screenshot(width === 375 ? "map-bottom-narrow" : "map-bottom-wide");
            if (width === 1440) {
                const { box, background } = boxes.buttons[0];
                await mouse("mouseMoved", [box.left + box.width / 2, box.top + box.height / 2], 0, "none");
                await paint();
                const color = await evaluate(() => {
                    const button = document.querySelector("#minus")!;
                    return button.matches(":hover") && getComputedStyle(button).backgroundColor;
                });
                assert(color && color !== background);
                const { left, top, width, height } = boxes.percent;
                await mouse("mouseMoved", [left + width / 2, top + height / 2], 0, "none");
                assert.equal(await evaluate(() => getComputedStyle(document.querySelector("#zoom-value .number-box")!).borderColor), "rgb(217, 223, 215)");
                await screenshot("round43-fix4-zoom-hover", { x: zoom.left - 7, y: zoom.top - 7, width: zoom.width + 14, height: zoom.height + 14 });
            }
            await mouse("mouseMoved", [map.right - 5, map.top - 4], 0, "none");
            await wait(() => document.querySelector<HTMLElement>("#position")?.hidden);
            assert.deepEqual(await evaluate(() => document.querySelector(".zoom-tools")!.getBoundingClientRect().toJSON()), zoom);
        }
        await evaluate(() => {
            const { map } = window.curveMapProbe.editor!;
            map.zoomAt(30 / map.zoomFactor());
        });
        await wait(() => document.querySelector("#zoom-value .numeric-label")?.textContent?.trim() === "3000%");
        assert(await evaluate(() => {
            const face = document.querySelector("#zoom-value .numeric-face")!;
            return face.scrollWidth <= face.clientWidth;
        }));
        await evaluate(() => {
            const editor = window.curveMapProbe.editor!;
            editor.map.fit(editor.project.terrain);
        });
        await paint();

        const visible = (): Promise<string> => evaluate(() => {
            const el = document.querySelector<HTMLElement>("#toast")!;
            return !el.hidden && Number(getComputedStyle(el).opacity) > 0 ? el.textContent : "";
        });
        assert.equal(await evaluate(async () => {
            const editor = window.curveMapProbe.editor!;
            editor.toast = null;
            let flashed = false, observing = true;
            function observe(): void {
                const el = document.querySelector<HTMLElement>("#toast")!;
                flashed ||= el.textContent === "计算中" && Number(getComputedStyle(el).opacity) > 0;
                if (observing) requestAnimationFrame(observe);
            }
            requestAnimationFrame(observe);
            await editor.working("正在更新地件…", () => {});
            observing = false;
            return flashed;
        }), false);
        assert.equal(await visible(), "");
        await moveOverMap();
        const zoomBox = (): Promise<Omit<DOMRectReadOnly, "toJSON">> => evaluate(() => document.querySelector(".zoom-tools")!.getBoundingClientRect().toJSON());
        const zoomBefore = await zoomBox();
        await evaluate(() => {
            const probe = window.curveMapProbe;
            void probe.editor!.working("正在更新地件…", () => new Promise<void>(resolve => {
                probe.release = resolve;
            }));
        });
        await wait(() => !!window.curveMapProbe.release);
        assert.equal(await visible(), "");
        await wait(() => {
            const toast = document.querySelector<HTMLElement>("#toast")!;
            return toast.textContent === "计算中" && !toast.hidden && Number(getComputedStyle(toast).opacity) === 1;
        });
        assert.deepEqual(await zoomBox(), zoomBefore);
        assert(await evaluate(() => {
            const toast = document.querySelector<HTMLElement>("#toast")!, a = toast.getBoundingClientRect();
            const reading = document.querySelector<HTMLElement>("#position")!, b = reading.getBoundingClientRect();
            const left = Math.max(a.left, b.left), right = Math.min(a.right, b.right);
            if (right <= left || a.bottom !== b.bottom) return false;
            toast.style.pointerEvents = reading.style.pointerEvents = "auto";
            try {
                return document.elementFromPoint((left + right) / 2, (a.top + a.bottom) / 2) === toast;
            }
            finally {
                toast.style.pointerEvents = reading.style.pointerEvents = "";
            }
        }));
        await screenshot("map-bottom-busy");
        await evaluate(() => window.curveMapProbe.editor!.message("已新建设计"));
        assert.equal(await visible(), "已新建设计");
        await wait(() => document.querySelector("#toast")?.textContent === "计算中");
        assert.equal(await visible(), "计算中");
        await evaluate(() => window.curveMapProbe.release!());
        await idle();
        await saved();
        assert.equal(await visible(), "");
    });
}

type MarkText = {
    x: number;
    bottom: number;
    center: number;
    align: CanvasTextAlign;
};
declare global {
    interface Window { markTextProbe: Record<string, MarkText>; textFadeFrames: Record<string, number>[] }
}

async function checkKeycaps(url: string): Promise<void> {
    await withCurveMap(url, "round46-keycaps", async ({ cdp, evaluate, key, pointer, screenshot, tool, wait }) => {
        await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 4, mobile: false });
        const popup = ".hint-details";
        async function capture(theme: string, name: string, keys: string[]): Promise<void> {
            const at = await evaluate((): Point => {
                const box = document.querySelector("#mode-hint .hint-entry")!.getBoundingClientRect();
                return [box.left + box.width / 2, box.top + box.height / 2];
            });
            await pointer("mouseMoved", at, 0, "none");
            await wait(s => document.querySelector(s)?.matches(":popover-open"), popup);
            const caps = await evaluate(({ popup, keys }) => [...document.querySelectorAll(popup + " kbd")]
                .filter(cap => keys.includes(cap.textContent!)).map(cap => {
                    const box = cap.getBoundingClientRect(), style = getComputedStyle(cap);
                    return { key: cap.textContent, height: box.height, shadow: style.boxShadow, lineHeight: style.lineHeight,
                        fontSize: style.fontSize, trim: getComputedStyle(cap.firstElementChild!).getPropertyValue("text-box-trim"),
                        clip: { x: Math.floor(box.left), y: Math.floor(box.top), width: Math.ceil(box.width) + 1, height: 19 } };
                }), { popup, keys });
            assert.deepEqual(caps.map(cap => cap.key).sort(), [...keys].sort());
            for (const cap of caps) {
                assert.deepEqual([cap.height, cap.lineHeight, cap.trim], [18, cap.fontSize, "trim-both"]);
                assert.match(cap.shadow, /0px -1px 0px 0px inset/);
                await screenshot("keycap-" + theme + "-" + cap.key, cap.clip);
            }
            const clip = await evaluate(s => {
                const box = document.querySelector(s)!.getBoundingClientRect();
                return { x: Math.floor(box.left), y: Math.floor(box.top), width: Math.ceil(box.width), height: Math.ceil(box.height) };
            }, popup);
            await screenshot("keycaps-" + theme + "-" + name, clip);
        }
        for (const theme of ["light", "dark"]) {
            await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
            await wait(theme => document.documentElement.dataset.theme === theme, theme);
            await capture(theme, "selection", ["Alt", "Esc"]);
            await tool("地件", "pen");
            await capture(theme, "pen", ["Shift", "S"]);
            await key("Escape");
        }
    }, syntheticDesign("ground"));
}

async function checkDisabledContours(url: string): Promise<void> {
    await withCurveMap(url, "round46-disabled-checkbox", async ({ cdp, click, evaluate, screenshot, wait }) => {
        const toggle = "input[data-layer=contours]", numbers = "input[data-layer=contourLabels]";
        await click("[data-tab=layers]");
        for (const theme of ["light", "dark"]) {
            await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
            await wait(theme => document.documentElement.dataset.theme === theme, theme);
            for (const checked of [true, false]) {
                if (!await evaluate(s => document.querySelector<HTMLInputElement>(s)!.checked, toggle)) await click(toggle);
                if (checked !== await evaluate(s => document.querySelector<HTMLInputElement>(s)!.checked, numbers)) await click(numbers);
                await click(toggle);
                const result = await evaluate(s => {
                    const input = document.querySelector<HTMLInputElement>(s)!;
                    const colors = document.createElement("span");
                    colors.style.color = "var(--text-disabled)";
                    colors.style.backgroundColor = "var(--bg-panel)";
                    input.after(colors);
                    const { color, backgroundColor } = getComputedStyle(colors);
                    const inputStyle = getComputedStyle(input), check = getComputedStyle(input, "::after");
                    const result = { checked: input.checked, disabled: input.disabled,
                        colors: [inputStyle.borderTopColor, inputStyle.backgroundColor, check.borderLeftColor, check.borderBottomColor],
                        expected: [color, backgroundColor, color, color] };
                    colors.remove();
                    return result;
                }, numbers);
                assert(result.disabled);
                assert.equal(result.checked, checked);
                assert.deepEqual(result.colors, result.expected);
                await screenshot("disabled-checkbox-" + theme + (checked ? "-checked" : "-unchecked"));
            }
        }
    }, syntheticDesign("ground"));
}

async function checkTextAvoidance(url: string): Promise<void> {
    const design = syntheticDesign("ground"), location: Point = [12, -10];
    design.marks = [
        fixtureMark(design, { kind: "text", id: "A", label: "很长的标记 A", point: location, follow: "map" }),
        fixtureMark(design, { kind: "text", id: "B", label: "B", point: location, follow: "map" })
    ];
    design.sections = ["C", "D"].map(id => fixtureSection(design, { id, label: "剖面线 " + id, points: [[-20, 12], [20, 12]] }));
    await withCurveMap(url, "round46-text-layout", async ({ click, evaluate, frame, paint, pixels, pointer, wait }) => {
        const names = (): Promise<string[]> => evaluate(() => window.curveMapProbe.mapText);
        assert.deepEqual((await names()).filter(name => ["很长的标记 A", "B", "剖面线 C", "剖面线 D"].includes(name)).sort(),
            ["B", "剖面线 D"]);
        const [x, y] = pixels(await frame(), location);
        await pointer("mousePressed", [x - 18, y - 11]);
        await pointer("mouseReleased", [x - 18, y - 11]);
        await paint();
        assert.notEqual((await frame()).selection?.id, "A");
        await click("[data-tab=marks]");
        await evaluate(() => {
            const map = window.curveMapProbe.editor!.map, original = map.draw;
            const ctx = CanvasRenderingContext2D.prototype, fillText = ctx.fillText;
            let frame: Record<string, number> = {};
            window.textFadeFrames = [];
            map.draw = function (...args) {
                frame = {};
                original.apply(this, args);
                window.textFadeFrames.push(frame);
            };
            ctx.fillText = function (text, x, y, width) {
                if (this.canvas.id === "map") frame[text] = this.globalAlpha;
                if (width === undefined) fillText.call(this, text, x, y);
                else fillText.call(this, text, x, y, width);
            };
        });
        await click("[data-mark=A]");
        await wait(() => !window.curveMapProbe.editor!.map.textAnimating &&
            window.curveMapProbe.mapText.includes("很长的标记 A") && !window.curveMapProbe.mapText.includes("B"));
        const samples = await evaluate(() => window.textFadeFrames);
        assert(samples.filter(sample => sample["很长的标记 A"] > 0 && sample["很长的标记 A"] < 1).length >= 2);
        assert(samples.some(sample => sample.B > 0 && sample.B < 1));
        const settled = await evaluate(async () => {
            const before = window.textFadeFrames.length;
            await new Promise(resolve => setTimeout(resolve, 70));
            return before === window.textFadeFrames.length;
        });
        assert(settled, "Animation frames stop after the transition");
        await click("[data-section=C]");
        await wait(() => !window.curveMapProbe.editor!.map.textAnimating &&
            window.curveMapProbe.mapText.includes("剖面线 C") && !window.curveMapProbe.mapText.includes("剖面线 D"));
    }, design);
}

async function checkTextMarks(url: string): Promise<void> {
    const design = syntheticDesign("ground"), mark: Point = [7, -9], screen: Point = [160, 125];
    design.fields.F = { label: "基质", precision: .01, unit: "%" };
    design.geoNodes.push(addLayer(design, "F", rect(-8, -15, 17, -2), { type: "ground", value: .42 }, "F"));
    design.marks = [
        fixtureMark(design, { kind: "text", id: "A", label: "中文", point: mark, follow: "map" }),
        fixtureMark(design, { kind: "text", id: "B", label: "375", point: screen, follow: "screen", showValue: true })
    ];
    await withCurveMap(url, "round45-text-positions", async ({ authored, click, evaluate, frame, key, paint, pixels, pointer, saved, screenshot, tap, tool, undo }) => {
        await evaluate(() => {
            const ctx = CanvasRenderingContext2D.prototype, fillText = ctx.fillText;
            const records: typeof window.markTextProbe = window.markTextProbe = {};
            ctx.fillText = function (text, x, y, width) {
                if (this.canvas.id === "map") {
                    const { actualBoundingBoxDescent, actualBoundingBoxLeft, actualBoundingBoxRight } = this.measureText(text);
                    records[text] = { x, bottom: y + actualBoundingBoxDescent, center: x + (actualBoundingBoxRight - actualBoundingBoxLeft) / 2,
                        align: this.textAlign };
                }
                if (width === undefined) fillText.call(this, text, x, y);
                else fillText.call(this, text, x, y, width);
            };
        });
        await click("#fit");
        await paint();
        const local = pixels(await frame(), mark, true);
        const colors = mapColors.light;
        const dot = async (p: Point): Promise<string[]> => (await evaluate(() => window.curveMapProbe.dots))
            .filter(dot => distance(dot.point, p) < .1).map(dot => dot.color);
        for (const [name, [x, y]] of [["中文", local], ["375", screen]] as const) {
            const text = await evaluate(name => window.markTextProbe[name], name);
            assert.equal(text.align, "center");
            assert(Math.abs(text.center - x) <= 1);
            assert(Math.abs(text.x - x) <= 1);
            assert(Math.abs(text.bottom - y + 6) <= 1);
            assert.deepEqual(await dot([x, y]), []);
        }
        await screenshot("round45-mark-normal");
        const at = pixels(await frame(), mark), reading = (): Promise<string[]> => evaluate(() => window.curveMapProbe.mapText);
        await pointer("mouseMoved", at, 0, "none");
        await paint();
        assert.deepEqual(await dot(local), [colors.bgPanel, colors.accent]);
        await screenshot("round45-mark-hover");

        await pointer("mousePressed", [at[0], at[1] - 11]);
        await pointer("mouseReleased", [at[0], at[1] - 11]);
        await pointer("mouseMoved", [at[0] + 30, at[1] - 40], 0, "none");
        await paint();
        assert.deepEqual((await frame()).selection, { kind: "mark", id: "A" });
        assert.deepEqual(await dot(local), [colors.accent]);
        await screenshot("round45-mark-selected");
        await key("Escape");
        await tap(mark);
        assert.deepEqual((await frame()).selection, { kind: "mark", id: "A" });
        const checkbox = "#properties input[type=checkbox]";
        const selectedMark = async (): Promise<Mark<import("../../src/app/types.ts").Expression, "authored">> => (await authored()).marks.find(mark => mark.id === "A")!;
        const showValue = async (): Promise<boolean | undefined> => {
            const mark = await selectedMark();
            assert(mark.kind === "text");
            return mark.showValue;
        };
        assert(await evaluate(() => [...document.querySelectorAll("#properties label")].some(label => label.textContent === "显示场数值")));
        await click(checkbox);
        await saved();
        await paint();
        assert.equal(await showValue(), true);
        assert((await reading()).includes("4.0 m"));
        await click(checkbox);
        await saved();
        assert.equal(await showValue(), undefined);
        await undo();
        assert.equal(await showValue(), true);
        await undo();
        assert.equal(await showValue(), undefined);
        await click(checkbox);
        await saved();

        await click("[data-tab=layers]");
        await click("button[aria-label=显示的场]");
        await click(".choices[aria-label=显示的场] [data-option=F]");
        await pointer("mouseMoved", at, 0, "none");
        await paint();
        const value = await evaluate(() => document.querySelector("#position .reading:last-child")?.textContent);
        assert.equal(value, "0.42%");
        assert((await reading()).includes(value));
        const to = pixels(await frame(), [-38, -9]);
        await pointer("mousePressed", at, 2);
        await pointer("mouseMoved", to, 2);
        await paint();
        assert((await reading()).includes("–"));
        await pointer("mouseReleased", to, 2);
        await saved();
        assert((await reading()).includes("–"));

        await click("[data-tab=marks]");
        await click("[data-mark=A]");
        await click("button[aria-label=跟随]");
        await click(".choices[aria-label=跟随] [data-option=screen]");
        await saved();
        await paint();
        assert.equal(await evaluate(selector => !!document.querySelector(selector), checkbox), false);
        assert.equal(await showValue(), true);
        assert((await reading()).includes("中文"));

        const screenAt = await evaluate(([x, y]): Point => {
            const box = document.querySelector("#map")!.getBoundingClientRect();
            return [x + box.left, y + box.top];
        }, screen);
        await pointer("mousePressed", [screenAt[0], screenAt[1] - 10]);
        await pointer("mouseReleased", [screenAt[0], screenAt[1] - 10]);
        await paint();
        assert.deepEqual((await frame()).selection, { kind: "mark", id: "B" });
        await tool("标记", "textMark");
        await tap([20, 17]);
        await saved();
        const added = (await authored()).marks.at(-1)!;
        assert(added.kind === "text" && !Object.hasOwn(added, "showValue") && !Object.hasOwn(added, "display"));
    }, design);
}

async function checkOverlayPointers(url: string): Promise<void> {
    await withLayeredMap(url, "map-overlays", async ({ cdp, click, d, evaluate, fit, frame, key, openDesign, paint, panel, point, saved, screenshot, wait }) => {
        const overlaySelectors = ["#mode-hint", "#position", ".zoom-tools"];
        const passThrough = ["#mode-hint .hint-entry", "#position"];
        const park = async (): Promise<void> => {
            await evaluate(() => window.scrollTo(0, 0));
            await paint();
        };
        async function pointer(type: string, [x, y]: Point, button = "left"): Promise<void> {
            await cdp("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1,
                buttons: type === "mouseReleased" || button === "none" ? 0 : button === "middle" ? 4 : 1 });
        }
        async function drag(from: Point, to: Point, button = "left", during?: () => Promise<void>): Promise<void> {
            await pointer("mousePressed", from, button);
            await pointer("mouseMoved", to, button);
            await paint();
            await during?.();
            await pointer("mouseReleased", to, button);
            await paint();
        }
        async function tap(at: Point): Promise<void> {
            await pointer("mousePressed", at);
            await pointer("mouseReleased", at);
            await paint();
        }
        function layout(): Promise<{
            origin: Point;
            boxes: Box[];
            width: number;
            height: number;
        }> {
            return evaluate(selectors => {
                const canvas = document.querySelector("#map")!.getBoundingClientRect();
                const boxes = selectors.map(selector => {
                    const { left, top, right, bottom } = document.querySelector(selector)!.getBoundingClientRect();
                    return [left - canvas.x, top - canvas.y, right - canvas.x, bottom - canvas.y] as Box;
                });
                return { origin: [canvas.x, canvas.y] as Point, boxes, width: canvas.width, height: canvas.height };
            }, overlaySelectors);
        }
        const mark = async (id: string): Promise<{ id: string; point: Point; box: Box; }> => (await frame()).marks.find(m => m.id === id)!;
        const selected = (): Promise<string | undefined> => evaluate(() => document.querySelector<HTMLElement>("[data-mark][aria-pressed=true]")?.dataset.mark);
        const authored = (name: string): Promise<Design> => evaluate(async name => JSON.parse(await window.disk(name)) as Design, name);
        async function uncovered(id: string): Promise<void> {
            const [l, t, r, b] = (await mark(id)).box;
            for (const [a, c, x, y] of (await layout()).boxes)
                assert(l >= x - .01 || r <= a + .01 || t >= y - .01 || b <= c + .01, JSON.stringify({ id, mark: [l, t, r, b], overlay: [a, c, x, y] }));
        }
        for (const width of [1440, 375]) {
            const name = (width === 1440 ? "map-overlay-wide" : "map-overlay-narrow") + ".json";
            await cdp("Emulation.setDeviceMetricsOverride", { width, height: 960, deviceScaleFactor: 1, mobile: false });
            await park();
            await fit();
            const { origin: [a, b], height, boxes } = await layout();
            const camera = await frame(), toWorld = ([x, y]: Point): Point => [
                camera.center[0] + (x - a - camera.width / 2) / camera.scale,
                camera.center[1] - (y - b - height / 2 - 9) / camera.scale
            ];
            const targets = await Promise.all(passThrough.map(s => point(s)));
            const [hint,, zoom] = boxes, home: Point = [a + 22, b + 75];
            const screenMarks: Mark[] = [
                fixtureMark(d, { kind: "scale", id: "hint-ruler", label: "提示比例尺", point: [hint[0] + 7, (hint[1] + hint[3]) / 2], follow: "screen" }),
                fixtureMark(d, { kind: "scale", id: "zoom-ruler", label: "工具栏比例尺", point: [zoom[2] - 8, (zoom[1] + zoom[3]) / 2], follow: "screen" }),
                fixtureMark(d, { kind: "text", id: "screen-text", label: "屏幕文字".repeat(20), point: [camera.width / 2, height - 20], follow: "screen" })
            ];
            const mapMarks: Mark[] = [...targets, await point("#fit")].map((at, i) => (fixtureMark(d, {
                kind: "text", id: "map-" + i, label: String.fromCharCode(65 + i), point: toWorld(at), follow: "map"
            })));
            const design = { ...d, marks: [...screenMarks, ...mapMarks] };
            await openDesign(name, design);
            await park();
            assert.deepEqual((await authored(name)).marks.map(m => m.point), design.marks.map(m => m.point));
            for (const m of screenMarks) await uncovered(m.id);
            const settled = await mark("screen-text");
            await pointer("mouseMoved", home, "none");
            await wait(() => !document.querySelector<HTMLElement>("#position")?.hidden);
            await pointer("mouseMoved", [a + camera.width - 20, b + height / 2], "none");
            await pointer("mouseMoved", [a + 10, b - 3], "none");
            await wait(() => document.querySelector<HTMLElement>("#position")?.hidden);
            assert.deepEqual(await mark("screen-text"), settled);
            await drag([a + settled.point[0], b + settled.point[1]], [a + camera.width / 2, home[1] + 65]);
            await saved();

            for (const [i, m] of screenMarks.slice(0, 2).entries()) {
                const { point: [x, y] } = await mark(m.id), from: Point = [a + x + 12, b + y];
                await drag(from, [home[0] + i * 125, home[1] + 25]);
                await saved();
                assert.equal(await selected(), m.id, "Screen mark drag at " + width + "px from " + from.join(", "));
                assert(distance((await authored(name)).marks[i].screen, m.screen) > 25);
            }

            for (const [i, target] of targets.entries()) {
                await pointer("mouseMoved", target, "none");
                assert.equal(await evaluate(at => document.elementFromPoint(...at)?.id, target), "map");
                if (!i) await wait(() => document.querySelector("[data-mode-hint-details]:popover-open"));
                await tap(target);
                assert.equal(await selected(), "map-" + i);
                await drag(target, [target[0], target[1] - 34], "left", async () => {
                    assert(!await evaluate(() => !!document.querySelector("[data-mode-hint-details]:popover-open")));
                });
                await saved();
                const edited = await authored(name);
                assert(distance(placedPoint(edited, edited.marks.find(m => m.id === "map-" + i)!.point), placedPoint(d, mapMarks[i].point)) > 1);
                const before = (await frame()).scale;
                await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: target[0], y: target[1], deltaX: 0, deltaY: -120 });
                await paint();
                assert((await frame()).scale > before);
                await fit();
            }

            await panel("marks");
            await click("[aria-label=新建标记]");
            await click(".creation-menu [data-option=scaleMark]");
            await park();
            await tap(await evaluate(() => {
                const { left, top } = document.querySelector(".zoom-tools")!.getBoundingClientRect();
                return [left + 1, top + 2];
            }));
            await saved();
            await paint();
            const added = (await authored(name)).marks.at(-1)!;
            assert.equal(added.kind, "scale");
            await uncovered(added.id);
            const dragged = "hint-ruler", before = await frame(), beforeDrag = (await mark(dragged)).point;
            const [sx, sy] = beforeDrag, button = await point("#plus");
            let preview: Point | undefined;
            await drag([a + sx + 10, b + sy], button, "left", async () => {
                await uncovered(dragged);
                preview = (await mark(dragged)).point;
            });
            await saved();
            const placed = (await authored(name)).marks.find(m => m.id === dragged)!.screen;
            assert(preview && distance(placed, preview) < .02 && distance(placed, beforeDrag) > 3);
            assert.equal((await frame()).scale, before.scale, "Release over the zoom button finishes the canvas drag");
            assert.equal(await selected(), dragged);
            await click("#minus");
            await paint();
            const smaller = (await frame()).scale;
            assert(smaller < before.scale);
            await click("#plus");
            await paint();
            assert.equal((await frame()).scale, before.scale);
            await evaluate(() => document.querySelector<HTMLButtonElement>("#minus")!.focus());
            await key("Enter");
            await paint();
            assert.equal((await frame()).scale, smaller);
            await fit();
            assert.equal((await frame()).scale, before.scale);
            assert.equal(await selected(), dragged);

            const middle = await point("#map"), covered = mapMarks.at(-1)!;
            await drag(middle, [middle[0] - 100, middle[1] - 140], "middle");
            const now = await mark(covered.id), v = await frame();
            const visibleX = a + (now.point[0] - v.center[0]) * v.scale + v.width / 2;
            const visibleY = b + (v.center[1] - now.point[1]) * v.scale + v.height / 2 + 9;
            await tap([visibleX, visibleY]);
            assert.equal(await selected(), covered.id);
            assert.deepEqual((await authored(name)).marks.find(m => m.id === covered.id)!.point, covered.point);
        }
        await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
        await park();
        await fit();
        await panel("layers");
        if (!await evaluate(() => document.querySelector<HTMLInputElement>("[data-layer=grid]")!.checked)) await click("[data-layer=grid]");
        const [x, y] = await point("#map"), box = await layout();
        await drag([x, y], [x, y + 125], "middle");
        await pointer("mouseMoved", [x, y], "none");
        await wait(() => !document.querySelector<HTMLElement>("#position")?.hidden);
        for (const theme of ["light", "dark"]) {
            await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
            await wait(theme => document.documentElement.dataset.theme === theme, theme);
            await paint();
            assert(await evaluate(() => [...document.querySelectorAll(".map-chip")].every(el => {
                const style = getComputedStyle(el);
                return style.opacity === "1" && /\/ 0\.9\)$/.test(style.backgroundColor);
            })));
            await screenshot("map-overlay-" + theme, { x: box.origin[0], y: box.origin[1] + box.height - 114, width: box.width, height: 114 });
        }
    });
}