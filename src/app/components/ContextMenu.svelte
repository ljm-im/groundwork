{#if menu && columns.length}
    {#key menu}
        <Menu
            label={i18n.t("contextMenu.label")}
            variant="context-menu"
            point={menu}
            surface={menu.map ? editor.map.canvas : undefined}
            {columns}
            pointerOpened={menu.pointerOpened}
            close={() => editor.menu = null}
            choose={choose}
        />
    {/key}
{/if}


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import { contextMenuColumns, issueMenuColumns, selectionMenuColumns } from "../state/contextMenu.ts";
    import Menu from "./Menu.svelte";

    let { editor }: { editor: session.Editor } = $props();
    let menu = $derived(editor.menu);
    let page = $derived(editor.geometryPage);
    let linkedNode = $derived(page?.point && "node" in page.point && editor.vertex ? { id: page.id, control: editor.vertex } : undefined);
    let columns = $derived(menu?.issue ? issueMenuColumns(menu.issue) :
        menu && editor.selectionPaths.length > 1 && editor.selectionType ?
            selectionMenuColumns(editor.selectionType, editor.selectionPaths.length, editor.canCopySelected, editor.canRemoveSelected, editor.selectedGeoDisabled) :
            menu && editor.selection ? contextMenuColumns(editor.project.resolved, editor.selection, !!menu.map, menu.control, linkedNode) : []);
    function choose(id: string): void {
        const action = columns.flat().flatMap(group => group.items).find(item => item.id === id);
        editor.menu = null;
        action?.run(editor);
    }
</script>