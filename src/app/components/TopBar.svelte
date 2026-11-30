<svelte:window onkeydowncapture={switchWithKey} />
<header class="topbar">
    <div class="topbar-left">
        <img class="brand" src="./groundwork.svg" alt="">
        <h1>Groundwork</h1>
        <nav class="menu-bar" aria-label="菜单栏" bind:this={bar}>
            {#each menuIds as id, index (id)}
                <button id={"menu-" + id} class:active={open === id} aria-haspopup="menu" aria-expanded={open === id}
                    bind:this={buttons[index]} onpointerdown={preserveInput} onmouseenter={() => {
                        if (open && open !== id) openMenu(id, true);
                    }} onclick={event => {
                        if (open === id) close();
                        else openMenu(id, event.detail > 0);
                    }} onkeydown={event => openWithKey(event, id)}>{menuNames[id]}</button>
            {/each}
        </nav>
    </div>
    <div class="file-info">
        {#if editor.project}
            <i id="dirty-dot" class="dot" class:dirty={editor.saveState === "未保存"} class:saving={editor.saveState === "正在保存"}
                class:danger={editor.saveState === "保存失败"} role="img" aria-label={editor.saveState}></i>
        {/if}
        <span id="filename" data-tip={editor.filename}>{editor.filename}</span>
    </div>
    <div class="header-actions">
        <button class="icon-button" id="undo" data-tip="撤销" aria-label="撤销" disabled={editor.busy || !editor.canUndo} onclick={() => editor.navigate(false)}><Icon name="undo" /></button>
        <button class="icon-button" id="redo" data-tip="重做" aria-label="重做" disabled={editor.busy || !editor.canRedo} onclick={() => editor.navigate(true)}><Icon name="redo" /></button>
    </div>
</header>
{#if open}
    {#key open}
        <Menu label={menuNames[open]} variant="topbar-menu" anchor={buttons[menuIds.indexOf(open)]} trigger={bar} {openingKey}
            {pointerOpened} {close} groups={menus[open]} {choose} keyboardTarget={retainedInput} preserveFocus={!!retainedInput} focusFirst />
    {/key}
{/if}
{#if grayscale}<FieldImageDialog {editor} close={() => grayscale = false} />{/if}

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
    .topbar-left, .menu-bar, .header-actions, .file-info { display: flex; align-items: center; }
    .topbar-left, .file-info { gap: var(--space-2); }
    .brand { width: var(--icon-button); height: var(--icon-button); flex: none; }
    .menu-bar { margin-inline-start: var(--space-1); }
    .menu-bar button { padding-inline: var(--space-2); border: 0; background: transparent; white-space: nowrap; }
    .menu-bar button:hover { background: var(--bg-hover); }
    .menu-bar button.active { background: var(--bg-selected); }
    .file-info { min-width: 0; color: var(--text-secondary); font-size: var(--text-sm); }
    .dot { width: 6px; height: 6px; background: var(--accent); border-radius: var(--radius-round); display: inline-block; flex: none; }
    .dot.dirty { background: var(--warning); }
    .dot.saving { background: var(--text-secondary); }
    .dot.danger { background: var(--danger); }
    #filename { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .header-actions { justify-self: end; gap: var(--space-1); }
    :global(.topbar-menu) { min-width: max-content; }
    :global(.topbar-menu button) { column-gap: var(--space-6); }
    @media (max-width: 400px) {
        .topbar h1 { display: none; }
    }
</style>

<script lang="ts">
    import { flushSync } from "svelte";
    import { composingKey } from "../state/numbers.ts";
    import { isEditableText } from "../state/pendingInput.ts";
    import { menuDirection } from "../state/popup.ts";
    import { type Appearance } from "../state/theme.ts";
    import * as session from "../state/session.svelte.ts";
    import FieldImageDialog from "./FieldImageDialog.svelte";
    import Icon from "./Icon.svelte";
    import Menu, { type MenuItem } from "./Menu.svelte";

    let { editor, appearance, chooseAppearance }: {
        editor: session.Editor; appearance: Appearance; chooseAppearance: (value: Appearance) => void;
    } = $props();
    const menuIds = ["file", "edit", "view"] as const;
    type MenuId = typeof menuIds[number];
    type Command = MenuItem & { run: () => void };
    type Groups = { title?: string; items: Command[] }[];
    const menuNames = { file: "文件", edit: "编辑", view: "视图" };
    const appearances = { system: "跟随系统", light: "浅色", dark: "深色" };
    const { userAgentData, platform } = navigator as Navigator & { userAgentData?: { platform?: string } };
    const mac = /mac/i.test(userAgentData?.platform || platform);
    const shortcut = (key: string, shift = false) => mac ? (shift ? "⇧⌘" : "⌘") + key : "Ctrl+" + (shift ? "Shift+" : "") + key;

    const buttons = $state<HTMLButtonElement[]>([]);
    let bar = $state<HTMLElement>(null!);
    let open = $state<MenuId | null>(null), openingKey = $state<string>();
    let pointerOpened = $state(false), retainedInput = $state<HTMLElement>();
    let grayscale = $state(false);

    let unavailable = $derived(editor.busy || !editor.files.supported), noProject = $derived(unavailable || !editor.project);
    let undoDisabled = $derived(editor.busy || !editor.canUndo), redoDisabled = $derived(editor.busy || !editor.canRedo);
    let menus: Record<MenuId, Groups> = $derived({
        file: [{ items: [
            { id: "new", name: "新建", disabled: unavailable, run: () => editor.files.choose("new") },
            { id: "open", name: "打开…", reading: shortcut("O"), disabled: unavailable, run: () => editor.files.choose("open") },
            { id: "save", name: "保存", reading: shortcut("S"), disabled: noProject, run: () => editor.files.save() },
            { id: "save-as", name: "另存为…", reading: shortcut("S", true), disabled: noProject, run: () => editor.files.save(true) }
        ] }, { title: "导出", items: [
            { id: "export", name: "导出包（.zip）…", disabled: noProject, run: () => editor.files.export() },
            { id: "grayscale", name: "灰度图（.png）…", disabled: noProject, run: () => grayscale = true },
            { id: "relief", name: "晕渲图（.png）…", disabled: noProject, run: () => editor.files.export({ kind: "relief" }) }
        ] }],
        edit: [{ items: [
            { id: "undo", name: "撤销", reading: shortcut("Z"), disabled: undoDisabled, run: () => editor.navigate(false) },
            { id: "redo", name: "重做", reading: shortcut("Z", true), disabled: redoDisabled, run: () => editor.navigate(true) }
        ] }],
        view: [{ title: "外观", items: (Object.keys(appearances) as Appearance[]).map(id => ({
            id, name: appearances[id], selected: id === appearance, run: () => chooseAppearance(id)
        })) }]
    });

    function preserveInput(event: PointerEvent) {
        if (event.button === 0 && isEditableText(document.activeElement)) event.preventDefault();
    }
    function openMenu(id: MenuId, byPointer: boolean, key?: string) {
        const focused = document.activeElement;
        retainedInput = byPointer && focused instanceof HTMLElement && isEditableText(focused) ? focused : undefined;
        pointerOpened = byPointer;
        openingKey = key;
        open = id;
    }
    function close(focus = false, event?: KeyboardEvent) {
        event?.stopPropagation();
        const index = open ? menuIds.indexOf(open) : -1;
        open = null;
        retainedInput = undefined;
        if (focus && index >= 0) buttons[index].focus({ preventScroll: true });
    }
    function openWithKey(event: KeyboardEvent, id: MenuId) {
        if (composingKey(event) || !(menuDirection(event) || event.key === "Enter" || event.key === " ")) return;
        event.preventDefault();
        if (open === id && (event.key === "Enter" || event.key === " ")) close(true);
        else if (open !== id) openMenu(id, false, event.key);
    }
    function switchWithKey(event: KeyboardEvent) {
        if (!open || composingKey(event) || !(event.target instanceof Element) ||
            !(bar.contains(event.target) || event.target.closest(".topbar-menu") || event.target === retainedInput)) return;
        const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        if (direction) {
            event.preventDefault();
            event.stopPropagation();
            openMenu(menuIds[(menuIds.indexOf(open) + direction + menuIds.length) % menuIds.length], false);
        }
    }
    function choose(id: string) {
        if (!open) return;
        const command = menus[open].flatMap(group => group.items).find(item => item.id === id);
        if (!command || command.disabled) return;
        flushSync(() => close(!retainedInput));
        command.run();
    }
</script>