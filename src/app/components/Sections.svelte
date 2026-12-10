<section class="sections" aria-label={i18n.t("map.terrainSection")}>
    <div id="plots" class="plots">
        {#if editor.bottomTab === "profiles"}
            {#if editor.plotRoad}
                {@const { id, label, profile } = editor.plotRoad}
                {#key id}
                    <div class="plot">
                        <div class="plot-title profile-title">
                            <span class="profile-name">{label}</span>
                            {#if profile.groundProfile}
                                <span class="profile-legend" style:--road-edge={mapColors[theme].roadEdge} style:--ground={sectionColors.ground}>
                                    <span><i class="legend-road"></i>{i18n.t("objects.designSurface")}</span>
                                    <span><i class="legend-ground"></i>{i18n.t("objects.originalGround")}</span>
                                </span>
                            {/if}
                        </div>
                        <canvas data-road-profile-plot={id} use:plot={{ tab: "profiles", id, profile, spacing: editor.mapProject.terrain.grid.step,
                            precision: heightPrecision, theme, range: editor.profileRanges.get(id),
                            reading: editor.profileReading?.road === id ? editor.profileReading.s : undefined }}></canvas>
                    </div>
                {/key}
            {:else}
                <div class="list-empty">{i18n.t("objects.profileEmpty")}</div>
            {/if}
        {:else}
            {#each editor.plotSections as section (section.id)}
                <div class="plot">
                    <div class="plot-title">{section.label}</div>
                    <canvas use:plot={{ tab: "sections", id: section.id, section, terrain: editor.mapProject.terrain, field: editor.displayField, precision, unit: field?.unit, theme,
                        range: editor.sectionRanges.get(section.id), reading: editor.sectionReading?.section === section.id ? editor.sectionReading.s : undefined }}></canvas>
                </div>
            {/each}
        {/if}
    </div>
</section>


<style>
    :global {
        .sections {
            height: 100%;
            background: var(--bg-panel);
            display: grid;
            grid-template-rows: minmax(0, 1fr);
        }
        .plots {
            min-height: 0;
            display: grid;
            grid-auto-columns: minmax(0, 1fr);
            grid-auto-flow: column;
            padding: 0 var(--space-2) var(--space-2);
        }
        .plot {
            min-height: 0;
            min-width: 0;
            display: grid;
            grid-template-rows: var(--leading-sm) minmax(0, 1fr);
            gap: var(--space-2);
            padding: 0 var(--space-2);
        }
        .plot-title {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            font-size: var(--text-xs);
            line-height: var(--leading-sm);
            color: var(--text-secondary);
        }
        .profile-title, .profile-legend, .profile-legend span {
            display: flex;
            align-items: center;
        }
        .profile-title, .profile-legend {
            gap: var(--space-4);
        }
        .profile-name {
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .profile-legend span {
            gap: var(--space-1);
        }
        .legend-road, .legend-ground {
            display: inline-block;
            width: 12px;
            flex: none;
        }
        .legend-road {
            height: 2px;
            background: var(--road-edge);
        }
        .legend-ground {
            height: 8px;
            background: var(--ground);
        }
        .plot canvas {
            display: block;
            width: 100%;
            height: 100%;
            min-height: 0;
            min-width: 0;
            touch-action: none;
        }
    }
</style>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { type Section } from "../../core/design/v5.ts";
    import { fieldPrecision, fieldSettings, heightId } from "../../core/design/defaults.ts";
    import { type RoadProfile, type Terrain } from "../../core/design/results.ts";
    import { visibleSectionRange, type SectionRange } from "../../core/edit/display.ts";
    import { clamp } from "../../core/math/geometry.ts";
    import { drawSection, prepareRoadProfile, prepareSection, type SectionPlot } from "../../render/sections.ts";
    import { mapColors, sectionColors, type Theme } from "../../render/palette.ts";
    import * as session from "../state/session.svelte.ts";
    import { wheelInput } from "../state/wheel.ts";
    let { editor, theme }: { editor: session.Editor; theme: Theme } = $props();
    let field = $derived(editor.project && fieldSettings(editor.project.design.fields, editor.displayField));
    let precision = $derived(fieldPrecision(field));
    let heightPrecision = $derived(fieldPrecision(editor.project && fieldSettings(editor.project.design.fields, heightId)));

    type PlotData = {
        id: string;
        precision: number;
        theme: Theme;
        range?: SectionRange;
        reading?: number;
    } & ({
        tab: "sections";
        section: Section<"resolved">;
        terrain: Terrain;
        field: string;
        unit?: string;
    } | {
        tab: "profiles";
        profile: RoadProfile & { groundProfile?: RoadProfile };
        spacing: number;
    });

    function sameSamples(a: PlotData, b: PlotData): boolean {
        if (a.tab === "sections") return b.tab === "sections" && a.section === b.section &&
            a.terrain === b.terrain && a.field === b.field && a.unit === b.unit;
        return b.tab === "profiles" && a.profile === b.profile && a.spacing === b.spacing;
    }

    function plot(canvas: HTMLCanvasElement, data: PlotData): { update(next: PlotData): void; destroy(): void; } {
        const ctx = canvas.getContext("2d")!;
        const listeners = new AbortController(), signal = listeners.signal, wheel = wheelInput();
        const radius = parseFloat(getComputedStyle(canvas).getPropertyValue("--radius"));
        let frame = 0, needsLayout = true, pinchScale = 0;
        let layout: SectionPlot | undefined;
        let drag: { pointer: number; x: number; range: SectionRange; scale: number } | undefined;

        function cursor(): void {
            const zoomed = layout && (layout.range[0] > 0 || layout.range[1] < layout.length);
            canvas.style.cursor = drag ? "grabbing" : zoomed ? "grab" : "";
        }
        function draw(): void {
            frame = 0;
            const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
            if (w < 20 || h < 20) {
                layout = undefined;
                return;
            }
            if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
            if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            if (needsLayout || layout?.w !== w || layout.h !== h) {
                layout = data.tab === "sections" ? prepareSection(ctx, w, h, data.section, data.terrain, data.field, data.precision, data.unit, data.range) :
                    prepareRoadProfile(ctx, w, h, data.profile, data.profile.groundProfile, data.spacing, data.precision, data.range);
                needsLayout = false;
            }
            cursor();
            if (layout) drawSection(ctx, layout, data.theme, data.reading, radius);
            else ctx.clearRect(0, 0, w, h);
        }
        function schedule(): void {
            frame ||= requestAnimationFrame(draw);
        }
        const observer = new ResizeObserver(schedule);
        observer.observe(canvas);
        schedule();

        function activeRange(chart: SectionPlot): SectionRange {
            return visibleSectionRange(chart.length, editor.plotRange(data.tab, data.id));
        }
        function fraction(event: MouseEvent, chart: SectionPlot, left = canvas.getBoundingClientRect().left): number {
            return clamp((event.clientX - left - chart.left) / (chart.right - chart.left));
        }
        function read(event: MouseEvent, range?: SectionRange): void {
            if (layout && editor.tool === "select" && !editor.gesture && !editor.busy) {
                const box = canvas.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
                if (x >= layout.left && x <= layout.right && y >= layout.top && y <= layout.bottom) {
                    const [start, end] = range ?? activeRange(layout);
                    const s = start + (end - start) * fraction(event, layout, box.left);
                    if (data.tab === "sections") editor.readSection(data.id, s, "plot");
                    else editor.readProfile(data.id, s, "plot");
                    return;
                }
            }
            clearReading("plot");
        }
        function clearReading(source?: "plot"): void {
            if (data.tab === "sections") editor.clearSectionReading(source, data.id);
            else editor.clearProfileReading(source, data.id);
        }
        function changeRange(chart: SectionPlot, start: number, span: number, event: MouseEvent): void {
            const left = clamp(start, 0, chart.length - span);
            const range: SectionRange = [left, Math.min(chart.length, left + span)];
            editor.setPlotRange(data.tab, data.id, span === chart.length ? undefined : range);
            read(event, range);
        }
        function zoom(chart: SectionPlot, event: MouseEvent, factor: number): void {
            const [start, end] = activeRange(chart), span = end - start, t = fraction(event, chart);
            const next = clamp(span / factor, Math.min(1, chart.length), chart.length);
            changeRange(chart, start + (span - next) * t, next, event);
        }

        canvas.addEventListener("wheel", event => {
            event.preventDefault();
            if (!layout || drag || pinchScale) return;
            const action = wheel(event, layout.h);
            if (action.kind === "zoom") zoom(layout, event, action.factor);
            else {
                const [start, end] = activeRange(layout), span = end - start;
                const shift = (action.dx + action.dy) * action.speed * span / (layout.right - layout.left);
                changeRange(layout, start + shift, span, event);
            }
        }, { passive: false, signal });
        canvas.addEventListener("gesturestart", event => {
            event.preventDefault();
            pinchScale = event.scale || 1;
        }, { signal });
        canvas.addEventListener("gesturechange", event => {
            event.preventDefault();
            if (layout && !drag && pinchScale && event.scale > 0)
                zoom(layout, event, (event.scale / pinchScale) ** (event.shiftKey ? .25 : 1));
            pinchScale = event.scale;
        }, { signal });
        canvas.addEventListener("gestureend", event => {
            event.preventDefault();
            pinchScale = 0;
        }, { signal });
        canvas.addEventListener("pointerdown", event => {
            if (!layout || drag || event.button !== 0) return;
            const range = activeRange(layout), span = range[1] - range[0];
            if (span >= layout.length) return;
            event.preventDefault();
            drag = { pointer: event.pointerId, x: event.clientX, range, scale: span / (layout.right - layout.left) };
            canvas.setPointerCapture(event.pointerId);
            read(event, range);
            cursor();
        }, { signal });
        canvas.addEventListener("pointermove", event => {
            if (drag) {
                if (layout && event.pointerId === drag.pointer)
                    changeRange(layout, drag.range[0] - (event.clientX - drag.x) * drag.scale, drag.range[1] - drag.range[0], event);
            }
            else read(event);
        }, { signal });
        canvas.addEventListener("pointerleave", () => clearReading("plot"), { signal });
        function finish(event: PointerEvent): void {
            if (drag?.pointer !== event.pointerId) return;
            drag = undefined;
            cursor();
            if (event.type === "pointerup") read(event);
            else clearReading("plot");
        }
        canvas.addEventListener("pointerup", finish, { signal });
        canvas.addEventListener("lostpointercapture", finish, { signal });
        canvas.addEventListener("dblclick", event => {
            if (!layout || event.button !== 0) return;
            changeRange(layout, 0, layout.length, event);
        }, { signal });

        return {
            update(next: PlotData) {
                const changed = !sameSamples(next, data) || next.precision !== data.precision || next.range !== data.range;
                if (!changed && next.theme === data.theme && next.reading === data.reading) return;
                needsLayout ||= changed;
                data = next;
                schedule();
            },
            destroy() {
                cancelAnimationFrame(frame);
                observer.disconnect();
                listeners.abort();
                clearReading();
            }
        };
    }
</script>