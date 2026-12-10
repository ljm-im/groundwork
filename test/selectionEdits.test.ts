import "../configs/register-svelte.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { copyName, newGeometryName } from "../src/app/state/defaultNames.ts";
import { selectionName, selectionRows } from "../src/app/state/selectionText.ts";
import { curveGraph, geoHolderSlots } from "../src/core/design/curveReferences.ts";
import { serializeDesign } from "../src/core/design/model.ts";
import { resolveDesign } from "../src/core/design/parameters.ts";
import { type Design, type TerrainNode } from "../src/core/design/v5.ts";
import { History } from "../src/core/edit/history.ts";
import { addGeometry } from "../src/core/edit/geoNodes.ts";
import { copySelectionGroup } from "../src/core/edit/selectionCopy.ts";
import { planSelectionRemoval } from "../src/core/edit/selectionRemoval.ts";
import { holderLayer, placementSelection, type SelectionPath } from "../src/core/edit/selection.ts";
import { type Selection } from "../src/core/edit/types.ts";
import { testTerrainClient } from "./computeFixture.ts";
import { addLayer, fixtureCurve, fixtureMark, literalCurve, openCurve, polygon, rect, syntheticDesign } from "./scenarios.ts";

const terrain = (id: string): SelectionPath => [{ kind: "geoNode", id }];
const strip = (d: Design, id: string, along: string, outline?: number): TerrainNode =>
    addLayer(d, id, { type: "strip", along, outline, widths: [2, 2] }, { type: "blend" });

test("Selection properties list landforms in top-to-bottom stack order", () => {
    const d = syntheticDesign(), box = rect(-10, -10, 10, 10), flat = { type: "flat", amount: 1 } as const;
    d.geoNodes.push(addLayer(d, "A", box, flat), addLayer(d, "B", box, flat));
    assert.deepEqual(selectionRows(d, curveGraph(d), [terrain("A"), terrain("B")], "geoNode").map(row => row.path),
        [terrain("B"), terrain("A")]);
});

test("List range selection uses visible rows, skips other types and moves the clicked row to the end", async t => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const d = syntheticDesign(), editor = new Editor(testTerrainClient());
    t.mock.method(editor, "reconcileProject", () => {});
    const point = (x: number): Selection => ({ kind: "geometry", id: addGeometry(d, { point: [x, 0] }, newGeometryName, true) });
    const a = point(1), curve: Selection = { kind: "geometry", id: addGeometry(d, rect(0, 0, 2, 2).outlines[0], newGeometryName, true) };
    const b = point(2), hidden = point(3), c = point(4), end = point(5), outside = point(6);
    const mark = fixtureMark(d, { id: "mark", label: "Point", kind: "text", follow: "map", point: [0, 0] });
    d.marks.push(mark);
    await editor.replace(d, true);
    const rows = [a, curve, b, c, end, outside], shift = { ctrlKey: false, metaKey: false, shiftKey: true };
    const click = (row: Selection): void => editor.selectRow(row.kind, row.id, shift, rows);
    const roots = (): Selection[] => editor.selectionPaths.map(([root]) => root);
    editor.select(outside);
    editor.toggleSelection([b]);
    editor.toggleSelection([a]);
    click(end);
    assert.deepEqual(roots(), [outside, b, a, c, end]);
    click(a);
    assert.deepEqual(roots(), [outside, b, c, end, a]);
    click(curve);
    assert.deepEqual(roots(), [outside, b, c, end, a]);

    editor.select(end);
    click(a);
    assert.deepEqual(roots(), [end, c, b, a]);
    editor.select(hidden);
    click(end);
    assert.deepEqual(roots(), [hidden]);

    const deeper = placementSelection(d, curveGraph(d), { kind: "mark", id: mark.id });
    assert.equal(deeper.length, 2);
    editor.selectPath(deeper);
    click(end);
    assert.deepEqual(editor.selectionPaths, [deeper]);
    editor.dispose();
});

test("Group disable and enable each take one edit and keep the selected landforms", async t => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const d = syntheticDesign(), editor = new Editor(testTerrainClient());
    t.mock.method(editor.files, "remember", () => {});
    t.mock.method(editor, "reconcileProject", () => {});
    const area = rect(-15, -10, 15, 10), flat = { type: "flat", amount: 1 } as const;
    d.geoNodes.push(addLayer(d, "A", area, flat), { ...addLayer(d, "B", area, flat), disabled: true });
    await editor.replace(d, true);
    editor.history = new History(d);
    const selection = [terrain("A"), terrain("B")];
    const disabled = (): string[] => editor.project.design.geoNodes.filter(n => n.disabled).map(n => n.id);
    editor.selectPath(selection[0]);
    editor.toggleSelection(selection[1]);
    assert.equal(editor.selectedGeoDisabled, false);
    assert.deepEqual(disabled(), ["B"]);

    await editor.toggleSelectedGeo();
    assert.equal(editor.history.index, 1);
    assert.equal(editor.selectedGeoDisabled, true);
    assert.deepEqual(disabled(), ["A", "B"]);
    assert.deepEqual(editor.selectionPaths, selection);
    await editor.toggleSelectedGeo();
    assert.equal(editor.history.index, 2);
    assert.deepEqual(disabled(), []);
    assert.deepEqual(editor.selectionPaths, selection);

    await editor.navigate(false);
    assert.equal(editor.history.index, 1);
    assert.deepEqual(disabled(), ["A", "B"]);
    assert.deepEqual(editor.selectionPaths, selection);
    await editor.navigate(false);
    assert.equal(editor.history.index, 0);
    assert.deepEqual(disabled(), ["B"]);
    assert.deepEqual(editor.selectionPaths, selection);
    editor.dispose();
});

test("Deleting a landform together with its strip is atomic and restores the selection on undo", async t => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const d = syntheticDesign(), editor = new Editor(testTerrainClient());
    t.mock.method(editor, "reconcileProject", () => {});
    t.mock.method(editor.files, "remember", () => {});
    d.geoNodes.push(addLayer(d, "A", rect(-22, -18, -7, -3), { type: "flat", amount: 1 }), strip(d, "S", "A", 0));
    await editor.replace(d, true);
    editor.history = new History(d);
    const before = serializeDesign(editor.project.design), paths = [terrain("A"), terrain("S")];
    editor.selectPath(paths[0]);
    editor.toggleSelection(paths[1]);
    await editor.removeSelected();
    assert.equal(editor.removal, null);
    assert(!editor.project.design.geoNodes.some(n => n.id === "A" || n.id === "S"));
    assert.deepEqual(editor.selectionPaths, []);
    assert.equal(editor.history.index, 1);
    await editor.navigate(false);
    assert.equal(serializeDesign(editor.project.design), before);
    assert.deepEqual(editor.selectionPaths, paths);
    await editor.navigate(true);
    assert.deepEqual(editor.selectionPaths, []);
    editor.dispose();
});

test("Deleting nodes lists all surviving references and never removes part of the selection", async t => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const d = syntheticDesign(), editor = new Editor(testTerrainClient());
    t.mock.method(editor, "reconcileProject", () => {});
    const owner = addLayer(d, "A", { type: "outline", outlines: [{ curve: polygon([
        [-18, -6], [-14, -11], [-7, -11], [-3, -6], [-3, 2], [-9, 7], [-16, 3]
    ]) }] }, { type: "flat", amount: 1 });
    d.geoNodes.push(owner);
    const [outline] = geoHolderSlots(owner, 0);
    assert("curve" in outline.value);
    const curve = outline.value.curve, point = { curve, node: "2" };
    d.marks.push({ id: "A", label: "A 标记", kind: "text", follow: "map", screen: [1, 1], point });
    d.sections.push({ id: "B", label: "B 剖面", points: [point, { curve, node: "1" }] });
    await editor.replace(d, true);
    const before = serializeDesign(editor.project.design), base = placementSelection(d, curveGraph(d), terrain("A")[0], holderLayer("outlines"));
    const selected: SelectionPath[] = ["0", "2", "4"].map(nodeId => [...base, { kind: "vertex", nodeId }]);
    editor.selectPath(selected[0]);
    for (const path of selected.slice(1)) editor.toggleSelection(path);
    assert.equal(editor.removeSelected(), undefined);
    assert.equal(editor.removal?.title, "无法删除 3 个节点");
    assert.deepEqual(editor.removal?.items?.map(item => item.text), ["“B 剖面.起点”", "“A 标记.位置”"]);
    assert.equal(serializeDesign(editor.project.design), before);
    assert.deepEqual(editor.selectionPaths, selected);
    editor.dispose();
});

test("Batch node deletion checks the final size and preserves the IDs of unselected nodes", () => {
    const d = syntheticDesign(), root = terrain("T")[0], outline = placementSelection(d, curveGraph(d), root, holderLayer("outlines"));
    d.geoNodes.find(n => n.id === root.id)!.label = "西台";
    const square: SelectionPath[] = ["0", "2"].map(nodeId => [...outline, { kind: "vertex", nodeId }]);
    const blocked = planSelectionRemoval(d, curveGraph(d), square);
    assert.equal(blocked.perform, undefined);
    assert.deepEqual(blocked.restrictions.map(item => item.detail.key), ["errors.closedNodes"]);
    assert.deepEqual(blocked.restrictions[0].path, [root, holderLayer("outlines")]);
    assert.equal(selectionName(d, curveGraph(d), blocked.restrictions[0].path), "“西台”.轮廓 1");

    const independent = addGeometry(d, { curve: openCurve([{ p: [0, 0] }, { p: [1, 0] }]) }, newGeometryName, true);
    d.geometry[independent].label = "曲线 1";
    const independentRoot = { kind: "geometry", id: independent } as const;
    const standalone = planSelectionRemoval(d, curveGraph(d), [[independentRoot, { kind: "vertex", nodeId: "node-0" }]]);
    assert.equal(standalone.restrictions[0].detail.key, "errors.openNodes");
    assert.deepEqual(standalone.restrictions[0].path, [independentRoot]);
    assert.equal(selectionName(d, curveGraph(d), standalone.restrictions[0].path), "曲线 1");

    const n = addLayer(d, "A", { type: "outline", outlines: [{ curve: polygon([
        [-18, -6], [-14, -11], [-7, -11], [-3, -6], [-3, 2], [-9, 7], [-16, 3]
    ]) }] }, { type: "flat", amount: 1 });
    d.geoNodes.push(n);
    const graph = curveGraph(d), branch = placementSelection(d, graph, terrain("A")[0], holderLayer("outlines"));
    const id = branch[2];
    assert(id.kind === "geometry");
    const paths: SelectionPath[] = ["4", "0", "2"].map(nodeId => [...branch, { kind: "vertex", nodeId }]);
    const plan = planSelectionRemoval(d, graph, paths), draft = structuredClone(d);
    assert(plan.perform);
    plan.perform(draft);
    assert.deepEqual(literalCurve(draft, id.id).nodes.map(node => node.id), ["1", "3", "5", "6"]);
    const segments: SelectionPath[] = ["0", "6"].map(nodeId => [...branch, { kind: "segment", nodeId }]);
    const spanning = planSelectionRemoval(d, graph, segments), next = structuredClone(d);
    assert(spanning.perform);
    spanning.perform(next);
    assert.deepEqual(literalCurve(next, id.id).nodes.map(node => node.id), ["2", "3", "4", "5", "6"]);
});

test("Batch segment deletion can merge values that depend on other removed nodes", () => {
    const d = syntheticDesign(), root = terrain("M")[0];
    const shape = polygon([[-14, -10], [-7, -14], [3, -13], [12, -7], [10, 5], [-2, 10]]);
    const profile = { ...shape, nodes: shape.nodes.map(node => ({
        ...node, h: node.id === "1" ? "{geo:M.ridges.0.h.3}" : Number(node.id) + 10, slope: 1
    })) };
    d.geoNodes.push(addLayer(d, root.id, rect(-20, -18, 20, 18), {
        type: "mountain", ridges: [{ curve: profile }], valleys: [], peaks: []
    }));
    resolveDesign(d);
    const graph = curveGraph(d), branch = placementSelection(d, graph, root, holderLayer("ridges"));
    const selected: SelectionPath[] = ["0", "2"].map(nodeId => [...branch, { kind: "segment", nodeId }]);
    const plan = planSelectionRemoval(d, graph, selected), draft = structuredClone(d);
    assert(plan.perform);
    plan.perform(draft);
    const f = resolveDesign(draft).geoNodes.at(-1)!.function;
    assert(f.type === "mountain");
    assert.deepEqual(f.ridges[0].curve.nodes.map(node => [node.id, node.h]), [["0", 11.5], ["2", 12.5], ["4", 14], ["5", 15]]);
});

test("Batch outline deletion checks each landform and shifts surviving strip and holder references", () => {
    const d = syntheticDesign(), node = addLayer(d, "A", rect(-22, -18, -12, -8), { type: "flat", amount: 1 });
    assert(node.construction.type === "outline");
    const items = node.construction.outlines;
    items.push(fixtureCurve(d, rect(-7, -18, 3, -8).outlines[0]));
    d.geoNodes.push(node);
    const root = terrain("A")[0], paths: SelectionPath[] = [0, 1].map(index => [root, holderLayer("outlines", index)]);
    const blocked = planSelectionRemoval(d, curveGraph(d), paths);
    assert.equal(blocked.perform, undefined);
    assert.equal(blocked.restrictions[0].detail.key, "selection.keepOutline");

    items.push(fixtureCurve(d, rect(8, -18, 18, -8).outlines[0]));
    const alias = addLayer(d, "B", { type: "outline", outlines: [{ ref: "{geo:A.construction.outlines.2}" }] }, { type: "flat", amount: 1 });
    d.geoNodes.push(alias, strip(d, "S", "A", 2));
    const plan = planSelectionRemoval(d, curveGraph(d), paths), draft = structuredClone(d);
    assert.deepEqual(plan.outlines, paths);
    assert(plan.perform);
    plan.perform(draft);
    const [a, b, s] = draft.geoNodes.slice(-3);
    assert(a.construction.type === "outline" && b.construction.type === "outline" && s.construction.type === "strip");
    assert.deepEqual(a.construction.outlines, items.slice(2));
    assert.deepEqual(b.construction.outlines[0], { ref: "{geo:A.construction.outlines.0}" });
    assert.equal(s.construction.outline, 0);
    resolveDesign(draft);
});

test("Batch copies rebase strip, numeric and same-object references and share one new private curve", () => {
    const d = syntheticDesign(), a = addLayer(d, "A", rect(-22, -18, -7, -3), { type: "flat", amount: 1 });
    const source = geoHolderSlots(a, 0)[0].value;
    assert("curve" in source);
    const b = addLayer(d, "B", { type: "outline", outlines: [{ curve: source.curve, offset: [25, 0] }] },
        { type: "flat", amount: "{geo:A.amount}+2" });
    const alias = addLayer(d, "C", { type: "outline", outlines: [{ ref: "{geo:A.construction.outlines.0}" }] }, { type: "flat", amount: 1 });
    d.geoNodes.push(a, b, alias, strip(d, "S", "A", 0));
    const copies = copySelectionGroup(d, curveGraph(d), ["S", "B", "A", "C"].map(terrain), copyName, newGeometryName);
    const [copyS, copyB, copyA, copyC] = copies.map(([root]) => d.geoNodes.find(n => n.id === root.id)!);
    assert(copyS.construction.type === "strip" && copyB.function.type === "flat");
    assert.equal(copyS.construction.along, copyA.id);
    assert.equal(copyS.construction.outline, 0);
    assert.equal(copyB.function.amount, "{geo:" + copyA.id + ".amount}+2");
    const [first, second, same] = [copyA, copyB, copyC].map(n => geoHolderSlots(n, 0)[0].value);
    assert("curve" in first && "curve" in second && "ref" in same);
    assert.notEqual(first.curve, source.curve);
    assert.equal(first.curve, second.curve);
    assert.equal(same.ref, "{geo:" + copyA.id + ".construction.outlines.0}");
    assert.deepEqual(literalCurve(d, first.curve).nodes, literalCurve(d, source.curve).nodes);
    for (const [id, copy] of [["S", copyS], ["A", copyA], ["B", copyB], ["C", copyC]] as const)
        assert.equal(d.geoNodes[d.geoNodes.findIndex(n => n.id === id) + 1].id, copy.id);
    resolveDesign(d);
});

test("Copying two selected members shifts old references and retargets the copied formula", () => {
    const d = syntheticDesign(), root = terrain("M")[0], peak = { scale: 1, noise: 0, radius: 5 };
    d.geoNodes.push(addLayer(d, root.id, rect(-20, -20, 20, 20), {
        type: "mountain", ridges: [{ curve: openCurve([{ p: [-12, 0] }, { p: [-4, 1] }]) }], valleys: [], peaks: [
            { ...peak, at: [-12, 2], height: 2 },
            { ...peak, at: [4, 4], height: "{geo:M.peaks.0.height}+1" },
            { ...peak, at: [12, 5], height: "{geo:M.peaks.1.height}+1" }
        ]
    }));
    const paths: SelectionPath[] = [1, 0].map(index => [root, holderLayer("peaks", index)]);
    const copies = copySelectionGroup(d, curveGraph(d), paths, copyName, newGeometryName);
    assert.deepEqual(copies, [[root, holderLayer("peaks", 3)], [root, holderLayer("peaks", 1)]]);
    const f = d.geoNodes.at(-1)!.function;
    assert(f.type === "mountain");
    assert.deepEqual(f.peaks.map(peak => peak.height), [2, 2, "{geo:M.peaks.0.height}+1", "{geo:M.peaks.1.height}+1", "{geo:M.peaks.2.height}+1"]);
    resolveDesign(d);
});