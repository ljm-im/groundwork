import * as i18n from "../i18n.svelte.ts";
import { displayReading, displayValue } from "../../core/design/display.ts";
import { fieldPrecision } from "../../core/design/defaults.ts";
import { displaySteps, gridStep } from "../../core/design/functionTable.ts";
import { type GeoDraft } from "../../core/edit/types.ts";
import { type FieldDeclaration, type Point } from "../../core/design/v5.ts";
import { type GridSpec } from "../../core/math/geometry.ts";
import { type Tool } from "../types.ts";

const lineEnd = i18n.t("drawing.finishLine");
const pickPointHint = i18n.t("drawing.pickPoint");
const pickCurveHint = i18n.t("drawing.pickCurve");

export type HintGlyph = { key: string } | { mouse: "left" | "right" | "middle" | "wheel" } | "plus" | "or";
export type HintItem = {
    glyphs: HintGlyph[];
    text: string;
    primary?: boolean;
};

const left = { mouse: "left" } as const;
const right = { mouse: "right" } as const;
const esc = { key: "Esc" }, enter = { key: "Enter" }, alt = { key: "Alt" }, shift = { key: "Shift" }, ctrl = { key: "Ctrl" };
const hint = (text: string, glyphs: HintGlyph[], primary = false): HintItem => ({ glyphs, text, primary });
const cancel = hint(i18n.t("common.cancel"), [esc], true);
const node = hint(i18n.t("drawing.placeNode"), [left], true);
const square = hint(i18n.t("drawing.square"), [shift]), noSnap = hint(i18n.t("drawing.noSnap"), [ctrl]);
const penControls = [hint(i18n.t("drawing.switchNode"), [{ key: "S" }]), hint(i18n.t("drawing.constrain"), [shift]), noSnap];
const alternate = hint(i18n.t("drawing.selectCovered"), [alt, "plus", left]);
const navigate = [
    hint(i18n.t("drawing.pan"), [{ mouse: "middle" }, "or", { key: "Space" }, "plus", left]),
    hint(i18n.t("map.zoom"), [{ mouse: "wheel" }])
];
const closedPen = [node, hint(i18n.t("drawing.close"), [enter], true), cancel, hint(i18n.t("drawing.closeOnFirst"), [left]), ...penControls];
const lineEndHints = [node, hint(i18n.t("drawing.end"), [enter], true), cancel, hint(i18n.t("drawing.doubleClickEnd"), [left])];
const line = [...lineEndHints, hint(i18n.t("drawing.clickFirst"), [left]), ...penControls];
const radius = hint(i18n.t("drawing.dragRadius"), [left], true);
const finishAngle = hint(i18n.t("drawing.finishAngle"), [left], true);
const point = (label: string): HintItem[] => [hint(i18n.t("drawing.place", { name: label }), [left], true), cancel];

export const hints: Record<Tool, readonly HintItem[]> = {
    select: [hint(i18n.t("drawing.select"), [left], true), hint(i18n.t("drawing.backLevel"), [esc], true),
        hint(i18n.t("drawing.cycleSelection"), [alt, "plus", left], true), hint(i18n.t("drawing.openMenu"), [right])],
    pen: closedPen,
    rect: [hint(i18n.t("drawing.dragCorners"), [left], true), cancel, square, noSnap],
    circle: [radius, cancel],
    sector: [radius, hint(i18n.t("drawing.clickFinishAngle"), [left], true), cancel],
    strip: [hint(i18n.t("drawing.followTerrain"), [left], true), cancel, alternate],
    addOutline: closedPen,
    shore: closedPen,
    ridge: line,
    valley: line,
    slopeLine: line,
    peak: point(i18n.t("drawing.peak")),
    center: point(i18n.t("drawing.center")),
    pointPlacement: [hint(i18n.t("drawing.swapPoint"), [left], true), hint(i18n.t("drawing.moveToBlank"), [left], true), cancel,
        hint(i18n.t("drawing.moveDirectly"), [ctrl, "plus", left])],
    textMark: point(i18n.t("marks.text")),
    scaleMark: point(i18n.t("marks.scale")),
    section: [hint(i18n.t("drawing.sectionEndpoints"), [left], true), cancel],
    geometryPoint: point(i18n.t("common.point")),
    geometryCurve: [node, hint(i18n.t("drawing.doubleClickEnd"), [left], true), cancel],
    geometryClosed: closedPen,
    redrawCurve: line,
    continueCurve: [node, hint(i18n.t("common.complete"), [enter], true), hint(i18n.t("drawing.discardNodes"), [esc], true),
        hint(i18n.t("drawing.doubleClickFinish"), [left]), hint(i18n.t("drawing.closeOtherEnd"), [left]), hint(i18n.t("drawing.deletePreviousNode"), [{ key: "Backspace" }]), ...penControls]
};
const pickCurve = [hint(i18n.t("drawing.swapCurve"), [left], true), hint(i18n.t("drawing.startAtBlank"), [left], true), cancel,
    hint(i18n.t("drawing.startOnCurve"), [ctrl, "plus", left])];

export function drawingStatus(mode: Exclude<Tool, "select">, name: string, owner?: string, member?: number, names: string[] = [], curve?: GeoDraft["curve"], position?: GeoDraft["point"]): {
    title: string;
    end: string;
    finish: boolean;
    owner: string | undefined;
    member: number | undefined;
} {
    const label = "“" + name + "”", pen = i18n.t("drawing.finishPen"), point = i18n.t("drawing.placeOnMap");
    const text: Record<Exclude<Tool, "select">, [string, string, boolean]> = {
        pen: [i18n.t("drawing.newPen"), pen, true],
        rect: [i18n.t("drawing.newRectangle"), i18n.t("drawing.pickRectangle"), false],
        circle: [i18n.t("drawing.newCircle"), i18n.t("drawing.pickRadius"), false],
        sector: [i18n.t("drawing.newSector"), i18n.t("drawing.pickSector"), false],
        strip: owner ? [i18n.t("drawing.reselectStrip", { name: label }), i18n.t("drawing.confirmEndpoints"), true] :
            [i18n.t("drawing.newStrip"), names.length ? i18n.t("drawing.confirmStrip", { names: names.map(name => "“" + name + "”").join("、") }) : i18n.t("drawing.followTerrain"), true],
        addOutline: [i18n.t("drawing.addOutline", { name: label }), pen, true],
        shore: [i18n.t("drawing.redrawShore", { name: label }), pen, true],
        ridge: [member === undefined ? i18n.t("drawing.addRidge", { name: label }) : i18n.t("drawing.redrawRidge", { name: label }), lineEnd, true],
        valley: [member === undefined ? i18n.t("drawing.addValley", { name: label }) : i18n.t("drawing.redrawValley", { name: label }), lineEnd, true],
        peak: [i18n.t("drawing.addPeak", { name: label }), point, false],
        slopeLine: [member === undefined ? i18n.t("drawing.addSlopeLine", { name: label }) : i18n.t("drawing.redrawSlopeLine", { name: label }), lineEnd, true],
        center: [i18n.t("drawing.pickCenter", { name: label }), point, false],
        pointPlacement: [position?.title ?? "", position?.target ? pickPointHint : i18n.t("drawing.moveOnMap"), false],
        textMark: [i18n.t("drawing.newTextMark"), point, false],
        scaleMark: [i18n.t("drawing.newScale"), point, false],
        section: [i18n.t("drawing.newSection"), i18n.t("drawing.sectionEndpoints"), false],
        geometryPoint: [i18n.t("drawing.newPoint"), i18n.t("drawing.placeOnMap"), false],
        geometryCurve: [i18n.t("drawing.newCurve"), i18n.t("drawing.addNodes"), true],
        geometryClosed: [i18n.t("drawing.newClosedCurve"), pen, true],
        redrawCurve: [curve?.redrawTitle ?? i18n.t("common.redraw", { name: label }), curve?.requiredClosed ? pen : curve?.openOnly ? i18n.t("drawing.addNodes") : lineEnd, true],
        continueCurve: [i18n.t("drawing.continueNamed", { name: label }), i18n.t("drawing.finishContinuation"), true]
    };
    if (curve?.pick) return { title: i18n.t("common.selectOrRedraw", { name: curve.pick.label }), end: pickCurveHint, finish: false, owner, member };
    const [title, end, finish] = text[mode];
    return { title, end, finish, owner, member };
}

function stripHints(draft: GeoDraft): readonly HintItem[] {
    const swap = hint(i18n.t("drawing.swapDirection"), [{ key: "Tab" }], true);
    const confirm = hint(i18n.t("common.confirm"), [enter], true);
    const range = hint(i18n.t("drawing.stripPart"), [left], true);
    if (draft.anchors.length === 1) return [hint(i18n.t("drawing.clickEnd"), [left], true), cancel];
    if (draft.anchors.length === 2) return [swap, confirm, cancel];
    if (draft.owner) return [hint(i18n.t("drawing.clickEndpoints"), [left], true), swap, confirm, { ...cancel, primary: false }];
    if (draft.ids.length === 1) return [hint(i18n.t("drawing.useSharedEdge"), [left], true), range, cancel,
        hint(i18n.t("drawing.wholeLoop"), [enter]), alternate];
    if (draft.ids.length === 2) return [range, hint(i18n.t("drawing.wholeEdge"), [enter], true), cancel];
    return hints.strip;
}

export function drawingHint(tool: Tool, draft?: GeoDraft): HintItem[] {
    let items = hints[tool];
    if (draft?.curve?.pick) items = pickCurve;
    else if (draft?.point?.id) items = [hint(i18n.t("drawing.moveToClick"), [left], true), cancel];
    else if (draft?.radius) items = [finishAngle, cancel];
    else if (draft?.sizing) items = tool === "rect" ? [hint(i18n.t("drawing.finishRectangle"), [left], true), cancel, square, noSnap] :
        [hint(i18n.t("drawing.finishRadius"), [left], true), cancel];
    else if (tool === "redrawCurve" && draft?.curve?.requiredClosed) items = closedPen;
    else if (tool === "redrawCurve" && draft?.curve?.openOnly) items = [...lineEndHints, ...penControls];
    else if (tool === "strip" && draft) items = stripHints(draft);
    return [...items, ...navigate];
}

export function numberPreviewHint(step: number): HintItem[] {
    const spacing = Number(displayValue(step, gridStep.step));
    return [hint(i18n.t("drawing.previewSpacing", { spacing, unit: gridStep.unit }), [], true)];
}

export { fieldRange as readingRange } from "../../core/design/results.ts";

export function positionReadings(cursor: { point: Point; sample?: number } | undefined, field: FieldDeclaration | undefined,
    grid?: GridSpec, range?: [number, number]): { label: string; min: string; max: string; value: string; }[] {
    if (!field) return [];
    const coord = (value?: number): string => displayReading(value, displaySteps.coordinates, displaySteps.coordinateUnit);
    const sample = (value?: number): string => displayReading(value, fieldPrecision(field), field.unit);
    return [
        { label: "X", min: coord(grid?.xMin), max: coord(grid?.xMax), value: coord(cursor?.point[0]) },
        { label: "Y", min: coord(grid?.yMin), max: coord(grid?.yMax), value: coord(cursor?.point[1]) },
        { label: field.label, min: sample(range?.[0]), max: sample(range?.[1]), value: sample(cursor?.sample) }
    ];
}