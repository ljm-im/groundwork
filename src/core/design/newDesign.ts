import { heightId, reserved } from "./defaults.ts";
import { gridStep, markParameters } from "./functionTable.ts";
import { defaultFollow, type Design, type Point } from "./v5.ts";

export function newDesign(names: { curve: string; point: string; ground: string; scale: string; base: string }, screen: Point = [0, 0], point: Point = [0, 0]): Design {
    const min = -32, max = 32;
    const points: Point[] = [[min, min], [max, min], [max, max], [min, max]];
    const design: Design = { version: 5, grid: { step: gridStep.default as number }, fields: {}, geometry: {},
        inputs: { ...structuredClone(reserved.input), base: { value: 2, label: names.base, range: [0, 20, .5] } },
        geoNodes: [], elements: [], sections: [], marks: [] };
    const curve = "curve-1", scale = "point-1";
    design.geometry[curve] = { label: names.curve, curve: { closed: true, nodes: points.map((p, i) => ({ id: String(i), mode: "corner", p })) } };
    design.geometry[scale] = { label: names.point, point };
    design.geoNodes.push({ id: "ground", label: names.ground, field: heightId, function: { type: "ground", value: "{input:base}" },
        construction: { type: "outline", outlines: [{ curve }] } });
    design.marks.push({ id: "mark-1", kind: "scale", label: names.scale, point: { point: scale }, screen,
        follow: defaultFollow("scale"), length: markParameters.scale.default });
    return design;
}