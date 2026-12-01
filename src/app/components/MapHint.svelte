<svelte:window onpointermove={trackPointer} onpointerout={leaveWindow} onpointerdown={press} onblur={dismiss} />

{#snippet glyphs(item: HintItem)}
    <span class="hint-glyphs">
        {#each item.glyphs as glyph, i (i)}
            {#if glyph === "plus" || glyph === "or"}<span>{glyph === "plus" ? "+" : i18n.t("common.or")}</span>
            {:else if "key" in glyph}<kbd><span>{glyph.key}</span></kbd>
            {:else}
                <span class="hint-mouse">
                    <span class="mouse-name">{mouseNames[glyph.mouse]}</span>
                    <Icon name={mouseIcons[glyph.mouse]} />
                </span>
            {/if}
        {/each}
    </span>
{/snippet}

{#snippet entry(item: HintItem)}
    <span class="hint-entry">
        {#if item.glyphs.length}{@render glyphs(item)}{/if}
        <span class="hint-text">{item.text}</span>
    </span>
{/snippet}

<div class="hint-area" class:stacked bind:this={area}>
    <div
        id="mode-hint"
        class="map-chip"
        role="group"
        aria-label={hasMore ? i18n.t("map.moreActions") : undefined}
        aria-describedby={hasMore ? id : undefined}
        hidden={!visible.length}
        bind:this={chip}
    >
        {#each visible as item (item.text)}{@render entry(item)}{/each}
    </div>
    <div class="hint-measure" aria-hidden="true" bind:this={measure}>
        {#each primary as item (item.text)}{@render entry(item)}{/each}
    </div>
    <div {id} class="popup hint-details" data-mode-hint-details popover="manual" bind:this={popup}>
        <ul aria-label={i18n.t("map.moreActions")}>
            {#each items as item (item.text)}
                <li>{@render glyphs(item)}<span class="hint-text">{item.text}</span></li>
            {/each}
        </ul>
    </div>
</div>


<style>
    .hint-area {
        grid-area: 1 / 1;
        width: max(0px, 100% - var(--space-2));
        pointer-events: none;
    }
    #mode-hint, .hint-measure {
        display: flex;
        align-items: center;
        gap: var(--space-3);
        font-size: var(--text-xs);
        color: var(--text-secondary);
    }
    #mode-hint {
        width: max-content;
        max-width: 100%;
        padding-inline: var(--space-2);
    }
    #mode-hint[hidden] {
        display: none;
    }
    .stacked #mode-hint {
        position: absolute;
        right: 0;
        bottom: calc(100% + var(--space-2));
    }
    .hint-measure {
        position: absolute;
        inset-inline-start: 0;
        top: 0;
        width: max-content;
        visibility: hidden;
    }
    .hint-entry, .hint-glyphs {
        display: flex;
        flex: none;
        align-items: center;
        gap: var(--space-1);
    }
    .hint-entry, .hint-glyphs {
        white-space: nowrap;
    }
    .hint-mouse {
        display: inline-flex;
    }
    .mouse-name {
        position: absolute;
        width: 1px;
        height: 1px;
        clip-path: inset(50%);
        overflow: hidden;
    }
    .hint-glyphs :global(svg.icon) {
        width: 14px;
        height: 14px;
    }
    kbd {
        display: inline-grid;
        place-items: center;
        height: 18px;
        min-width: 18px;
        padding-inline: 4px;
        border: 1px solid var(--border-strong);
        border-radius: var(--radius);
        background: var(--bg-panel);
        box-shadow: inset 0 -1px 0 var(--border-strong);
        font: inherit;
        line-height: 1;
        color: var(--text);
    }
    kbd span {
        text-box: trim-both cap alphabetic;
    }
    .hint-details {
        width: max-content;
        padding: var(--space-2);
        border: 1px solid var(--border);
        overflow: auto;
        pointer-events: auto;
        font-size: var(--text-xs);
        color: var(--text-secondary);
    }
    ul {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr);
        gap: var(--space-1) var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
    }
    li {
        display: grid;
        grid-column: 1 / -1;
        grid-template-columns: subgrid;
        align-items: center;
    }
</style>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { onMount } from "svelte";
    import { type HintItem } from "../state/mapText.ts";
    import Icon from "./Icon.svelte";

    const id = $props.id(), gap = 4;
    const mouseIcons = { left: "mouseLeft", right: "mouseRight", middle: "mouseMiddle", wheel: "mouseWheel" } as const;
    const mouseNames = { left: i18n.t("map.leftButton"), right: i18n.t("map.rightButton"), middle: i18n.t("map.middleButton"), wheel: i18n.t("map.wheel") };
    let { items, chip = $bindable() }: { items: readonly HintItem[]; chip?: HTMLDivElement } = $props();
    let area: HTMLDivElement, measure: HTMLDivElement, popup: HTMLDivElement;
    let primary = $derived(items.filter(item => item.primary));
    let count = $state(0), stacked = $state(false), hovered = $state(false);
    let visible = $derived(primary.slice(0, count)), hasMore = $derived(!!visible.length && visible.length < items.length);
    let open = $derived(hasMore && hovered);

    function fit(): void {
        if (!chip || !area || !measure) return;
        const style = getComputedStyle(chip), spacing = parseFloat(style.columnGap);
        const chrome = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) +
            parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
        const widths = Array.from(measure.children, el => el.getBoundingClientRect().width);
        const inline = area.getBoundingClientRect().width;
        stacked = !!widths.length && chrome + widths[0] > inline;
        const available = stacked ? area.parentElement!.getBoundingClientRect().width : inline;
        let total = chrome, next = 0;
        for (const width of widths) {
            total += width + (next ? spacing : 0);
            if (total > available) break;
            next++;
        }
        count = next;
    }
    function positionPopup(): void {
        if (!chip) return;
        const anchor = chip.getBoundingClientRect(), row = area.parentElement!.getBoundingClientRect();
        const top = Math.max(0, area.closest(".map-wrap")!.getBoundingClientRect().top);
        const left = Math.max(0, row.left), right = Math.min(innerWidth, row.right);
        const anchorLeft = Math.max(left, anchor.left), anchorRight = Math.min(right, anchor.right);
        popup.style.left = stacked ? "" : anchorLeft + "px";
        popup.style.right = stacked ? innerWidth - anchorRight + "px" : "";
        popup.style.bottom = Math.max(0, innerHeight - anchor.top + gap) + "px";
        popup.style.maxWidth = Math.max(0, stacked ? anchorRight - left : right - anchorLeft) + "px";
        popup.style.maxHeight = Math.max(0, anchor.top - top - gap - 16) + "px";
    }
    function over(box: DOMRect, event: PointerEvent, extension = 0): boolean {
        return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom + extension;
    }
    function trackPointer(event: PointerEvent): void {
        hovered = !!chip && hasMore && event.pointerType !== "touch" && !event.buttons &&
            (over(chip.getBoundingClientRect(), event) || open && over(popup.getBoundingClientRect(), event, gap));
    }
    function leaveWindow(event: PointerEvent): void {
        if (!event.relatedTarget) hovered = false;
    }
    function press(event: PointerEvent): void {
        if (!(event.target instanceof Element) || !popup.contains(event.target)) dismiss();
    }
    function dismiss(): void {
        hovered = false;
    }
    $effect(() => {
        if (primary.length) fit();
        else count = 0;
    });
    $effect(() => {
        if (open) {
            positionPopup();
            popup.showPopover();
        }
        else popup.hidePopover();
    });
    onMount(() => {
        const observer = new ResizeObserver(() => {
            fit();
            if (open) positionPopup();
        });
        observer.observe(area);
        observer.observe(area.parentElement!);
        observer.observe(measure);
        const reposition = (): void => {
            if (open) positionPopup();
        };
        window.addEventListener("scroll", reposition, true);
        return () => {
            observer.disconnect();
            window.removeEventListener("scroll", reposition, true);
        };
    });
</script>