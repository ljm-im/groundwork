<svelte:window onkeydowncapture={keyboard} />
<div
    class={"popup menu " + variant}
    role="listbox"
    tabindex="-1"
    aria-label={label}
    popover="manual"
    bind:this={list}
    use:placePopup={{ anchor, trigger, close, viewport }}
    onpointerdown={e => {
        if (keyboardTarget) e.preventDefault();
    }}
>
    {#if back}
        <button class="ref-back" role="option" aria-selected={current === backId} onclick={back}>
            <Icon name="chevronLeft" />{i18n.t("common.back")}
        </button>
    {/if}
    {#each groups as group, index (index)}
        <div class="menu-group" role={group.title ? "group" : undefined} aria-label={group.title}>
            {#if group.title}<div class="group-name" aria-hidden="true">{group.title}</div>{/if}
            {#each group.items as item (item.id)}
                <button
                    role="option"
                    aria-selected={inputNavigation ? current === item.id : !!item.selected}
                    disabled={item.disabled}
                    data-option={item.id}
                    onmouseenter={() => {
                        if (inputNavigation) active = item.id;
                        hover?.(item.id);
                    }}
                    onmouseleave={() => hover?.()}
                    onclick={() => choose(item.id)}
                >
                    {#if item.icon}<Icon name={item.icon} builtin={item.builtin} />{/if}
                    {#if singleLine}<span class="option-name">{item.name}</span>{:else}{item.name}{/if}
                    {#if item.reading}<small class="menu-reading">{item.reading}</small>{/if}
                    {#if item.branch}<span class="sub-arrow"><Icon name="chevronRight" /></span>{/if}
                </button>
            {/each}
        </div>
    {/each}
    {#if !items.length && empty}<EmptyState search={searching} text={empty} />{/if}
</div>


<style>
    .option-name {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
</style>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { onMount, tick } from "svelte";
    import { composingKey } from "../state/numbers.ts";
    import { focusPopupButton, focusPopupOnOpen, menuDirection, movePopupButton, placePopup, popupButtons } from "../state/popup.ts";
    import EmptyState from "./EmptyState.svelte";
    import Icon, { type IconName } from "./Icon.svelte";

    type Choice = {
        id: string;
        name: string;
        reading?: string;
        icon?: IconName;
        builtin?: boolean;
        selected?: boolean;
        disabled?: boolean;
        branch?: boolean;
    };

    type Props = {
        label: string;
        groups: {
            title?: string;
            items: readonly Choice[];
        }[];
        choose: (id: string) => void;
        close: (focus?: boolean, event?: KeyboardEvent) => void;
        variant: string;
        anchor: HTMLElement;
        trigger?: HTMLElement;
        viewport?: boolean;
        keyboardTarget?: HTMLElement;
        back?: () => void;
        searching?: boolean;
        openingKey?: string;
        pointerOpened?: boolean;
        singleLine?: boolean;
        hover?: (id?: string) => void;
        empty?: string;
    };

    let {
        label,
        groups,
        choose,
        close,
        variant,
        anchor,
        trigger,
        viewport = false,
        keyboardTarget,
        back,
        searching = false,
        openingKey,
        pointerOpened = false,
        singleLine = false,
        hover,
        empty
    }: Props = $props();
    let list: HTMLElement;
    let inputNavigation = $derived(!!keyboardTarget && !pointerOpened);
    let items = $derived(groups.flatMap(group => group.items));
    let enabled = $derived(items.filter(item => !item.disabled));
    let selected = $derived(enabled.find(item => item.selected)?.id);
    const backId = "";
    let active = $state<string>();
    let current = $derived(enabled.some(item => item.id === active) || back && active === backId ? active :
        selected ?? enabled[0]?.id ?? (back ? backId : undefined));

    function itemButton(targets: HTMLButtonElement[], id: string | undefined): HTMLButtonElement | undefined {
        if (id === undefined) return;
        return targets.find(button => id === backId ? button.classList.contains("ref-back") : button.dataset.option === id);
    }
    onMount(() => {
        if (!inputNavigation) void tick().then(() => focusPopupOnOpen(list, pointerOpened, openingKey));
    });
    function keyboard(e: KeyboardEvent): void {
        if (composingKey(e)) return;
        if (e.key === "Escape") {
            e.preventDefault();
            close(true, e);
            return;
        }
        if (e.target !== anchor && e.target !== trigger && e.target !== keyboardTarget && !(e.target instanceof Node && list?.contains(e.target))) return;
        const targets = popupButtons(list), currentButton = itemButton(targets, current);
        if (inputNavigation && e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            currentButton?.click();
            return;
        }
        if (!menuDirection(e) || !targets.length) return;
        e.preventDefault();
        e.stopPropagation();
        const focused = inputNavigation ? currentButton : targets.find(button => button === document.activeElement);
        const button = pointerOpened && !focused && (e.key === "ArrowDown" || e.key === "ArrowUp") ?
            itemButton(targets, selected) ?? (e.key === "ArrowDown" ? targets[0] : targets.at(-1)) :
                movePopupButton(targets, focused, e.key, currentButton);
        if (!button) return;
        if (inputNavigation) {
            active = button.dataset.option ?? backId;
            button.scrollIntoView({ block: "nearest" });
        }
        else focusPopupButton(list, button, pointerOpened);
    }
</script>