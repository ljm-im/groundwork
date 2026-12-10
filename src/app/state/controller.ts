import { composingKey } from "./numbers.ts";
import { commitFocusedInput, isEditableText } from "./pendingInput.ts";
import { historyShortcut } from "./platform.ts";
import { bounds, clamp, distance } from "../../core/math/geometry.ts";
import { moveHandle, moveSection, sectionHandlePoint } from "../../core/edit/controls.ts";
import { commitControl, controlPreview } from "../../core/edit/geoControls.ts";
import { localPoint as geometryLocalPoint } from "../../core/edit/curveEdits.ts";
import { curveGraph, geometryAt, offsetPoint } from "../../core/design/curveReferences.ts";
import { commitSelectionMove, previewSelectionMove, selectionMove } from "../../core/edit/selectionMove.ts";
import { partControl, selectionLayers, selectionPlacement, type SelectionType } from "../../core/edit/selection.ts";
import { doubleClickTools, draftPointer, undoStripStep, updatePreview } from "./geoTools.ts";
import { controlSnap, modifiedSnapPoint, sectionSnap, type SnapModifiers } from "./mapSnaps.ts";
import { type GeoDraft } from "../../core/edit/types.ts";
import { dragMapHit, hitsCurveControl, mapControlDrag, mapHoverHit, nextMapHit, type MapHit } from "../../render/map.ts";
import { errorText, type Point, type Issue } from "../types.ts";
import * as session from "./session.svelte.ts";
import { wheelInput } from "./wheel.ts";

export function attachController(editor: session.Editor, canvas: HTMLCanvasElement) {
    const map = editor.map, listeners = new AbortController(), signal = listeners.signal;
    function localPoint(ev: MouseEvent): Point {
        const box = canvas.getBoundingClientRect();
        return [ev.clientX - box.left, ev.clientY - box.top];
    }
    const wheel = wheelInput();
    let pinchScale = 0;
    const dragThreshold = 3;
    let hoverFrame = 0, hoverPoint: Point | undefined, hoverAlternate = false, hoverShift = false;
    let pointerInside = false, spaceHeld = false;
    let lastPointer: { screen: Point; pointerId: number } | undefined;
    canvas.addEventListener("pointerenter", () => pointerInside = true, { signal });
    canvas.addEventListener("wheel", ev => {
        ev.preventDefault();
        if (!editor.project || pinchScale) return;
        const action = wheel(ev, map.height);
        if (action.kind === "zoom") map.zoomAt(action.factor, ...localPoint(ev));
        else map.panTo([map.center[0] + action.dx / map.scale, map.center[1] - action.dy / map.scale]);
        if (hoverPoint) hoverFrame ||= requestAnimationFrame(updateHover);
    }, { passive: false, signal });
    canvas.addEventListener("gesturestart", ev => {
        ev.preventDefault();
        pinchScale = ev.scale || 1;
    }, { signal });
    canvas.addEventListener("gesturechange", ev => {
        ev.preventDefault();
        if (editor.project && pinchScale && ev.scale > 0) map.zoomAt(ev.scale / pinchScale, ...localPoint(ev));
        pinchScale = ev.scale;
    }, { signal });
    canvas.addEventListener("gestureend", ev => {
        ev.preventDefault();
        pinchScale = 0;
    }, { signal });

    function beginPan(ev: PointerEvent, screen: Point, pan: "middle" | "space" | "stationary", click?: () => void): void {
        ev.preventDefault();
        editor.clearPlotReadings("map");
        editor.pausedHoverPath = undefined;
        editor.hoverSelection();
        editor.gesture = { pan, screen, center: map.center.slice(), pointer: ev.pointerId, click };
    }
    function stopSpacePan(): void {
        if (!spaceHeld) return;
        spaceHeld = false;
        const gesture = editor.gesture;
        if (gesture && "pan" in gesture && gesture.pan === "space") gesture.pan = "stationary";
        if (!gesture || !("pan" in gesture) || gesture.pan !== "middle") canvas.style.cursor = "";
        if (hoverPoint) hoverFrame ||= requestAnimationFrame(updateHover);
    }

    function pick(screen: Point, alternate: boolean, shift: boolean, hover = false): ReturnType<typeof nextMapHit> | { issues: Issue[] } {
        const view = editor.mapView!, type = editor.selectionType;
        if (type && (shift || editor.selectionPaths.length > 1)) {
            const mode = shift ? alternate ? "add" : "toggle" : "selected";
            const target = map.selectionHit(view, screen, type, mode);
            if (target) return { ...target, fullPath: target.path };
            if (shift) return;
        }
        const hits = map.objectHits(view, screen), active = editor.selectionPaths.at(-1) ?? null;
        let hit: ReturnType<typeof nextMapHit>;
        if (hover) {
            const preview = mapHoverHit(hits, active, editor.pausedHoverPath, alternate);
            editor.pausedHoverPath = preview.paused;
            hit = preview.hit;
            if (!hit) return;
        }
        else hit = nextMapHit(hits, active, alternate);
        if (!alternate && (!hit || hit.path.length === 1 || editor.tab === "issues") &&
            hit?.path[0].kind !== "mark" && !selectionLayers(hit?.path).part) {
            const issues = map.issueHits(view, screen);
            if (issues.length) return { issues };
        }
        return hit;
    }
    function updateHover(): void {
        hoverFrame = 0;
        if (!editor.mapView || !editor.mapCurrent || !hoverPoint || editor.tool !== "select" || editor.gesture || editor.busy || spaceHeld) return;
        const road = editor.plotRoad;
        if (road) {
            const s = map.roadLineReading(editor.mapView, hoverPoint, road.id);
            if (s !== undefined) editor.readProfile(road.id, s, "map");
            else editor.clearProfileReading("map");
        }
        else {
            const reading = map.sectionLineReading(editor.mapView, hoverPoint, editor.plotSections);
            if (reading) editor.readSection(reading.section, reading.s, "map");
            else editor.clearPlotReadings("map");
        }
        const hit = pick(hoverPoint, hoverAlternate, hoverShift, true);
        if (!hit || "issues" in hit) return editor.hoverSelection();
        const { part } = selectionLayers(hit.path), role = part && hit.control?.role;
        const path = hit.pointCurve && part ? [...hit.pointCurve.placement, part] as const : hit.path;
        editor.hoverSelectionPath(path, role === "in" || role === "out" || role === "arc" ? role : undefined, hoverShift);
    }
    function selectionChanged(): void {
        if (!hoverPoint) return;
        const schedule = (): void => {
            if (!signal.aborted && hoverPoint) hoverFrame ||= requestAnimationFrame(updateHover);
        };
        const work = editor.finishWork();
        if (work) void work.then(schedule);
        else queueMicrotask(schedule);
    }
    editor.selectionChanged = selectionChanged;
    function hoverModifier(ev: KeyboardEvent): void {
        if (ev.key !== "Alt" && ev.key !== "Shift" || hoverAlternate === ev.altKey && hoverShift === ev.shiftKey) return;
        hoverAlternate = ev.altKey;
        hoverShift = ev.shiftKey;
        if (hoverPoint) hoverFrame ||= requestAnimationFrame(updateHover);
    }
    canvas.addEventListener("contextmenu", ev => {
        ev.preventDefault();
        if (!editor.project || !editor.mapCurrent || editor.busy || editor.geoDraft) return;
        editor.menu = null;
        const view = editor.mapView!, screen = localPoint(ev), type = editor.selectionType;
        if (editor.selectionPaths.length > 1 && type) {
            const target = map.selectionHit(view, screen, type, "selected");
            if (target && editor.openSelectionMenu(target.path, ev, true)) return;
        }
        const hit = map.objectHits(view, screen, "menu").next().value;
        if (hit && (hit.path[0].kind === "mark" || selectionLayers(hit.path).part || !map.issueHits(view, screen).length))
            editor.openMapMenu(hit.path, ev, localCurveControl(hit));
    }, { signal });
    function localCurveControl({ control, pointCurve }: MapHit): MapHit["control"] {
        return control && pointCurve?.offset ? { ...control, point: geometryLocalPoint(pointCurve.offset, control.point) } : control;
    }
    function beginPointer(ev: PointerEvent): void {
        const screen = localPoint(ev), p = map.world(...screen);
        if (ev.button === 1) {
            beginPan(ev, screen, "middle");
            return;
        }
        if (editor.busy) return;
        if (editor.geoDraft) {
            ev.preventDefault();
            try {
                draftPointer(editor, "down", p, ev);
            }
            catch (error) {
                editor.message(errorText(error));
            }
            return;
        }
        if (editor.tool === "textMark" || editor.tool === "scaleMark") {
            const tool = editor.tool, kind = tool === "scaleMark" ? "scale" : "text";
            beginPan(ev, screen, "stationary", () => {
                if (editor.tool === tool) void editor.addMark(kind, screen);
            });
            return;
        }
    }
    function selectClick(screen: Point, alternate: boolean, shift: boolean): void {
        if (!editor.mapCurrent) return;
        const toggle = shift && editor.selectionPaths.length > 0;
        const hit = pick(screen, alternate, shift);
        if (toggle) {
            if (hit && "path" in hit) editor.toggleSelection(hit.path, true);
        }
        else if (hit && "issues" in hit) editor.pickMarkers(hit.issues);
        else editor.selectMapPath(hit?.path ?? null, hit?.fullPath);
        if (hoverPoint) hoverFrame ||= requestAnimationFrame(updateHover);
    }
    function beginGroupDrag(hit: MapHit, screen: Point, p: Point, pointer: number): void {
        const { design, resolved } = editor.project, { curves } = editor;
        const { root, holder, part, geometry } = selectionLayers(hit.path);
        const move = selectionMove(design, curves, editor.selectionPaths);
        const slot = root && part && !geometry ? selectionPlacement(design, curves, root, holder) : undefined;
        const linked = slot && geometryAt(design, slot.id);
        let action = mapControlDrag(hit, editor.mapView!, p);
        if (slot?.point && linked && "curve" in linked && part) {
            const control = partControl(linked.curve, part, -1);
            if (control) action = { selection: { kind: "geometry", id: slot.id }, offset: slot.offset,
                control: { ...control, point: offsetPoint(control.point, slot.offset ?? [0, 0]) } };
        }
        const handle = hit.handle;
        const onScreen = handle?.kind === "mark" && move.screenMarks.has(handle.id);
        const anchor = onScreen ? handle.point : action?.control.point ?? handle?.point ?? p;
        const snap = action ? controlSnap(editor, action.selection, action.control, action.offset, move) :
            handle && sectionSnap(editor, handle, move);
        editor.gesture = { move, groupPreview: previewSelectionMove(design, resolved, curves, move), anchor,
            origin: onScreen ? screen : p, onScreen, screen, pointer,
            snap: snap ?? ((at, ev) => ({ point: modifiedSnapPoint(at, ev, anchor) ?? at })) };
    }
    type SelectionDrag = ({ boxType: SelectionType } | { hit: MapHit | undefined; moveGroup: boolean });
    function selectionDragTarget(screen: Point, shift: boolean): SelectionDrag {
        const view = editor.mapView!, p = map.world(...screen);
        const group = editor.selectionPaths.length > 1, type = editor.selectionType;
        const control = group || shift ? map.curvePartHit(view, p) : undefined;
        const selectedVertex = group && control?.control?.role === "vertex" && editor.isSelected(control.path);
        const pressed = selectedVertex ? control : (group || shift) && type ? map.selectionHit(view, screen, type, "selected") : undefined;
        let endpoint: MapHit | undefined;
        if (pressed?.path[0].kind === "section" && type === "section") for (const hit of map.objectHits(view, screen, "drag")) {
            if (hit.handle?.kind === "section" && hit.handle.id === pressed.path[0].id) {
                endpoint = hit;
                break;
            }
        }
        const auxiliary = control && !selectedVertex ? control : endpoint;
        const hit = auxiliary ?? pressed ?? dragMapHit(map.objectHits(view, screen, "drag"), editor.selectionPath);
        if (shift && !auxiliary && !pressed && hit?.handle?.kind !== "section") return { boxType: type ?? "geoNode" };
        return { hit, moveGroup: group && !!pressed && !auxiliary };
    }
    function beginSelectionDrag(current: Press): void {
        editor.pausedHoverPath = undefined;
        editor.clearPlotReadings("map");
        editor.hoverSelection();
        if (!editor.mapCurrent) return;
        const { down, selectFrom: screen, selectionDrag } = current;
        if (!screen) return;
        const pointer = down.pointerId, drag = selectionDrag ?? selectionDragTarget(screen, false);
        if ("boxType" in drag) {
            editor.gesture = { boxType: drag.boxType, screen, pointer };
            return;
        }
        const { hit, moveGroup } = drag;
        const view = editor.mapView!, p = map.world(...screen);
        const h = hit?.handle, sectionEnd = h?.kind === "section";
        const label = !selectionDrag && !sectionEnd && !selectionLayers(hit?.path).part &&
            !map.markHits(...screen).next().value && map.hitLabel(...screen);
        if (label) {
            const { kind, id, point } = label;
            editor.gesture = { label: { kind, id }, offset: [point[0] - p[0], point[1] - p[1]], screen, pointer };
            return;
        }
        if (!hit) return;
        if (moveGroup) {
            beginGroupDrag(hit, screen, p, pointer);
            return;
        }
        const { root, leaf, part } = selectionLayers(hit.path);
        if (!root || !leaf) return;
        if (sectionEnd) {
            if (!editor.rowSelected("section", root.id)) editor.selectPath([root]);
        }
        else if (!part || !hitsCurveControl(hit)) editor.selectPath(hit.path);
        const { design, resolved } = editor.project;
        if (leaf.kind === "section") {
            const section = resolved.sections.find(s => s.id === root.id)!;
            editor.gesture = { section, screen, pointer };
        }
        else if (h) {
            const mark = root.kind === "mark" ? design.marks.find(m => m.id === root.id) : undefined;
            const at = mark ? map.markCoordinate(screen, mark.follow) : p;
            const movePoint = !sectionEnd && (leaf.kind === "geometry" || part?.kind === "vertex");
            const pointPreview = movePoint ? controlPreview(design, resolved, editor.curves, root,
                { role: "parameter", path: h.index ?? 0, index: h.index ?? 0, point: h.point }, false) : undefined;
            editor.gesture = { handle: h, offset: [h.point[0] - at[0], h.point[1] - at[1]], movePoint, pointPreview,
                snap: sectionSnap(editor, h), screen, pointer };
        }
        else {
            const action = mapControlDrag(hit, view, p);
            if (!action) return;
            const { selection, control, offset } = action, independent = down.altKey;
            const preview = controlPreview(design, resolved, editor.curves, selection, control, independent, offset);
            if (preview) editor.gesture = { preview, selection, control, controlPath: hit.pointCurve?.placement ?? hit.path, independent, offset, origin: p,
                snap: controlSnap(editor, selection, control, offset), screen, pointer };
        }
    }

    type DrawingClick = { draft: GeoDraft; nodeCount: number };
    type Press = { down: PointerEvent; drawing?: DrawingClick; selectFrom?: Point; selectionDrag?: SelectionDrag; dragged?: boolean; spacePan?: boolean;
        state: "active" | "pending" | "double"; up?: PointerEvent };
    let firstClick: DrawingClick | undefined, spaceClick = false;
    let press: Press | undefined;
    canvas.addEventListener("pointerdown", ev => {
        if (!editor.project || editor.gesture || (ev.button !== 0 && ev.button !== 1)) return;
        canvas.focus({ preventScroll: true });
        canvas.setPointerCapture(ev.pointerId);
        if (spaceHeld && ev.button === 0) {
            firstClick = undefined;
            press = { down: ev, state: "active", spacePan: true };
            beginPan(ev, localPoint(ev), "space");
            return;
        }
        const draft = editor.geoDraft;
        const drawing = !editor.busy && ev.button === 0 && draft && doubleClickTools.includes(draft.tool) ? { draft, nodeCount: draft.nodes.length } : undefined;
        const selectFrom = ev.button === 0 && editor.tool === "select" ? localPoint(ev) : undefined;
        const selectionDrag = selectFrom && ev.shiftKey && editor.mapCurrent && !editor.busy ? selectionDragTarget(selectFrom, true) : undefined;
        // The first click may already have closed the path and switched tools.
        press = { down: ev, drawing, state: ev.button === 0 && firstClick ? "pending" : "active", selectFrom, selectionDrag };
        if (press.state === "active") beginPointer(ev);
    }, { signal });
    canvas.addEventListener("mousedown", ev => {
        if (press?.state !== "pending" || press.up || ev.button !== 0) return;
        // Mouse clicks report their count on press. Touch taps can report it only after release.
        ev.preventDefault();
        if (ev.detail === 2) press.state = "double";
        else {
            firstClick = undefined;
            press.state = "active";
            beginPointer(press.down);
        }
    }, { signal });
    canvas.addEventListener("click", ev => {
        const current = press;
        press = undefined;
        if (current?.spacePan) {
            spaceClick = true;
            return;
        }
        if (ev.detail === 1) spaceClick = false;
        if (ev.detail === 2 && firstClick) return;
        firstClick = ev.detail === 1 ? current?.drawing : undefined;
        if (current?.up && editor.project) {
            if (current.state !== "active") beginPointer(current.down);
            releasePointer(current.up, current);
        }
    }, { signal });
    canvas.addEventListener("dblclick", ev => {
        const first = firstClick;
        firstClick = undefined;
        // Chrome can count a Space-pan click as one of the clicks in a double-click.
        if (spaceHeld || spaceClick || !editor.project || !editor.mapCurrent || editor.busy || ev.button !== 0) return;
        const draft = first?.draft ?? editor.geoDraft;
        if (draft && doubleClickTools.includes(draft.tool)) {
            ev.preventDefault();
            if (editor.geoDraft === draft) {
                draft.down = draft.downRaw = draft.handle = undefined;
                if (first) draft.nodes.splice(first.nodeCount);
                updatePreview(editor, draft);
                void editor.completeDrawing();
            }
            return;
        }
        if (ev.altKey || ev.shiftKey || editor.tool !== "select" || editor.selectionPaths.length > 1) return;
        ev.preventDefault();
        const view = editor.mapView!;
        const hit = map.curvePartHit(view, map.world(...localPoint(ev)), true);
        const control = hit && localCurveControl(hit);
        if (hit && control) {
            editor.selectPath(hit.path);
            if (control.role === "segment") editor.insertNode(hit.path[0].id, control);
            if (control.role === "vertex") editor.pathNodeMode(control);
            if (control.role === "in" || control.role === "out") editor.retractHandle(control, control.role);
        }
    }, { signal });
    canvas.addEventListener("pointermove", ev => {
        if (!editor.project) return;
        const screen = localPoint(ev), p = map.world(...screen);
        lastPointer = { screen, pointerId: ev.pointerId };
        pointerInside = screen[0] >= 0 && screen[0] < map.width && screen[1] >= 0 && screen[1] < map.height;
        editor.readPosition(pointerInside ? p : undefined);
        if (editor.tool === "select" && pointerInside) {
            hoverPoint = screen;
            hoverAlternate = ev.altKey;
            hoverShift = ev.shiftKey;
        }
        if (spaceHeld && !editor.gesture) return;
        if (press && press.state !== "active" && press.down.pointerId === ev.pointerId && !press.up) {
            if (press.state === "double" || distance(screen, localPoint(press.down)) <= 3) return;
            press.state = "active";
            beginPointer(press.down);
        }
        if (editor.geoDraft && !editor.gesture && !editor.busy) {
            try {
                draftPointer(editor, "move", p, ev);
            }
            catch (error) {
                editor.message(errorText(error));
            }
            return;
        }
        if (press?.selectFrom && press.down.pointerId === ev.pointerId && !press.up && !press.dragged) {
            if (distance(screen, press.selectFrom) <= dragThreshold) return;
            press.dragged = true;
            if (editor.tool === "select" && !editor.busy) {
                editor.hoverSelection();
                beginSelectionDrag(press);
            }
        }
        if (!editor.gesture) {
            if (editor.tool === "select" && pointerInside) hoverFrame ||= requestAnimationFrame(updateHover);
            return;
        }
        moveGesture(ev, screen, p);
    }, { signal });
    function moveGesture(ev: SnapModifiers & { pointerId: number }, screen: Point, p: Point): void {
        if (!editor.gesture) return;
        if (editor.gesture.pointer !== ev.pointerId) return;
        if ("pan" in editor.gesture) {
            if (!editor.gesture.changed && distance(screen, editor.gesture.screen) < 3) return;
            editor.gesture.changed = true;
            if (editor.gesture.pan === "stationary") return;
            canvas.style.cursor = "grabbing";
            map.panTo([editor.gesture.center[0] - (screen[0] - editor.gesture.screen[0]) / map.scale,
                editor.gesture.center[1] + (screen[1] - editor.gesture.screen[1]) / map.scale]);
            return;
        }
        if (!editor.gesture.changed && distance(screen, editor.gesture.screen) < 2) return;
        editor.gesture.changed = true;
        if ("boxType" in editor.gesture) {
            const box = bounds([editor.gesture.screen, [clamp(screen[0], 0, map.width), clamp(screen[1], 0, map.height)]]);
            editor.selectionBox = { box, paths: map.hitsInRect(editor.mapView!, box, editor.gesture.boxType, true) };
            return;
        }
        if ("label" in editor.gesture) {
            const { label, offset } = editor.gesture;
            editor.dragLabel = map.labelOffset(editor.mapProject, label, [p[0] + offset[0], p[1] + offset[1]]);
            return;
        }
        if ("move" in editor.gesture) {
            const { anchor, origin, onScreen, groupPreview, snap } = editor.gesture;
            const target = offsetPoint(anchor, geometryLocalPoint(origin, onScreen ? screen : p));
            const result = snap(target, ev), offset = geometryLocalPoint(anchor, result.point);
            const delta: Point = onScreen ? [offset[0] / map.scale, -offset[1] / map.scale] : offset;
            const pixels: Point = onScreen ? offset : [offset[0] * map.scale, -offset[1] * map.scale];
            editor.snapGuides = result.guides;
            editor.dragPreview = groupPreview(delta, pixels);
            editor.gesture.delta = [delta, pixels];
            return;
        }
        if ("preview" in editor.gesture) {
            const { control, controlPath, origin, preview, snap } = editor.gesture;
            const target: Point = [control.point[0] + (p[0] - origin[0]), control.point[1] + (p[1] - origin[1])];
            const result = snap?.(target, ev);
            const at = result?.point ?? target;
            editor.snapGuides = result?.guides;
            editor.dragPreview = { ...preview(at), control, controlPath };
            editor.gesture.target = at;
            return;
        }
        if ("section" in editor.gesture) {
            const { section, screen: origin } = editor.gesture, start = map.world(...origin);
            const dx = p[0] - start[0], dy = p[1] - start[1];
            const [a, b] = section.points;
            editor.dragSection = { id: section.id, points: [[a[0] + dx, a[1] + dy], [b[0] + dx, b[1] + dy]] };
            return;
        }
        const d = editor.project.design, h = editor.gesture.handle, mark = h.kind === "mark" ? d.marks.find(m => m.id === h.id)! : undefined;
        const at = mark ? map.markCoordinate(screen, mark.follow) : p;
        const target: Point = [at[0] + editor.gesture.offset[0], at[1] + editor.gesture.offset[1]];
        if (mark) {
            editor.dragMark = { id: h.id, point: target };
            editor.dragPreview = editor.gesture.pointPreview?.(target);
            return;
        }
        const section = editor.project.resolved.sections.find(s => s.id === h.id)!, index = h.index!;
        const result = editor.gesture.snap?.(target, ev);
        const point = sectionHandlePoint(section, index, result?.point ?? target, ev.shiftKey && !ev.ctrlKey || !!result?.snapped);
        editor.snapGuides = point ? result?.guides : undefined;
        if (point) {
            const points = [...section.points] as typeof section.points;
            points[index] = point;
            editor.dragSection = { id: h.id, points, index };
            editor.dragPreview = editor.gesture.pointPreview?.(point);
        }
    }

    canvas.addEventListener("pointerleave", () => {
        pointerInside = false;
        editor.pausedHoverPath = undefined;
        if (!editor.gesture && !editor.geoDraft?.down) editor.snapGuides = undefined;
        cancelAnimationFrame(hoverFrame);
        hoverFrame = 0;
        hoverPoint = undefined;
        editor.readPosition();
        editor.clearPlotReadings("map");
        const pick = editor.geoDraft?.curve?.pick;
        if (pick) pick.hovered = undefined;
        if (editor.geoDraft?.point) editor.geoDraft.point.hovered = undefined;
        if (editor.geoDraft?.strip) {
            editor.geoDraft.strip.hovered = undefined;
            editor.geoDraft.cursor = undefined;
        }
        editor.hoverSelection();
    }, { signal });

    async function finishGesture(ev: PointerEvent): Promise<void> {
        if (!editor.busy && editor.geoDraft?.down && !editor.gesture) {
            if (ev.type !== "pointercancel") {
                try {
                    draftPointer(editor, "up", map.world(...localPoint(ev)), ev);
                }
                catch (error) {
                    editor.message(errorText(error));
                }
            }
            return;
        }
        if (!editor.gesture || editor.gesture.pointer !== ev.pointerId) return;
        const g = editor.gesture;
        editor.gesture = null;
        editor.snapGuides = undefined;
        if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
        canvas.style.cursor = spaceHeld ? "grab" : "";
        if ("pan" in g) {
            if (pointerInside && hoverPoint) hoverFrame ||= requestAnimationFrame(updateHover);
            if (!g.changed && ev.type === "pointerup") g.click?.();
            return;
        }
        try {
            if (ev.type !== "pointerup") return;
            if ("boxType" in g) editor.addBoxSelection(editor.selectionBox?.paths ?? []);
            else if ("label" in g) {
                const drag = editor.dragLabel;
                if (drag) await editor.moveLabel(g.label, drag.offset);
            }
            else if ("move" in g) {
                const delta = g.delta;
                if (delta?.some(point => point.some(Boolean))) {
                    editor.dragCommitting = true;
                    await editor.edit(d => commitSelectionMove(d, curveGraph(d), g.move, ...delta));
                }
            }
            else if ("preview" in g) {
                if (g.target) {
                    editor.dragCommitting = true;
                    await editor.edit(d => {
                        commitControl(d, g.selection, g.control, g.target!, g.independent, g.offset);
                    });
                }
            }
            else {
                const drag = editor.dragSection;
                if (drag) await editor.edit(d => {
                    if ("section" in g) {
                        const [a] = g.section.points, [b] = drag.points;
                        moveSection(d, drag.id, [b[0] - a[0], b[1] - a[1]]);
                    }
                    else if ("handle" in g) moveHandle(d, g.handle, drag.points[g.handle.index!], g.movePoint);
                });
                if ("handle" in g && editor.dragMark) {
                    const mark = editor.project.resolved.marks.find(m => m.id === g.handle.id), point = editor.dragMark.point;
                    await editor.edit(d => moveHandle(d, g.handle, mark?.follow === "screen" ? map.visibleMarkPoint({ ...mark, point }) : point, g.movePoint));
                }
            }
        }
        finally {
            clearDrag();
        }
    }
    function clearDrag(): void {
        editor.dragMark = editor.dragLabel = editor.dragSection = undefined;
        editor.dragPreview = undefined;
        editor.selectionBox = undefined;
        editor.dragCommitting = false;
        if (pointerInside && hoverPoint) hoverFrame ||= requestAnimationFrame(updateHover);
    }
    function releasePointer(ev: PointerEvent, current = press): void {
        if (current?.selectFrom && current.down.pointerId === ev.pointerId && editor.tool === "select") {
            const screen = localPoint(ev);
            if (!current.dragged && distance(screen, current.selectFrom) <= dragThreshold) {
                if (ev.pointerType !== "touch") {
                    hoverPoint = screen;
                    hoverAlternate = ev.altKey;
                    hoverShift = ev.shiftKey;
                }
                selectClick(current.selectFrom, ev.altKey, ev.shiftKey);
            }
            else if (!editor.busy) {
                if (!current.dragged) beginSelectionDrag(current);
                moveGesture(ev, screen, map.world(...screen));
            }
        }
        void finishGesture(ev);
    }
    canvas.addEventListener("pointerup", ev => {
        if (!editor.gesture || editor.gesture.pointer === ev.pointerId) editor.snapGuides = undefined;
        if (firstClick && press?.down.pointerId === ev.pointerId) {
            const moved = distance(localPoint(ev), localPoint(press.down)) > 3;
            if (press.state === "double" || (!moved && (press.state === "pending" || press.drawing?.draft === firstClick.draft))) {
                press.up = ev;
                return;
            }
            if (press.state === "pending") beginPointer(press.down);
        }
        releasePointer(ev);
    }, { signal });
    canvas.addEventListener("pointercancel", ev => {
        const spacePan = press?.spacePan;
        press = undefined;
        firstClick = undefined;
        if (!spacePan && editor.tool !== "select") editor.cancelDrawing();
        void finishGesture(ev);
    }, { signal });
    canvas.addEventListener("auxclick", ev => ev.preventDefault(), { signal });
    document.addEventListener("keydown", hoverModifier, { signal });
    document.addEventListener("keyup", hoverModifier, { signal });
    function refreshSnap(ev: KeyboardEvent): void {
        const stripAlternate = ev.key === "Alt" && editor.geoDraft?.strip;
        if ((!stripAlternate && ev.key !== "Shift" && ev.key !== "Control") || !lastPointer || editor.busy || spaceHeld) return;
        const { screen, pointerId } = lastPointer, at = map.world(...screen), gesture = editor.gesture;
        if (gesture && "snap" in gesture && gesture.snap && gesture.changed)
            moveGesture({ pointerId, shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey }, screen, at);
        else if (pointerInside && editor.geoDraft && !gesture && (!press || press.state === "active")) {
            try {
                draftPointer(editor, "move", at, ev);
            }
            catch (error) {
                editor.message(errorText(error));
            }
        }
    }
    document.addEventListener("keydown", refreshSnap, { signal });
    document.addEventListener("keyup", refreshSnap, { signal });
    document.addEventListener("keyup", ev => {
        if (ev.key === " ") stopSpacePan();
    }, { signal });
    window.addEventListener("blur", stopSpacePan, { signal });
    document.addEventListener("keydown", ev => {
        if (composingKey(ev) || ev.defaultPrevented && !(ev.key === "Escape" && editor.tool !== "select")) return;
        if (ev.target instanceof Element && ev.target.closest("#grayscale-export, #about-dialog")) return;
        const fileKey = (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase();
        if (fileKey === "s" || fileKey === "o" && !ev.shiftKey) {
            ev.preventDefault();
            if (!editor.fileRequest && !editor.removal && !editor.busy) {
                if (fileKey === "s") void editor.files.save(ev.shiftKey);
                else void editor.files.choose("open");
            }
            return;
        }
        if (!editor.project || editor.fileRequest || editor.removal) return;
        if (ev.key === " " && !isEditableText(ev.target)) {
            if (!spaceHeld) {
                if (!pointerInside || editor.gesture || press && canvas.hasPointerCapture(press.down.pointerId) ||
                    ev.repeat || ev.altKey || ev.ctrlKey || ev.metaKey) return;
                spaceHeld = true;
                canvas.style.cursor = "grab";
                editor.hoverSelection();
            }
            ev.preventDefault();
            return;
        }
        if (editor.busy) return;
        const input = ev.target instanceof Element && ev.target.closest("input, select, textarea, [contenteditable=true]");
        const history = historyShortcut(ev);
        if (history && (!input || editor.tool !== "select")) {
            ev.preventDefault();
            firstClick = undefined;
            editor.navigate(history === "redo");
            return;
        }
        const draft = editor.geoDraft;
        if (draft && (!input || ev.key === "Escape")) {
            if (editor.penNodeMode && ev.key.toLowerCase() === "s" && !ev.altKey && !ev.repeat) {
                ev.preventDefault();
                editor.choosePenNode(editor.penNodeMode === "corner" ? "auto" : "corner");
                return;
            }
            if (ev.key === "Escape") {
                ev.preventDefault();
                firstClick = press = undefined;
                editor.cancelDrawing();
                return;
            }
            if (ev.key === "Enter" && !(ev.target instanceof HTMLButtonElement)) {
                ev.preventDefault();
                if (editor.drawing?.finish) void editor.completeDrawing();
                return;
            }
            if (ev.key === "Backspace") {
                ev.preventDefault();
                if (draft.strip) undoStripStep(draft.strip);
                else draft.nodes.pop();
                updatePreview(editor, draft, ev.altKey);
                return;
            }
            if (ev.key === "Tab" && draft.strip) {
                ev.preventDefault();
                if (draft.strip.anchors.length === 2) draft.strip.anchors.reverse();
                updatePreview(editor, draft, ev.altKey);
                return;
            }
        }
        if (ev.key === "Escape" && (!input || editor.tool !== "select")) {
            ev.preventDefault();
            canvas.focus({ preventScroll: true });
            if (editor.gesture) {
                const { pointer } = editor.gesture;
                editor.gesture = null;
                editor.snapGuides = undefined;
                if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
                canvas.style.cursor = spaceHeld ? "grab" : "";
                press = undefined;
                clearDrag();
            }
            else if (editor.tool !== "select") editor.cancelDrawing();
            else {
                const pointer = press?.down.pointerId;
                press = undefined;
                if (pointer !== undefined && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
                editor.stepSelectionOut();
            }
            return;
        }
        if (input) return;
        if (ev.key === "Delete") {
            ev.preventDefault();
            if (!editor.gesture) editor.removeSelected();
        }
    }, { signal });

    window.addEventListener("beforeunload", () => {
        commitFocusedInput();
        editor.rememberPendingEdit();
    }, { signal });
    return () => {
        if (editor.selectionChanged === selectionChanged) editor.selectionChanged = undefined;
        cancelAnimationFrame(hoverFrame);
        listeners.abort();
    };
}