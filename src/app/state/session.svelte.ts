import { copyName, newFieldName, newGeometryName, newInputName } from "./defaultNames.ts";
import * as i18n from "../i18n.svelte.ts";
import { tick } from "svelte";
import { type ProjectView } from "../../core/project.ts";
import { TerrainClient, type ProjectModel } from "./terrainClient.ts";
import { History } from "../../core/edit/history.ts";
import { existsSelection, holderForTarget, holderLayer, holderTarget, includesSelection, partControl,
    placementRedrawLabel, placementSelection, pointSlotForSelection, sameSelection, selectionLayers, selectionParents, selectionPlacement, selectionPrefix, selectionRoot, selectionType,
    validSelection, validSelectionGroup, withCurvePart,
    type HolderGroup, type HolderLayer, type PointTarget, type SelectionPath } from "../../core/edit/selection.ts";
import { copyAt, readAt, writeAt, type Address } from "../../core/design/address.ts";
import { readDisplaySettings, saveDisplaySettings } from "./layers.ts";
import { visibleSectionRange, type GridDisplay, type SectionRange } from "../../core/edit/display.ts";
import { bounds, distance, type Box } from "../../core/math/geometry.ts";
import { fieldSettings, heightId, isBuiltin } from "../../core/design/defaults.ts";
import { defaultFollow, isBaseConstruction, type Curve, type TerrainNode, type GeoFunction, type PlacedGeoNode, type CurveNode, type NodeQuantity, type Section, type PointHolder } from "../../core/design/v5.ts";
import { geoParameter, slotName, type Slot } from "../../core/design/parameters.ts";
import { numberEdits, type NumberChange } from "../../core/design/numberEdit.ts";
import { curveGraph, curveKey, curveSlotName, geometryAt, geometryIndex, geometrySlot, geometryUsers, memberLabel, placedPoint, pointSource, profileGroupForTool, profileIndex, translateCurve, type CurveSlot, type FunctionMember, type ProfileGroup } from "../../core/design/curveReferences.ts";
import { curveNodePointUsers, curveNodeUsers, editCurve, localPoint, setCurveOverride, setCurveReference } from "../../core/edit/curveEdits.ts";
import { type ControlPreview, type CurveOwner, type GeoControl, type GeometryTarget, copyGeometryItem, geometryItemRemovalUses, geometryPath,
    insertCurveNode, pathEntries, previewPoint, removeCurveNode, removeCurveSegment, removeGeometryItem } from "../../core/edit/geoControls.ts";
import { addInput, addField, addGeometry, copyGeo, copyGeometry, copyHeldGeometry, createBuilding, defaultFunction, deleteGeo, enableGeo, holdPoint, isLastInitializer, nextId, nextName, nextSectionId, nodeIds, rangeUsers, terrainIds, removeElements, removeUnusedGeometry, setElementGrading,
    parameterRemovalUses, pointMenuReference, removalUseName, removalUses, removeDeclaration, setGeometryIndependent, setPointReference, type RemovalUse } from "../../core/edit/geoNodes.ts";
import { canCopySelection, copySelectionGroup } from "../../core/edit/selectionCopy.ts";
import { planSelectionRemoval } from "../../core/edit/selectionRemoval.ts";
import { isFunctionMember, selectedMemberIndices } from "../../core/edit/memberEdits.ts";
import { selectionName, selectionText } from "./selectionText.ts";
import { movePointGeometry } from "../../core/edit/controls.ts";
import { canRemoveNode, cleanHandles, editWholeCurve, isEndpoint, retractHandle, segmentRemovalIndex, setNodeMode, setSegment } from "../../core/edit/paths.ts";
import { drawingReady, drawingTools, finishCurveDraft, finishDraft, geoAt, outlineDraftPath, startCurveDrawing, startDrawing, stripDraftSource, updatePreview } from "./geoTools.ts";
import { type DrawTool, type GeoDraft, type PointDraft, type PointChoice } from "../../core/edit/types.ts";
import { markParameters, objectParameters } from "../../core/design/functionTable.ts";
import { revealInPanel } from "./layout.ts";
import { type SnapGuide } from "../../core/edit/snapping.ts";
import { functionGeometry } from "../../core/edit/functionGeometry.ts";
import { bulgeFromDegrees, flattenPath, neighbor, segmentNeighbor, type SegmentType } from "../../core/design/path.ts";
import { triangulatedGround } from "../../core/terrain/ground.ts";
import { sampleField, type ElementResult } from "../../core/design/results.ts";
import { designErrorText } from "./designMessages.ts";
import { DesignError, quotedLocation, type Location } from "../../core/design/problems.ts";
import { drawingStatus, stripDescription } from "./mapText.ts";
import { numberPreviewFactor } from "./numbers.ts";
import { contextMenuPoint } from "./popup.ts";
import { primaryModifier } from "./platform.ts";
import { penNodeGroup, readPenNodes, savePenNodes, type PenNodeMode } from "./penNodes.ts";
import { objectIssues } from "../../core/checks/issues.ts";
import { holderPropertyTab, propertyTabs, tabForSelection, type PropertyTab, type SubitemGroup } from "./inspector.ts";
import { hasSamples, ProjectMap, showsGeoBoundary, showsGeoRegion, showsObject, type CurveChoice, type CurvePlacement, type LabelPreview, type LabelTarget, type MapView, type SelectionBox } from "../../render/map.ts";
import { showsParameterGeometry } from "../../render/geoOverlay.ts";
import { DesignFiles, type FileAction, type SaveState } from "./files.ts";
import { errorText, type Design, type Expression, type Gesture, type Issue, type Layer, type Mark, type Point, type Selection, type Tab, type Tool } from "../types.ts";

const unavailableParameters = i18n.t("dialogs.unavailableParameters");
const deletionTitle = (name: string): string => i18n.t("dialogs.cannotDelete", { name });
type RemovalItem = { text: string; locate: () => void };
type SectionReading = { section: string; s: number; source: "plot" | "map" };
type ProfileReading = { road: string; s: number; source: SectionReading["source"] };
export type PlotTab = "sections" | "profiles";
export type DescriptionTarget = { group: "design" } | { group: "geoNodes" | "sections" | "elements"; id: string };

export async function timed<T>(name: string, work: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
        return await work();
    }
    finally {
        performance.clearMeasures(name);
        performance.measure(name, { start, end: performance.now() });
    }
}

export class Editor {
    project = $state.raw<ProjectModel>(null!);
    tab = $state<Tab>("terrain");
    tool = $state<Tool>("select");
    geoDraft = $state<GeoDraft>();
    private penNodes = $state.raw(readPenNodes());
    private penGroup = $derived(this.geoDraft?.curve?.pick ? undefined : this.geoDraft?.curve?.pen ?? penNodeGroup(this.geoDraft?.tool));
    penNodeMode = $derived(this.penGroup && this.penNodes[this.penGroup]);
    drawing = $derived.by(() => {
        if (this.tool === "select") return;
        const { owner, member, strip, curve, point } = this.geoDraft ?? {}, d = this.project.design;
        const name = curve?.name ?? (owner ? geoAt(d, owner)?.label ?? d.elements.find(element => element.id === owner)?.label ?? "" : "");
        return drawingStatus(this.tool, name, owner, member, strip && stripDescription(d, strip), curve, point);
    });
    drawingReady = $derived(this.geoDraft ? drawingReady(this.geoDraft) : false);
    private selectedPaths = $state.raw<readonly SelectionPath[]>([]);
    selectionPaths = $derived(this.selectedPaths);
    selectionPath = $derived(this.selectedPaths.length === 1 ? this.selectedPaths[0] : null);
    lastSelection = $derived(this.selectedPaths.at(-1)?.[0] ?? null);
    selectionType = $derived.by(() => {
        const path = this.selectedPaths.at(-1);
        return path && selectionType(this.project.design, path);
    });
    canCopySelected = $derived(canCopySelection(this.selectionType));
    canRemoveSelected = $derived(this.selectedPaths.length > 0 && this.selectedPaths.every(path => this.canRemove(path[0])));
    selectedGeoDisabled = $derived(this.selectionType === "geoNode" &&
        this.selectedPaths.every(([root]) => !!geoAt(this.project.design, root.id)?.disabled));
    pausedHoverPath?: SelectionPath;
    selectionChanged?: () => void;
    private layersSelected = $derived(selectionLayers(this.selectionPath));
    selection = $derived(this.layersSelected.root ?? null);
    selectedHolder = $derived(this.layersSelected.leaf?.kind === "holder" ? this.layersSelected.leaf : undefined);
    propertyTab = $state<PropertyTab>("general");
    private subitemStates = $state.raw(new Map<string | number, boolean>());
    private memberKeys = new Map<string, number[]>();
    private nextMemberKey = 0;
    selectedIssues = $state.raw<Issue[]>([]);
    private readonly display = readDisplaySettings();
    layers = $state(this.display.layers);
    displayGrid = $state(this.display.grid);
    variableFilter = $state("");
    markFilter = $state("");
    objectFilter = $state("");
    terrainFilter = $state("");
    hoverRefs = $state.raw<string[]>([]);
    displayField = $state(heightId);
    private hoverPath = $state.raw<SelectionPath>();
    private hoverHandle = $state<"in" | "out" | "arc">();
    private hoverSelected = $state(false);
    geometryPage = $derived.by(() => {
        const { root, holder, geometry, part } = this.layersSelected;
        if (!root || !geometry && !part) return;
        const design = this.project.design;
        const placement = root.kind === "geometry" ? undefined : selectionPlacement(design, this.curves, root, holder);
        const id = geometry?.id ?? placement?.id;
        const item = id !== undefined && geometryAt(design, id);
        if (!item || id === undefined) return;
        return { id, item, holder, slot: placement?.slot, point: placement?.point, fromHolder: !!placement };
    });
    geometryUses = $derived(geometryUsers(this.project.design));
    private hoveredPointReference = $state<string>();
    private referencePoints = $derived.by((): Point[] => {
        const id = this.hoveredPointReference;
        if (!id) return [];
        const design = this.project.design, item = geometryAt(design, id), users = this.geometryUses.get(id);
        if (!item || !("point" in item)) return [];
        return users?.length ? users.flatMap(slot => "point" in slot.value ? [placedPoint(design, slot.value)] : []) : [item.point];
    });
    private hoveredCurveReference = $state<string>();
    private referenceCurves = $derived.by((): CurvePlacement[] => {
        const key = this.hoveredCurveReference;
        if (!key) return [];
        const graph = this.curves, holder = graph.holders.get(key);
        if (holder) {
            const slot = graph.ofHolder(holder);
            return [{ id: graph.source(slot).id, curve: graph.materialize(slot), offset: graph.offset(slot) }];
        }
        const slot = graph.slots.get(key);
        return slot && !slot.holder ? this.curvePlacements(slot) : [];
    });
    private visibleCurves = $derived.by(() => {
        const project = this.mapProject, draft = this.geoDraft;
        if (!project || !(draft?.curve?.pick || draft?.point?.target)) return [];
        const graph = this.curves, empty = !hasSamples(project.terrain);
        const showsOutline = draft.point?.target ? showsGeoBoundary : showsGeoRegion;
        const display = { layers: this.layers, selectionPaths: this.selectedPaths };
        const nodes = new Map(project.design.geoNodes.map(n => [n.id, n]));
        return [...graph.slots.values()].flatMap(slot => {
            if (slot.holder) return [];
            const visible = graph.curvePlacements(slot.id).filter(placement => {
                if (placement.location.kind === "element") return showsObject(display, placement.location.id);
                const node = nodes.get(placement.location.id);
                if (!node || !placement.active) return false;
                if (placement.index < 0) return showsParameterGeometry(display, node);
                return showsOutline(node, display.layers, empty) || display.selectionPaths.some(path => {
                    const { root, holder } = selectionLayers(path);
                    return root?.kind === "geoNode" && root.id === node.id &&
                        (!holder || holder.group === "outlines" && holder.index === placement.index);
                });
            });
            const ownPosition = display.layers.geometry && !!geometryAt(project.design, slot.id)?.independent;
            const placements = this.curvePlacements(slot, visible, ownPosition);
            return placements.length ? [{ slot, placements }] : [];
        });
    });
    curveChoices = $derived.by((): CurveChoice[] => {
        const draft = this.geoDraft?.curve;
        if (!draft?.pick) return [];
        const graph = this.curves, from = graph.slots.get(draft.key)!;
        const { id } = graph.source(from);
        return this.visibleCurves.flatMap(({ slot, placements }) => slot.id !== id && graph.canUse(from, slot) ? [{ key: slot.key, placements }] : []);
    });
    private pointCurvePlacements = $derived(this.geoDraft?.point?.target ? this.visibleCurves.flatMap(({ placements }) => placements) : []);
    private curvePlacements(slot: Extract<CurveSlot, { id: string }>, placements = this.curves.curvePlacements(slot.id), ownPosition = !placements.length): CurvePlacement[] {
        const graph = this.curves;
        const byOffset = new Map<string, CurvePlacement>();
        if (ownPosition) byOffset.set("0,0", { id: slot.id, curve: slot.value });
        for (const holder of placements) {
            const offset = graph.offset(graph.ofHolder(holder)), key = offset.join(",");
            if (!byOffset.has(key)) byOffset.set(key, { id: slot.id, curve: translateCurve(slot.value, offset), offset });
        }
        return [...byOffset.values()];
    }
    curvePath = $derived.by(() => {
        const { root, holder } = this.layersSelected;
        if (this.geometryPage?.point && "node" in this.geometryPage.point) return -1;
        if (root?.kind === "geoNode" && holder) {
            const n = geoAt(this.project.resolved, root.id);
            return n && holderTarget(n, holder)?.index;
        }
        return -1;
    });
    vertex = $derived.by(() => {
        const { part } = this.layersSelected, path = this.curvePath;
        if (!part || path === undefined) return;
        const owner = this.geometryOwner(this.curveEditSelection(this.selection)), curve = owner && geometryPath(owner, path);
        if (curve) return partControl(curve, part, path);
    });
    dragPreview = $state.raw<ControlPreview & { control?: GeoControl; controlPath?: SelectionPath }>();
    selectionBox = $state.raw<SelectionBox>();
    dragNode = $derived(this.selection?.kind === "geoNode" ? this.dragPreview?.nodes.get(this.selection.id)?.node : undefined);
    snapGuides = $state.raw<readonly SnapGuide[]>();
    dragCommitting = $state(false);
    dragMark = $state.raw<{ id: string; point: Point }>();
    dragLabel = $state.raw<LabelPreview>();
    dragSection = $state.raw<{ id: string; points: Section<"resolved">["points"]; index?: number }>();
    sectionPanelOpen = $state(false);
    bottomTab = $state<PlotTab>("sections");
    sectionReading = $state.raw<SectionReading>();
    sectionRanges = $state.raw<ReadonlyMap<string, SectionRange>>(new Map());
    profileReading = $state.raw<ProfileReading>();
    profileRanges = $state.raw<ReadonlyMap<string, SectionRange>>(new Map());
    private mapSectionReading = $derived(this.bottomTab === "sections" && this.sectionReading?.source === "plot" ? this.sectionReading : undefined);
    private issueStart = $state<number>();
    viewport = $state<string | null>(null);
    menu = $state.raw<(ReturnType<typeof contextMenuPoint> & { map?: boolean; control?: GeoControl; issue?: Issue }) | null>(null);
    private pointerPosition = $state.raw<Point>();
    cursor = $derived.by(() => {
        const point = this.pointerPosition, project = this.mapProject;
        if (point && project) return { point, sample: sampleField(project.terrain, this.displayField, point) };
    });
    busy = $state(false);
    busyText = $state<string | null>(null);
    toast = $state.raw<{ text: string; point?: Point } | null>(null);
    removal = $state.raw<{ title: string; items?: RemovalItem[]; detail: string; action?: string; perform?: () => void } | null>(null);
    fileRequest = $state<FileAction | null>(null);
    filename = $state(i18n.t("files.noFile"));
    saveState = $state<SaveState>("saved");
    dirty = $state(false);
    canUndo = $state(false);
    canRedo = $state(false);
    history!: History;
    readonly files = new DesignFiles(this);
    map!: ProjectMap;
    panel!: HTMLElement;
    properties?: HTMLElement;
    revealProperties?: () => void;
    revealSections?: () => void;
    gesture: Gesture | null = null;
    curves = $derived(curveGraph(this.project.design));
    numberEdits = $derived(numberEdits(this.project.design, this.project.resolved));
    private pendingNumber?: { source: ProjectModel; change: NumberChange; version: number };
    private numberVersion = 0;
    private previewRunning = false;
    private numberPreview = $state.raw<{ source: ProjectModel; project: ProjectModel; step?: number }>();
    numberPreviewStep = $derived(this.numberPreview?.source.id === this.project?.id ? this.numberPreview?.step : undefined);
    private displayProject = $derived(this.numberPreview?.source.id === this.project?.id ? this.numberPreview?.project ?? this.project : this.project);
    private belowView = $state.raw<{ source: number; through: string | null; view: ProjectView }>();
    private pendingView?: { source: number; through: string };
    mapCurrent = $derived(!this.viewport || !this.belowView || this.belowView.source === this.displayProject?.id);
    private readonly readings = new WeakMap<ProjectModel["terrain"], Map<string, { value?: number }>>();
    private readingVersion = $state(0);

    mapProject = $derived.by((): ProjectView => {
        const project = this.displayProject, view = this.belowView;
        if (!project || !this.viewport || !view) return project?.view();
        if (view.source !== project.id || view.through !== this.viewport) return view.view;
        const design = project.resolved;
        return { ...view.view, design: { ...design, geoNodes: design.geoNodes.slice(0, design.geoNodes.findIndex(n => n.id === this.viewport)) } };
    });
    mapDesign = $derived.by(() => {
        const design = this.mapProject?.design, drag = this.dragSection, preview = this.dragPreview;
        const moved = preview && (preview.geometries.size || preview.heldPoints?.size || preview.screenMarks?.size) ? preview : undefined;
        if (!design || !drag && !moved) return design;
        const authored = this.project.design;
        const sections = design.sections.map((section, i) => {
            const original = section.id === drag?.id ? drag.points : section.points;
            if (!moved) return original === section.points ? section : { ...section, points: original };
            const [a, b] = authored.sections[i].points;
            const points: typeof section.points = [previewPoint(a, moved) ?? original[0], previewPoint(b, moved) ?? original[1]];
            return points[0] === section.points[0] && points[1] === section.points[1] ? section : { ...section, points };
        });
        if (!moved) return { ...design, sections };
        const marks = design.marks.map((mark, i) => {
            const point = mark.follow === "map" ? previewPoint(authored.marks[i].point, moved) : moved.screenMarks?.get(mark.id);
            return point ? { ...mark, point } : mark;
        });
        return { ...design, sections, marks };
    });
    plotSections = $derived(this.sectionPanelOpen && this.bottomTab === "sections" ? this.mapDesign?.sections.filter(section =>
        this.lastSelection?.kind !== "section" || section.id === this.lastSelection.id) ?? [] : []);
    plotRoad = $derived.by(() => {
        if (!this.sectionPanelOpen || this.bottomTab !== "profiles") return;
        const design = this.mapProject?.design;
        for (const [root] of this.selectedPaths.toReversed()) {
            if (root.kind !== "element") continue;
            const element = design?.elements.find(item => item.id === root.id);
            if (element?.object.type !== "road") continue;
            const result = this.objectResult(root.id);
            if (result?.type === "road") return { id: root.id, label: element.label, profile: result };
        }
    });
    private mapProfileReading = $derived(this.plotRoad && this.profileReading?.source === "plot" &&
        this.profileReading.road === this.plotRoad.id ? this.profileReading : undefined);
    mapView = $derived.by((): MapView | null => {
        if (!this.mapProject) return null;
        const draft = this.geoDraft;
        return {
            project: { ...this.mapProject, design: this.mapDesign! }, authored: this.project.design, curves: this.curves,
            selectionPaths: this.selectedPaths, hoverPath: this.hoverPath, hoverHandle: this.hoverHandle, hoverSelected: this.hoverSelected,
            selectionBox: this.selectionBox,
            draft: draft && { ...draft, nodes: [...draft.nodes], strip: draft.strip && { ...draft.strip, anchors: [...draft.strip.anchors] } },
            dragNode: this.dragNode, dragGeometries: this.dragPreview?.geometries, dragNodes: this.dragPreview?.nodes,
            dragElements: this.dragPreview?.elements,
            dragControl: this.dragCommitting ? undefined : this.dragPreview?.control,
            dragControlPath: this.dragPreview?.controlPath,
            snapGuides: this.snapGuides, dragCommitting: this.dragCommitting, dragMark: this.dragMark, dragLabel: this.dragLabel,
            dragSection: this.dragSection, sectionRanges: this.sectionRanges, sectionReading: this.mapSectionReading,
            profileReading: this.mapProfileReading,
            displayField: this.displayField,
            layers: { ...this.layers }, grid: { ...this.displayGrid },
            selectedIssues: this.selectedIssues, issueStart: this.issueStart, referenceCurves: this.referenceCurves, referencePoints: this.referencePoints,
            curveChoices: this.curveChoices, hoveredCurveChoice: draft?.curve?.pick?.hovered
        };
    });
    private readonly compute: TerrainClient;
    private activeWork?: Promise<void>;
    private pendingDesign?: Design | string;
    private wrotePendingDraft = false;
    private frame = 0;
    private toastTimer?: ReturnType<typeof setTimeout>;

    constructor(compute = new TerrainClient()) {
        this.compute = compute;
    }

    attach(canvas: HTMLCanvasElement, cameraChanged: () => void): void {
        this.map = new ProjectMap(canvas, cameraChanged);
    }
    dispose(): void {
        if (this.frame) cancelAnimationFrame(this.frame);
        this.compute.close();
        this.issueStart = undefined;
        clearTimeout(this.toastTimer);
    }
    message(text: string, point?: Point): void {
        this.toast = { text, point };
        clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => this.toast = null, point ? 2000 : 3600);
    }
    syncHistory(changed = false): void {
        this.canUndo = this.history.canUndo;
        this.canRedo = this.history.canRedo;
        this.files.syncHistory(changed);
    }
    geometryOwner(selection: Selection | null | undefined): CurveOwner | undefined {
        const d = this.project.resolved;
        if (selection?.kind === "geoNode") return geoAt(d, selection.id);
        if (selection?.kind === "element") return d.elements.find(item => item.id === selection.id);
        if (selection?.kind === "geometry") {
            const item = geometryAt(d, selection.id);
            if (item && "curve" in item) return item;
        }
    }
    elementType(id?: string): "road" | "building" | undefined {
        return this.project?.design.elements.find(item => item.id === id)?.object.type;
    }
    objectResult(id: string): ElementResult | undefined {
        return this.displayProject.objects.find(object => object.id === id) ?? this.project.objects.find(object => object.id === id);
    }
    private curveEditSelection(root: Selection | null): Selection | { readonly kind: "geometry"; readonly id: string; } | null {
        const page = root === this.selection ? this.geometryPage : undefined;
        return page?.point && "node" in page.point ? { kind: "geometry", id: page.id } as const : root;
    }
    private restoreSelection(paths: readonly SelectionPath[]): void {
        this.setSelectionPaths(validSelectionGroup(this.project.design, this.curves, paths));
        if (this.selectionPath && this.selectionPath.length > 1) this.revealGeometry();
    }
    private descriptionAddress(target: DescriptionTarget): Address {
        return target.group === "design" ? ["prompt"] :
            [target.group, this.project.design[target.group].findIndex(item => item.id === target.id), "prompt"];
    }
    description(target: DescriptionTarget): string {
        return readAt(this.project.design, this.descriptionAddress(target)) as string | undefined ?? "";
    }
    describe(target: DescriptionTarget, value: string, group?: symbol): void {
        const address = this.descriptionAddress(target);
        if (address[1] === -1) return;
        this.editMetadata(address, value || undefined, group);
    }
    private editMetadata(address: Address, value: string | undefined, group?: symbol): void {
        if (this.busy || readAt(this.project.design, address) === value) return;
        this.project = this.project.withPrompt(address, value);
        const selection = this.selectedPaths;
        this.syncHistory(this.history.record(this.project.design, { before: selection, after: selection, metadata: address, group }));
    }
    changePropertyTab(tab: PropertyTab): void {
        if (!propertyTabs(this.selection, this.elementType(this.selection?.id)).some(([id]) => id === tab)) return;
        const current = this.selectionPath, { holder } = this.layersSelected;
        const depth = holder && tab === holderPropertyTab(holder.group, this.selection?.kind) ? 2 : 1;
        const next = current && (holder || this.geometryPage?.fromHolder) ? selectionPrefix(current, depth) : current;
        if (next === current && tab === this.propertyTab) return;
        if (this.tool !== "select") this.cancelDrawing();
        if (next !== current) this.setSelectionPath(next);
        this.propertyTab = tab;
        this.hoverSelection();
        if (this.properties) this.properties.scrollTop = 0;
        if (next && next.length > 1) this.revealGeometry();
    }
    setSelection(selection: Selection | null): void {
        this.setSelectionPath(selection ? [selection] : null);
    }
    private setSelectionPath(path: SelectionPath | null, fromMapClick = false): void {
        const valid = validSelection(this.project.design, this.curves, path);
        this.setSelectionPaths(valid ? [valid] : [], fromMapClick);
    }
    private setSelectionPaths(next: readonly SelectionPath[], fromMapClick = false): void {
        const previous = this.selectedPaths, paused = this.pausedHoverPath;
        this.pausedHoverPath = undefined;
        const { root, holder } = selectionLayers(next.length === 1 ? next[0] : null);
        this.propertyTab = tabForSelection(root ?? null, this.propertyTab, this.elementType(root?.id));
        this.selectedPaths = next;
        if (!fromMapClick && (paused || previous.length !== next.length || previous.some((path, i) => !sameSelection(path, next[i]))))
            this.selectionChanged?.();
        if (!root || !holder) return;
        const { group, index } = holder;
        this.propertyTab = holderPropertyTab(group, root.kind);
        if ((group === "outlines" || group === "peaks" || group === "ridges" || group === "valleys" || group === "lines") &&
            !this.subitemOpen(root.id, group, index)) this.toggleSubitem(root.id, group, index, true);
    }
    private shiftSelectedHolder(owner: string, group: HolderGroup, index: number, copy: boolean): void {
        const path = this.selectionPath, { root, holder } = this.layersSelected;
        if (!path || root?.id !== owner || holder?.group !== group) return;
        if (!copy && index === holder.index) this.setSelectionPath([root]);
        else if (index < holder.index) {
            const [, , ...rest] = path;
            this.setSelectionPath([root, holderLayer(group, holder.index + (copy ? 1 : -1)), ...rest]);
        }
    }
    private memberGroup(owner: string, group: Exclude<SubitemGroup, "advanced">): number[] {
        const key = group + ":" + owner;
        let keys = this.memberKeys.get(key);
        if (!keys) this.memberKeys.set(key, keys = []);
        return keys;
    }
    subitemKey(owner: string, group: SubitemGroup, index?: number): string | number {
        if (group === "advanced") return "advanced:" + owner;
        const keys = this.memberGroup(owner, group);
        return keys[index!] ??= ++this.nextMemberKey;
    }
    subitemOpen(owner: string, group: SubitemGroup, index?: number): boolean {
        const open = this.subitemStates.get(this.subitemKey(owner, group, index));
        if (open !== undefined) return open;
        if (group !== "outlines") return false;
        const element = this.project.design.elements.find(item => item.id === owner)?.object;
        const construction = geoAt(this.project.design, owner)?.construction;
        const outlines = element?.type === "building" ? element.outlines : construction?.type === "outline" ? construction.outlines : [];
        return outlines.length === 1;
    }
    toggleSubitem(owner: string, group: SubitemGroup, index?: number, open = !this.subitemOpen(owner, group, index)): void {
        this.subitemStates = new Map(this.subitemStates).set(this.subitemKey(owner, group, index), open);
    }
    private discardSubitem(owner: string, group: Exclude<SubitemGroup, "advanced">, index: number): void {
        const next = new Map(this.subitemStates);
        next.delete(this.subitemKey(owner, group, index));
        this.memberGroup(owner, group).splice(index, 1);
        this.subitemStates = next;
    }
    private clearSubitems(owner: string, includeOutlines = false): void {
        const next = new Map(this.subitemStates);
        next.delete(this.subitemKey(owner, "advanced"));
        for (const group of includeOutlines ? ["ridges", "valleys", "lines", "peaks", "outlines"] : ["ridges", "valleys", "lines", "peaks"]) {
            const key = group + ":" + owner;
            for (const id of this.memberKeys.get(key) ?? []) next.delete(id);
            this.memberKeys.delete(key);
        }
        this.subitemStates = next;
    }
    changeMember(owner: string, group: FunctionMember, index: number, copy: boolean): void | Promise<void> {
        const d = this.project.design, path: [typeof group] = [group];
        if (!copy) {
            const uses = geometryItemRemovalUses(d, owner, path, index);
            const label = i18n.t("common.indexedName", { name: i18n.render(memberLabel(group)), index: index + 1 });
            if (uses.length) return this.blockRemoval(deletionTitle(label), uses.map(use => this.removalItem(use)));
        }
        return this.edit(d => {
            const node = geoAt(d, owner);
            if (copy) copyGeometryItem(d, node, path, index, newGeometryName);
            else removeGeometryItem(d, node, path, index);
        }, () => {
            if (copy) {
                const keys = this.memberGroup(owner, group), after = index + 1;
                keys.length = Math.max(keys.length, after);
                keys.splice(after, 0, ++this.nextMemberKey);
                this.toggleSubitem(owner, group, after, true);
            }
            else this.discardSubitem(owner, group, index);
            this.shiftSelectedHolder(owner, group, index, copy);
        });
    }
    select(h: Selection | null, open = true): void {
        this.selectPath(h ? [{ kind: h.kind, id: h.id }] : null, open);
    }
    selectPath(path: SelectionPath | null, open = true, source?: "map-click"): void {
        if (this.tool !== "select") this.cancelDrawing();
        this.menu = null;
        const sourceRoot = path?.[0], root = sourceRoot && selectionRoot(this.project.design, sourceRoot), previous = this.lastSelection;
        if (this.properties && (root?.id !== previous?.id || root?.kind !== previous?.kind)) this.properties.scrollTop = 0;
        this.setSelectionPath(path, source === "map-click");
        this.selectedIssues = [];
        this.issueStart = undefined;
        if (open && root && root === sourceRoot) this.openSelectionTab(root);
        if (path && path.length > 1) this.revealGeometry();
    }
    private openSelectionTab({ kind }: Selection): void {
        if (kind === "geoNode") this.tab = "terrain";
        else if (kind === "element") this.tab = "objects";
        else if (kind === "mark" || kind === "section") this.tab = "marks";
        else this.tab = "inputs";
    }
    isSelected(path: SelectionPath): boolean {
        return this.selectedPaths.some(current => sameSelection(current, path));
    }
    rowSelected(kind: Selection["kind"], id: string): boolean {
        const target = selectionRoot(this.project.design, { kind, id });
        return this.selectedPaths.some(([root]) => root.kind === target.kind && root.id === target.id);
    }
    selectRow(kind: Selection["kind"], id: string, event: Pick<MouseEvent, "ctrlKey" | "metaKey" | "shiftKey">,
        visibleRows: readonly Selection[]): void {
        const root = { kind, id }, target = selectionRoot(this.project.design, root);
        if (root !== target) {
            if (!event.shiftKey && !primaryModifier(event)) {
                this.select(target, false);
                this.showInView(target);
            }
            return;
        }
        if (!this.selectedPaths.length) return this.focus(kind, id);
        const path: SelectionPath = [root];
        if (event.shiftKey) this.selectRowRange(path, visibleRows);
        else if (primaryModifier(event)) this.toggleSelection(path);
        else this.focus(kind, id);
    }
    private selectRowRange(target: SelectionPath, rows: readonly Selection[]): void {
        const anchor = this.selectedPaths.at(-1), { design } = this.project, type = this.selectionType;
        if (anchor?.length !== 1 || selectionType(design, target) !== type) return;
        const from = rows.findIndex(row => sameSelection([row], anchor));
        const to = rows.findIndex(row => sameSelection([row], target));
        if (from < 0 || to < 0 || from === to) return;
        const range = from < to ? rows.slice(from + 1, to) : rows.slice(to + 1, from).reverse();
        const added = range.map((row): SelectionPath => [{ kind: row.kind, id: row.id }])
            .filter(path => selectionType(design, path) === type && !this.isSelected(path));
        this.changeSelectionGroup([...this.selectedPaths.filter(path => !sameSelection(path, target)), ...added, target]);
    }
    toggleSelection(path: SelectionPath, record = false): void {
        const { design } = this.project;
        if (!this.selectionType || selectionType(design, path) !== this.selectionType || validSelection(design, this.curves, path) !== path) return;
        this.changeSelectionGroup(this.isSelected(path) ? this.selectedPaths.filter(current => !sameSelection(current, path)) :
            [...this.selectedPaths, path], record);
    }
    addBoxSelection(paths: readonly SelectionPath[]): void {
        if (!paths.length) return;
        const open = !this.selectedPaths.length;
        this.changeSelectionGroup([...this.selectedPaths, ...paths], true);
        if (open && this.lastSelection) this.openSelectionTab(this.lastSelection);
    }
    private changeSelectionGroup(paths: readonly SelectionPath[], record = false): void {
        const before = this.selectedPaths;
        if (this.tool !== "select") this.cancelDrawing();
        this.menu = null;
        this.selectedIssues = [];
        this.issueStart = undefined;
        this.restoreSelection(paths);
        if (record && (before.length !== this.selectedPaths.length || before.some((path, i) => !sameSelection(path, this.selectedPaths[i])))) {
            this.history.recordSelection(before, this.selectedPaths);
            this.syncHistory();
        }
    }
    selectMapPath(path: SelectionPath | null, fullPath?: SelectionPath): void {
        this.selectPath(path, true, "map-click");
        const selected = this.selectionPath;
        if (selected && fullPath && includesSelection(fullPath, selected)) {
            const next = fullPath[selected.length], last = selected.at(-1);
            if (next?.kind === "holder" && (next.group === "outlines" || next.group === "centerline") ||
                next?.kind === "geometry" && last?.kind === "holder" && (last.group === "outlines" || last.group === "centerline"))
                this.pausedHoverPath = selectionPrefix(fullPath, selected.length + 1);
        }
        this.hoverSelection();
    }
    readSection(section: string, s: number, source: SectionReading["source"]): void {
        const reading = this.sectionReading;
        if (reading?.section !== section || reading.s !== s || reading.source !== source) this.sectionReading = { section, s, source };
    }
    clearSectionReading(source?: SectionReading["source"], section?: string): void {
        const reading = this.sectionReading;
        if (reading && (!source || reading.source === source) && (!section || reading.section === section)) this.sectionReading = undefined;
    }
    readProfile(road: string, s: number, source: ProfileReading["source"]): void {
        const reading = this.profileReading;
        if (reading?.road !== road || reading.s !== s || reading.source !== source) this.profileReading = { road, s, source };
    }
    clearProfileReading(source?: ProfileReading["source"], road?: string): void {
        const reading = this.profileReading;
        if (reading && (!source || reading.source === source) && (!road || reading.road === road)) this.profileReading = undefined;
    }
    clearPlotReadings(source?: SectionReading["source"]): void {
        this.clearSectionReading(source);
        this.clearProfileReading(source);
    }
    setBottomTab(tab: PlotTab): void {
        if (tab === this.bottomTab) return;
        this.clearPlotReadings();
        this.bottomTab = tab;
        this.selectionChanged?.();
    }
    plotRange(tab: PlotTab, id: string): SectionRange | undefined {
        return (tab === "sections" ? this.sectionRanges : this.profileRanges).get(id);
    }
    setPlotRange(tab: PlotTab, id: string, range?: SectionRange): void {
        const source = tab === "sections" ? this.sectionRanges : this.profileRanges, previous = source.get(id);
        if (previous?.[0] === range?.[0] && previous?.[1] === range?.[1]) return;
        const ranges = new Map(source);
        if (range) ranges.set(id, range);
        else ranges.delete(id);
        if (tab === "sections") this.sectionRanges = ranges;
        else this.profileRanges = ranges;
    }
    stepSelectionOut(): void {
        this.menu = null;
        this.selectedIssues = [];
        this.issueStart = undefined;
        this.restoreSelection(selectionParents(this.selectedPaths));
    }
    reconcileProject(reset = false): void {
        this.hoveredCurveReference = this.hoveredPointReference = undefined;
        const current = this.selectedPaths;
        if (current.length === 1) {
            const valid = validSelection(this.project.design, this.curves, current[0]);
            if (current[0] !== valid) this.setSelectionPaths(valid ? [valid] : []);
        }
        else {
            const valid = validSelectionGroup(this.project.design, this.curves, current);
            if (current !== valid) this.setSelectionPaths(valid);
        }
        if (this.selectedIssues.some(i => !this.project.issues.includes(i))) {
            this.selectedIssues = [];
            this.issueStart = undefined;
        }
        if (this.viewport && !this.project.design.geoNodes.some(n => n.id === this.viewport)) this.viewport = null;
        if (!fieldSettings(this.project.design.fields, this.displayField)) this.displayField = heightId;
        if (reset) {
            this.sectionRanges = new Map();
            this.profileRanges = new Map();
            this.clearPlotReadings();
        }
        else for (const [id, range] of this.sectionRanges) {
            const section = this.project.resolved.sections.find(section => section.id === id);
            const length = section ? distance(...section.points) : 0, next = visibleSectionRange(length, range);
            this.setPlotRange("sections", id, next[0] === 0 && next[1] === length ? undefined : next);
        }
        if (!reset) for (const [id, range] of this.profileRanges) {
            const road = this.project.objects.find(item => item.id === id);
            const length = road?.type === "road" ? road.length : 0, next = visibleSectionRange(length, range);
            this.setPlotRange("profiles", id, next[0] === 0 && next[1] === length ? undefined : next);
        }
        this.hoverSelection();
        this.map.frame(this.project.terrain, reset);
        this.refreshViewport();
    }
    holderSelected(group: HolderGroup, index = 0): boolean {
        return this.selectedHolder?.group === group && this.selectedHolder.index === index;
    }
    placementPath(holder?: HolderLayer, root = this.selection): SelectionPath | undefined {
        if (root) return placementSelection(this.project.design, this.curves, root, holder);
    }
    openCurve(slot: CurveSlot): void {
        if (!slot.holder) return this.select({ kind: "geometry", id: slot.id });
        const id = slot.holder.location.id, index = geometryIndex(slot);
        const root = { kind: slot.holder.location.kind === "element" ? "element" : "geoNode", id } as const;
        const holder = root.kind === "element" ? holderLayer(index < 0 ? "centerline" : "outlines", Math.max(0, index)) :
            holderForTarget(geoAt(this.project.design, id), { kind: index < 0 ? "curve" : "outline", index });
        if (holder) this.selectPath(this.placementPath(holder, root)!);
    }
    openPoint(target: PointTarget): void {
        const path = this.placementPath(target.holder, target.root);
        if (path) this.selectPath(path);
    }
    pointToolActive(target: PointTarget | string): boolean {
        const point = this.geoDraft?.point;
        if (typeof target === "string") return point?.id === target;
        return !!point?.target && point.target.root.kind === target.root.kind && point.target.root.id === target.root.id &&
            point.target.holder?.group === target.holder?.group && point.target.holder?.index === target.holder?.index;
    }
    movePointOnMap(target: PointTarget | string): void {
        const design = this.project.design;
        let point: PointDraft;
        if (typeof target === "string") {
            const item = geometryAt(design, target);
            if (!item || !("point" in item)) return;
            point = { id: target, title: i18n.t("geometry.movePoint") };
        }
        else {
            const slot = pointSlotForSelection(design, target);
            if (!slot) return;
            point = { target, title: i18n.t("geometry.pickPointTitle", { name: slot.name, part: i18n.render(slot.label).split(".")[0] }) };
        }
        this.setTool("pointPlacement");
        this.geoDraft = { ...startDrawing(this, "pointPlacement"), point };
        this.map.canvas.focus({ preventScroll: true });
    }
    pickPoint(at: Point): PointChoice | undefined {
        const target = this.geoDraft?.point?.target, view = this.mapView;
        if (!target || !view || !this.mapCurrent) return;
        const slot = pointSlotForSelection(this.project.design, target);
        if (slot) return this.map.pickPoint(view, this.pointCurvePlacements, at, slot.value);
    }
    finishPointPlacement(at: Point, reference?: PointHolder): Promise<void> | undefined {
        const move = this.geoDraft?.point;
        if (!move) return;
        this.cancelDrawing();
        if (move.target && reference) return this.changePointReference(move.target, reference);
        return this.edit(d => {
            const holder = move.target ? pointSlotForSelection(d, move.target)?.value : { point: move.id };
            if (holder) movePointGeometry(d, holder, at);
        });
    }
    hoverPointReference(id?: string): void {
        if (id) this.hoverSelection();
        this.hoveredPointReference = id;
    }
    changePointReference(target: PointTarget, reference?: PointHolder | string): Promise<void> | undefined {
        const slot = pointSlotForSelection(this.project.design, target);
        if (!slot) return;
        const reopen = this.geometryPage?.point === slot.value;
        if (this.tool !== "select") this.cancelDrawing();
        return this.edit(d => {
            const selected = pointSlotForSelection(d, target);
            if (selected) setPointReference(d, selected.path, newGeometryName, typeof reference === "string" ? pointMenuReference(d, reference) : reference);
        }, reopen ? () => this.openPoint(target) : undefined);
    }
    focusCurveHolder(key: string): void {
        const holder = this.curves.holders.get(key);
        if (!holder) return;
        const index = geometryIndex(holder);
        this.focus(holder.kind === "centerline" ? "element" : "geoNode", holder.location.id);
        this.focusGeometry({ kind: index < 0 ? "curve" : "outline", index });
    }
    redrawGeometry(id: string): void {
        const slot = this.geometryPage?.slot;
        if (slot) this.pickOrRedrawCurve(slot.key, i18n.t(placementRedrawLabel(slot)));
        else this.drawCurve(curveKey(id), undefined, true);
    }
    duplicateGeometry(id: string): Promise<void> | undefined {
        return this.edit(d => ({ kind: "geometry", id: copyGeometry(d, id, newGeometryName, true) }), () => this.focusNewDeclaration());
    }
    setGeometryIndependent(id: string, independent: boolean): Promise<void> | undefined {
        return this.edit(d => {
            setGeometryIndependent(d, id, independent);
            if (!independent && this.selection?.kind === "geometry" && this.selection.id === id && !this.geometryUses.has(id)) return null;
        });
    }
    addGeometry(tool: "geometryPoint" | "geometryCurve" | "geometryClosed"): void {
        this.setTool(tool);
        this.map.canvas.focus({ preventScroll: true });
    }
    hoverCurveReference(key?: string): void {
        if (key) this.hoverSelection();
        this.hoveredCurveReference = key;
    }
    focusGeometry(target: GeometryTarget): void {
        const root = this.selection;
        if (root?.kind === "element") {
            const holder = target.index < 0 ? holderLayer("centerline") : holderLayer("outlines", target.index);
            return this.selectPath([root, holder], false);
        }
        if (root?.kind !== "geoNode") return;
        const holder = holderForTarget(geoAt(this.project.design, root.id), target);
        if (holder) this.selectPath([root, holder], false);
    }
    selectControl(control: GeoControl): void {
        const path = this.curvePartPath(control);
        if (path) this.selectPath(path, false);
    }
    private curvePartPath(control: GeoControl, root = this.selection): SelectionPath | undefined {
        const editable = this.curveEditSelection(root), owner = this.geometryOwner(editable);
        if (!root || !editable || !owner) return;
        const curve = geometryPath(owner, control.path);
        if (!curve) return;
        if (editable.kind === "geometry") {
            const linked = editable !== root ? this.geometryPage?.point : undefined;
            if (linked && "node" in linked && control.role === "vertex" && curve.nodes[control.index]?.id === linked.node)
                return this.placementPath(this.layersSelected.holder, root);
            return withCurvePart([editable], curve, control);
        }
        const holder = root.kind === "element" ? holderLayer(control.path < 0 ? "centerline" : "outlines", Math.max(0, control.path)) :
            holderForTarget(owner as PlacedGeoNode, { kind: control.path < 0 ? "curve" : "outline", index: control.path });
        const path = holder && this.placementPath(holder, root);
        if (path) return withCurvePart(path, curve, control);
    }
    private revealGeometry(): void {
        const { selectionPath, propertyTab } = this;
        this.revealProperties?.();
        void tick().then(() => {
            const pane = this.properties;
            if (!pane || this.selectionPath !== selectionPath || this.propertyTab !== propertyTab) return;
            const { part } = selectionLayers(selectionPath);
            const row = part && pane.querySelector<HTMLElement>(part.kind === "vertex" ? "[data-curve-node]" : "[data-curve-segment]");
            const visible = row && row.offsetHeight > pane.clientHeight ? row.querySelector(".subitem-heading") : row;
            revealInPanel(pane, visible ?? pane.querySelector(".subitem.selected > .subitem-heading, .geometry-box[aria-pressed=true]"));
        });
    }
    toolActive(mode: Tool, owner?: string, member?: number): boolean {
        return this.tool === mode && this.drawing?.owner === owner && this.drawing?.member === member;
    }
    choosePenNode(mode: PenNodeMode): void {
        const group = this.penGroup, draft = this.geoDraft;
        if (!group || !draft || this.penNodes[group] === mode) return;
        this.penNodes = { ...this.penNodes, [group]: mode };
        savePenNodes(this.penNodes);
        updatePreview(this, draft);
    }
    setTool(mode: Tool, owner?: string, member?: number): void {
        if (owner) {
            const kind = this.elementType(owner) ? "element" : "geoNode";
            if (this.selection?.kind !== kind || this.selection.id !== owner) this.select({ kind, id: owner });
        }
        this.menu = null;
        this.geoDraft = undefined;
        this.snapGuides = undefined;
        this.tool = mode;
        if (mode !== "select") {
            this.clearPlotReadings();
            this.hoverSelection();
        }
        if (drawingTools.includes(mode as DrawTool)) {
            this.geoDraft = startDrawing(this, mode as DrawTool, owner, member);
            updatePreview(this, this.geoDraft);
            if (mode === "strip") this.map?.canvas?.focus({ preventScroll: true });
        }
        if (mode === "textMark" || mode === "scaleMark") this.layer("marks", true);
        if (mode === "section") this.layer("sections", true);
        if (mode === "buildingRect" || mode === "buildingPen") this.layer("objects", true);
    }
    curveToolActive(key: string): boolean {
        return this.geoDraft?.tool === "redrawCurve" && this.geoDraft.curve?.key === key;
    }
    pickOrRedrawCurve(key: string, label: string): void {
        this.drawCurve(key, undefined, false, label);
    }
    blockCurveRedraw(key: string): boolean {
        const graph = this.curves, slot = graph.slots.get(key);
        if (!slot) return false;
        const { id, slot: source } = graph.source(slot), pointUsers = curveNodePointUsers(this.project.design, id);
        if (!pointUsers.length) return false;
        this.cancelDrawing();
        this.blockRemoval(i18n.t("geometry.cannotRedraw", { name: source.name }), pointUsers.map(slot => this.removalItem({ kind: "geometry", slot })));
        return true;
    }
    drawCurve(key: string, endpoint?: number, ownPage = false, pickLabel?: string): void {
        const slot = this.curves.slots.get(key);
        if (!slot || endpoint === undefined && !pickLabel && this.blockCurveRedraw(key)) return;
        const mode = endpoint === undefined ? "redrawCurve" : "continueCurve";
        if (endpoint !== undefined && !isEndpoint(this.curves.source(slot).curve, endpoint)) return;
        this.setTool(mode);
        this.geoDraft = startCurveDrawing(this, mode, key, endpoint, ownPage);
        if (pickLabel && slot.holder) {
            const label = slot.holder.kind === "outline" && slot.holder.label ? i18n.render(slot.holder.label) : pickLabel;
            this.geoDraft.curve!.pick = { label: i18n.t("geometry.pickCurveLabel", { name: slot.name, part: label }) };
        }
        updatePreview(this, this.geoDraft);
        this.map.canvas.focus({ preventScroll: true });
    }
    continueCurve(control: GeoControl): void {
        const h = this.curveEditSelection(this.selection), slot = h && geometrySlot(this.project.design, h.id, control.path, h.kind === "geometry");
        if (slot) this.drawCurve(slot.key, control.index);
    }
    changeCurveReference(slot: CurveSlot, target?: string, useSource = false): Promise<void> | undefined {
        const graph = this.curves, onGeometryPage = this.geometryPage?.slot?.key === slot.key;
        const edited = useSource && slot.holder ? graph.ofHolder(graph.holder(slot.holder)) : slot;
        return this.edit(d => {
            setCurveReference(d, edited.key, newGeometryName, target);
        }, () => {
            if (onGeometryPage) this.openCurve(slot);
            else this.focusGeometry({ kind: geometryIndex(slot) >= 0 ? "outline" : "curve", index: geometryIndex(slot) });
        });
    }
    chooseCurveFromMap(key: string, target: string): Promise<void> | undefined {
        const slot = this.curves.slots.get(key);
        this.cancelDrawing();
        if (slot) return this.changeCurveReference(slot, target, true);
    }
    cancelDrawing(): void {
        this.setTool("select");
    }
    changeTab(tab: Tab): void {
        if (this.tool !== "select") this.cancelDrawing();
        if (tab === this.tab) return;
        this.menu = null;
        this.hoverSelection();
        this.tab = tab;
        if (this.panel) this.panel.scrollTop = 0;
    }
    layer(key: Layer, value: boolean): void {
        if (this.layers[key] === value) return;
        this.layers[key] = value;
        saveDisplaySettings(this.layers, this.displayGrid);
    }
    setGrid(key: keyof GridDisplay, value: string | number): boolean {
        if (key === "mode") {
            if (value !== "meters" && value !== "pixels") return false;
            this.displayGrid.mode = value;
        }
        else {
            const spacing = Number(value);
            if (!Number.isFinite(spacing) || spacing <= 0) return false;
            this.displayGrid[key] = spacing;
        }
        saveDisplaySettings(this.layers, this.displayGrid);
        return true;
    }
    private refreshViewport(): void {
        const through = this.viewport, project = this.displayProject;
        if (!through || !project) {
            this.pendingView = this.belowView = undefined;
            return;
        }
        const source = project.id;
        if (this.pendingView?.source === source && this.pendingView.through === through) return;
        if (!this.belowView) this.belowView = { source, through: null, view: project.view() };
        const request = this.pendingView = { source, through };
        void project.viewBelow(through).then(view => {
            if (view && this.pendingView === request) this.belowView = { source, through, view };
        }).catch(error => {
            if (this.pendingView === request) this.message(errorText(error));
        });
    }
    fieldReading(owner: string, field: string): number | undefined {
        const project = this.project;
        // This read subscribes every numeric expression to completed samples.
        void this.readingVersion;
        let readings = this.readings.get(project.terrain);
        if (!readings) this.readings.set(project.terrain, readings = new Map());
        const key = JSON.stringify([owner, field]), cached = readings.get(key);
        if (cached) return cached.value;
        const reading: { value?: number } = {};
        readings.set(key, reading);
        void project.inputAt(owner, field).then(value => {
            if (this.project.id !== project.id) return;
            reading.value = value;
            this.readingVersion++;
        }).catch(error => {
            if (this.project.id === project.id) this.message(errorText(error));
        });
    }
    private scheduleNumber(): void {
        if (this.frame || this.previewRunning || !this.pendingNumber) return;
        this.frame = requestAnimationFrame(() => {
            this.frame = 0;
            const pending = this.pendingNumber;
            this.pendingNumber = undefined;
            if (pending?.source.id !== this.project.id) return;
            this.previewRunning = true;
            void this.previewChange(pending).finally(() => {
                this.previewRunning = false;
                this.scheduleNumber();
            });
        });
    }
    private async previewChange({ source, change, version }: NonNullable<Editor["pendingNumber"]>): Promise<void> {
        try {
            let design = copyAt(source.design, change.address, change.value);
            let resolved = change.resolved.reduce((d, { address, value }) => copyAt(d, address, value), source.resolved);
            const grid = source.terrain.grid, step = design.grid.step;
            // A grid-spacing gesture also changes the dimensions before coarsening.
            const width = step === grid.step ? grid.width : Math.ceil(grid.xMax / step) - Math.floor(grid.xMin / step);
            const height = step === grid.step ? grid.height : Math.ceil(grid.yMax / step) - Math.floor(grid.yMin / step);
            if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return;
            const factor = numberPreviewFactor(width, height), coarse = factor !== 1;
            if (coarse) {
                const previewGrid = { step: step * factor };
                design = { ...design, grid: previewGrid };
                resolved = { ...resolved, grid: previewGrid };
            }
            const project = await timed("terrain-editor:level-preview", () => this.compute.preview(source.id, design, resolved, coarse));
            if (!project) return;
            if (version !== this.numberVersion || source.id !== this.project.id) return this.compute.release(project.id);
            const previous = this.numberPreview;
            this.numberPreview = { source, project, step: coarse ? design.grid.step : undefined };
            this.refreshViewport();
            if (previous) this.compute.release(previous.project.id);
        }
        catch (error) {
            if (version === this.numberVersion && source.id === this.project.id) this.message(errorText(error));
        }
    }
    clearNumberPreview(keepView = false): void {
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.numberVersion++;
        this.pendingNumber = undefined;
        if (!keepView && this.numberPreview) {
            this.compute.release(this.numberPreview.project.id);
            this.numberPreview = undefined;
            this.refreshViewport();
        }
        this.compute.clearPreviews();
    }
    working(label: string | null, fn: () => void | Promise<void>, report = (error: unknown) => {
        this.message(errorText(error));
        console.error(error);
    }): Promise<void> | undefined {
        if (this.busy) return;
        this.busy = true;
        this.busyText = label;
        const work = (async () => {
            try {
                await fn();
            }
            catch (error) {
                report(error);
            }
            finally {
                this.busy = false;
                this.busyText = null;
                this.activeWork = this.pendingDesign = undefined;
                if (this.wrotePendingDraft) {
                    this.wrotePendingDraft = false;
                    this.files.remember();
                }
            }
        })();
        if (this.busy) this.activeWork = work;
        return work;
    }
    finishWork(): Promise<void> | undefined {
        return this.activeWork;
    }
    workPending(): boolean {
        return this.busy || !!this.frame || this.previewRunning || this.compute.hasPendingRequests();
    }
    rememberPendingEdit(): void {
        if (this.pendingDesign === undefined) return;
        this.files.remember(this.pendingDesign);
        this.wrotePendingDraft = true;
    }
    private generate(design: Design | string, reset = false, immediate = false): Promise<ProjectModel> {
        return this.compute.generate(design, reset, missing => {
            if (immediate) return;
            this.busyText = missing === "base" ? i18n.t("inspector.generating") : missing === "natural" ? i18n.t("inspector.updating") : null;
        });
    }
    async replace(design: Design | string, reset = false, state: readonly SelectionPath[] = reset ? [] : this.selectedPaths): Promise<ProjectModel> {
        const ownsBusy = !this.busy;
        if (ownsBusy) this.busy = true;
        try {
            const project = await this.generate(design, reset);
            if (reset) {
                this.displayField = heightId;
                this.viewport = null;
                this.pointerPosition = undefined;
                if (this.properties) this.properties.scrollTop = 0;
                if (this.panel) this.panel.scrollTop = 0;
            }
            this.hoverRefs = [];
            this.project = project;
            this.clearNumberPreview();
            this.selectedIssues = [];
            this.subitemStates = new Map();
            this.memberKeys.clear();
            this.restoreSelection(state);
            this.issueStart = undefined;
            this.reconcileProject(reset);
            if (reset) this.setTool("select");
            return project;
        }
        finally {
            if (ownsBusy) {
                this.busy = false;
                this.busyText = null;
            }
        }
    }
    previewNumber(change: NumberChange): void {
        if (this.busy) return;
        this.pendingNumber = { source: this.project, change, version: ++this.numberVersion };
        this.scheduleNumber();
    }
    commitNumber(address: Address, value: Expression): Promise<void> | undefined {
        if (this.busy) return;
        const changed = readAt(this.project.design, address) !== value;
        this.clearNumberPreview(changed);
        if (!changed) return;
        const focus = typeof document === "undefined" ? undefined : document.activeElement;
        return this.edit(d => {
            writeAt(d, address, value);
        }, undefined, true)?.then(async () => {
            await tick();
            if (focus && focus instanceof HTMLElement && focus.isConnected && document.activeElement === document.body)
                focus.focus({ preventScroll: true });
        });
    }
    navigate(forward: boolean): Promise<void> | undefined {
        if (this.busy || this.gesture) return;
        if (this.tool !== "select") this.cancelDrawing();
        const target = this.history.target(forward);
        if (!target) return;
        const step = this.history.editStep(forward), selected = forward ? step?.after : step?.before;
        const state = selected ?? this.selectedPaths;
        if (step?.selectionOnly) {
            this.history.advance(forward);
            this.restoreSelection(state);
            this.syncHistory();
            return;
        }
        if (step?.metadata) {
            this.project = this.project.withPrompt(step.metadata, readAt(JSON.parse(target), step.metadata) as string | undefined);
            this.history.advance(forward);
            this.restoreSelection(state);
            this.syncHistory(true);
            return;
        }
        return this.working(null, async () => {
            this.pendingDesign = target;
            await this.replace(target, false, state);
            this.history.advance(forward);
            this.syncHistory(true);
        });
    }
    edit(fn: (d: Design) => Selection | null | void, after?: () => void, immediate = false): Promise<void> | undefined {
        if (this.busy) return;
        return this.working(null, async () => {
            const before = this.selectedPaths, draft = structuredClone(this.project.design), selected = fn(draft);
            removeUnusedGeometry(this.project.design, draft);
            this.pendingDesign = draft;
            this.project = await this.generate(draft, false, immediate);
            if (immediate) this.clearNumberPreview();
            if (selected !== undefined) this.select(selected);
            after?.();
            this.reconcileProject();
            this.syncHistory(this.history.record(this.project.design, { before, after: this.selectedPaths }));
        }, error => {
            if (immediate) this.clearNumberPreview();
            this.message(designErrorText(error, this.project.design));
            if (!(error instanceof DesignError)) console.error(error);
        });
    }
    editNode(id: string, fn: (n: TerrainNode) => void): Promise<void> | undefined {
        return this.edit(d => {
            fn(geoAt(d, id));
        });
    }
    setElementGrading(id: string, enabled: boolean): Promise<void> | undefined {
        return this.edit(d => setElementGrading(d, id, enabled));
    }
    completeDrawing(): Promise<void> | undefined {
        if (!this.geoDraft) return;
        const draft = $state.snapshot(this.geoDraft);
        if (draft.strip && !this.drawingReady) return;
        if (draft.strip && draft.owner) {
            const c = geoAt(this.project.design, draft.owner).construction, source = stripDraftSource(draft.strip)!;
            if (c.type === "strip" && c.along === source.along && c.outline === source.outline && c.within === source.within &&
                c.range?.from === source.range?.from && c.range?.to === source.range?.to) {
                this.cancelDrawing();
                return;
            }
        }
        if (draft.tool === "continueCurve" && !this.drawingReady) {
            this.cancelDrawing();
            return;
        }
        if (draft.tool === "road") {
            if (!this.drawingReady) {
                this.message(i18n.t("errors.openNodes"));
                return;
            }
            return this.edit(d => {
                const id = nextId(terrainIds(d), "road-");
                const label = nextName(d.elements.map(element => element.label), index => i18n.t("objects.roadName", { index }));
                const curve = finishCurveDraft(d, draft)!;
                d.elements.push({ id, label, object: { type: "road", centerline: { curve }, width: objectParameters.road.width.default } });
                setElementGrading(d, id, true);
                return { kind: "element", id };
            }, () => this.changePropertyTab("road"));
        }
        if (draft.tool === "buildingRect" || draft.tool === "buildingPen") {
            if (!this.drawingReady) {
                this.message(i18n.t("errors.closedNodes"));
                return;
            }
            const ground = triangulatedGround(this.project.terrain);
            return this.edit(d => {
                const building = createBuilding(d, outlineDraftPath(d, draft), ground, n => i18n.t("objects.buildingName", { n }), newGeometryName);
                return { kind: "element", id: building.id };
            }, () => this.changePropertyTab("building"));
        }
        if (draft.tool === "addOutline" && this.elementType(draft.owner) === "building") {
            if (!this.drawingReady) return;
            const id = draft.owner!;
            return this.edit(d => {
                const object = d.elements.find(element => element.id === id)!.object;
                if (object.type !== "building") return;
                const curve = addGeometry(d, { curve: outlineDraftPath(d, draft) }, newGeometryName);
                object.outlines.push({ curve });
                return { kind: "element", id };
            }, () => {
                const object = this.project.design.elements.find(element => element.id === id)?.object;
                if (object?.type === "building") this.focusGeometry({ kind: "outline", index: object.outlines.length - 1 });
            });
        }
        if (draft.tool === "geometryPoint" || draft.tool === "geometryCurve" || draft.tool === "geometryClosed" || draft.curve) {
            if (!this.drawingReady) {
                this.message(draft.tool === "geometryClosed" || draft.curve?.requiredClosed || draft.closed ? i18n.t("errors.closedNodes") : i18n.t("errors.openNodes"));
                return;
            }
            const info = draft.curve;
            if (!info) return this.edit(d => ({ kind: "geometry", id: finishCurveDraft(d, draft)! }), () => this.focusNewDeclaration());
            if (draft.tool === "redrawCurve" && this.blockCurveRedraw(info.key)) return;
            const slot = this.curves.slots.get(info.key)!, path = geometryIndex(slot);
            const root: Selection = slot.holder ?
                { kind: slot.holder.location.kind === "element" ? "element" : "geoNode", id: slot.holder.location.id } : { kind: "geometry", id: slot.id };
            const onGeometryPage = this.geometryPage?.slot?.key === slot.key;
            let nodeId: string | undefined;
            return this.edit(d => {
                nodeId = finishCurveDraft(d, draft, this.mapProject.terrain);
            }, () => {
                const owner = this.geometryOwner(root);
                this.cancelDrawing();
                if (draft.tool === "continueCurve" && owner) {
                    const curve = geometryPath(owner, path)!, index = nodeId ? curve.nodes.findIndex(node => node.id === nodeId) : info.endpoint!;
                    if (index >= 0) {
                        const selected = this.curvePartPath({ role: "vertex", path, index, point: curve.nodes[index].p }, root);
                        if (selected) this.selectPath(selected);
                    }
                }
                else if (onGeometryPage || !slot.holder) this.openCurve(slot);
                else this.focusGeometry({ kind: path >= 0 ? "outline" : "curve", index: path });
            });
        }
        if (draft.tool === "section") return this.edit(d => {
            const id = nextSectionId(d.sections.map(section => section.id));
            const label = nextName(d.sections.map(section => section.label), index => i18n.t("defaultNames.section", { index }));
            d.sections.push({ id, label, points: [holdPoint(d, draft.nodes[0].p, newGeometryName), holdPoint(d, draft.nodes[1].p, newGeometryName)] });
            return { kind: "section", id };
        }, () => this.revealSections?.());
        return this.edit(d => {
            const n = finishDraft(d, this.mapProject.terrain, draft);
            return { kind: "geoNode", id: n.id };
        }, () => {
            const n = geoAt(this.project.design, this.selection!.id), f = n.function;
            const group = profileGroupForTool(draft.tool);
            const members = group && readAt(f, [group]);
            if (group && Array.isArray(members)) {
                const index = draft.member ?? members.length - 1;
                this.focusGeometry({ kind: "curve", index: profileIndex(f, group, index) });
            }
            else if (draft.tool === "peak" && f.type === "mountain") {
                const index = f.peaks.length - 1;
                this.selectPath([{ kind: "geoNode", id: n.id }, holderLayer("peaks", index)], false);
            }
            else if (draft.tool === "center") this.focusGeometry({ kind: "parameter", index: 0 });
            else if (draft.tool === "shore") this.focusGeometry({ kind: "curve", index: -1 });
            else if (draft.tool === "addOutline" && n.construction.type === "outline")
                this.focusGeometry({ kind: "outline", index: n.construction.outlines.length - 1 });
        });
    }
    switchFunction(n: TerrainNode, type: GeoFunction["type"], slope: "path" | "radial" = "path"): void | Promise<void> {
        const f = geoAt(this.project.design, n.id).function, form = type === "slope" && f.type === "slope";
        if (type === f.type && (!form || f.kind === slope)) return;
        const uses = parameterRemovalUses(this.project.design, at => at.kind === "geo" && at.id === n.id && at.path[0] === "function" &&
            (!form || (f.kind === "path" ? at.path[1] === "lines" : at.path[1] !== "lines")));
        if (uses.length) return this.blockRemoval(form ? i18n.t("dialogs.cannotChangeSlope") : i18n.t("dialogs.cannotChangeFunction"), uses.map(use => this.removalItem(use)), unavailableParameters);
        return this.edit(d => {
            const node = geoAt(d, n.id);
            if (form && node.function.type === "slope") {
                node.function.kind = slope;
                return;
            }
            if (type !== "coast" && type !== "slope") {
                node.function = defaultFunction(d, type, newGeometryName, { id: n.id });
                return;
            }
            const shape = this.project.terrain.regions.get(n.id)!.shape;
            const geometry = functionGeometry(geoAt(this.project.resolved, n.id).construction, shape, d.grid.step, nodeIds(d));
            node.function = defaultFunction(d, type, newGeometryName, { center: geometry.center, slope, shore: type === "coast" ? geometry.shore() : undefined });
        }, () => {
            if (!form) this.clearSubitems(n.id);
            if (type === "coast") this.focusGeometry({ kind: "curve", index: -1 });
            else if (type === "slope" && slope === "radial") this.focusGeometry({ kind: "parameter", index: 0 });
        });
    }
    hoverSelection(root?: Selection): void {
        this.hoverSelectionPath(root && [root]);
    }
    hoverSelectionPath(path?: SelectionPath, handle?: "in" | "out" | "arc", highlightSelected = false): void {
        if (path && (this.tool !== "select" || this.gesture || this.busy)) return;
        if (path) {
            const root = selectionRoot(this.project.design, path[0]);
            if (root !== path[0]) path = [root];
        }
        const previous = this.hoverPath;
        if (!path || !previous || path.length !== previous.length || !includesSelection(path, previous)) this.hoverPath = path;
        this.hoverHandle = handle;
        this.hoverSelected = highlightSelected;
    }
    hoverHolder(group: HolderGroup, index: number, geometry = false): void {
        const holder = holderLayer(group, index), path = this.placementPath(holder);
        if (path) this.hoverSelectionPath(geometry ? path : selectionPrefix(path, 2));
    }
    hoverCurvePart(control: GeoControl): void {
        this.hoverSelectionPath(this.curvePartPath(control));
    }
    hover(ids: string[]): void {
        this.hoverRefs = ids;
    }
    showField(field: string): void {
        this.displayField = field;
    }
    showThrough(id: string | null): void {
        if (this.tool !== "select") this.cancelDrawing();
        this.viewport = id;
        this.issueStart = undefined;
        this.reconcileProject();
    }
    locateGeo(id: string): void {
        const b = this.project.terrain.regions.get(id)?.shape.box;
        if (b?.every(Number.isFinite)) {
            this.map.focusBounds(b);
            this.hover([id]);
        }
    }
    duplicate(id: string): void {
        this.edit(d => ({ kind: "geoNode", id: copyGeo(d, geoAt(d, id), copyName, newGeometryName).id }));
    }
    toggle(id: string): void {
        this.editNode(id, n => enableGeo(n, !!n.disabled));
    }
    toggleSelectedGeo(): Promise<void> | undefined {
        if (this.selectionType !== "geoNode" || this.selectedPaths.length < 2) return;
        const enable = this.selectedGeoDisabled, ids = new Set(this.selectedPaths.map(([root]) => root.id));
        return this.edit(d => {
            for (const node of d.geoNodes) if (ids.has(node.id)) enableGeo(node, enable);
        });
    }
    addDeclaration(kind: "input" | "field"): Promise<void> | undefined {
        return this.edit(d => ({ kind, id: kind === "input" ? addInput(d, newInputName) : addField(d, newFieldName) }), () => this.focusNewDeclaration());
    }
    private focusNewDeclaration(): void {
        const selection = this.selection, work = this.finishWork() ?? Promise.resolve();
        this.revealProperties?.();
        void work.then(tick).then(() => {
            if (this.busy || this.selection !== selection) return;
            const label = this.properties?.previousElementSibling?.querySelector("input");
            label?.focus({ preventScroll: true });
            label?.select();
        });
    }
    openSelectionMenu(path: SelectionPath, event: MouseEvent, map = false): boolean {
        if (this.selectedPaths.length < 2 || !this.isSelected(path)) return false;
        this.menu = { ...contextMenuPoint(event), map };
        return true;
    }
    openMenu(h: Selection, event: MouseEvent): void {
        const root = selectionRoot(this.project.design, h);
        if (this.openSelectionMenu([root], event)) return;
        this.select(root, root === h);
        this.menu = contextMenuPoint(event);
    }
    openMapMenu(path: SelectionPath, event: MouseEvent, control?: GeoControl): void {
        this.selectPath(path);
        this.menu = { ...contextMenuPoint(event), map: true, control };
    }
    openIssueMenu(issue: Issue, event: MouseEvent): void {
        this.menu = { ...contextMenuPoint(event), issue };
    }
    private selectNode(root: Selection, path: number, nodeId: string): void {
        const owner = this.geometryOwner(root), curve = owner && geometryPath(owner, path);
        const control = curve && partControl(curve, { kind: "vertex", nodeId }, path);
        const selected = control && this.curvePartPath(control, root);
        if (selected) this.selectPath(selected, false);
    }
    stepCurvePart(direction: -1 | 1, control = this.vertex): void {
        const selection = this.curveEditSelection(this.selection);
        const owner = this.geometryOwner(selection);
        if (!owner || control?.role !== "vertex" && control?.role !== "segment") return;
        const curve = geometryPath(owner, control.path);
        const step = control.role === "segment" ? segmentNeighbor : neighbor;
        const index = curve && step(curve, control.index, direction);
        if (curve && index !== undefined) this.selectControl({ ...control, index, point: curve.nodes[index].p });
    }
    readPosition(point?: Point): void {
        this.pointerPosition = point;
    }
    private referenceItem(slot: Slot): RemovalItem {
        return { text: i18n.render(slotName(slot)), locate: () => {
            const address = slot.path.join(".");
            if (slot.owner === "geo") {
                this.select({ kind: "geoNode", id: slot.id });
                this.changePropertyTab(slot.path[2] === "construction" ? "region" : "function");
                const group = slot.path[3];
                if ((group === "ridges" || group === "valleys" || group === "lines" || group === "peaks") && typeof slot.path[4] === "number")
                    this.toggleSubitem(slot.id, group, slot.path[4], true);
                const n = geoAt(this.project.resolved, slot.id), nodes = slot.resolvedPath.indexOf("nodes");
                if (nodes >= 0 && n.function.type !== "road" && n.function.type !== "building") {
                    const path = profileIndex(n.function, group as ProfileGroup, Number(slot.path[4])), index = Number(slot.resolvedPath[nodes + 1]);
                    const vertex = geometryPath(n, path)?.nodes[index];
                    if (vertex) this.selectControl({ role: "vertex", path, index, point: vertex.p });
                }
                else if (group === "peaks" && n.function.type === "mountain" && slot.path[5] === "at") {
                    const index = Number(slot.path[4]);
                    this.selectPath([{ kind: "geoNode", id: slot.id }, holderLayer("peaks", index)], false);
                }
                if (geoParameter(geoAt(this.project.design, slot.id), slot.path.slice(2))?.advanced) this.toggleSubitem(slot.id, "advanced", undefined, true);
            }
            else if (slot.owner === "input") this.select({ kind: "input", id: slot.id });
            else if (slot.owner === "mark") this.select({ kind: "mark", id: slot.id });
            else if (slot.owner === "element") {
                this.select({ kind: "element", id: slot.id });
                this.changePropertyTab(this.elementType(slot.id) ?? "road");
            }
            this.revealProperties?.();
            void tick().then(() => {
                const field = Array.from(this.properties?.querySelectorAll<HTMLElement>("[data-parameter]") ?? [])
                    .find(el => el.dataset.parameter === address);
                revealInPanel(this.properties, field);
            });
        } };
    }
    private geoReference(id: string, label: string, parameter: string, tab: PropertyTab): RemovalItem {
        return { text: i18n.render(quotedLocation(label, parameter)), locate: () => {
            this.select({ kind: "geoNode", id });
            this.changePropertyTab(tab);
            this.revealProperties?.();
        } };
    }
    private removalItem(use: RemovalUse): RemovalItem {
        if (use.kind === "parameter") return this.referenceItem(use.slot);
        if (use.kind === "curve") {
            const slot = use.slot, index = geometryIndex(slot);
            return { text: i18n.render(quotedLocation(curveSlotName(slot))), locate: () => {
                if (slot.location.kind !== "geo") return;
                this.focus("geoNode", slot.location.id);
                this.focusGeometry({ kind: index < 0 ? "curve" : "outline", index });
            } };
        }
        if (use.kind === "geometry") {
            const slot = use.slot, at = slot.location;
            return { text: i18n.render(removalUseName(use)), locate: () => {
                if (at.kind === "element" && "kind" in slot) {
                    this.focus("element", at.id);
                    const index = geometryIndex(slot);
                    this.focusGeometry({ kind: index < 0 ? "curve" : "outline", index });
                }
                else if (at.kind === "geo") {
                    this.focus("geoNode", at.id);
                    if ("kind" in slot) {
                        const index = geometryIndex(slot);
                        if (slot.active) this.focusGeometry({ kind: index < 0 ? "curve" : "outline", index });
                        else this.changePropertyTab("function");
                    }
                    else {
                        this.changePropertyTab("function");
                        const f = geoAt(this.project.design, at.id).function;
                        if (f.type !== "slope" || f.kind === "radial") {
                            const index = f.type === "mountain" ? f.ridges.length + Number(at.path[2]) : 0;
                            this.focusGeometry({ kind: "parameter", index });
                        }
                    }
                }
                if (at.kind === "element") {
                    this.focus("element", at.id);
                    this.selectPath([{ kind: "element", id: at.id }, holderLayer("centerline")], false);
                }
                if (at.kind === "section" || at.kind === "mark") {
                    this.focus(at.kind, at.id);
                    if (at.kind === "section") this.selectPath([{ kind: at.kind, id: at.id }, holderLayer("endpoints", Number(at.path[1]))], false);
                }
                this.revealProperties?.();
            } };
        }
        const { id, label } = use.node;
        return use.kind === "strip" ? this.geoReference(id, label, i18n.t(use.property), "region") : this.geoReference(id, label, i18n.t("common.outputTo"), "function");
    }
    private blockRemoval(title: string, items: RemovalItem[], detail = i18n.t("dialogs.references")): void {
        this.removal = { title, detail, items };
    }
    removeOutline(id: string, index: number): void {
        const d = this.project.design, element = d.elements.find(item => item.id === id)?.object;
        const construction = geoAt(d, id)?.construction;
        const c = element?.type === "building" ? element : construction;
        if (!c || c.type !== "outline" && c.type !== "building" || c.outlines.length < 2 || !c.outlines[index]) return;
        const path = ["construction", "outlines"], uses = c.type === "building" ? [] : geometryItemRemovalUses(d, id, path, index);
        if (uses.length) {
            const label = i18n.t("common.indexedName", { name: i18n.t("common.outline"), index: index + 1 });
            return this.blockRemoval(deletionTitle(label), uses.map(use => this.removalItem(use)));
        }
        const perform = (): void => {
            this.edit(draft => {
                const object = draft.elements.find(item => item.id === id)?.object;
                if (object?.type === "building") object.outlines.splice(index, 1);
                else removeGeometryItem(draft, geoAt(draft, id), path, index);
            }, () => {
                this.discardSubitem(id, "outlines", index);
                this.shiftSelectedHolder(id, "outlines", index, false);
            });
        };
        this.removal = { title: i18n.t("dialogs.confirmOutline"), detail: "", action: i18n.t("inspector.deleteOutline"), perform };
    }
    removeGeo(id: string): void | Promise<void> {
        const d = this.project.design, n = geoAt(d, id);
        const items = removalUses(d, "geo", id).map(use => this.removalItem(use));
        if (isLastInitializer(d, id)) return this.blockRemoval(deletionTitle(n.label), items, i18n.t("dialogs.requiredInitializer"));
        if (items.length) return this.blockRemoval(deletionTitle(n.label), items);
        return this.edit(d => {
            deleteGeo(d, id);
            if (this.selection?.kind === "geoNode" && this.selection.id === id) return null;
        }, () => this.clearSubitems(id, true));
    }
    removeCurvePart(h: Selection, control: GeoControl): void | Promise<void> {
        h = this.curveEditSelection(h)!;
        const owner = this.geometryOwner(h), curve = owner && geometryPath(owner, control.path), segment = control.role === "segment";
        if (!curve || !canRemoveNode(curve)) return;
        const index = segment ? segmentRemovalIndex(curve, control.index) : control.index;
        if (index === undefined || !curve.nodes[index]) return;
        const d = this.project.design, graph = this.curves, slot = geometrySlot(d, h.id, control.path, h.kind === "geometry")!;
        const uses = curveNodeUsers(d, slot, index, graph);
        if (uses.parameters.length || uses.points.length)
            return this.blockRemoval(deletionTitle(i18n.t("common.indexedName", { name: i18n.t(segment ? "common.segment" : "common.node"), index: control.index + 1 })), [
                ...uses.parameters.map(use => this.referenceItem(use)), ...uses.points.map(slot => this.removalItem({ kind: "geometry", slot }))
            ]);
        const source = graph.source(slot).slot.key, affected = new Map<string, TerrainNode>();
        for (const candidate of graph.slots.values()) if (candidate.holder?.kind === "outline" && candidate.location.kind === "geo" &&
            graph.source(candidate).slot.key === source)
            for (const n of rangeUsers(d, candidate.location.id, geometryIndex(candidate), [curve.nodes[index].id])) affected.set(n.id, n);
        const perform = (): Promise<void> | undefined => {
            let next: CurveNode | undefined;
            return this.edit(draft => {
                if (segment) next = removeCurveSegment(draft, h, control);
                else removeCurveNode(draft, h, control);
            }, () => {
                if (next) this.selectNode(h, control.path, next.id);
            });
        };
        const action = segment ? i18n.t("contextMenu.deleteSegment") : i18n.t("contextMenu.deleteNode");
        if (affected.size) this.removal = { title: i18n.t("dialogs.confirmPart", { action }), detail: i18n.t("dialogs.missingStripNodes"),
            action, items: [...affected.values()].map(r => this.geoReference(r.id, r.label, i18n.t("inspector.stripRange"), "region")), perform };
        else return perform();
    }
    setLineEase(key: string, ease: boolean): Promise<void> | undefined {
        return this.edit(d => {
            const graph = curveGraph(d), slot = graph.slots.get(key);
            if (slot?.holder?.kind !== "line") return;
            const { value } = graph.holder(slot.holder);
            if (ease) value.ease = true;
            else delete value.ease;
        });
    }
    setNodeOverride(key: string, index: number, quantity: NodeQuantity, override: boolean): Promise<void> | undefined {
        return this.edit(d => setCurveOverride(d, key, index, quantity, override));
    }
    setCurveClosed(id: string, index: number, closed: boolean): Promise<void> | undefined {
        const h = this.selection;
        if (!h || h.id !== id) return;
        return this.edit(d => {
            editCurve(d, h, index, path => {
                if (index >= 0 || closed && path.nodes.length < 3) return;
                path.closed = closed;
                cleanHandles(path);
            });
        });
    }
    private editSelectedCurve(control: GeoControl, change: (curve: Curve) => void): Promise<void> | undefined {
        const h = this.curveEditSelection(this.selection);
        if (h) return this.edit(d => {
            editCurve(d, h, control.path, change);
        });
    }
    pathNodeMode(control: GeoControl, mode?: CurveNode["mode"]): Promise<void> | undefined {
        return this.editSelectedCurve(control, path => setNodeMode(path, control.index, mode ?? (path.nodes[control.index].mode === "auto" ? "corner" : "auto")));
    }
    retractHandle(control: GeoControl, side: "in" | "out"): Promise<void> | undefined {
        return this.editSelectedCurve(control, path => retractHandle(path, control.index, side));
    }
    segment(control: GeoControl, type: SegmentType | "tangent"): Promise<void> | undefined {
        return this.editSelectedCurve(control, path => setSegment(path, control.index, type));
    }
    segmentAngle(control: GeoControl, angle: number): Promise<void> | undefined {
        return this.editSelectedCurve(control, path => {
            const node = path.nodes[control.index];
            if (node.bulge !== undefined) node.bulge = bulgeFromDegrees(angle);
        });
    }
    wholeCurve(control: GeoControl, action: "auto" | "line"): Promise<void> | undefined {
        return this.editSelectedCurve(control, path => {
            editWholeCurve(path, action);
        });
    }
    insertNode(id: string, control: GeoControl): Promise<void> | undefined {
        const current = this.curveEditSelection(this.selection);
        const h = current?.id === id ? current : { kind: "geoNode" as const, id };
        let node: CurveNode | undefined;
        return this.edit(d => {
            node = insertCurveNode(d, h, control);
        }, () => {
            if (node) this.selectNode(h, control.path, node.id);
        });
    }
    moveLabel(target: LabelTarget, offset: Point): Promise<void> | undefined {
        return this.edit(d => {
            const item = target.kind === "geoNode" ? geoAt(d, target.id) :
                (target.kind === "element" ? d.elements : d.sections).find(item => item.id === target.id)!;
            if (offset[0] || offset[1]) item.labelOffset = offset;
            else delete item.labelOffset;
            return target;
        });
    }
    focus(kind: Selection["kind"], id: string): void {
        this.select({ kind, id });
        if (kind === "mark") {
            const mark = this.project.resolved.marks.find(m => m.id === id)!;
            const [x, y] = this.map.markScreen(mark);
            if (mark.follow === "map" && (x < 0 || y < 0 || x > this.map.width || y > this.map.height))
                this.map.revealBounds([...mark.point, ...mark.point]);
        }
        else if (kind === "geoNode") {
            const box = this.project.terrain.regions.get(id)?.shape.box;
            if (box) this.map.revealBounds(box);
        }
        else if (kind === "element") this.showInView({ kind, id });
        else if (kind === "geometry") {
            const geometry = geometryAt(this.project.design, id)!;
            this.map.revealBounds(bounds("point" in geometry ? [geometry.point] : geometry.curve.nodes.map(v => v.p)));
        }
        else if (kind === "section") {
            this.map.revealBounds(bounds(this.project.resolved.sections.find(section => section.id === id)!.points));
            this.revealSections?.();
        }
    }
    showInView({ kind, id }: Selection): void {
        const offsets: Box = [-5, -5, 5, 5];
        if (kind === "geoNode") {
            const box = this.project.terrain.regions.get(id)?.shape.box;
            if (box) this.map.revealBounds(box, offsets);
        }
        else if (kind === "element") {
            const element = this.project.resolved.elements.find(item => item.id === id);
            if (element) {
                const half = element.object.type === "road" ? element.object.width / 2 : 0;
                const edges = pathEntries(element).flatMap(([, curve]) => flattenPath(curve, this.project.terrain.grid.step / 8));
                const [left, bottom, right, top] = bounds(edges.flatMap(({ a, b }) => [a, b]));
                this.map.revealBounds([left - half, bottom - half, right + half, top + half], offsets);
            }
        }
        else if (kind === "section") {
            const section = this.project.resolved.sections.find(s => s.id === id)!;
            this.map.revealBounds(bounds(section.points), offsets);
        }
        else if (kind === "mark") {
            const mark = this.project.resolved.marks.find(m => m.id === id)!;
            if (mark.follow === "map") this.map.revealMark(mark, this.mapView ?? undefined);
        }
    }
    private scrollToIssues(issues: Issue[]): void {
        void tick().then(() => {
            const indices = new Set(issues.map(issue => this.project.issues.indexOf(issue)));
            const row = Array.from(this.panel?.querySelectorAll<HTMLElement>("[data-issue]") ?? [])
                .find(el => indices.has(Number(el.dataset.issue)));
            revealInPanel(this.panel, row);
        });
    }
    private selectIssues(issues: Issue[]): void {
        const [issue] = issues;
        if (!issue) return;
        if (this.tool !== "select") this.cancelDrawing();
        this.layer("issues", true);
        const path: SelectionPath | undefined = issue.element ? [{ kind: "element", id: issue.element }] : this.issueSelection(issue.location);
        if (path) this.selectPath(path, false);
        else if (!objectIssues(this.project, this.selection).includes(issue))
            this.select(issue.geoNode ? { kind: "geoNode", id: issue.geoNode } : null, false);
        this.selectedIssues = issues;
        this.issueStart = performance.now();
        this.scrollToIssues(issues);
    }
    private issueSelection(location?: Location): SelectionPath | undefined {
        if (location?.kind === "element") return [{ kind: "element", id: location.id }];
        if (location?.kind === "geometry") {
            const root = { kind: "geometry", id: location.id } as const;
            const item = geometryAt(this.project.design, location.id);
            const node = location.path[1] === "nodes" && item && "curve" in item ? item.curve.nodes[Number(location.path[2])] : undefined;
            return node ? [root, { kind: "vertex", nodeId: node.id }] : [root];
        }
        if (location?.kind !== "geo") return;
        const [scope, group, value, next, index] = location.path;
        const root = { kind: "geoNode", id: location.id } as const;
        const owner = this.geometryOwner(root);
        if (!owner || !("construction" in owner) || isBaseConstruction(owner.construction)) return;
        if (scope === "construction" && group === "outlines" && typeof value === "number") {
            const curve = geometryPath(owner, value);
            const n = next === "nodes" ? curve?.nodes[Number(index)] : undefined;
            if (n) return this.curvePartPath({ role: "vertex", path: value, index: Number(index), point: n.p }, root);
        }
        if (scope === "function" && (group === "ridges" || group === "valleys" || group === "lines") && typeof value === "number") {
            const holder = holderLayer(group, value), target = holderTarget(owner, holder);
            const curve = target && geometryPath(owner, target.index);
            if (target && curve) {
                const at = location.path.indexOf("nodes");
                const nodeIndex = at >= 0 ? Number(location.path[at + 1]) :
                    next === "h" || next === "slope" ? curve.nodes.findIndex(node => node.id === index) : -1;
                const node = curve.nodes[nodeIndex];
                if (node) return this.curvePartPath({ role: "vertex", path: target.index, index: nodeIndex, point: node.p }, root);
            }
        }
    }
    issueAt(issue: Issue): void {
        this.selectIssues([issue]);
        this.map.revealBounds([...issue.point, ...issue.point]);
    }
    pickMarkers(hits: Issue[]): void {
        this.changeTab("issues");
        this.selectIssues(hits);
    }
    addMark(kind: Mark["kind"], screen: Point): Promise<void> | undefined {
        return this.edit(d => {
            const id = nextId(d.marks.map(m => m.id), "mark-");
            const follow = defaultFollow(kind), [x, y] = this.map.world(...screen);
            const point = holdPoint(d, [+x.toFixed(2), +y.toFixed(2)], newGeometryName);
            d.marks.push(kind === "scale" ? { id, kind, label: i18n.t("marks.scale"), point, screen, follow, length: markParameters.scale.default } :
                { id, kind, label: i18n.t("defaultNames.textMark", { index: id.slice(5) }), point, screen, follow });
            return { kind: "mark", id };
        });
    }
    setMarkFollow(id: string, follow: Mark["follow"]): void | Promise<void> {
        const design = this.project.design, current = design.marks.find(m => m.id === id);
        if (!current || current.follow === follow) return;
        if (current.kind === "scale" && follow === "screen") {
            const uses = parameterRemovalUses(design, at => at.kind === "mark" && at.id === id && at.path[0] === "length");
            if (uses.length) return this.blockRemoval(i18n.t("dialogs.cannotFollowScreen"), uses.map(use => this.removalItem(use)), unavailableParameters);
        }
        const resolved = this.project.resolved.marks.find(m => m.id === id)!;
        const point = this.map.visibleMarkPoint(resolved);
        return this.edit(d => {
            const mark = d.marks.find(m => m.id === id)!;
            if (follow === "screen") mark.screen = point;
            else {
                const offset = localPoint(pointSource(d, mark.point), this.map.world(...point));
                if (offset.some(Boolean)) mark.point.offset = offset;
                else delete mark.point.offset;
            }
            mark.follow = follow;
        }, () => {
            if (follow === "screen") this.map.keepMarkScreenPosition?.(id, point);
        });
    }
    copyMark(id: string): Promise<void> | undefined {
        return this.edit(d => {
            const copy = structuredClone(d.marks.find(m => m.id === id)!);
            copy.id = nextId(d.marks.map(m => m.id), "mark-");
            copy.label = copyName(copy.label);
            copyHeldGeometry(d, [copy.point], at => at.kind === "mark" && at.id === id, newGeometryName);
            d.marks.push(copy);
            return { kind: "mark", id: copy.id };
        });
    }
    copySection(id: string): Promise<void> | undefined {
        return this.edit(d => {
            const copy = structuredClone(d.sections.find(s => s.id === id)!);
            copy.id = nextSectionId(d.sections.map(section => section.id));
            copy.label = copyName(copy.label);
            copyHeldGeometry(d, copy.points, at => at.kind === "section" && at.id === id, newGeometryName);
            d.sections.push(copy);
            return { kind: "section", id: copy.id };
        }, () => this.revealSections?.());
    }
    copyObject(id: string): Promise<void> | undefined {
        return this.edit(d => copySelectionGroup(d, curveGraph(d), [[{ kind: "element", id }]], copyName, newGeometryName)[0]?.[0]);
    }
    copySelected(): void | Promise<void> {
        if (!this.canCopySelected) return;
        const paths = this.selectedPaths, { root, leaf } = selectionLayers(paths[0]);
        if (!root || !leaf) return;
        if (paths.length === 1) {
            if (leaf.kind === "geoNode") return this.duplicate(root.id);
            if (leaf.kind === "mark") return this.copyMark(root.id);
            if (leaf.kind === "section") return this.copySection(root.id);
            if (leaf.kind === "element") return this.copyObject(root.id);
            if (leaf.kind === "geometry") return this.duplicateGeometry(leaf.id);
            if (leaf.kind === "holder" && isFunctionMember(leaf.group)) return this.changeMember(root.id, leaf.group, leaf.index, true);
            return;
        }
        let copies: SelectionPath[] = [];
        return this.edit(draft => {
            copies = copySelectionGroup(draft, curveGraph(draft), paths, copyName, newGeometryName);
        }, () => {
            if (leaf.kind === "holder" && isFunctionMember(leaf.group)) {
                const group = leaf.group, indices = selectedMemberIndices(copies);
                for (const [id, items] of indices) for (const index of [...items].sort((a, b) => a - b)) {
                    const keys = this.memberGroup(id, group);
                    keys.length = Math.max(keys.length, index);
                    keys.splice(index, 0, ++this.nextMemberKey);
                    this.toggleSubitem(id, group, index, true);
                }
            }
            if (copies.length === 1) this.selectPath(copies[0]);
            else this.restoreSelection(copies);
            if (leaf.kind === "section") this.revealSections?.();
        });
    }
    private removeSelectionGroup(): void | Promise<void> {
        const paths = this.selectedPaths, d = this.project.design, graph = this.curves;
        const words = selectionText(this.selectionType!, paths.length), plan = planSelectionRemoval(d, graph, paths);
        const itemAt = (path: SelectionPath, detail = ""): RemovalItem => {
            const name = selectionName(d, graph, path);
            return { text: detail ? name + " " + detail : name, locate: () => this.selectPath(path) };
        };
        const apply = plan.perform;
        if (!apply) {
            const references = plan.uses.map(use => this.removalItem(use));
            const items = references.length && plan.restrictions.length ? references.map(item => ({
                ...item, text: i18n.t("selection.reference", { name: item.text })
            })) : references;
            items.unshift(...plan.restrictions.map(({ path, detail }) => itemAt(path, i18n.render(detail))));
            return this.blockRemoval(words.blocked, items, references.length && !plan.restrictions.length ? i18n.t("dialogs.references") : "");
        }
        const perform = (): Promise<void> | undefined => this.edit(apply, () => {
            const { leaf } = selectionLayers(paths[0]);
            if (leaf?.kind === "geoNode") for (const [root] of paths) this.clearSubitems(root.id, true);
            if (leaf?.kind === "holder" && (leaf.group === "outlines" || isFunctionMember(leaf.group))) {
                const group = leaf.group;
                for (const [id, items] of selectedMemberIndices(paths))
                    for (const index of [...items].sort((a, b) => b - a)) this.discardSubitem(id, group, index);
            }
            this.restoreSelection(selectionParents(paths));
        });
        if (!plan.outlines?.length && !plan.ranges?.length) return perform();
        const items = [
            ...plan.outlines?.map(path => itemAt(path)) ?? [],
            ...plan.ranges?.map(node => this.geoReference(node.id, node.label, i18n.t("inspector.stripRange"), "region")) ?? []
        ];
        this.removal = { title: words.confirm, detail: plan.ranges?.length ? i18n.t("dialogs.missingStripNodes") : "",
            items, action: words.remove, perform };
    }
    canRemove(h: Selection): boolean {
        return h.kind !== "input" && h.kind !== "field" || !isBuiltin(h.kind, h.id);
    }
    removeSelected(): void | Promise<void> {
        if (!this.canRemoveSelected) return;
        if (this.selectedPaths.length > 1) return this.removeSelectionGroup();
        const { root, leaf, holder } = this.layersSelected;
        if (!root || !leaf) return;
        if (leaf.kind === "vertex" || leaf.kind === "segment") {
            if (this.vertex) return this.removeCurvePart(root, this.vertex);
            return;
        }
        if (leaf.kind === "geometry") return this.removeElement(leaf);
        if (leaf.kind === "holder" && holder) {
            const { group, index } = holder;
            if (group === "outlines") return this.removeOutline(root.id, index);
            if (group === "ridges" || group === "valleys" || group === "lines" || group === "peaks")
                return this.changeMember(root.id, group, index, false);
            const label = group === "endpoints" ? index === 0 ? i18n.t("common.start") : i18n.t("common.end") :
                group === "centerline" ? i18n.t("objects.centerline") :
                    group === "shore" ? i18n.t("drawing.shore") : group === "harbor" ? i18n.t("drawing.harborCenter") : i18n.t("drawing.center");
            return this.blockRemoval(deletionTitle(label), [], i18n.t("dialogs.requiredObject", { name: label }));
        }
        return this.removeElement(root);
    }
    removeElement(h: Selection): void | Promise<void> {
        h = selectionRoot(this.project.design, h);
        if (!this.canRemove(h) || !existsSelection(this.project.design, h)) return;
        if (h.kind === "geoNode") return this.removeGeo(h.id);
        if (h.kind === "input" || h.kind === "field" || h.kind === "geometry") {
            const kind = h.kind, d = this.project.design;
            const items = removalUses(d, kind, h.id).map(use => this.removalItem(use));
            const item = (kind === "input" ? d.inputs : kind === "field" ? d.fields : d.geometry)[h.id];
            if (items.length) return this.blockRemoval(deletionTitle(item.label ?? h.id), items,
                kind === "geometry" ? i18n.t("dialogs.usedGeometry") : undefined);
            if (kind === "geometry" && !d.geometry[h.id].independent)
                return this.blockRemoval(deletionTitle(item.label ?? h.id), [], i18n.t("dialogs.onlyIndependent"));
            return this.edit(d => {
                removeDeclaration(d, kind, h.id);
                if (this.selection?.kind === h.kind && this.selection.id === h.id) return null;
            });
        }
        const group = h.kind === "element" ? "elements" : h.kind === "mark" ? "marks" : "sections";
        if (h.kind === "mark" || h.kind === "element") {
            const d = this.project.design, items = removalUses(d, h.kind, h.id).map(use => this.removalItem(use));
            if (items.length) return this.blockRemoval(deletionTitle(d[group].find(item => item.id === h.id)!.label), items);
        }
        return this.edit(d => {
            if (h.kind === "element") removeElements(d, new Set([h.id]));
            else d[group].splice(d[group].findIndex(item => item.id === h.id), 1);
            if (this.selection?.kind === h.kind && this.selection.id === h.id) return null;
        });
    }
}