{#if mark}
    <PropertyPane {editor}>
        {#snippet title()}
            <PropertyTitle
                name={mark.label}
                category={mark.kind === "scale" ? i18n.t("marks.scale") : i18n.t("marks.text")}
                icon={markIcon[mark.kind]}
                rename={label => editor.edit(d => {
                    d.marks[index].label = label;
                })}
                copy={() => editor.copyMark(mark!.id)}
                remove={() => editor.removeSelected()}
            />
        {/snippet}
        <Part>
            <PropertySelect
                label={i18n.t("marks.follow")}
                value={mark!.follow}
                options={follows}
                choose={value => editor.setMarkFollow(mark!.id, value as MarkFollow)}
            />
            {#if mark.follow === "map"}
                <PointInput {editor} label={i18n.t("common.position")} />
                {#if mark.kind === "text"}
                    <CheckboxRow
                        label={i18n.t("common.fieldValue")}
                        checked={mark.showValue ?? false}
                        change={visible => {
                            editor.edit(d => {
                                const m = d.marks[index];
                                if (m.kind !== "text") return;
                                if (visible) m.showValue = true;
                                else delete m.showValue;
                            });
                        }}
                    />
                {:else}
                    <NumberInput
                        {editor}
                        label={i18n.t(markParameters.scale.label)}
                        unit={markParameters.scale.unit}
                        step={markParameters.scale.step}
                        address={["marks", index, ...markParameters.scale.key]}
                        self={"mark:" + mark!.id + ".length"}
                    />
                {/if}
            {/if}
        </Part>
    </PropertyPane>
{:else}
    {#each filtered as item (item.kind + ":" + item.id)}
        <ListRow
            name={item.label}
            icon={item.icon}
            attributes={item.kind === "mark" ? { "data-mark": item.id } : { "data-section": item.id }}
            selected={editor.selection?.kind === item.kind && editor.selection.id === item.id}
            select={() => editor.focus(item.kind, item.id)}
            onmenu={event => editor.openMenu({ kind: item.kind, id: item.id }, event)}
            onmouseenter={() => editor.hoverSelection({ kind: item.kind, id: item.id })}
            onmouseleave={() => editor.hoverSelection()}
        >
            {#snippet detail()}<small class="list-detail">{item.detail}</small>{/snippet}
        </ListRow>
    {:else}<EmptyState search={items.length > 0 && !!editor.markFilter.trim()} text={i18n.t("marks.noMarks")} />{/each}
{/if}


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import { markParameters } from "../../core/design/functionTable.ts";
    import { type MarkFollow } from "../../core/design/v5.ts";
    import { matchesSearch } from "../state/inspector.ts";
    import PropertySelect from "./PropertySelect.svelte";
    import CheckboxRow from "./CheckboxRow.svelte";
    import PointInput from "./PointInput.svelte";
    import ListRow from "./ListRow.svelte";
    import EmptyState from "./EmptyState.svelte";
    import PropertyPane from "./PropertyPane.svelte";
    import PropertyTitle from "./PropertyTitle.svelte";
    import Part from "./Part.svelte";
    import NumberInput from "./NumberInput.svelte";

    let { editor, properties = false }: { editor: session.Editor; properties?: boolean } = $props();
    const follows = [{ id: "screen", name: i18n.t("marks.screen") }, { id: "map", name: i18n.t("marks.map") }];
    const markIcon = { scale: "scaleMark", text: "textMark" } as const;
    let marks = $derived(editor.project.design.marks);
    let items = $derived([
        ...marks.map(m => ({ id: m.id, label: m.label, kind: "mark" as const, icon: markIcon[m.kind], detail: m.kind === "scale" ? i18n.t("marks.scale") : i18n.t("marks.text") })),
        ...editor.project.design.sections.map(s => ({ id: s.id, label: s.label, kind: "section" as const, icon: "sectionMark" as const, detail: i18n.t("common.section") }))
    ]);
    let filtered = $derived(items.filter(item => matchesSearch(editor.markFilter, item.label, item.detail)));
    let index = $derived(properties ? marks.findIndex(m => m.id === editor.selection?.id) : -1);
    let mark = $derived(marks[index]);
</script>