import { DesignError, problemPath } from "../core/design/problems.ts";
import { MessageError } from "../core/message.ts";
import { type IconName } from "./icons.ts";
import * as i18n from "./i18n.svelte.ts";
import { type SelectionPath, type SelectionType } from "../core/edit/selection.ts";
import { type SelectionMove } from "../core/edit/selectionMove.ts";
import { type ControlPreview, type GeoControl } from "../core/edit/geoControls.ts";
import { type Point, type Section } from "../core/design/v5.ts";
import { type Handle, type Selection } from "../core/edit/types.ts";
import { type DrawTool } from "../core/edit/types.ts";
import { type layerDefaults } from "../core/edit/display.ts";
import { type LabelTarget } from "../render/map.ts";
import { type DragSnap } from "./state/mapSnaps.ts";

export { type Design, type Expression, type Mark, type Point } from "../core/design/v5.ts";
export { type Issue } from "../core/design/results.ts";
export { type Handle, type Selection } from "../core/edit/types.ts";

export type Tab = "terrain" | "objects" | "inputs" | "marks" | "issues" | "layers";

export type Tool = "select" | "textMark" | "scaleMark" | DrawTool;
export type Layer = keyof typeof layerDefaults;

export type MenuItem = {
    id: string;
    name: string;
    reading?: string;
    icon?: IconName;
    builtin?: boolean;
    selected?: boolean;
    disabled?: boolean;
    danger?: boolean;
    branch?: boolean;
};

type GestureStart = {
    screen: Point;
    pointer: number;
    changed?: boolean;
};
export type Gesture = GestureStart & (
  { preview: (at: Point) => ControlPreview; selection: Selection; control: GeoControl; controlPath: SelectionPath; independent: boolean; offset?: Point; origin: Point; snap?: DragSnap; target?: Point } |
  { move: SelectionMove; groupPreview: (delta: Point, pixels: Point) => ControlPreview; anchor: Point; origin: Point; onScreen: boolean; snap: DragSnap; delta?: [Point, Point] } |
  { boxType: SelectionType } |
  { label: LabelTarget; offset: Point } |
  { section: Section<"resolved"> } |
  { pan: "middle" | "space" | "stationary"; center: number[]; click?: () => void } |
  { handle: Handle; offset: Point; movePoint: boolean; snap?: DragSnap; pointPreview?: (at: Point) => ControlPreview }
);
export function errorText(error: unknown): string {
    if (error instanceof DesignError)
        return error.problems.map(({ location, message }) => [problemPath(location), i18n.render(message)].filter(Boolean).join(" ")).join("\n");
    if (error instanceof MessageError) return i18n.render(error.detail);
    return error instanceof Error ? error.message : String(error);
}