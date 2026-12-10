{#each rows as { id, label, type, category } (id)}
    <ListRow
        name={label}
        icon={type}
        attributes={{ "data-element": id }}
        selected={editor.rowSelected("element", id)}
        select={event => editor.selectRow("element", id, event, rows)}
        onmenu={event => editor.openMenu({ kind: "element", id }, event)}
        onmouseenter={() => editor.hoverSelection({ kind: "element", id })}
        onmouseleave={() => editor.hoverSelection()}
    >
        {#snippet detail()}<small class="list-detail">{category}</small>{/snippet}
    </ListRow>
{:else}
    <EmptyState search={elements.length > 0 && !!editor.objectFilter.trim()} text={i18n.t("objects.empty")} />
{/each}


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import { matchesSearch } from "../state/inspector.ts";
    import EmptyState from "./EmptyState.svelte";
    import ListRow from "./ListRow.svelte";

    let { editor }: { editor: session.Editor } = $props();
    const categories = { road: i18n.t("objects.road"), building: i18n.t("objects.building") };
    let elements = $derived(editor.project.design.elements);
    let rows = $derived(elements.map(({ id, label, object: { type } }) => ({ kind: "element" as const, id, label, type, category: categories[type] }))
        .filter(({ label, category }) => matchesSearch(editor.objectFilter, label, category)));
</script>