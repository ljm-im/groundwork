import "../configs/register-svelte.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { curveGraph } from "../src/core/design/curveReferences.ts";
import { resolveDesign } from "../src/core/design/parameters.ts";
import { type Point } from "../src/core/design/v5.ts";
import { geometryPath } from "../src/core/edit/geoControls.ts";
import { holderLayer, placementSelection, type SelectionPath } from "../src/core/edit/selection.ts";
import { commitSelectionMove, previewSelectionMove, selectionMove } from "../src/core/edit/selectionMove.ts";
import { controlSnap } from "../src/app/state/mapSnaps.ts";
import { Project } from "../src/core/project.ts";
import { ProjectMap } from "../src/render/map.ts";
import { testProjectModel, testTerrainClient } from "./computeFixture.ts";
import { addLayer, fixtureMark, openCurve, rect, syntheticDesign } from "./scenarios.ts";

test("A shared outline and shared nodes move once across selected placements", () => {
    const d = syntheticDesign(), a = { kind: "geoNode", id: "A" } as const, b = { kind: "geoNode", id: "B" } as const;
    d.geoNodes.push(addLayer(d, a.id, rect(-20, -20, -5, 0), { type: "flat", amount: 1 }),
        addLayer(d, b.id, { type: "outline", outlines: [{ ref: "{geo:A.construction.outlines.0}" }] }, { type: "flat", amount: 1 }));
    const graph = curveGraph(d), delta: Point = [3, -4], paths: SelectionPath[] = [[a], [b]];
    const move = selectionMove(d, graph, paths), preview = previewSelectionMove(d, resolveDesign(d), graph, move)(delta, [0, 0]);
    assert.equal(move.curveHolders.size, 1);
    assert.deepEqual([...preview.nodes.keys()], ["A", "B"]);
    const draft = structuredClone(d);
    commitSelectionMove(draft, curveGraph(draft), move, delta, [0, 0]);
    const result = resolveDesign(draft);
    for (const root of [a, b]) {
        const node = result.geoNodes.find(n => n.id === root.id)!;
        assert.deepEqual(geometryPath(node, 0), geometryPath(preview.nodes.get(root.id)!.node, 0));
        assert.deepEqual(geometryPath(node, 0)!.nodes[0].p, [-17, -24]);
    }
    const vertices: SelectionPath[] = [a, b].map(root => [
        ...placementSelection(d, graph, root, holderLayer("outlines")), { kind: "vertex", nodeId: "0" }
    ]);
    const moved = structuredClone(d);
    commitSelectionMove(moved, curveGraph(moved), selectionMove(d, graph, vertices), delta, [0, 0]);
    const outline = vertices[0][2];
    assert(outline.kind === "geometry");
    const item = moved.geometry[outline.id];
    assert("curve" in item);
    assert.deepEqual(item.curve.nodes.slice(0, 2).map(n => n.p), [[-17, -24], [-5, -20]]);
});

test("Group snapping ignores moving neighbors and constrains the pressed vertex", async () => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const d = syntheticDesign(), root = { kind: "geoNode", id: "M" } as const;
    const points: Point[] = [[-23, 5], [-12, 12], [0, 25], [24, 32]];
    d.geoNodes.push(addLayer(d, root.id, rect(-39, 0, 36, 38), {
        type: "mountain", peaks: [], valleys: [], ridges: [{ curve: openCurve(points.map(p => ({ p }))) }]
    }));
    const editor = new Editor(testTerrainClient()), graph = curveGraph(d), project = new Project(d);
    const map: ProjectMap = Object.assign(Object.create(ProjectMap.prototype), { width: 1000, height: 800, markBoxes: [] });
    map.fit(project.terrain, false);
    Object.assign(editor, { project: testProjectModel(project), map });
    const branch = placementSelection(d, graph, root, holderLayer("ridges"));
    const paths: SelectionPath[] = [
        [...branch, { kind: "vertex", nodeId: "node-1" }],
        [...branch, { kind: "vertex", nodeId: "node-2" }]
    ];
    editor.selectPath(paths[0]);
    editor.toggleSelection(paths[1]);
    const move = selectionMove(d, graph, paths);
    const control = { role: "vertex", index: 1, path: -1, point: points[1] } as const;
    const snap = controlSnap(editor, root, control, undefined, move)!;
    const target: Point = [.1, 19];
    assert.equal(controlSnap(editor, root, control)!(target, { ctrlKey: false, shiftKey: false }).guides?.[0].kind, "align");
    assert.deepEqual(snap(target, { ctrlKey: false, shiftKey: false }), { point: target });
    const constrained = snap([-6, 13], { ctrlKey: false, shiftKey: true });
    assert.deepEqual(constrained.point, [-6, 12]);
    const draft = structuredClone(d);
    commitSelectionMove(draft, curveGraph(draft), move, [6, 0], [0, 0]);
    assert.deepEqual(geometryPath(resolveDesign(draft).geoNodes.at(-1)!, -1)!.nodes.map(node => node.p),
        [points[0], [-6, 12], [6, 25], points[3]]);
    editor.dispose();
});

test("Marks following the screen and the map use their respective coordinate units", () => {
    const d = syntheticDesign();
    d.marks = [
        fixtureMark(d, { kind: "text", id: "A", label: "A", follow: "map", point: [2, 3] }),
        fixtureMark(d, { kind: "text", id: "B", label: "B", follow: "screen", point: [20, 30] })
    ];
    const graph = curveGraph(d), paths: SelectionPath[] = [[{ kind: "mark", id: "A" }], [{ kind: "mark", id: "B" }]];
    const move = selectionMove(d, graph, paths);
    const delta: Point = [2, -3], pixels: Point = [20, 30];
    const preview = previewSelectionMove(d, resolveDesign(d), graph, move)(delta, pixels);
    assert.deepEqual(preview.heldPoints?.get(d.marks[0].point), [4, 0]);
    assert.deepEqual(preview.screenMarks?.get("B"), [40, 60]);
    commitSelectionMove(d, graph, move, delta, pixels);
    assert.deepEqual(resolveDesign(d).marks.map(mark => mark.point), [[4, 0], [40, 60]]);
});