{#each rows as { id, label } (id)}
    <ListRow
        name={label}
        icon="road"
        attributes={{ "data-element": id }}
        selected={editor.rowSelected("element", id)}
        select={event => editor.selectRow("element", id, event, rows)}
        onmenu={event => editor.openMenu({ kind: "element", id }, event)}
        onmouseenter={() => editor.hoverSelection({ kind: "element", id })}
        onmouseleave={() => editor.hoverSelection()}
    >
        {#snippet detail()}<small class="list-detail">{road}</small>{/snippet}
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
    const road = i18n.t("objects.road");
    let elements = $derived(editor.project.design.elements);
    let rows = $derived(elements.filter(({ label }) => matchesSearch(editor.objectFilter, label, road))
        .map(({ id, label }) => ({ kind: "element" as const, id, label })));
</script>