<section
    class="map-wrap"
    aria-label={i18n.t("map.plan")}
    data-busy={!!editor.busy}
    class:create={editor.tool !== "select"}
>
    <canvas bind:this={canvas} id="map" tabindex={editor.project ? 0 : -1} aria-label={i18n.t("map.canvas")}></canvas>
    {#if !editor.project}
        <div class="empty-state">
            {#if !editor.files.supported}<div class="browser-required">{i18n.t("map.browserRequired")}</div>{/if}
            <div class="empty-actions">
                <button disabled={!editor.files.supported || !!editor.busy} onclick={() => editor.files.choose("new")}><Icon name="new" />{i18n.t("common.new")}</button>
                <button disabled={!editor.files.supported || !!editor.busy} onclick={() => editor.files.choose("open")}><Icon name="open" />{i18n.t("common.open")}</button>
            </div>
        </div>
    {/if}
    {#if editor.drawing}
        <div class="drawing-status" aria-label={i18n.t("map.drawingStatus")} role="group">
            <strong>{editor.drawing.title}</strong>
            <span>{editor.drawing.end}</span>
            {#if editor.penNodeMode}
                <SegmentedButtons
                    label={i18n.t("map.penNodeMode")}
                    options={penModes}
                    value={editor.penNodeMode}
                    showText
                    tip={i18n.t("map.penToggle")}
                    disabled={!!editor.busy}
                    choose={mode => editor.choosePenNode(mode)}
                />
            {/if}
            <div class="drawing-actions">
                {#if editor.drawing.finish}
                    <button disabled={!editor.drawingReady || !!editor.busy} onclick={() => editor.completeDrawing()}>{i18n.t("common.complete")}</button>
                {/if}
                <button disabled={!!editor.busy} onclick={() => editor.cancelDrawing()}>{i18n.t("common.cancel")}</button>
            </div>
        </div>
    {/if}
    {#if editor.project}
        <div class="map-bottom">
            <MapHint items={hint} bind:chip={hintChip} />
            <div class="map-reading">
                <output id="position" class="map-chip" bind:this={positionChip} hidden={!editor.cursor || !field}>
                    {#each readings as reading, i (i)}{i ? "  " : ""}{reading.label + " "}<span
                        class="reading"
                        data-min={reading.min}
                        data-max={reading.max}
                    >{reading.value}</span>{/each}
                </output>
                <div class="zoom-tools map-chip" bind:this={zoomChip}>
                    <button
                        class="icon-button"
                        id="minus"
                        aria-label={i18n.t("map.zoomOut")}
                        data-tip={i18n.t("map.zoomOut")}
                        onclick={() => editor.map.zoomAt(1 / 1.4)}
                    ><Icon name="minus" /></button>
                    <NumberInput
                        {editor}
                        label={i18n.t("map.zoomPercentage")}
                        compact
                        kind="literal"
                        step={1}
                        range={zoomPercentRange}
                        unit="%"
                        faceUnit
                        stepButtons={false}
                        attributes={{ id: "zoom-value" }}
                        setting={{ value: Math.round(zoom * 100), retainDraft: true,
                            change: value => editor.map.zoomAt(value / (100 * editor.map.zoomFactor())), validate: validateZoom }}
                    />
                    <button
                        class="icon-button"
                        id="plus"
                        aria-label={i18n.t("map.zoomIn")}
                        data-tip={i18n.t("map.zoomIn")}
                        onclick={() => editor.map.zoomAt(1.4)}
                    ><Icon name="plus" /></button>
                    <button
                        class="icon-button"
                        id="fit"
                        aria-label={i18n.t("map.fit")}
                        data-tip={i18n.t("map.fit")}
                        onclick={() => editor.map.fit(editor.project.terrain)}
                    ><Icon name="fit" /></button>
                </div>
            </div>
        </div>
    {/if}
    <Messages {editor} />
</section>


<style>
    :global {
        .map-wrap {
            position: relative;
            background: var(--bg-app);
            overflow: hidden;
            isolation: isolate;
        }
        .empty-state {
            position: absolute;
            inset: 0;
            display: grid;
            align-content: center;
            justify-items: center;
            gap: var(--space-4);
            padding: var(--space-6);
            text-align: center;
            color: var(--text-secondary);
        }
        .empty-state .browser-required {
            font-size: var(--text-lg);
            line-height: var(--leading-lg);
            color: var(--text);
        }
        .empty-actions {
            display: flex;
            gap: var(--space-2);
            color: var(--text);
        }
        #map {
            position: absolute;
            inset: 0;
            min-height: 0;
            width: 100%;
            height: 100%;
            display: block;
            touch-action: none;
            outline: none;
            cursor: default;
        }
        .map-wrap.pan #map {
            cursor: grab;
        }
        .map-wrap.drag #map {
            cursor: grabbing;
        }
        .map-wrap.create #map {
            cursor: crosshair;
        }
        .map-bottom {
            position: absolute;
            inset: auto var(--space-3) var(--space-3);
            z-index: 1;
            display: grid;
            grid-template-columns: minmax(0, 1fr) minmax(0, max-content);
            grid-template-rows: var(--control-h);
            pointer-events: none;
        }
        .map-chip {
            height: var(--control-h);
            border: 1px solid var(--border-region);
            border-radius: var(--radius-lg);
            background: var(--bg-map-chip);
            box-shadow: var(--shadow-pop);
            pointer-events: none;
        }
        .map-reading {
            grid-area: 1 / 2;
            min-width: 0;
            display: flex;
            justify-content: flex-end;
            gap: var(--space-2);
        }
        .zoom-tools {
            --zoom-padding: 3px;
            --zoom-control-size: 22px;
            display: flex;
            flex: none;
            align-items: center;
            padding: var(--zoom-padding);
            border: 0;
            outline: 1px solid var(--border-region);
            outline-offset: -1px;
        }
        .zoom-tools button {
            pointer-events: auto;
        }
        .zoom-tools .icon-button {
            width: var(--zoom-control-size);
            height: var(--zoom-control-size);
            min-height: var(--zoom-control-size);
            border-radius: var(--radius);
        }
        .zoom-tools #zoom-value {
            position: relative;
            width: 48px;
            min-width: 0;
            pointer-events: auto;
        }
        .zoom-tools #zoom-value .number-box {
            height: var(--zoom-control-size);
            font-size: var(--text-sm);
        }
        .zoom-tools #zoom-value .number-box:not(:focus-within) {
            border-color: transparent;
        }
        .zoom-tools #zoom-value .number-box:hover:not(:focus-within) {
            border-color: var(--border);
        }
        .zoom-tools #zoom-value .number-error {
            position: absolute;
            bottom: calc(100% + var(--space-2));
            right: 0;
            width: max-content;
            pointer-events: none;
            padding: var(--space-1) var(--space-2);
            border: 1px solid var(--border);
            border-radius: var(--radius-md);
            background: var(--bg-panel);
        }
        .drawing-status {
            position: absolute;
            top: var(--space-3);
            left: 50%;
            transform: translateX(-50%);
            width: max-content;
            max-width: calc(100% - 2 * var(--space-3));
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: var(--space-1) var(--space-3);
            padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
            border: 1px solid var(--border);
            border-radius: var(--radius-lg);
            background: var(--bg-panel);
            box-shadow: var(--shadow-pop);
        }
        .drawing-status strong {
            font-weight: 600;
        }
        .drawing-status span {
            font-size: var(--text-sm);
            line-height: var(--leading-sm);
            color: var(--text-secondary);
        }
        .drawing-actions {
            display: flex;
            gap: var(--space-1);
            margin-inline-start: auto;
        }
        #position {
            min-width: 0;
            padding-inline: var(--space-2);
            font-size: var(--text-xs);
            line-height: calc(var(--control-h) - 2px);
            color: var(--text-secondary);
            overflow: hidden;
            text-overflow: ellipsis;
        }
        #position {
            width: max-content;
            font-variant-numeric: tabular-nums;
            white-space: pre;
        }
        #position .reading {
            display: inline-block;
            text-align: right;
            vertical-align: top;
        }
        #position .reading::before, #position .reading::after {
            display: block;
            height: 0;
            overflow: hidden;
            visibility: hidden;
        }
        #position .reading::before {
            content: attr(data-min);
        }
        #position .reading::after {
            content: attr(data-max);
        }
        #position[hidden] {
            display: block;
            visibility: hidden;
        }
    }
</style>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { namedField } from "../state/declarations.ts";
    import { onMount } from "svelte";
    import { validateZoom, zoomPercentRange } from "../state/numbers.ts";
    import { type Box } from "../../core/math/geometry.ts";
    import { type Theme } from "../../render/palette.ts";
    import { drawingHint, numberPreviewHint, positionReadings, readingRange } from "../state/mapText.ts";
    import { attachController } from "../state/controller.ts";
    import { nodeModes } from "../state/inspector.ts";
    import * as session from "../state/session.svelte.ts";
    import Icon from "./Icon.svelte";
    import MapHint from "./MapHint.svelte";
    import Messages from "./Messages.svelte";
    import NumberInput from "./NumberInput.svelte";
    import SegmentedButtons from "./SegmentedButtons.svelte";

    let { editor, theme }: { editor: session.Editor; theme: Theme } = $props();
    const penModes = [nodeModes[0], nodeModes[1]];
    let drawView = $derived(editor.mapView && { view: editor.mapView, theme });
    let hint = $derived(editor.numberPreviewStep === undefined ? drawingHint(editor.tool, editor.geoDraft)
        : numberPreviewHint(editor.numberPreviewStep));
    let field = $derived(namedField(editor.project?.design, editor.displayField));
    let range = $derived(readingRange(editor.mapProject?.terrain.fields[editor.displayField]));
    let readings = $derived(positionReadings(editor.cursor, field, editor.project?.terrain.grid, range));
    let canvas: HTMLCanvasElement;
    let hintChip = $state<HTMLDivElement>(), positionChip = $state<HTMLOutputElement>(), zoomChip = $state<HTMLDivElement>();
    let chips = $derived([hintChip, positionChip, zoomChip].filter(el => el !== undefined));
    let zoom = $state(1);
    let frame = 0;
    function draw(): void {
        frame = 0;
        if (!drawView) return;
        const { view, theme } = drawView;
        const { left: x, top: y } = canvas.getBoundingClientRect();
        editor.map.markObstacles = chips.map(chip => {
            const { left, top, right, bottom } = chip.getBoundingClientRect();
            return [left - x, top - y, right - x, bottom - y] satisfies Box;
        });
        editor.map.draw(view, theme);
        if (editor.map.textAnimating || view.issueStart !== undefined && performance.now() - view.issueStart < 1500) requestDraw();
    }
    function requestDraw(): void {
        frame ||= requestAnimationFrame(draw);
    }
    $effect(() => {
        if (drawView) requestDraw();
    });
    $effect(() => {
        if (!chips.length) return;
        const observer = new ResizeObserver(requestDraw);
        for (const chip of chips) observer.observe(chip);
        return () => observer.disconnect();
    });
    onMount(() => {
        editor.attach(canvas, () => {
            zoom = editor.map.zoomFactor();
            requestDraw();
        });
        const detach = attachController(editor, canvas);
        function resize(): void {
            const { width, height } = canvas.getBoundingClientRect();
            if (!editor.map.resize(width, height, window.devicePixelRatio || 1)) return;
            cancelAnimationFrame(frame);
            draw();
        }
        resize();
        const observer = new ResizeObserver(resize);
        observer.observe(canvas);
        void editor.files.start();
        return () => {
            cancelAnimationFrame(frame);
            detach();
            observer.disconnect();
            editor.dispose();
        };
    });
</script>