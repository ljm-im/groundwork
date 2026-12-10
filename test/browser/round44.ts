import assert from "node:assert/strict";
import { placedPoint } from "../../src/core/design/curveReferences.ts";
import { type Design, type Point, type PointHolder } from "../../src/core/design/v5.ts";
import { distance } from "../../src/core/math/geometry.ts";
import { mapColors } from "../../src/render/palette.ts";
import { terrainNode, addLayer, fixtureMark, fixtureSection, literalCurve, rect, syntheticDesign } from "../scenarios.ts";
import { withCurveMap } from "./curveMapFixture.ts";

export function checkPointReferences(url: string): Promise<void> {
    const d = syntheticDesign(), source = d.geoNodes[1];
    assert(source.construction.type === "outline" && "curve" in source.construction.outlines[0]);
    const { curve: curveId } = source.construction.outlines[0], curve = literalCurve(d, curveId);
    const node = curve.nodes[2], nodeAt: Point = [node.p[0] + 5, node.p[1]], otherNode = curve.nodes[3],
        otherAt: Point = [otherNode.p[0] + 5, otherNode.p[1]], free: Point = [33, 26];
    source.construction.outlines[0].offset = [5, 0];
    source.fill = "#88a173";
    d.geometry[curveId].label = "备选轮廓";
    const m = addLayer(d, "M", rect(-34, 12, -7, 34), {
        type: "mountain", ridges: [], valleys: [], peaks: [{ at: [-18, 22], height: 14, radius: 3, noise: 0, scale: 1 }]
    });
    m.label = "山";
    d.geoNodes.push(m);
    const section = fixtureSection(d, { id: "Q", label: "剖面 1", points: [[26, 14], [32, 7]] });
    const point = section.points[0];
    assert("point" in point);
    point.offset = [-4, 1];
    d.geometry[point.point].label = "共用点";
    d.sections.push(section);
    d.marks.push({ id: "L", label: "说明", kind: "text", point: { ...point, offset: [-5, 6] }, follow: "map", screen: [0, 0] });
    const screen = fixtureMark(d, { id: "S", label: "屏幕标记", kind: "text", follow: "screen", point: [105, 95] });
    assert("point" in screen.point);
    const screenId = screen.point.point;
    d.geometry[screenId].label = "屏幕标记用点";
    d.geometry[screenId].independent = true;
    d.marks.push(screen);
    d.geometry.free = { point: free, independent: true, label: "自由点" };

    return withCurveMap(url, "round44-point-references", async page => {
        const { click, text, key, paint, pointer, pixels, frame, evaluate, screenshot, tap, drag, saved, authored, disk, undo, wait } = page;
        const status = ".drawing-status", position = "#properties .geometry-box[aria-label=位置]";
        const pen = "#properties [aria-label=选取或移动位置]", ref = "#properties .geometry-reference[data-tip=引用点]";
        const menu = ".reference-menu[aria-label=\"引用点\"]";
        const root = (id: string): string => "#properties [aria-label=" + id + "]";
        const peak = (design: Design): PointHolder => {
            const f = terrainNode(design.geoNodes.find(n => n.id === "M")!).function;
            assert(f.type === "mountain");
            return f.peaks[0].at;
        };
        const move = async (p: Point): Promise<void> => {
            await pointer("mouseMoved", pixels(await frame(), p), 0, "none");
            await paint();
        };
        const dotColors = async (p: Point): Promise<string[]> => {
            const at = pixels(await frame(), p, true);
            return (await evaluate(() => window.curveMapProbe.dots)).filter(dot => distance(dot.point, at) < .05).map(dot => dot.color);
        };
        const menuNames = (): Promise<string[]> => evaluate(sel => [...document.querySelectorAll(sel + " [role=option]")].map(option => option.textContent!.trim()), menu);
        async function peakRow(): Promise<void> {
            await click("[data-geo-node=M]");
            await click("[data-property-tab=function]");
            if (!(await evaluate(sel => !!document.querySelector(sel), pen))) await evaluate(() => {
                [...document.querySelectorAll<HTMLButtonElement>("#properties .subitem-toggle")]
                    .find(button => button.textContent?.trim() === "山峰 1")!.click();
            });
            await paint();
        }
        await peakRow();
        await click("[data-tab=layers]");
        const geometryLayer = "input[data-layer=geoNodes]";
        if (await evaluate(sel => document.querySelector<HTMLInputElement>(sel)!.checked, geometryLayer)) await click(geometryLayer);
        await click(pen);
        await move(nodeAt);
        assert(!(await dotColors(nodeAt)).includes(mapColors.light.accent), "A fill-only outline has no visible node candidate");
        await key("Escape");
        await click(geometryLayer);
        await click("[data-tab=terrain]");

        await click(ref);
        const names = await menuNames();
        assert(names.includes("共用点") && names.includes("自由点") && names.includes("屏幕标记用点"));
        assert(!names.includes("解除引用") && !names.includes("备选轮廓"));
        await click(menu + " [data-option=\"point:" + screenId + "\"]");
        await saved();
        assert.deepEqual(peak(await authored()), { point: screenId });
        await undo();
        await peakRow();

        await click(pen);
        assert.equal(await text(status + " strong"), "选取或移动“山”的山峰 1");
        assert.equal(await text(status + " > span"), "单击点或节点换用它，单击空白处移到那里");
        assert(!(await dotColors(nodeAt)).includes(mapColors.light.accent));
        await move(nodeAt);
        assert((await dotColors(nodeAt)).includes(mapColors.light.accent));
        await screenshot("round44-node-candidate");
        await tap(nodeAt);
        await saved();
        assert.equal(await text(position), "备选轮廓.节点 3");
        assert.deepEqual(peak(await authored()), { curve: curveId, node: node.id, offset: [5, 0] });
        assert.deepEqual(placedPoint(await authored(), peak(await authored())), nodeAt);

        await click(position);
        await paint();
        assert.deepEqual((await frame()).selectionPath, [{ kind: "geoNode", id: "M" }, { kind: "holder", group: "peaks", index: 0 }, { kind: "vertex", nodeId: node.id }]);
        assert.equal((await frame()).vertex?.index, 2);
        assert.equal(await evaluate(() => document.querySelector<HTMLInputElement>(".property-title input")?.value), "备选轮廓");
        assert.equal(await text("#properties [data-curve-node] .subitem-label"), "节点 3");
        assert(await evaluate(() => [...document.querySelectorAll("#properties .part-title h3")].every(title => title.textContent !== "引用方")));
        await screenshot("round44-fix-curve-properties");
        await click(".property-title " + "[aria-label=选取或移动位置]");
        const beforeEscape = await disk();
        await key("Escape");
        await paint();
        assert.equal(await disk(), beforeEscape);
        assert.equal(await text(status), "");

        await drag(nodeAt, 2);
        const dragged = await authored(), moved = literalCurve(dragged, curveId).nodes[2].p;
        assert(moved[0] > node.p[0]);
        assert.deepEqual(placedPoint(dragged, peak(dragged)), [moved[0] + 5, moved[1]]);
        assert.deepEqual(peak(dragged), { curve: curveId, node: node.id, offset: [5, 0] });
        await undo();
        await drag(otherAt, 2);
        assert.equal((await frame()).selectionPath?.at(-1)?.kind, "vertex");
        const siblingEdit = await authored();
        assert(literalCurve(siblingEdit, curveId).nodes[3].p[0] > otherNode.p[0]);
        assert.deepEqual(placedPoint(siblingEdit, peak(siblingEdit)), nodeAt);
        await undo();
        await click("#properties [data-curve-node] [aria-label=删除节点]");
        await wait(() => document.querySelector<HTMLDialogElement>("#remove-dialog")?.open);
        assert.equal(await text("#remove-heading"), "无法删除“节点 3”");
        assert.match(await text("#remove-dialog"), /山\.山峰 1\.位置/);
        await click("#remove-dialog [value=cancel]");
        await click("[data-property-tab=function]");
        await paint();
        assert.equal((await frame()).selectionPath?.at(-1)?.kind, "holder");
        await drag(nodeAt, 2);
        const placed = await authored();
        assert.deepEqual(literalCurve(placed, curveId).nodes[2].p, node.p);
        assert(placedPoint(placed, peak(placed))[0] > nodeAt[0]);
        await undo();

        await click("[data-geo-node=T]");
        await click("[data-property-tab=region]");
        if (!(await evaluate(() => !!document.querySelector("#properties [aria-label=选取或重画轮廓]"))))
            await click("#properties [data-outline] .subitem-toggle");
        await click("#properties [aria-label=选取或重画轮廓]");
        await tap([58, -18]);
        await wait(() => document.querySelector<HTMLDialogElement>("#remove-dialog")?.open);
        assert.equal(await text("#remove-heading"), "无法重画“备选轮廓”");
        assert.match(await text("#remove-dialog"), /山\.山峰 1\.位置/);
        await click("#remove-dialog [value=cancel]");
        await peakRow();

        await click(pen);
        await tap(free, 2);
        await saved();
        const ctrl = await authored();
        assert.deepEqual(peak(ctrl), { curve: curveId, node: node.id, offset: [5, 0] });
        assert(distance(placedPoint(ctrl, peak(ctrl)), free) < .02);
        await undo();
        await peakRow();

        await click(ref);
        assert((await menuNames()).includes("解除引用"));
        await click(menu + " [data-option=unlink]");
        await saved();
        const unlinked = await authored(), ownPoint = peak(unlinked);
        assert("point" in ownPoint && !unlinked.geometry[ownPoint.point].independent);
        assert.deepEqual(placedPoint(unlinked, ownPoint), nodeAt);
        await click(ref);
        assert(!(await menuNames()).includes("解除引用"));
        const option = menu + " [data-option=\"point:" + point.point + "\"]";
        const optionCenter = await evaluate(sel => {
            const { left, top, width, height } = document.querySelector(sel)!.getBoundingClientRect();
            return [left + width / 2, top + height / 2] as [number, number];
        }, option);
        await pointer("mouseMoved", optionCenter, 0, "none");
        await paint();
        for (const p of [[22, 15], [21, 20]] as Point[]) assert((await dotColors(p)).includes(mapColors.light.accent));
        await click(option);
        await saved();
        assert.equal(await text(position), "共用点");
        assert.deepEqual(peak(await authored()), { point: point.point, offset: [-4, 1] });

        await click(pen);
        await tap([10, 26]);
        await saved();
        const movedPoint = await authored();
        assert(distance(placedPoint(movedPoint, peak(movedPoint)), [10, 26]) < .02);
        assert(distance(placedPoint(movedPoint, movedPoint.marks[0].point), [9, 31]) < .02);

        await click("[data-tab=layers]");
        if (!(await evaluate(() => document.querySelector<HTMLInputElement>("input[data-layer=geometry]")!.checked)))
            await click("input[data-layer=geometry]");
        await click(pen);
        await tap([0, 0]);
        await saved();
        assert.deepEqual(peak(await authored()), { point: screenId });
        await click(pen);
        await tap(free);
        await saved();
        assert.deepEqual(peak(await authored()), { point: "free" });

        await click("[data-tab=marks]");
        await click("[data-section=Q]");
        await click("[data-property-tab=section]");
        assert(await evaluate(() => document.querySelector("[aria-label=\"为“起点”引用点\"]") && document.querySelector("[aria-label=\"为“终点”引用点\"]")));
        await click(root("选取或移动起点"));
        assert.equal(await text(status + " strong"), "选取或移动“剖面 1”的起点");
        await tap(otherAt);
        await saved();
        assert.deepEqual((await authored()).sections[0].points[0], { curve: curveId, node: otherNode.id, offset: [5, 0] });

        await click("[data-mark=L]");
        assert(await evaluate(() => document.querySelector("[aria-label=\"为“位置”引用点\"]")));
        await click(pen);
        assert.equal(await text(status + " strong"), "选取或移动“说明”的位置");
        await tap(nodeAt);
        await saved();
        assert.deepEqual((await authored()).marks[0].point, { curve: curveId, node: node.id, offset: [5, 0] });
        await click("[data-mark=S]");
        assert.equal(await text(position), "");

        await click("[data-tab=inputs]");
        await click("[data-select-geometry=free]");
        await click(".property-title [aria-label=移动点]");
        assert.equal(await text(status + " strong"), "移动点");
        await tap(nodeAt);
        await saved();
        const movedFree = await authored(), independent = movedFree.geometry.free;
        assert("point" in independent && distance(independent.point, nodeAt) < .02);
        assert.deepEqual(peak(movedFree), { point: "free" });
    }, d);
}

export function checkMarkFollowPlacements(url: string): Promise<void> {
    const d = syntheticDesign();
    const mark = fixtureMark(d, { id: "L", label: "共用标记", kind: "text", point: [12, 17], follow: "map", screen: [95, 125] });
    assert("point" in mark.point);
    mark.point.offset = [-3, 2];
    d.marks.push(mark);
    d.geoNodes.push(addLayer(d, "M", rect(1, 11, 28, 31), {
        type: "mountain", ridges: [], valleys: [], peaks: [{ at: { ...mark.point, offset: [4, -2] }, height: 10, radius: 4, noise: 0, scale: 1 }]
    }));

    return withCurveMap(url, "round44-mark-follow", async page => {
        const { click, cdp, frame, evaluate, paint, saved, authored, undo } = page;
        const locate = (): Promise<{ screen: Point; world: Point; }> => evaluate(() => {
            const editor = window.curveMapProbe.editor!;
            const mark = editor.project.resolved.marks.find(item => item.id === "L")!;
            const screen = editor.map.visibleMarkPoint(mark);
            return { screen, world: editor.map.world(...screen) };
        });
        const choose = async (mode: "screen" | "map"): Promise<void> => {
            await click("#properties .choice-face[aria-label=跟随]");
            await click(".choices[aria-label=跟随] [data-option=" + mode + "]");
            await saved();
            await paint();
            assert(!await evaluate(() => document.querySelector<HTMLDialogElement>("#remove-dialog")?.open));
        };
        const peakPosition = (design: Design): Point => {
            const node = terrainNode(design.geoNodes.find(item => item.id === "M")!);
            assert(node.function.type === "mountain");
            return placedPoint(design, node.function.peaks[0].at);
        };

        await click("[data-tab=marks]");
        await click("[data-mark=L]");
        const original = await authored(), anchor = (await locate()).screen;
        await choose("screen");
        const screened = await authored();
        assert.equal(screened.marks[0].follow, "screen");
        assert.deepEqual(screened.marks[0].point, original.marks[0].point);
        assert(distance((await locate()).screen, anchor) < 1e-9);

        const { origin } = await frame();
        await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: origin[0], y: origin[1], deltaX: 72, deltaY: 24 });
        await paint();
        assert(distance((await frame()).origin, origin) > 10);
        const beforeMap = await locate();
        assert(distance(beforeMap.screen, anchor) < 1e-9);
        await choose("map");
        const mapFollow = await authored();
        assert.equal(mapFollow.marks[0].follow, "map");
        assert(distance((await locate()).screen, beforeMap.screen) < 1e-9);
        assert(distance(placedPoint(mapFollow, mapFollow.marks[0].point), beforeMap.world) < 1e-9);
        assert.notDeepEqual(mapFollow.marks[0].point.offset, original.marks[0].point.offset);
        assert.deepEqual(mapFollow.geometry, original.geometry);
        assert.deepEqual(peakPosition(mapFollow), peakPosition(original));
        await undo();
        assert.deepEqual(await authored(), screened);
    }, d);
}