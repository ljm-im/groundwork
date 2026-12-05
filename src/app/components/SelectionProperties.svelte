<PropertyPane {editor}>
    {#snippet title()}
        <PropertyTitle
            icon={words.icon}
            name={words.title}
            category={words.title}
            disabled={editor.selectedGeoDisabled}
            toggleLabel={editor.selectedGeoDisabled ? words.enable : words.disable}
            toggle={type === "geoNode" ? () => editor.toggleSelectedGeo() : undefined}
            copyLabel={words.copy}
            removeLabel={words.remove}
            copy={editor.canCopySelected ? () => editor.copySelected() : undefined}
            remove={editor.canRemoveSelected ? () => editor.removeSelected() : undefined}
        />
    {/snippet}
    {#each rows as { path, name, icon } (path)}
        <ListRow
            {icon}
            {name}
            attributes={{ "data-selection-item": "" }}
            select={() => editor.selectPath(path)}
            onmenu={event => editor.openSelectionMenu(path, event)}
            onmouseenter={() => editor.hoverSelectionPath(path, undefined, true)}
            onmouseleave={() => editor.hoverSelection()}
        />
    {/each}
</PropertyPane>


<script lang="ts">
    import * as session from "../state/session.svelte.ts";
    import { type SelectionType } from "../../core/edit/selection.ts";
    import { selectionRows, selectionText } from "../state/selectionText.ts";
    import ListRow from "./ListRow.svelte";
    import PropertyPane from "./PropertyPane.svelte";
    import PropertyTitle from "./PropertyTitle.svelte";

    let { editor, type }: { editor: session.Editor; type: SelectionType } = $props();
    let words = $derived(selectionText(type, editor.selectionPaths.length));
    let rows = $derived(selectionRows(editor.project.design, editor.curves, editor.selectionPaths, type));
</script>