import { message } from "../src/core/message.ts";
import { hasMessage } from "./localization.ts";
import { newGeometryName } from "../src/app/state/defaultNames.ts";
import { placedPoint } from "../src/core/design/curveReferences.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { undeclaredDesignField } from "../configs/fixtureSchema.ts";
import { designFixtures, fixtureOptions } from "../configs/read-fixture.ts";
import { parseDesign, serializeDesign } from "../src/core/design/model.ts";
import { type Design, type Strip } from "../src/core/design/v5.ts";
import { createDesign } from "../src/app/state/defaultNames.ts";
import { fieldPrecision, fieldSettings } from "../src/core/design/defaults.ts";
import { isBuiltinFunction } from "../src/core/design/functionTable.ts";
import { resolveDesign } from "../src/core/design/parameters.ts";
import { removeDeclaration, holdPoint } from "../src/core/edit/geoNodes.ts";
import { declarationName } from "../src/app/state/declarations.ts";
import { DesignError, quotedLocation } from "../src/core/design/problems.ts";
import { generateTerrain } from "../src/core/terrain/terrain.ts";
import { Project } from "../src/core/project.ts";
import { terrainNode, terrainDesign, type TerrainDesign, fixtureMark, fixtureSection, syntheticDesign, rect, addLayer, polygon, literalCurve, fixtureCurve } from "./scenarios.ts";

test("Version five opens atomically and older formats have a common version error", () => {
    const d = syntheticDesign(), bytes = serializeDesign(d);
    assert.deepEqual(parseDesign(bytes), d);
    for (const version of [1, 2, 3, 4]) assert.throws(() => parseDesign({ version }), hasMessage("errors.unsupportedVersion"));
    assert.throws(() => parseDesign({ version: 6 }), hasMessage("errors.unsupportedVersion"));
    assert.throws(() => parseDesign({ ...d, grid: null }), /grid.step/);
});

test("Every installed top-level design matches the version five declaration", fixtureOptions("round14-coast.json", "round14-land.json"), async () => {
    for (const f of await designFixtures()) assert.equal(undeclaredDesignField(parseDesign(f.text), f.name), undefined);
    const d = syntheticDesign();
    Object.assign(d.geoNodes[0].construction, { extra: 3 });
    assert.match(undeclaredDesignField(d, "input")!, /input\.geoNodes\[0\]\.construction\.extra/);
});

test("Geo references report their location and reject invalid field writers", () => {
    const d = syntheticDesign(), n = addLayer(d, "N", rect(0, 0, 4, 4), { type: "flat", amount: 1 }), p = n.construction;
    assert(p.type === "outline");
    d.geoNodes.push(n);
    n.field = "missing";
    assert.throws(() => parseDesign(d), /geoNodes\[2\].*field.*errors.missingField/);
    n.field = "f";
    d.fields.f = { label: "F" };
    n.function = { type: "mountain", valleys: [], ridges: [], peaks: [] };
    assert.throws(() => parseDesign(d), /geoNodes\[2\].*field/);
    n.function = { type: "flat", feather: 0, amount: "{input:absent}" };
    assert.throws(() => parseDesign(d), /amount.*errors.missingInput/);
    n.function = { type: "flat", amount: 1 };
    n.construction = { type: "strip", along: "N", widths: [1, 1] };
    assert.throws(() => parseDesign(d), /along.*errors.missingBelow/);
    n.construction = p;
    literalCurve(d, p.outlines[0]).nodes.push(structuredClone(literalCurve(d, p.outlines[0]).nodes[0]));
    assert.throws(() => parseDesign(d), /nodes\[4\].id errors.duplicate/);
    literalCurve(d, p.outlines[0]).nodes.pop();
    n.id = d.geoNodes[0].id;
    assert.throws(() => parseDesign(d), /geoNodes\[2\].id/);
});

test("Strips validate their sources, outline and range against the stack", () => {
    const d = syntheticDesign(), [ground, terrace] = d.geoNodes;
    const other = rect(-17, -10, -12, -6).outlines[0];
    for (const node of other.curve.nodes) node.id = "hole-" + node.id;
    assert(terrace.construction.type === "outline");
    terrace.construction.outlines.push(fixtureCurve(d, other));
    const strip = addLayer(d, "S", { type: "strip", along: terrace.id, widths: [1, 2] }, { type: "blend" });
    const base = strip.construction as Strip;
    d.geoNodes.push(addLayer(d, "P", base, { type: "blend" }), strip, addLayer(d, "X", rect(0, 0, 4, 4), { type: "flat", amount: 1 }));
    const range = { from: "0", to: "1" };
    for (const change of [{ along: null }, { outline: -1 }, { outline: 0.5 }, { outline: "0" }, { range },
        { outline: 0, range: { from: "0", to: "0" } }, { outline: 0, range: {} }, { within: terrace.id }, { within: 1 }]) {
        strip.construction = { ...base, ...change } as Strip;
        assert.throws(() => parseDesign(d, true), hasMessage("errors.invalid"));
    }
    const broken = [
        [{ along: "absent" }, message("errors.missingBelow", { id: "absent" })],
        [{ along: "X" }, message("errors.missingBelow", { id: "X" })],
        [{ within: "absent" }, message("errors.missingBelow", { id: "absent" })],
        [{ within: "X" }, message("errors.missingBelow", { id: "X" })],
        [{ along: ground.id, within: terrace.id }, message("errors.withinAbove", { along: quotedLocation("G"), within: quotedLocation("T") })],
        [{ outline: 2 }, message("errors.missingOutline", { name: quotedLocation("T"), index: "3" })],
        [{ along: "P", outline: 0 }, message("errors.missingOutline", { name: quotedLocation("P"), index: "1" })],
        [{ outline: 1, range }, message("errors.missingRange")]
    ] as const;
    for (const [change, detail] of broken) {
        strip.construction = { ...base, ...change };
        assert.throws(() => parseDesign(d), hasMessage(detail.key, detail.params));
        const { issues, terrain } = new Project(parseDesign(d, true));
        assert.deepEqual(issues.find(i => i.geoNode === strip.id)?.message, detail);
        assert.equal(terrain.regions.get(strip.id)!.cells.length, 0);
    }
    strip.construction = { type: "strip", widths: [1, 2], within: ground.id, range, outline: 0, along: terrace.id };
    const disk = serializeDesign(parseDesign(d));
    assert.deepEqual(Object.keys(JSON.parse(disk).geoNodes[3].construction), ["type", "along", "outline", "range", "within", "widths"]);
});

test("Peak height has its own numeric address and its position is a coordinate", () => {
    const d: TerrainDesign = syntheticDesign(), n = d.geoNodes[1], at = [-18, -10] satisfies [number, number];
    n.function = { type: "mountain", valleys: [], ridges: [], peaks: [{ at: holdPoint(d, at, newGeometryName), height: "{input:A} + 10", radius: 3, scale: 1, noise: 0 }] };
    d.inputs.B = { label: "B", value: "{geo:T.peaks.0.height}", range: [0, 30, 1] };
    const parsed = parseDesign(serializeDesign(d)), resolved = resolveDesign(parsed);
    const mountain = resolved.geoNodes[1].function;
    assert(mountain.type === "mountain");
    assert.deepEqual(mountain.peaks[0].at, at);
    assert.equal(mountain.peaks[0].height, 17);
    assert.equal(resolved.inputs.B.value, 17);

    d.inputs.B.value = "{geo:T.peaks.0.at.h}";
    assert.throws(() => parseDesign(d), hasMessage("errors.missingNumericProperty", { id: "T.peaks.0.at.h" }));
    d.inputs.B.value = "{geo:T.peaks.0.height}";
    Object.assign(n.function.peaks[0], { at: { p: at, h: 17 } });
    assert.throws(() => parseDesign(d), /function\.peaks\[0\]\.at\.point errors.invalid/);
});

test("Noise validates its inputs", () => {
    const d = syntheticDesign(), node = d.geoNodes[1];
    const fn = { type: "noise" as const, amplitude: 2, scale: 8 };
    for (const [key, value] of [["scale", 0], ["scale", Infinity], ["octaves", 0], ["octaves", 1.5], ["feather", -1],
        ["amplitude", "{field:missing}"]] as const) {
        node.function = { ...fn, [key]: value };
        assert.throws(() => parseDesign(d), error => error instanceof Error && error.message.includes("geoNodes[1].function." + key));
    }
});

test("Removing a referenced custom input lists every layer and mark location", () => {
    const d = syntheticDesign();
    delete d.inputs.A;
    d.marks = [fixtureMark(d, { id: "B", label: "B", kind: "scale", point: [1, 1], follow: "map", length: "{input:A}" })];
    d.geoNodes.push(addLayer(d, "C", rect(2, 2, 5, 5), { type: "flat", amount: "{input:A}", feather: 0 }));
    assert.throws(() => parseDesign(d), error => error instanceof Error &&
        ["geoNodes[1].function.amount", "geoNodes[2].function.amount", "marks[0].length"].every(p => error.message.includes(p)));
});

test("Supported owners preserve optional prompts, whitespace and empty prompt omission", () => {
    const d = syntheticDesign();
    d.sections.push(fixtureSection(d, { id: "S", label: "S", points: [[0, 0], [1, 1]] }));
    const before = serializeDesign(d), owners = [d, d.geoNodes[0], d.sections[0]];
    for (const owner of owners) {
        Object.assign(owner, { prompt: null });
        assert.throws(() => parseDesign(d), hasMessage("errors.promptType"));
        owner.prompt = "  A\n B ";
    }
    assert.deepEqual(parseDesign(serializeDesign(d)), d);
    for (const owner of owners) owner.prompt = "";
    assert.equal(serializeDesign(parseDesign(d)), before);
});

test("Expressions reject unsupported reference namespaces", () => {
    const d = syntheticDesign();
    for (const value of ["{var:A}", "{building:A.value}", "{edge:A.value}", "{node:A.value}"])
        assert.throws(() => parseDesign({ ...d, inputs: { A: { label: "A", value } } }), /inputs.A.value.*errors.unknownVariable/);
});

test("Labels omit their defaults and marks round-trip with expressions and anchors", () => {
    const d = syntheticDesign();
    d.sections.push(fixtureSection(d, { id: "S", label: "S", points: [[0, 0], [1, 1]] }));
    d.marks.push(fixtureMark(d, { id: "M", kind: "scale", label: "M", point: [1, 1], follow: "screen", length: "{input:A} + 3" }),
        fixtureMark(d, { id: "T", kind: "text", label: "T", point: [3, 2], follow: "map", showValue: true }));
    const others = [...d.sections, ...d.marks];
    // Unset and explicit defaults produce identical bytes for every kind.
    const defaults = serializeDesign(d);
    d.geoNodes.forEach(n => n.showLabel = false);
    others.forEach(item => item.showLabel = true);
    assert.equal(serializeDesign(d), defaults);
    d.geoNodes[0].showLabel = true;
    others.forEach(item => item.showLabel = false);
    const bytes = serializeDesign(d), saved = terrainDesign(parseDesign(bytes)), numeric = resolveDesign(saved);
    assert.equal(serializeDesign(parseDesign(saved)), bytes);
    assert.equal(saved.geoNodes[0].showLabel, true);
    assert.equal(saved.geoNodes[1].showLabel, undefined);
    assert([...saved.sections, ...saved.marks].every(item => item.showLabel === false));
    const [scale, text] = numeric.marks;
    assert(scale.kind === "scale" && text.kind === "text");
    assert.equal(scale.length, 10);
    assert.equal(text.showValue, true);
    assert.deepEqual(text.point, [3, 2]);
    const initial = createDesign([48, 72]);
    assert.deepEqual(initial.marks[0].screen, [48, 72]);
    assert.deepEqual(placedPoint(initial, initial.marks[0].point), [0, 0]);
    assert.equal(scale.follow, "screen");
    assert.equal(text.follow, "map");
    assert(!bytes.includes("\"follow\""));
    saved.marks[0].follow = "map";
    saved.marks[1].follow = "screen";
    const switched = serializeDesign(saved);
    assert.deepEqual(parseDesign(switched).marks, saved.marks);
    assert.equal(serializeDesign(parseDesign(switched)), switched);
    assert.throws(() => parseDesign({ ...saved, marks: [{ ...saved.marks[0], follow: "map", length: "0 - 1" }] }), /marks\[0\].length/);
    assert.throws(() => parseDesign({ ...saved, marks: [{ ...saved.marks[1], showLabel: "false" }] }), /marks\[0\].showLabel/);
});

test("Text marks omit the default display mode and reject retired storage", () => {
    const design: Design = syntheticDesign();
    const mark = fixtureMark(design, { id: "A", label: "A", kind: "text", point: [3, 2], follow: "map", showValue: false });
    design.marks = [mark];
    assert.equal(JSON.parse(serializeDesign(design)).marks[0].showValue, undefined);
    for (const key of ["elevation", "showElevation"]) {
        assert.throws(() => parseDesign({ ...design, marks: [{ ...mark, [key]: false }] }),
            new RegExp("marks\\[0\\]\\." + key + " errors.retiredKey"));
    }
    assert.throws(() => parseDesign({ ...design, marks: [{ ...mark, showValue: 1 }] }), /marks\[0\]\.showValue errors.invalid/);
    design.inputs.A.value = "{mark:A.elevation}";
    assert.throws(() => parseDesign(design), hasMessage("errors.missingNumericProperty", { id: "A.elevation" }));
});

test("Map names save and validate finite two-coordinate offsets", () => {
    const d = syntheticDesign();
    d.sections.push(fixtureSection(d, { id: "S", label: "S", points: [[0, 0], [1, 1]], labelOffset: [0, 0] }));
    d.geoNodes[0].labelOffset = [0, 0];
    const saved = serializeDesign(d);
    assert(!saved.includes("labelOffset"));
    d.geoNodes[0].labelOffset = [2, -3];
    d.sections[0].labelOffset = [.25, .25];
    const reopened = parseDesign(serializeDesign(d));
    assert.deepEqual(terrainNode(reopened.geoNodes[0]).labelOffset, [2, -3]);
    assert.deepEqual(reopened.sections[0].labelOffset, [.25, .25]);
    for (const owner of [d.geoNodes[0], d.sections[0]]) {
        for (const invalid of [null, [1], [1, 2, 3], [Infinity, 2], [1, NaN], ["1", 2], Array(2)]) {
            Object.assign(owner, { labelOffset: invalid });
            assert.throws(() => parseDesign(d), /labelOffset.*errors.pair/);
        }
        delete owner.labelOffset;
    }
});

test("Built-in seed and ranges materialize while zero-radius harbor parameters survive a save", () => {
    const d = syntheticDesign(), shore = polygon([[0, 0], [1, 0], [1, 1], [0, 1]]);
    for (const node of shore.nodes) node.id = "s" + node.id;
    const coast = addLayer(d, "C", rect(0, 0, 10, 8), { type: "flat", amount: 1 });
    Object.assign(coast, { function: { type: "coast", shore: fixtureCurve(d, { curve: shore }), roughness: 4,
        harbor: { center: holdPoint(d, [5, 4], newGeometryName) }, seed: "{input:seed}" } });
    d.geoNodes.push(coast);
    const raw = JSON.parse(serializeDesign(d));
    delete raw.inputs.seed;
    delete raw.inputs.A.range;
    const hydrated = parseDesign(raw), f = terrainNode(hydrated.geoNodes.at(-1)!).function;
    assert.deepEqual(hydrated.inputs.seed, { value: 1, range: [-10000, 10000, 1] });
    assert.deepEqual(hydrated.inputs.A.range, [-10000, 10000, .1]);
    assert(f.type === "coast");
    assert.deepEqual({ ...f.harbor, center: placedPoint(hydrated, f.harbor.center) }, { center: [5, 4], radius: 0, span: 3 });
    const bytes = serializeDesign(hydrated);
    assert.doesNotMatch(bytes, /"range"/);
    assert.match(bytes, /"harbor"/);
    assert.equal(serializeDesign(parseDesign(bytes)), bytes);
    assert.deepEqual(parseDesign(bytes), hydrated);
    const disabled = generateTerrain(hydrated).fields.height.values;
    assert("point" in f.harbor.center);
    Object.assign(hydrated.geometry[f.harbor.center.point], { point: [2, 2] });
    f.harbor.span = 20;
    assert.deepEqual(generateTerrain(hydrated).fields.height.values, disabled);
    f.harbor.radius = 5;
    assert.match(serializeDesign(hydrated), /"harbor"/);
    Object.assign(f.harbor, { radius: "{input:A} - 7" });
    assert.match(serializeDesign(hydrated), /"harbor"/);
    assert.throws(() => removeDeclaration(hydrated, "input", "seed"), hasMessage("errors.builtinInput", { name: message("builtin.input.seed") }));
    assert.throws(() => parseDesign({ ...raw, inputs: { ...raw.inputs, seed: { label: "A", value: 1 } } }), /inputs.seed.label/);
    assert.equal(parseDesign({ ...raw, inputs: { ...raw.inputs, seed: { value: 4 } } }).inputs.seed.value, 4);
    assert.throws(() => parseDesign({ ...raw, inputs: { A: { value: 1 } } }), /inputs.A.label/);
    assert.throws(() => parseDesign({ ...raw, inputs: { A: { range: null, value: 1 } } }), /inputs.A/);
});

test("Only registered function IDs count as built-in", () => {
    assert(isBuiltinFunction("ground"));
    assert(!isBuiltinFunction("A"));
    assert(!isBuiltinFunction("constructor"));
});

test("Built-in declaration metadata comes from the editor without entering the design", () => {
    const d = syntheticDesign();
    const input = structuredClone(d);
    Reflect.deleteProperty(input.geoNodes[0], "field");
    const parsed = parseDesign(input);
    assert(!Object.hasOwn(parsed.fields, "height"));
    assert(!Object.hasOwn(parsed.inputs.seed, "label"));
    assert.equal(declarationName(parsed, "input", "seed"), "种子");
    assert.equal(declarationName(parsed, "field", "height"), "高度");
    assert.deepEqual(fieldSettings(parsed.fields, "height"), { unit: "m", precision: .1 });
    assert.equal(terrainNode(parsed.geoNodes[0]).field, "height");
    assert.throws(() => parseDesign({ ...d, fields: { height: { label: "高度", unit: "m" } } }), /fields.height/);
    assert.throws(() => parseDesign({ ...d, fields: { A: { unit: "m" } } }), /fields.A.label/);
    assert.throws(() => removeDeclaration(parsed, "field", "height"), hasMessage("errors.builtinField", { name: message("builtin.field.height") }));
    assert.throws(() => parseDesign({ ...d, marks: [{ ...fixtureMark(d, { id: "A", label: "A", kind: "text", point: [0, 0], follow: "map" }), follow: "ground" }] }),
        /marks\[0\].follow/);
    assert.throws(() => parseDesign({ ...d, geoNodes: [d.geoNodes[0], { ...d.geoNodes[1], function: { type: "add", amount: 1 } }] }),
        /geoNodes\[1\].function.type/);
    d.geoNodes[1].function = { type: "flat", amount: 1, feather: -1 };
    assert.throws(() => parseDesign(d), error => error instanceof DesignError &&
        error.problems.some(p => p.location?.kind === "geo" && p.location.id === "T" && p.location.path.join(".") === "function.feather"));
});

test("Field precision defaults to a tenth and only custom overrides are saved", () => {
    const d = createDesign();
    d.fields.A = { label: "A" };
    assert.equal(fieldPrecision(parseDesign(d).fields.A), .1);
    const baseline = serializeDesign(d);
    d.fields.A.precision = .1;
    assert.equal(serializeDesign(parseDesign(d)), baseline);
    d.fields.A.precision = .01;
    const saved = parseDesign(serializeDesign(d));
    assert.equal(saved.fields.A.precision, .01);
    for (const precision of [0, -.1, Infinity, -Infinity, NaN, "0.1", null]) {
        const fields = { ...d.fields, A: { label: "A", precision } };
        assert.throws(() => parseDesign({ ...d, fields }), /fields.A.precision.*errors.positiveFinite/);
    }
    assert(!Object.hasOwn(d.fields, "height"));
    assert(!Object.hasOwn(d.inputs.seed, "label"));
});