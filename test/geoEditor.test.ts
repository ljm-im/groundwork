import { errorText } from "../src/app/types.ts";
import { exportLocale, hasMessage, renderMessage } from "./localization.ts";
import { copyName, newFieldName, newGeometryName, newInputName, newTerrainName } from "../src/app/state/defaultNames.ts";
import { placedPoint } from "../src/core/design/curveReferences.ts";
import { testTerrainClient } from "./computeFixture.ts";
import { test } from "node:test";
import { bindField, bindHeight, resolved } from "./expressionHelpers.ts";
import assert from "node:assert/strict";
import { fixtureOptions, readFixture } from "../configs/read-fixture.ts";
import { terrainNode, terrainDesign, fixtureCurve, fixtureMark, literalCurve, syntheticDesign, rect, addLayer } from "./scenarios.ts";
import { type Design, type GeoFunction, type Point } from "../src/core/design/v5.ts";
import { resolveDesign } from "../src/core/design/parameters.ts";
import { parseDesign, serializeDesign } from "../src/core/design/model.ts";
import { defaultInputRange } from "../src/core/design/defaults.ts";
import { History } from "../src/core/edit/history.ts";
import { addField, addInput, copyGeo, createStrip, removalUses, removalUseName, defaultFunction, deleteGeo, stripUsers, enableGeo,
    nodeIds, rangeUsers, removeDeclaration, reorderGeo, stripRange, holdPoint, removeUnusedGeometry } from "../src/core/edit/geoNodes.ts";
import { arcHandle, insertPathNode, moveHandle, penNode, setNodeMode, setSegment, shapePath } from "../src/core/edit/paths.ts";
import { defaultArcBulge, flattenPath, segmentType } from "../src/core/design/path.ts";
import { copyGeometryItem, geoControls, commitControl, removeGeometryItem } from "../src/core/edit/geoControls.ts";
import { finishDraft } from "../src/app/state/geoTools.ts";
import { type GeoDraft, type DrawTool } from "../src/core/edit/types.ts";
import { TerrainCache } from "../src/core/terrain/cache.ts";
import { generateTerrain } from "../src/core/terrain/terrain.ts";
import { Project } from "../src/core/project.ts";
import { exportProject } from "../src/core/export.ts";
import { readProject, readZip } from "./exportFiles.ts";
import { distance, mixPoint } from "../src/core/math/geometry.ts";

function historyEdit(d: Design, edit: () => void): void {
    const original = structuredClone(d), before = serializeDesign(d), history = new History(d);
    edit();
    removeUnusedGeometry(original, d);
    const after = serializeDesign(d);
    assert(history.record(d), "one changed state");
    assert.equal(serializeDesign(history.step(false)), before);
    assert.equal(serializeDesign(history.step(true)), after);
}
function draft(tool: DrawTool, options: Partial<GeoDraft> = {}): GeoDraft {
    return { tool, nodes: [], ...options };
}

test("Closed tools add one unit to height and insert above the selection with one history step", () => {
    for (const tool of ["rect", "circle", "sector", "pen"] as const) {
        const d = syntheticDesign(), [ground, terrace] = d.geoNodes;
        const t = generateTerrain(d), make = draft(tool, { above: ground.id, start: [2, 2], radius: [5, 4], cursor: [2, 6] });
        make.nodes = [penNode("", [1, 1]), penNode("", [5, 1], [6, 2]), penNode("", [4, 6])];
        historyEdit(d, () => {
            const n = finishDraft(d, t, make), path = (n.construction.type === "outline" ? literalCurve(d, n.construction.outlines[0]) : undefined)!;
            assert.deepEqual(d.geoNodes, [ground, n, terrace]);
            assert.equal(n.field, "height");
            assert.deepEqual(n.function, { type: "flat", amount: 1, feather: 0 });
            assert(path.closed);
            assert.deepEqual(path.nodes.map((_, i) => segmentType(path, i)), { rect: ["line", "line", "line", "line"], circle: ["arc", "arc", "arc", "arc"], sector: ["line", "arc", "line"], pen: ["curve", "curve", "line"] }[tool]);
            if (tool === "circle") assert.deepEqual(path.nodes.map(v => v.bulge), Array(4).fill(Math.tan(Math.PI / 8)));
            if (tool === "pen") {
                assert.equal(path.nodes[1].mode, "manual");
                assert.deepEqual(path.nodes[1].in, [-1, -1]);
            }
            assert.equal(new Set(path.nodes.map(v => v.id)).size, path.nodes.length);
        });
        const off = finishDraft(d, t, draft("rect", { start: [100, 100], cursor: [110, 111] }));
        assert.equal(d.geoNodes.at(-1), off);
        assert.deepEqual(off.function, { type: "flat", amount: 1, feather: 0 });
    }
});

test("New circles place four nodes one quarter turn apart on the dragged radius", () => {
    const center: Point = [3.25, -4.5], start: Point = [9.25, -.5];
    const radius = distance(center, start), quarter = Math.tan(Math.PI / 8), tolerance = .125;
    let id = 0;
    const path = shapePath("circle", center, start, () => "node-" + id++);
    assert(path.closed);
    assert.equal(path.nodes.length, 4);
    assert.deepEqual(path.nodes[0].p, start);
    for (const [i, node] of path.nodes.entries()) {
        const next = path.nodes[(i + 1) % path.nodes.length].p;
        const dx = node.p[0] - center[0], dy = node.p[1] - center[1];
        const nx = next[0] - center[0], ny = next[1] - center[1];
        const angle = Math.atan2(dx * ny - dy * nx, dx * nx + dy * ny);
        assert(Math.abs(angle - Math.PI / 2) < 1e-9);
        assert(Math.abs(Math.hypot(dx, dy) - radius) < 1e-9);
        assert.equal(node.mode, "corner");
        assert(!Object.hasOwn(node, "in") && !Object.hasOwn(node, "out"));
        assert.equal(node.bulge, quarter);
    }
    for (const { a, b } of flattenPath(path, tolerance)) for (const p of [a, mixPoint(a, b, .5), b])
        assert(Math.abs(distance(center, p) - radius) <= tolerance);
});

test("Strip direction, whole outlines, shared edges, ordering and referenced deletion survive history", () => {
    const d = syntheticDesign(), [lower, upper] = d.geoNodes, t = generateTerrain(d);
    const options = { along: upper.id, anchors: ["0", "2"] };
    for (const [anchors, expected] of [[[], undefined], [["0", "2"], { from: "0", to: "2" }], [["2", "0"], { from: "2", to: "0" }]] as const) {
        historyEdit(d, () => {
            const n = finishDraft(d, t, draft("strip", { strip: { ...options, outline: anchors.length ? 0 : undefined, anchors: [...anchors], steps: [] } }));
            assert(n.construction.type === "strip");
            assert.deepEqual(n.construction.range, expected);
            assert.deepEqual(n.construction.widths, [0, 6]);
            assert.equal(n.function.type, "blend");
        });
    }
    assert.equal(stripRange(["0", "0"]), undefined);
    historyEdit(d, () => {
        const n = createStrip(d, { along: upper.id, within: lower.id, outline: 0, range: stripRange(options.anchors) }, newTerrainName);
        assert.equal(d.geoNodes[2], n);
        assert.equal(n.function.type, "split");
        assert(n.construction.type === "strip");
        assert.deepEqual(n.construction.widths, [1, 1]);
    });
    const saved = serializeDesign(d), dependent = stripUsers(d, upper.id);
    assert.equal(dependent.length, 4);
    assert.throws(() => reorderGeo(d, dependent[0].id, 0), hasMessage("errors.stripOrder"));
    assert.throws(() => reorderGeo(d, lower.id, 1), hasMessage("errors.withinAbove"));
    assert.throws(() => deleteGeo(d, upper.id), hasMessage("errors.referenced"));
    assert.equal(serializeDesign(d), saved);
    historyEdit(d, () => reorderGeo(d, dependent[0].id, d.geoNodes.length - 1));
    historyEdit(d, () => {
        for (const ref of dependent) assert(deleteGeo(d, ref.id));
        assert(deleteGeo(d, upper.id));
        assert.deepEqual(d.geoNodes, [lower]);
    });
});

test("Outline deletion blocks direct strip references and shifts later references", () => {
    const d = syntheticDesign(), n = d.geoNodes[1], path = ["construction", "outlines"];
    assert(n.construction.type === "outline");
    n.construction.outlines.push(fixtureCurve(d, rect(-18, -11, -10, -5).outlines[0]));
    const whole = createStrip(d, { along: n.id }, newTerrainName);
    const kept = createStrip(d, { along: n.id, outline: 1, range: { from: "1", to: "2" } }, newTerrainName);
    const initial = serializeDesign(d), stripUse = "“" + kept.label + ".沿”";
    assert.throws(() => removeGeometryItem(d, n, path, 1), error =>
        hasMessage("errors.referenced")(error) && errorText(error).includes(stripUse));
    assert.equal(serializeDesign(d), initial);

    const holder = addLayer(d, "A", { type: "outline", outlines: [{ ref: "{geo:T.construction.outlines.1}" }] }, { type: "flat", amount: 4 });
    d.geoNodes.push(holder);
    assert.throws(() => removeGeometryItem(d, n, path, 1), error =>
        hasMessage("errors.referenced")(error) && errorText(error).includes(stripUse) && errorText(error).includes("“A.轮廓 1”"));
    const points = (shape: Project, id: string): Point[] =>
        shape.terrain.regions.get(id)!.shape.spine!.map(edge => edge.a);
    const before = points(new Project(d), kept.id);
    historyEdit(d, () => removeGeometryItem(d, n, path, 0));
    assert(kept.construction.type === "strip" && whole.construction.type === "strip" && holder.construction.type === "outline");
    assert.equal(kept.construction.outline, 0);
    assert.equal(whole.construction.outline, undefined);
    assert.deepEqual(holder.construction.outlines[0], { ref: "{geo:T.construction.outlines.0}" });
    const project = new Project(parseDesign(d));
    assert.deepEqual(points(project, kept.id), before);
    assert.equal(points(project, whole.id).length, 4);
});

test("Confirming an unchanged strip source bypasses editing and history", async t => {
    await import("../configs/register-svelte.ts");
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const d = syntheticDesign(), editor = new Editor(testTerrainClient());
    const n = createStrip(d, { along: "T", outline: 0, range: { from: "1", to: "2" }, within: "G" }, newTerrainName);
    Object.assign(editor, { map: { frame() {} } });
    await editor.replace(d, true);
    editor.history = new History(d);
    const edit = t.mock.method(editor, "edit");
    editor.setTool("strip", n.id);
    assert(editor.drawingReady);
    await editor.completeDrawing();
    assert.equal(editor.tool, "select");
    assert.equal(edit.mock.callCount(), 0);
    assert.equal(editor.history.states.length, 1);
});

test("Declarations report all writers, nested inputs and marks, and bindings retain their effective values", () => {
    const d = syntheticDesign();
    let variable = "", field = "";
    historyEdit(d, () => {
        variable = addInput(d, newInputName, 8);
    });
    historyEdit(d, () => {
        field = addField(d, newFieldName);
    });
    const n = d.geoNodes[1], fieldBase = addLayer(d, "F", d.geoNodes[0].construction, { type: "ground", value: 3 }, field);
    d.geoNodes.unshift(fieldBase);
    historyEdit(d, () => {
        n.function = { type: "flat", amount: bindHeight(variable) };
    });
    historyEdit(d, () => {
        n.function = { type: "flat", amount: bindHeight(variable, -2) };
    });
    const fieldInput = (field: string): number | undefined => new Project(d).inputAt(n.id, field, [0, 0]);
    historyEdit(d, () => {
        assert(n.function.type === "flat");
        n.function.amount = resolved(n.function.amount, d, fieldInput);
        assert.equal(n.function.amount, 6);
    });
    historyEdit(d, () => {
        n.function = { type: "noise", amplitude: bindField(field), scale: 4 };
    });
    historyEdit(d, () => {
        assert(n.function.type === "noise");
        n.function.amplitude = bindField(field, .5, 2);
    });
    const cover = addLayer(d, "Q", rect(-5, -5, 5, 5), { type: "flat", amount: 17 });
    cover.field = field;
    d.geoNodes.push(cover);
    assert.equal(new Project(d).terrain.fields[field].values.includes(20), true);
    historyEdit(d, () => {
        assert(n.function.type === "noise");
        n.function.amplitude = resolved(n.function.amplitude, d, fieldInput);
        assert.equal(n.function.amplitude, 3.5);
    });
    d.geoNodes.pop();
    d.geoNodes.shift();
    d.geoNodes.push(addLayer(d, "B", rect(1, 1, 8, 8), { type: "mountain", valleys: [], ridges: [], peaks: [{ at: [2, 2], height: bindHeight(variable), radius: 3, scale: 1, noise: 0 }], floor: bindHeight(variable) }));
    d.marks.push(fixtureMark(d, { id: "C", label: "C", kind: "scale", point: [2, 2], follow: "map", length: bindHeight(variable) }));
    n.function = { type: "noise", amplitude: bindField(field), scale: 3 };
    n.field = field;
    for (const [kind, id, count] of [["input", variable, 3], ["field", field, 2]] as const) {
        const uses = removalUses(d, kind, id).map(use => renderMessage(removalUseName(use))), before = serializeDesign(d);
        assert.equal(uses.length, count);
        assert.equal(new Set(uses).size, count);
        assert.throws(() => removeDeclaration(d, kind, id), e => hasMessage("errors.referenced")(e) && uses.every(v => errorText(e).includes(v)));
        assert.equal(serializeDesign(d), before);
    }
    const other = addInput(d, newInputName);
    historyEdit(d, () => removeDeclaration(d, "input", other));
    assert.throws(() => removeDeclaration(d, "field", "height"), hasMessage("errors.builtinField"));
});

test("Copies preserve node IDs and references, geometry moves together and range damage stays repairable", () => {
    const d = syntheticDesign(), n = d.geoNodes[1], path = (n.construction.type === "outline" ? literalCurve(d, n.construction.outlines[0]) : undefined)!;
    const strip = createStrip(d, { along: n.id, outline: 0, range: { from: path.nodes[0].id, to: path.nodes[2].id } }, newTerrainName);
    historyEdit(d, () => {
        const copy = copyGeo(d, n, copyName, newGeometryName);
        assert(copy.construction.type === "outline" && n.construction.type === "outline");
        assert.notEqual(copy.id, n.id);
        assert.deepEqual(copy.function, n.function);
        assert.equal(copy.label, n.label + " 副本");
        assert.notDeepEqual(copy.construction, n.construction);
        assert.deepEqual(literalCurve(d, copy.construction.outlines[0]), path);
        assert.equal(d.geoNodes[d.geoNodes.indexOf(n) + 1], copy);
        assert.deepEqual(stripUsers(d, n.id), [strip]);
        assert.deepEqual(stripUsers(d, copy.id), []);
    });
    historyEdit(d, () => {
        const copy = copyGeo(d, strip, copyName, newGeometryName);
        assert.deepEqual(copy.construction, strip.construction);
    });
    const id = path.nodes[0].id;
    assert.equal(rangeUsers(d, n.id, 0, [id]).length, 2);
    assert.equal(rangeUsers(d, n.id, 1, [id]).length, 0);
    historyEdit(d, () => {
        path.nodes.shift();
    });
    assert.throws(() => parseDesign(d), /range.*errors.missingRange/);
    const m = new Project(parseDesign(d, true));
    assert.equal(m.issues.filter(i => i.kind === "geo-reference").length, 2);
    n.function = { type: "slope", kind: "radial", lines: [], center: holdPoint(d, [1, 2], newGeometryName), radius: 2, rate: .1, value: 3 };
    historyEdit(d, () => {
        commitControl(d, { kind: "geoNode", id: n.id }, { role: "body", path: 0, index: 0, point: [0, 0] }, [4, 5], false);
        assert(n.function.type === "slope" && n.function.kind === "radial");
        assert.deepEqual(placedPoint(d, n.function.center), [5, 7]);
        assert.deepEqual(n.function.center.offset, [4, 5]);
    });
});

test("Function defaults preserve construction and drawn geometry retains its authored heights", () => {
    const d = syntheticDesign(), n = d.geoNodes[1], construction = structuredClone(n.construction), t = generateTerrain(d);
    const defaults: GeoFunction[] = [{ type: "ground", value: 0 },
        { type: "mountain", valleys: [], peaks: [], ridges: [], floor: -1000, crestRound: 4, footRound: 5, blend: 5 }, { type: "cliff", factor: .6, seaLevel: 0 },
        { type: "islets", density: .5, reach: 12, threshold: .45, seaLevel: 0 }, { type: "flat", amount: 1, feather: 0 },
        { type: "noise", amplitude: 1, scale: 24, octaves: 5, feather: 0, warp: 0, warpScale: 60, carve: 0 }];
    for (const f of defaults) historyEdit(d, () => {
        n.function = defaultFunction(d, f.type, newGeometryName)!;
        assert.deepEqual(n.function, ["mountain", "cliff", "islets", "noise"].includes(f.type) ? { ...f, seed: "{input:seed}" } : f);
        assert.deepEqual(n.construction, construction);
    });
    for (const f of [{ type: "blend" }, { type: "split" }, { type: "batter", grade: .5 } ] as const) assert.deepEqual(defaultFunction(d, f.type, newGeometryName), f);
    const erosion = defaultFunction(d, "erosion", newGeometryName, { id: n.id });
    assert(erosion?.type === "erosion" && erosion.strength === 1 && Number(erosion.droplets) > 0 && erosion.floor === -1000);
    const before = serializeDesign(d), pending = draft("shore", { owner: n.id });
    assert.equal(serializeDesign(d), before);
    pending.nodes = (n.construction.type === "outline" ? literalCurve(d, n.construction.outlines[0]) : undefined)!.nodes.map(v => penNode("", [...v.p]));
    historyEdit(d, () => {
        finishDraft(d, t, pending);
        assert(n.function.type === "coast" && n.function.roughness === 6);
    });
    historyEdit(d, () => {
        n.function = defaultFunction(d, "slope", newGeometryName, { center: [-14, -8] });
        finishDraft(d, t, { ...pending, tool: "slopeLine" });
        assert(n.function.type === "slope" && n.function.kind === "path");
        const line = n.function.lines[0], nodes = literalCurve(d, line).nodes;
        assert("curve" in line);
        assert.deepEqual(nodes.map(v => line.interpolate?.[v.id]?.includes("h") ?? false), [false, true, true, false]);
        assert.deepEqual(nodes.map(v => line.h?.[v.id]), [0, .7, 1.3, 2]);
    });
    historyEdit(d, () => {
        n.function = defaultFunction(d, "slope", newGeometryName, { center: [0, 0], slope: "radial" });
        finishDraft(d, t, { ...pending, tool: "center" });
        assert(n.function.type === "slope");
        assert.deepEqual({ ...n.function, center: placedPoint(d, n.function.center) }, { type: "slope", kind: "radial", lines: [], center: pending.nodes[0].p, radius: 5, value: 2, rate: -.2 });
    });
});

for (const construction of ["outline", "strip"] as const) test("Default shore and slope switch immediately on " + construction + " regions", async () => {
    await import("../configs/register-svelte.ts");
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const editor = new Editor(testTerrainClient()), d = syntheticDesign(), source = d.geoNodes[1];
    const n = construction === "strip" ? createStrip(d, { along: source.id, outline: 0, range: { from: "0", to: "1" } }, newTerrainName) : source;
    Object.assign(editor, { map: { frame() {} } });
    await editor.replace(d, true);
    editor.history = new History(d);
    editor.select({ kind: "geoNode", id: n.id });
    const saved = serializeDesign(d);
    for (const type of ["coast", "slope"] as const) {
        await editor.switchFunction(n, type);
        const f = terrainNode(editor.project.design.geoNodes.find(v => v.id === n.id)!).function;
        assert.equal(editor.tool, "select");
        assert.equal(editor.geoDraft, undefined);
        assert.equal(f.type, type);
        if (f.type === "coast") {
            assert(literalCurve(editor.project.design, f.shore).nodes.length >= 4);
            if (construction === "outline") assert.deepEqual(literalCurve(editor.project.design, f.shore).nodes.map(v => v.p), [[-20.3, -13.4], [-7.7, -13.4], [-7.7, -2.5999999999999996], [-20.3, -2.5999999999999996]]);
            else assert.notDeepEqual(literalCurve(editor.project.design, f.shore).nodes.map(v => v.p), source.construction.type === "outline" && literalCurve(d, source.construction.outlines[0]).nodes.map(v => v.p));
        }
        else {
            assert(f.type === "slope" && f.kind === "path");
            assert.deepEqual(f.lines, []);
            if (construction === "outline") assert.deepEqual(placedPoint(editor.project.design, f.center), [-14, -8]);
            await editor.switchFunction(n, "slope", "radial");
            const radial = terrainNode(editor.project.design.geoNodes.find(v => v.id === n.id)!).function;
            assert(radial.type === "slope" && radial.kind === "radial");
            if (construction === "outline") assert.deepEqual(placedPoint(editor.project.design, radial.center), [-14, -8]);
            await editor.navigate(false);
        }
        assert.equal(editor.history.index, 1);
        await editor.navigate(false);
        assert.equal(serializeDesign(editor.project.design), saved);
    }
});

test("Erosion defaults match the example parameters with unit strength", fixtureOptions("round14-coast.json"), async () => {
    const d = terrainDesign(parseDesign(await readFixture("round14-coast.json")));
    const { id, function: f } = d.geoNodes.find(n => n.function.type === "erosion")!;
    assert.deepEqual(defaultFunction(d, "erosion", newGeometryName, { id }), { ...f, strength: 1, floor: -1000 });
});

test("Disabled layers match deletion byte for byte and active strips can still use disabled outlines", async () => {
    const d = syntheticDesign(), n = d.geoNodes[1], cache = new TerrainCache();
    const extra = addLayer(d, "X", rect(1, 3, 6, 8), { type: "ground", value: 9 });
    d.geoNodes.push(extra);
    d.fields.f = { label: "F" };
    function same(a: ReturnType<typeof generateTerrain>, b: ReturnType<typeof generateTerrain>): void {
        assert.deepEqual(a.fields.height.defined, b.fields.height.defined);
        for (const field of Object.keys(a.fields)) {
            assert.deepEqual(new Uint8Array(a.fields[field].values.buffer), new Uint8Array(b.fields[field].values.buffer));
            assert.deepEqual(a.fields[field].defined, b.fields[field].defined);
        }
    }
    for (const target of [n, d.geoNodes[0], extra]) {
        const without = { ...d, geoNodes: d.geoNodes.filter(v => v !== target) };
        cache.generate(d);
        historyEdit(d, () => enableGeo(target, false));
        same(cache.generate(d), generateTerrain(without));
        historyEdit(d, () => enableGeo(target, true));
        assert(!Object.hasOwn(target, "disabled"));
        same(cache.generate(d), generateTerrain(d));
        historyEdit(d, () => enableGeo(target, false));
        same(cache.generate(d), generateTerrain(d));
        enableGeo(target, true);
    }
    const band = createStrip(d, { along: n.id }, newTerrainName);
    enableGeo(n, false);
    const project = new Project(d);
    assert(project.terrain.regions.get(band.id)!.cells.length > 0);
    assert(!project.issues.some(i => i.geoNode === n.id));
    assert(!readProject(readZip(await exportProject(project, "", exportLocale))).issues.some(i => i.geoNode === n.id));
    for (const bad of [false, null, 0, "true"]) assert.throws(() => parseDesign({ ...d, geoNodes: [{ ...n, disabled: bad }] }), /disabled/);
    for (const g of d.geoNodes) enableGeo(g, false);
    assert(!new Project(d).terrain.fields.height.defined.some(Boolean));
});

test("Curves, handles, tangency and insertion use the editable geometry", () => {
    const d = syntheticDesign(), n = d.geoNodes[1], path = (n.construction.type === "outline" ? literalCurve(d, n.construction.outlines[0]) : undefined)!;
    historyEdit(d, () => setSegment(path, 1, "tangent"));
    assert.equal(segmentType(path, 1), "arc");
    assert(Math.abs(path.nodes[1].bulge! - 1) < 1e-6);
    historyEdit(d, () => {
        insertPathNode(path, 1, arcHandle(path.nodes[1].p, path.nodes[2].p, 1), nodeIds(d)());
    });
    const before = path.nodes.length;
    historyEdit(d, () => {
        setSegment(path, 2, "curve");
        setSegment(path, 1, "curve");
    });
    historyEdit(d, () => {
        setNodeMode(path, 2, "manual");
        moveHandle(path, 2, "out", [-10, -8], false);
    });
    assert.equal(path.nodes[2].mode, "manual");
    assert.equal(path.nodes.length, before);
    historyEdit(d, () => {
        moveHandle(path, 2, "in", [-11, -8], true);
    });
    assert.equal(path.nodes[2].mode, "corner");
});

test("Removing a mountain member keeps references to siblings and reports references to the removed member", () => {
    const d = syntheticDesign(), m = d.geoNodes[1];
    m.function = { type: "mountain", valleys: [], ridges: [], peaks: [2, 4, 6].map(h => ({ at: holdPoint(d, [h, 3], newGeometryName), height: h, radius: 2, scale: 3, noise: 0 })) };
    d.inputs.B = { label: "B", range: defaultInputRange("B"), value: 1 };
    const v: Design = d;
    v.inputs.B.value = "{geo:T.peaks.2.height} - {geo:T.peaks.0.radius}";
    const before = serializeDesign(d);
    assert.throws(() => removeGeometryItem(d, m, ["peaks"], 0), e => hasMessage("errors.referenced")(e) && errorText(e).includes("“B”"));
    assert.equal(serializeDesign(d), before);
    removeGeometryItem(d, m, ["peaks"], 1);
    assert.equal(v.inputs.B.value, "{geo:T.peaks.1.height} - {geo:T.peaks.0.radius}");
    assert.equal(new Project(d).resolved.inputs.B.value, 4);
});

test("Copying a mountain member preserves its geometry and the targets of existing expressions", () => {
    const d = syntheticDesign(), n = d.geoNodes[1];
    n.function = { type: "mountain", valleys: [], ridges: [], peaks: [
        { at: holdPoint(d, [-18, -10], newGeometryName), height: 6, radius: "{geo:T.peaks.1.radius}", scale: 2, noise: 0 },
        { at: holdPoint(d, [-12, -6], newGeometryName), height: 7, radius: 3, scale: 2, noise: 0 }
    ] };
    d.inputs.B = { label: "B", range: defaultInputRange("B"), value: 1 };
    const design: Design = d;
    design.inputs.B.value = "{geo:T.peaks.1.height}";
    copyGeometryItem(design, n, ["peaks"], 0, newGeometryName);
    const [a, b] = n.function.peaks;
    assert("point" in a.at && "point" in b.at);
    assert.notEqual(a.at.point, b.at.point);
    assert.deepEqual({ ...a, at: placedPoint(d, a.at) }, { ...b, at: placedPoint(d, b.at) });
    assert.equal(n.function.peaks[0].radius, "{geo:T.peaks.2.radius}");
    assert.equal(design.inputs.B.value, "{geo:T.peaks.2.height}");
    assert.equal(new Project(design).resolved.inputs.B.value, 7);
});

test("The arc operation stores the default quarter-turn and an absent bulge leaves a line", () => {
    const d = syntheticDesign(), n = d.geoNodes[0], construction = n.construction;
    assert(construction.type === "outline");
    const path = literalCurve(d, construction.outlines[0]), v = path.nodes[0];
    v.bulge = defaultArcBulge;
    const expected = flattenPath(path, .02), control = geoControls(resolveDesign(d).geoNodes[0]).find(h => h.role === "arc");
    assert(control);
    delete v.bulge;
    assert.doesNotThrow(() => parseDesign(d));
    assert.equal(segmentType(path, 0), "line");
    assert(!geoControls(resolveDesign(d).geoNodes[0]).some(h => h.role === "arc" && h.index === 0));
    setSegment(path, 0, "arc");
    assert.equal(v.bulge, defaultArcBulge);
    assert.deepEqual(flattenPath(path, .02), expected);
    assert.deepEqual(geoControls(resolveDesign(d).geoNodes[0]).find(h => h.role === "arc"), control);
    v.bulge = 0;
    assert.throws(() => parseDesign(d), /bulge/);
});