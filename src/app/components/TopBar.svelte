<svelte:window onkeydowncapture={switchWithKey} />
<header class="topbar">
    <div class="topbar-left">
        <img class="brand" src="./groundwork.svg" alt="">
        <h1>Groundwork</h1>
        <nav class="menu-bar" aria-label={i18n.t("topBar.menuBar")} bind:this={bar}>
            {#each menuIds as id, index (id)}
                <button
                    id={"menu-" + id}
                    class:active={open === id}
                    aria-haspopup="menu"
                    aria-expanded={open === id}
                    bind:this={buttons[index]}
                    onpointerdown={preserveInput}
                    onmouseenter={() => {
                        if (open && open !== id) openMenu(id, true);
                    }}
                    onclick={event => {
                        if (open === id) close();
                        else openMenu(id, event.detail > 0);
                    }}
                    onkeydown={event => openWithKey(event, id)}
                >{menuNames[id]}</button>
            {/each}
        </nav>
    </div>
    <div class="file-info">
        {#if editor.project}
            <i
                id="dirty-dot"
                class="dot"
                class:dirty={editor.saveState === "dirty"}
                class:saving={editor.saveState === "saving"}
                class:danger={editor.saveState === "failed"}
                role="img"
                aria-label={i18n.t(saveStateLabels[editor.saveState])}
            ></i>
        {/if}
        <span id="filename" data-tip={editor.filename}>{editor.filename}</span>
    </div>
    <div class="header-actions">
        <button
            class="icon-button"
            id="undo"
            data-tip={i18n.t("topBar.undo")}
            aria-label={i18n.t("topBar.undo")}
            disabled={editor.busy || !editor.canUndo}
            onclick={() => editor.navigate(false)}
        ><Icon name="undo" /></button>
        <button
            class="icon-button"
            id="redo"
            data-tip={i18n.t("topBar.redo")}
            aria-label={i18n.t("topBar.redo")}
            disabled={editor.busy || !editor.canRedo}
            onclick={() => editor.navigate(true)}
        ><Icon name="redo" /></button>
    </div>
</header>
{#if open}
    {#key open}
        <Menu
            label={menuNames[open]}
            variant="topbar-menu"
            anchor={buttons[menuIds.indexOf(open)]}
            trigger={bar}
            {openingKey}
            {pointerOpened}
            {close}
            groups={menus[open]}
            {choose}
            preserveFocus={!!retainedInput}
            focusFirst
        />
    {/key}
{/if}
{#if grayscale}<FieldImageDialog {editor} close={() => grayscale = false} />{/if}
{#if about}<AboutDialog close={closeAbout} />{/if}


<style>
    .topbar {
        height: var(--topbar-h);
        display: grid;
        grid-template-columns: minmax(max-content, 1fr) minmax(0, max-content) minmax(max-content, 1fr);
        align-items: center;
        gap: var(--space-2);
        padding-inline: var(--space-3);
        border-bottom: 1px solid var(--border-region);
        background: var(--bg-sunken);
    }
    .topbar-left, .menu-bar, .header-actions, .file-info {
        display: flex;
        align-items: center;
    }
    .topbar-left, .file-info {
        gap: var(--space-2);
    }
    .brand {
        width: var(--icon-button);
        height: var(--icon-button);
        flex: none;
    }
    .menu-bar {
        margin-inline-start: var(--space-1);
    }
    .menu-bar button {
        padding-inline: var(--space-2);
        border: 0;
        background: transparent;
        white-space: nowrap;
    }
    .menu-bar button:hover {
        background: var(--bg-hover);
    }
    .menu-bar button.active {
        background: var(--bg-selected);
    }
    .file-info {
        min-width: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
    }
    .dot {
        width: 6px;
        height: 6px;
        background: var(--accent);
        border-radius: var(--radius-round);
        display: inline-block;
        flex: none;
    }
    .dot.dirty {
        background: var(--warning);
    }
    .dot.saving {
        background: var(--text-secondary);
    }
    .dot.danger {
        background: var(--danger);
    }
    #filename {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .header-actions {
        justify-self: end;
        gap: var(--space-1);
    }
    :global(.topbar-menu) {
        min-width: max-content;
    }
    :global(.topbar-menu button) {
        column-gap: var(--space-6);
    }
    @media (400px < width <= 480px) {
        .topbar {
            gap: var(--space-1);
            padding-inline: var(--space-2);
        }
        .topbar-left, .file-info {
            gap: var(--space-1);
        }
        .menu-bar {
            margin-inline-start: 0;
        }
        .menu-bar button {
            padding-inline: var(--space-1);
        }
    }
    @media (max-width: 400px) {
        .topbar h1 {
            display: none;
        }
    }
    @media (display-mode: window-controls-overlay) {
        :global(#app) {
            --overlay-topbar-h: calc(env(titlebar-area-height, var(--topbar-h)) + 1px);
        }
        .topbar {
            height: var(--overlay-topbar-h);
            container: topbar / inline-size;
            padding-left: calc(env(titlebar-area-x, 0px) + var(--space-3));
            padding-right: calc(max(0px, 100% - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100%)) + var(--space-3));
            -webkit-app-region: drag;
            app-region: drag;
        }
        .brand {
            width: min(var(--icon-button), calc(var(--overlay-topbar-h) - 1px - 2 * var(--space-1)));
            height: auto;
        }
        .menu-bar button {
            height: var(--control-h);
        }
        .menu-bar button, .header-actions button {
            min-height: 0;
            max-height: calc(var(--overlay-topbar-h) - 1px);
        }
        .menu-bar button, .header-actions button, #filename {
            -webkit-app-region: no-drag;
            app-region: no-drag;
        }
        @container topbar (max-width: 480px) {
            .topbar-left, .file-info {
                gap: var(--space-1);
            }
            .menu-bar {
                margin-inline-start: 0;
            }
            .menu-bar button {
                padding-inline: var(--space-1);
            }
        }
        @container topbar (max-width: 400px) {
            .topbar h1 {
                display: none;
            }
        }
    }
</style>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { flushSync } from "svelte";
    import { composingKey } from "../state/numbers.ts";
    import { isEditableText } from "../state/pendingInput.ts";
    import { redoShortcut, shortcut } from "../state/platform.ts";
    import { menuDirection } from "../state/popup.ts";
    import { type Appearance } from "../state/theme.ts";
    import * as session from "../state/session.svelte.ts";
    import AboutDialog from "./AboutDialog.svelte";
    import FieldImageDialog from "./FieldImageDialog.svelte";
    import Icon from "./Icon.svelte";
    import Menu, { type MenuItem } from "./Menu.svelte";

    type Props = {
        editor: session.Editor;
        appearance: Appearance;
        chooseAppearance: (value: Appearance) => void;
    };

    let { editor, appearance, chooseAppearance }: Props = $props();
    const saveStateLabels = { saved: "topBar.saved", dirty: "topBar.dirty", saving: "topBar.saving", failed: "topBar.failed" } as const;
    const menuIds = ["file", "edit", "view", "help"] as const;
    type MenuId = typeof menuIds[number];
    type Command = MenuItem & { run: () => void };
    type Groups = { title?: string; items: Command[] }[];
    const menuNames = { file: i18n.t("topBar.file"), edit: i18n.t("topBar.edit"), view: i18n.t("topBar.view"), help: i18n.t("topBar.help") };
    const appearances = { system: i18n.t("topBar.system"), light: i18n.t("topBar.light"), dark: i18n.t("topBar.dark") };

    const buttons = $state<HTMLButtonElement[]>([]);
    let bar = $state<HTMLElement>(null!);
    let open = $state<MenuId | null>(null), openingKey = $state<string>();
    let pointerOpened = $state(false), retainedInput = $state<HTMLElement>();
    let grayscale = $state(false), about = $state(false);

    let unavailable = $derived(editor.busy || !editor.files.supported), noProject = $derived(unavailable || !editor.project);
    let undoDisabled = $derived(editor.busy || !editor.canUndo), redoDisabled = $derived(editor.busy || !editor.canRedo);
    let menus: Record<MenuId, Groups> = $derived({
        file: [{ items: [
            { id: "new", name: i18n.t("common.new"), disabled: unavailable, run: () => editor.files.choose("new") },
            { id: "open", name: i18n.t("topBar.openFile"), reading: shortcut("O"), disabled: unavailable, run: () => editor.files.choose("open") },
            { id: "save", name: i18n.t("common.save"), reading: shortcut("S"), disabled: noProject, run: () => editor.files.save() },
            { id: "save-as", name: i18n.t("topBar.saveAs"), reading: shortcut("S", true), disabled: noProject, run: () => editor.files.save(true) }
        ] }, { title: i18n.t("common.export"), items: [
            { id: "export", name: i18n.t("topBar.materials"), disabled: noProject, run: () => editor.files.export() },
            { id: "grayscale", name: i18n.t("topBar.grayscale"), disabled: noProject, run: () => grayscale = true },
            { id: "relief", name: i18n.t("topBar.relief"), disabled: noProject, run: () => editor.files.export({ kind: "relief" }) }
        ] }],
        edit: [{ items: [
            { id: "undo", name: i18n.t("topBar.undo"), reading: shortcut("Z"), disabled: undoDisabled, run: () => editor.navigate(false) },
            { id: "redo", name: i18n.t("topBar.redo"), reading: redoShortcut, disabled: redoDisabled, run: () => editor.navigate(true) }
        ] }],
        view: [{ title: i18n.t("topBar.appearance"), items: (Object.keys(appearances) as Appearance[]).map(id => ({
            id, name: appearances[id], selected: id === appearance, run: () => chooseAppearance(id)
        })) }],
        help: [{ items: [{ id: "about", name: i18n.t("about.menuItem"), run: () => about = true }] }]
    });

    function closeAbout(): void {
        about = false;
        buttons[menuIds.indexOf("help")].focus({ preventScroll: true });
    }
    function preserveInput(event: PointerEvent): void {
        if (event.button === 0 && isEditableText(document.activeElement)) event.preventDefault();
    }
    function openMenu(id: MenuId, byPointer: boolean, key?: string): void {
        const focused = document.activeElement;
        retainedInput = byPointer && focused instanceof HTMLElement && isEditableText(focused) ? focused : undefined;
        pointerOpened = byPointer;
        openingKey = key;
        open = id;
    }
    function close(focus = false, event?: KeyboardEvent): void {
        event?.stopPropagation();
        const index = open ? menuIds.indexOf(open) : -1;
        open = null;
        retainedInput = undefined;
        if (focus && index >= 0) buttons[index].focus({ preventScroll: true });
    }
    function openWithKey(event: KeyboardEvent, id: MenuId): void {
        if (composingKey(event) || !(menuDirection(event) || event.key === "Enter" || event.key === " ")) return;
        event.preventDefault();
        if (open === id && (event.key === "Enter" || event.key === " ")) close(true);
        else if (open !== id) openMenu(id, false, event.key);
    }
    function switchWithKey(event: KeyboardEvent): void {
        if (!open || composingKey(event) || !(event.target instanceof Element) ||
            !(bar.contains(event.target) || event.target.closest(".topbar-menu") || event.target === retainedInput)) return;
        const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        if (direction) {
            event.preventDefault();
            event.stopPropagation();
            openMenu(menuIds[(menuIds.indexOf(open) + direction + menuIds.length) % menuIds.length], false);
        }
    }
    function choose(id: string): void {
        if (!open) return;
        const command = menus[open].flatMap(group => group.items).find(item => item.id === id);
        if (!command || command.disabled) return;
        flushSync(() => close(!retainedInput));
        command.run();
    }
</script>