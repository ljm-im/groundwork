import { type TranslationKey } from "../../i18n/i18n.ts";
import { type Address, readAt, writeAt } from "./address.ts";
import { fieldPrecision, heightId, seedId, type FieldSettings } from "./defaults.ts";
import { type Expression, type GeoFunction } from "./v5.ts";
import { shiftDecimal } from "../math/interval.ts";

type Unit = "" | "m" | "m/m" | "%" | "px" | "field" | "field/m";
type Constraint = "positive" | "nonnegative" | "positive-integer" | "nonnegative-integer" | "percentage";
type ParameterStep = number | "field";
type ParameterBase = {
    key: Address;
    label: TranslationKey;
    unit: Unit;
    step: ParameterStep;
    advanced: boolean;
    variant?: "path" | "radial";
};
export type NumericParameter = ParameterBase & {
    type: "number" | "field" | "seed";
    default: Expression | ((id: string) => Expression);
    constraint?: Constraint;
    create?: Expression;
    profile?: true;
};
type GeometryDefault = "boundary" | "center" | "draw-line" | "draw-point" | "empty";
type GeometryParameter = ParameterBase & {
    type: "geometry";
    default: GeometryDefault;
};
type ParameterSpec = NumericParameter | GeometryParameter;
type Toggle = {
    key: Address;
    label: TranslationKey;
    default: boolean;
};
type FunctionSpec = {
    name: TranslationKey;
    initial: boolean;
    writes: "any" | "height";
    reading: "none" | "point" | "neighborhood";
    readArea?: "canvas";
    construction?: "strip" | "road" | "building";
    parameters: readonly ParameterSpec[];
};

const asKey = (key: string): Address => key.split(".").map(part => /^\d+$/.test(part) ? Number(part) : part);
function number<S extends ParameterStep, D extends NumericParameter["default"]>(key: string, label: TranslationKey, unit: Unit, step: S, value: D,
    options: Partial<Pick<NumericParameter, "type" | "constraint" | "advanced" | "variant" | "create" | "profile">> = {}): NumericParameter & { step: S; default: D } {
    return { key: asKey(key), label, unit, step, default: value, type: "number", advanced: false, ...options };
}
function geometry(key: string, label: TranslationKey, value: GeometryDefault, variant?: GeometryParameter["variant"]): GeometryParameter {
    return { key: asKey(key), label, unit: "", step: .1, default: value, type: "geometry", advanced: false, variant };
}
const seed = number("seed", "builtin.input.seed", "", 1, 0, { type: "seed", create: "{input:" + seedId + "}" });
const floor = number("floor", "parameters.floor", "m", 1, -1000);
const sea = number("seaLevel", "parameters.seaLevel", "m", .1, 0);
const feather = number("feather", "parameters.feather", "m", .1, 0, { constraint: "nonnegative" });
const advanced = { advanced: true, constraint: "nonnegative" } as const;
export const slopeEndpointValues = [0, 2] as const;
export const defaultNodeSlope = .75;
export const smoothIncrement: Toggle = { key: ["ease"], label: "parameters.smoothIncrement", default: false };
const mountainLineParameters = (group: "ridges" | "valleys", label: TranslationKey, line: TranslationKey): (GeometryParameter | ReturnType<typeof number<"field", 0>> | ReturnType<typeof number<0.01, 0.75>>)[] => [
    geometry(group, label, "empty"),
    geometry(group + ".*.curve", line, "draw-line"),
    number(group + ".*.curve.nodes.*.h", "parameters.height", "field", "field", 0, { profile: true }),
    number(group + ".*.curve.nodes.*.slope", "common.slope", "m/m", .01, defaultNodeSlope, { profile: true, constraint: "positive" })
];
export const functionTable: Record<GeoFunction<number, "resolved">["type"], FunctionSpec> = {
    ground: { name: "functions.ground", initial: true, writes: "any", reading: "none", parameters: [
        number("value", "common.numericValue", "field", "field", 0)
    ] },
    coast: { name: "functions.coast", initial: false, writes: "height", reading: "point", readArea: "canvas", parameters: [
        geometry("shore", "drawing.shore", "boundary"),
        number("roughness", "parameters.roughness", "m", .1, 6, { type: "field" }),
        geometry("harbor.center", "drawing.harborCenter", "center"),
        number("harbor.radius", "parameters.harborRadius", "m", 1, 0, { constraint: "nonnegative" }),
        number("harbor.span", "parameters.transitionWidth", "m", 1, 3, { constraint: "positive" }), seed
    ] },
    mountain: { name: "functions.mountain", initial: false, writes: "height", reading: "point", parameters: [
        floor, seed, ...mountainLineParameters("ridges", "drawing.ridge", "drawing.ridgeLine"), ...mountainLineParameters("valleys", "drawing.valley", "drawing.valleyLine"),
        geometry("peaks", "drawing.peak", "empty"),
        number("crestRound", "parameters.crestRound", "m", .1, 4, advanced),
        number("footRound", "parameters.footRound", "m", .1, 5, advanced),
        number("blend", "parameters.blendHeight", "m", .1, 5, advanced),
        geometry("peaks.*.at", "common.position", "draw-point"),
        number("peaks.*.height", "parameters.height", "field", "field", 0),
        number("peaks.*.radius", "parameters.radius", "m", .1, 5, { constraint: "positive" }),
        number("peaks.*.noise", "parameters.radiusNoise", "m", .1, 0),
        number("peaks.*.scale", "parameters.noiseScale", "m", 1, 12, { constraint: "positive" })
    ] },
    cliff: { name: "functions.cliff", initial: false, writes: "height", reading: "neighborhood", readArea: "canvas", parameters: [
        number("factor", "parameters.cliffFactor", "m/m", .05, .6, { type: "field" }), sea, seed
    ] },
    erosion: { name: "functions.erosion", initial: false, writes: "height", reading: "neighborhood", parameters: [
        number("strength", "parameters.erosionStrength", "", .1, 1, { type: "field" }), floor,
        number("radius", "parameters.erosionRadius", "m", .5, 2, { constraint: "positive" }), seed,
        number("droplets", "parameters.droplets", "", 1000, 40000, { ...advanced, constraint: "nonnegative-integer" }),
        number("inertia", "parameters.inertia", "", .01, .06, advanced),
        number("capacity", "parameters.capacity", "", .1, 5, advanced),
        number("minCapacity", "parameters.minCapacity", "", .001, .002, advanced),
        number("deposition", "parameters.deposition", "", .01, .25, advanced),
        number("erosion", "parameters.erosion", "", .01, .35, advanced),
        number("evaporation", "parameters.evaporation", "", .01, .02, advanced),
        number("gravity", "parameters.gravity", "", .1, 6, advanced),
        number("lifetime", "parameters.lifetime", "m", 1, 50, { ...advanced, constraint: "positive" }),
        number("spacing", "parameters.spacing", "m", .1, id => "{geo:" + id + ".radius} / 2", { ...advanced, constraint: "positive" })
    ] },
    islets: { name: "functions.islets", initial: false, writes: "height", reading: "neighborhood", readArea: "canvas", parameters: [
        number("density", "parameters.isletDensity", "", .05, .5, { type: "field" }),
        number("reach", "parameters.reach", "m", 1, 12, { constraint: "nonnegative" }),
        number("threshold", "parameters.isletThreshold", "", .01, .45), sea, seed
    ] },
    flat: { name: "functions.flat", initial: false, writes: "any", reading: "point", parameters: [
        number("amount", "common.increment", "field", "field", 1, { type: "field" }), feather
    ] },
    slope: { name: "functions.slope", initial: false, writes: "any", reading: "point", parameters: [
        geometry("lines", "drawing.slopeLine", "empty", "path"),
        geometry("lines.*.curve", "drawing.slopeLine", "draw-line", "path"),
        number("lines.*.curve.nodes.*.h", "common.increment", "field", "field", slopeEndpointValues[0], { variant: "path", profile: true }),
        geometry("center", "drawing.center", "center", "radial"),
        number("radius", "parameters.radius", "m", .1, 5, { variant: "radial" }),
        number("value", "common.increment", "field", "field", 2, { variant: "radial" }),
        number("rate", "parameters.radialRate", "field/m", "field", -.2, { variant: "radial" })
    ] },
    noise: { name: "functions.noise", initial: false, writes: "any", reading: "point", parameters: [
        number("amplitude", "parameters.amplitude", "field", "field", 1, { type: "field" }),
        number("scale", "parameters.noiseScale", "m", 1, 24, { constraint: "positive" }),
        number("octaves", "parameters.octaves", "", 1, 5, { constraint: "positive-integer" }), feather, seed,
        number("warp", "parameters.warp", "m", .1, 0, advanced),
        number("warpScale", "parameters.warpScale", "m", 1, 60, { advanced: true, constraint: "positive" }),
        number("carve", "parameters.carve", "%", 1, 0, { advanced: true, constraint: "percentage" })
    ] },
    blend: { name: "functions.blend", initial: false, writes: "any", reading: "neighborhood", construction: "strip", parameters: [] },
    split: { name: "functions.split", initial: false, writes: "any", reading: "neighborhood", construction: "strip", parameters: [] },
    batter: { name: "functions.batter", initial: false, writes: "height", reading: "neighborhood", construction: "strip", parameters: [
        number("grade", "parameters.batterGrade", "m/m", .01, .5, { constraint: "positive" })
    ] },
    road: { name: "objects.roadBase", initial: false, writes: "height", reading: "neighborhood", construction: "road", parameters: [] },
    building: { name: "objects.buildingBase", initial: false, writes: "height", reading: "point", construction: "building", parameters: [] }
};

export function isBuiltinFunction(id: string): boolean {
    return Object.hasOwn(functionTable, id);
}

export const markParameters = {
    scale: number("length", "parameters.length", "m", 1, 10, { constraint: "positive" })
};
export const objectParameters = {
    road: {
        width: number("width", "objects.width", "m", .1, 3, { constraint: "positive" }),
        shoulder: number("shoulder", "objects.shoulder", "m", .1, 2, { constraint: "nonnegative" }),
        smoothing: number("smoothing", "objects.smoothing", "m", 1, 20, { constraint: "nonnegative" })
    },
    building: {
        floor: number("floor", "objects.floor", "m", "field", 0),
        height: number("height", "objects.buildingHeight", "m", .1, 6, { constraint: "positive" }),
        apron: number("apron", "objects.apron", "m", .1, 2, { constraint: "nonnegative" })
    }
};
export const gridStep = number("grid.step", "parameters.sampleSpacing", "m", .25, 1, { constraint: "positive" });
export const displaySteps = { gridUnits: 1, gridPixels: 1, coordinates: .1, coordinateUnit: "m", section: .01, length: .1 };

const sharedStripWidths = [number("widths.0", "parameters.firstWidth", "m", .1, 1), number("widths.1", "parameters.secondWidth", "m", .1, 1)];
const singleStripWidths = [number("widths.0", "parameters.inward", "m", .1, 0), number("widths.1", "parameters.outward", "m", .1, 6)];
export const stripWidths = (shared: boolean): ReturnType<typeof number<0.1, 1>>[] | (ReturnType<typeof number<0.1, 0>> | ReturnType<typeof number<0.1, 6>>)[] => shared ? sharedStripWidths : singleStripWidths;

export function matchesKey(template: Address, path: Address): boolean {
    return template.length === path.length && template.every((part, i) => part === path[i] || part === "*" && typeof path[i] === "number");
}

export function functionParameters(f: GeoFunction | GeoFunction<number, "resolved">): ParameterSpec[] {
    return functionTable[f.type].parameters.filter(p => !p.variant || f.type === "slope" && p.variant === f.kind);
}

export function canWrite(type: keyof typeof functionTable, field: string): boolean {
    return functionTable[type].writes === "any" || field === heightId;
}

export function parameterDefault(spec: NumericParameter, id: string): Expression {
    return typeof spec.default === "function" ? spec.default(id) : spec.default;
}

export function parameterStep(spec: ParameterSpec, field?: FieldSettings): number {
    if (spec.step !== "field") return spec.step;
    const precision = fieldPrecision(field);
    return spec.unit === "field/m" ? Math.max(Number.MIN_VALUE, shiftDecimal(precision, -1)) : precision;
}

export function parameterUnit(spec: ParameterSpec, unit = ""): string {
    if (spec.unit === "field") return unit;
    if (spec.unit === "field/m") return unit + "/m";
    return spec.unit;
}

export function expandKeys(root: object, key: Address): Address[] {
    let paths: Address[] = [[]];
    for (const part of key) paths = paths.flatMap(path => {
        if (part !== "*") return [[...path, part]];
        const group = readAt(root, path);
        return Array.isArray(group) ? group.map((_, i) => [...path, i]) : [];
    });
    return paths;
}

export function fillFunctionParameters(f: GeoFunction, prefix: Address = [], id?: string): GeoFunction {
    for (const p of functionTable[f.type].parameters) {
        if (p.type === "geometry") {
            if (!prefix.length && p.default === "empty" && readAt(f, p.key) === undefined) writeAt(f, p.key, []);
        }
        else if (!p.profile && (id !== undefined || typeof p.default !== "function")) for (const key of expandKeys(f, p.key))
            if (prefix.every((part, i) => key[i] === part) && readAt(f, key) === undefined) writeAt(f, key, p.create ?? parameterDefault(p, id ?? ""));
    }
    return f;
}

export function numericValid(p: NumericParameter, value: unknown): boolean {
    if (p.type === "field" && typeof value === "string") return true;
    if (typeof value !== "number" || !Number.isFinite(value)) return false;
    if (p.type === "seed" && !Number.isSafeInteger(value)) return false;
    if (!p.constraint) return true;
    if (p.constraint === "percentage") return value >= 0 && value <= 100;
    if (p.constraint.endsWith("-integer") && !Number.isSafeInteger(value)) return false;
    return p.constraint.startsWith("nonnegative") ? value >= 0 : value > 0;
}
export function fieldExpressions(f: GeoFunction<number, "resolved">): Expression[] {
    return functionParameters(f).flatMap(p => p.type === "field" ? expandKeys(f, p.key).map(key => readAt(f, key) as Expression) : []);
}