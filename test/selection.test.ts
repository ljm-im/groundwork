import "../configs/register-svelte.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { curveGraph } from "../src/core/design/curveReferences.ts";
import { type Point } from "../src/core/design/v5.ts";
import { History } from "../src/core/edit/history.ts";
import { addGeometry, defaultFunction } from "../src/core/edit/geoNodes.ts";
import { holderLayer, placementSelection, selectionType, type SelectionPath, type SelectionType } from "../src/core/edit/selection.ts";
import { Project } from "../src/core/project.ts";
import { bounds, type Box } from "../src/core/math/geometry.ts";
import { newGeometryName } from "../src/app/state/defaultNames.ts";
import { testProjectModel, testTerrainClient } from "./computeFixture.ts";
import { terrainNode, addLayer, fixtureCurve, fixtureMark, fixtureSection, openCurve, rect, syntheticDesign } from "./scenarios.ts";

test("Selection type follows the leaf across object hierarchies", () => {
    const d = syntheticDesign();
    const point = addGeometry(d, { point: [1, 2] }, newGeometryName, true);
    const open = addGeometry(d, { curve: openCurve([{ p: [0, 1] }, { p: [2, 3] }]) }, newGeometryName, true);
    const closed = addGeometry(d, rect(-2, -2, 2, 2).outlines[0], newGeometryName, true);
    const terrain = { kind: "geoNode", id: "T" } as const, section = { kind: "section", id: "S" } as const;
    const pointRoot = { kind: "geometry", id: point } as const;
    const curveRoot = { kind: "geometry", id: closed } as const;
    const vertex = { kind: "vertex", nodeId: "0" } as const;
    d.marks.push(
        fixtureMark(d, { kind: "text", follow: "map", id: "A", label: "A", point: [3, 5] }),
        fixtureMark(d, { kind: "scale", follow: "screen", id: "B", label: "B", point: [2, 2] })
    );
    const cases: [SelectionPath, SelectionType][] = [
        [[terrain], "geoNode"], [[{ kind: "input", id: "A" }], "input"], [[{ kind: "field", id: "height" }], "field"],
        [[pointRoot], "point"], [[terrain, holderLayer("peaks"), pointRoot], "point"],
        [[curveRoot], "curve"], [[{ kind: "geometry", id: open }], "curve"],
        [[terrain, holderLayer("outlines"), curveRoot], "curve"],
        [[{ kind: "mark", id: "A" }], "text"], [[{ kind: "mark", id: "B" }], "scale"], [[section], "section"],
        [[terrain, holderLayer("outlines")], "outlines"], [[terrain, holderLayer("ridges")], "ridges"],
        [[terrain, holderLayer("valleys")], "valleys"], [[terrain, holderLayer("lines")], "lines"],
        [[terrain, holderLayer("peaks")], "peaks"], [[terrain, holderLayer("shore")], "shore"],
        [[terrain, holderLayer("harbor")], "harbor"], [[terrain, holderLayer("center")], "center"],
        [[section, holderLayer("endpoints", 1)], "endpoints"],
        [[terrain, holderLayer("outlines"), curveRoot, vertex], "vertex"],
        [[terrain, holderLayer("ridges"), curveRoot, vertex], "vertex"],
        [[curveRoot, { kind: "segment", nodeId: "0" }], "segment"]
    ];
    for (const [path, type] of cases) assert.equal(selectionType(d, path), type, JSON.stringify(path));
});

test("Esc retains unique parents of the last remaining type and history restores all valid selections", async t => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const d = syntheticDesign(), editor = new Editor(testTerrainClient());
    t.mock.method(editor.files, "remember", () => {});
    t.mock.method(editor, "reconcileProject", () => {});
    const point: Point = [-10, -10], a = { kind: "geoNode", id: "A" } as const, b = { kind: "geoNode", id: "B" } as const;
    d.geoNodes.push(
        addLayer(d, a.id, rect(-20, -20, 0, 0), {
            type: "mountain", ridges: [], valleys: [], peaks: [{ at: point, height: 2, noise: 0, radius: 4, scale: 1 }]
        }),
        addLayer(d, b.id, rect(0, 0, 20, 20), defaultFunction(d, "coast", newGeometryName, { shore: rect(1, 1, 15, 15).outlines[0].curve, center: [8, 8] }))
    );
    const graph = curveGraph(d), outlines = [a, b].map(root => placementSelection(d, graph, root, holderLayer("outlines")));
    const nodes: SelectionPath[] = [
        [...outlines[0], { kind: "vertex", nodeId: "0" }],
        [...outlines[1], { kind: "vertex", nodeId: "0" }],
        [...outlines[0], { kind: "vertex", nodeId: "1" }]
    ];
    const peak = placementSelection(d, graph, a, holderLayer("peaks"));
    const harbor = placementSelection(d, graph, b, holderLayer("harbor"));
    d.sections.push(fixtureSection(d, { id: "S", label: "S", points: [[-1, 0], [1, 0]] }));
    await editor.replace(d, true);
    editor.history = new History(d);
    editor.selectPath(nodes[0]);
    editor.toggleSelection(nodes[1]);
    editor.toggleSelection(nodes[2]);
    editor.toggleSelection(peak);
    assert.deepEqual(editor.selectionPaths, nodes);
    assert.equal(editor.vertex, undefined);

    await editor.edit(draft => {
        terrainNode(draft.geoNodes.at(-1)!).label = "B2";
    });
    editor.stepSelectionOut();
    assert.deepEqual(editor.selectionPaths, outlines.toReversed());
    editor.selectPath(peak);
    await editor.navigate(false);
    assert.deepEqual(editor.selectionPaths, nodes);
    await editor.navigate(true);
    assert.deepEqual(editor.selectionPaths, nodes);

    await editor.replace(d, false, [nodes[0], [{ kind: "geoNode", id: "missing" }, { kind: "vertex", nodeId: "0" }], nodes[1]]);
    assert.deepEqual(editor.selectionPaths, nodes.slice(0, 2));
    editor.selectPath(peak);
    editor.toggleSelection(harbor);
    assert.equal(editor.selectionPaths.length, 2);
    editor.stepSelectionOut();
    assert.deepEqual(editor.selectionPaths, [harbor.slice(0, 2)]);
    editor.dispose();
});

test("Type-specific map hits reach visible nodes and segments without exposing their controls first", async () => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const { ProjectMap } = await import("../src/render/map.ts");
    const d = syntheticDesign(), editor = new Editor(testTerrainClient());
    d.geoNodes.push(addLayer(d, "M", rect(-18, -18, 18, 18), {
        type: "mountain", peaks: [], valleys: [], ridges: [{ curve: openCurve([{ p: [-6, 7] }, { p: [0, 8] }, { p: [12, 9] }]) }]
    }));
    const project = new Project(d), map: InstanceType<typeof ProjectMap> =
        Object.assign(Object.create(ProjectMap.prototype), { width: 1000, height: 800, markBoxes: [] });
    map.fit(project.terrain, false);
    Object.assign(editor, { project: testProjectModel(project), map });
    editor.layers.geoNodes = true;
    const root = { kind: "geoNode", id: "M" } as const;
    const ridge = placementSelection(d, editor.curves, root, holderLayer("ridges"));
    assert.deepEqual(map.hitsOfType(editor.mapView!, map.screen([0, 8]), "vertex").next().value?.path,
        [...ridge, { kind: "vertex", nodeId: "node-1" }]);
    assert.deepEqual(map.hitsOfType(editor.mapView!, map.screen([6, 8.5]), "segment").next().value?.path,
        [...ridge, { kind: "segment", nodeId: "node-1" }]);
    assert.equal(map.hitsOfType(editor.mapView!, map.screen([0, 8]), "point").next().done, true);
    editor.layers.geoNodes = false;
    assert.equal(map.hitsOfType(editor.mapView!, map.screen([0, 8]), "vertex").next().done, true);
    editor.dispose();
});

test("Rectangle hits require all outlines and keep only the top copy of coincident geometry", async () => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const { ProjectMap } = await import("../src/render/map.ts");
    const d = syntheticDesign("ground"), editor = new Editor(testTerrainClient());
    const first = fixtureCurve(d, rect(-18, -10, -12, 0).outlines[0]), other = rect(6, 4, 10, 8);
    assert("curve" in first);
    const flat = { type: "flat", amount: 1 } as const;
    d.geoNodes.push(
        addLayer(d, "A", rect(-8, -8, -2, -2), flat),
        addLayer(d, "B", { type: "outline", outlines: [first, ...other.outlines] }, flat),
        addLayer(d, "C", { type: "outline", outlines: [{ ref: "{geo:B.construction.outlines.0}" }] }, flat),
        addLayer(d, "D", { type: "outline", outlines: [{ curve: first.curve, offset: [3, 0] }] }, flat),
        addLayer(d, "empty", { type: "strip", along: "missing", widths: [1, 2] }, { type: "blend" })
    );
    const project = new Project(d), map: InstanceType<typeof ProjectMap> = Object.assign(Object.create(ProjectMap.prototype),
        { width: 1000, height: 800, markBoxes: [], labelBoxes: [] });
    map.fit(project.terrain, false);
    Object.assign(editor, { project: testProjectModel(project), map });
    editor.layers.geoNodes = true;
    const view = editor.mapView!;
    const rectAt = (a: Point, b: Point): Box => bounds([map.screen(a), map.screen(b)]);
    const ids = (paths: SelectionPath[]): string[] => paths.map(([root]) => root.id);
    assert.deepEqual(ids(map.hitsInRect(view, rectAt([-20, -12], [12, 10]), "geoNode")), ["D", "C", "B", "A"]);
    assert.deepEqual(ids(map.hitsInRect(view, rectAt([-20, -12], [-1, 2]), "geoNode")), ["D", "C", "A"]);
    assert.deepEqual(map.hitsInRect(view, rectAt([-19, -11], [-14, -9]), "vertex"), ["D", "C"].map(id => [
        ...placementSelection(d, editor.curves, { kind: "geoNode", id }, holderLayer("outlines")), { kind: "vertex", nodeId: "0" }
    ]));
    const covered = [...placementSelection(d, editor.curves, { kind: "geoNode", id: "B" }, holderLayer("outlines")),
        { kind: "vertex", nodeId: "0" }] as const;
    assert.deepEqual(map.hitsInRect({ ...view, selectionPaths: [covered] }, rectAt([-19, -11], [-17, -9]), "vertex", true), []);
    assert.deepEqual(map.hitsInRect({ ...view, layers: { ...view.layers, geoNodes: false } }, rectAt([-19, -11], [-17, -9]), "vertex"), []);
    editor.dispose();
});

test("Rectangle hits use the painted curve and segment bounds instead of tangent handles", async () => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const { ProjectMap } = await import("../src/render/map.ts");
    const d = syntheticDesign("ground"), editor = new Editor(testTerrainClient());
    const curve = openCurve([{ p: [0, 0] }, { p: [10, 0] }, { p: [20, 0] }]);
    Object.assign(curve.nodes[0], { mode: "manual", out: [0, 20] });
    Object.assign(curve.nodes[1], { mode: "manual", in: [0, 20] });
    const id = addGeometry(d, { curve }, newGeometryName, true), root = { kind: "geometry", id } as const;
    const project = new Project(d), map: InstanceType<typeof ProjectMap> = Object.assign(Object.create(ProjectMap.prototype),
        { width: 1000, height: 800, markBoxes: [], labelBoxes: [] });
    map.fit(project.terrain, false);
    Object.assign(editor, { project: testProjectModel(project), map });
    editor.layers.geometry = true;
    const view = editor.mapView!;
    const rectAt = (a: Point, b: Point): Box => bounds([map.screen(a), map.screen(b)]);
    assert.deepEqual(map.hitsInRect(view, rectAt([-1, -1], [21, 16]), "curve"), [[root]]);
    assert.deepEqual(map.hitsInRect(view, rectAt([-1, -1], [21, 12]), "curve"), []);
    assert.deepEqual(map.hitsInRect(view, rectAt([-1, -1], [11, 16]), "segment"), [[root, { kind: "segment", nodeId: "node-0" }]]);
    assert.deepEqual(map.hitsInRect(view, rectAt([-1, -1], [11, 1]), "vertex"),
        [[root, { kind: "vertex", nodeId: "node-1" }], [root, { kind: "vertex", nodeId: "node-0" }]]);
    editor.dispose();
});