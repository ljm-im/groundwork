<svelte:window onkeydowncapture={keyboard} />
<div
    class={"popup menu " + variant}
    role="menu"
    tabindex="-1"
    aria-label={label}
    popover="manual"
    bind:this={menu}
    use:placePopup={placement}
    onpointerdown={e => {
        if (preserveFocus) e.preventDefault();
    }}
>
    <div class="menu-columns">
        {#each menuColumns as column, col (col)}
            {#if col > 0}<div class="menu-separator" aria-hidden="true"></div>{/if}
            <div class="menu-column">
                {#each column as group, index (index)}
                    <div class="menu-group" role={group.title ? "group" : undefined} aria-label={group.title}>
                        {#if group.title}<div class="group-name" aria-hidden="true">{group.title}</div>{/if}
                        {#each group.items as item (item.id)}
                            <button
                                role={item.selected === undefined ? "menuitem" : "menuitemradio"}
                                aria-checked={item.selected}
                                class:danger={item.danger}
                                disabled={item.disabled}
                                data-option={item.id}
                                onclick={() => choose(item.id)}
                            >
                                {#if item.icon}<Icon name={item.icon} builtin={item.builtin} />{/if}
                                {item.name}
                                {#if item.reading}<small class="menu-reading">{item.reading}</small>{/if}
                                {#if item.branch}<span class="sub-arrow"><Icon name="chevronRight" /></span>{/if}
                            </button>
                        {/each}
                    </div>
                {/each}
            </div>
        {/each}
    </div>
</div>


<style>
    .creation-menu {
        min-width: calc(var(--name-w) + 2 * var(--space-3));
        max-width: calc(100vw - var(--space-2));
    }
    .context-menu {
        width: max-content;
        max-width: calc(100vw - 32px);
    }
    .context-menu .menu-columns {
        display: flex;
        align-items: flex-start;
    }
    .context-menu .menu-column {
        flex: none;
        width: max-content;
        max-width: 100%;
    }
    .context-menu .menu-column button {
        white-space: nowrap;
    }
    .menu-separator {
        flex: none;
        align-self: stretch;
        width: 1px;
        background: var(--border);
    }
    .context-menu:global(.stacked) .menu-columns {
        flex-direction: column;
    }
    .context-menu:global(.stacked) .menu-separator {
        width: auto;
        height: 1px;
        margin: var(--space-1) var(--space-2);
    }
</style>


<script module lang="ts">
    import { type IconName } from "./Icon.svelte";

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
    export type MenuGroup = {
        title?: string;
        items: readonly MenuItem[];
    };
</script>


<script lang="ts">
    import { onMount, tick } from "svelte";
    import { composingKey } from "../state/numbers.ts";
    import { focusPopupButton, focusPopupOnOpen, menuDirection, movePopupButton, placePopup, popupButtons } from "../state/popup.ts";
    import Icon from "./Icon.svelte";

    type Props = {
        label: string;
        groups?: MenuGroup[];
        columns?: MenuGroup[][];
        choose: (id: string) => void;
        close: (focus?: boolean, event?: KeyboardEvent) => void;
        variant: string;
        anchor?: HTMLElement;
        trigger?: HTMLElement;
        point?: {
            x: number;
            y: number;
        };
        surface?: HTMLElement;
        viewport?: boolean;
        openingKey?: string;
        pointerOpened?: boolean;
        preserveFocus?: boolean;
        focusFirst?: boolean;
    };

    let {
        label,
        groups = [],
        columns,
        choose,
        close,
        variant,
        anchor,
        trigger,
        point,
        surface,
        viewport = false,
        openingKey,
        pointerOpened = false,
        preserveFocus = false,
        focusFirst = false
    }: Props = $props();
    let menu: HTMLElement;
    let placement = $derived(point ? { point, close, surface } : { anchor: anchor!, trigger, close, viewport });
    let menuColumns = $derived(columns ?? [groups]);

    onMount(() => {
        if (!preserveFocus) void tick().then(() => focusPopupOnOpen(menu, pointerOpened, openingKey, focusFirst));
    });
    function keyboard(e: KeyboardEvent): void {
        if (composingKey(e)) return;
        if (e.key === "Escape") {
            e.preventDefault();
            close(true, e);
            return;
        }
        if (e.target !== anchor && e.target !== trigger && !(e.target instanceof Node && menu?.contains(e.target))) return;
        const targets = popupButtons(menu);
        const horizontal = menuColumns.length === 2 && (e.key === "ArrowLeft" || e.key === "ArrowRight");
        if ((!horizontal && !menuDirection(e)) || !targets.length) return;
        e.preventDefault();
        e.stopPropagation();
        const focused = targets.find(button => button === document.activeElement);
        const selected = targets.find(button => button.getAttribute("aria-checked") === "true");
        let button: HTMLButtonElement | undefined;
        if (pointerOpened && !focused && (e.key === "ArrowDown" || e.key === "ArrowUp"))
            button = selected ?? (e.key === "ArrowDown" ? targets[0] : targets.at(-1));
        else if (menuColumns.length === 2) {
            const columns = [...menu.querySelectorAll(".menu-column")];
            const column = focused?.closest(".menu-column") ?? columns[0], index = columns.indexOf(column);
            if (horizontal) {
                const next = columns[index + (e.key === "ArrowRight" ? 1 : -1)];
                if (!next) return;
                const y = focused && column.contains(focused) ? columnY(focused, column) : 0;
                let distance = Infinity;
                for (const candidate of targets.filter(target => next.contains(target))) {
                    const gap = Math.abs(columnY(candidate, next) - y);
                    if (gap < distance) {
                        button = candidate;
                        distance = gap;
                    }
                }
            }
            else button = movePopupButton(targets.filter(target => column.contains(target)), focused, e.key, selected);
        }
        else button = movePopupButton(targets, focused, e.key, selected);
        if (button) focusPopupButton(menu, button, !!point || pointerOpened);
    }
    function columnY(button: HTMLButtonElement, column: Element): number {
        const box = button.getBoundingClientRect();
        return box.top + box.height / 2 - column.getBoundingClientRect().top;
    }
</script>