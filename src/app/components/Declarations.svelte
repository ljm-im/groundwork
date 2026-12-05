{#if !properties}
    <Part title={i18n.t("variables.numericGroup")}>
        {#snippet actions()}
            <AddButton
                label={i18n.t("variables.newNumeric")}
                attributes={{ "data-add": "input" }}
                action={() => editor.addDeclaration("input")}
            />
        {/snippet}
        {#each inputs as id (id)}
            {@const v = d.inputs[id]}
            {@const name = declarationName(d, "input", id)!}
            {@const builtin = isBuiltin("input", id)}
            <ListRow
                icon="inputs"
                name={name}
                {builtin}
                actionsWidth="55%"
                attributes={{ "data-select-input": id }}
                selected={editor.rowSelected("input", id)}
                select={event => editor.selectRow("input", id, event, visibleRows)}
                onmenu={!builtin || editor.selectionPaths.length > 1 ? event => editor.openMenu({ kind: "input", id }, event) : undefined}
            >
                {#snippet actions()}
                    <div data-input={id}><NumberInput
                        {editor}
                        label={name}
                        address={["inputs", id, "value"]}
                        self={"input:" + id}
                        range={v.range}
                        step={v.range[2]}
                        compact
                        namedInput
                    /></div>
                {/snippet}
            </ListRow>
        {:else}<EmptyState search />{/each}
    </Part>
    <Part title={i18n.t("common.field")}>
        {#snippet actions()}
            <AddButton
                label={i18n.t("variables.newField")}
                attributes={{ "data-add": "field" }}
                action={() => editor.addDeclaration("field")}
            />
        {/snippet}
        {#each fields as id (id)}
            {@const builtin = isBuiltin("field", id)}
            <ListRow
                icon="field"
                name={declarationName(d, "field", id)!}
                {builtin}
                attributes={{ "data-select-field": id }}
                selected={editor.rowSelected("field", id)}
                select={event => editor.selectRow("field", id, event, visibleRows)}
                onmenu={!builtin || editor.selectionPaths.length > 1 ? event => editor.openMenu({ kind: "field", id }, event) : undefined}
            />
        {:else}<EmptyState search />{/each}
    </Part>
    <Part title={i18n.t("common.geometry")}>
        {#snippet actions()}
            <AddButton
                label={i18n.t("variables.newGeometry")}
                attributes={{ "data-add": "geometry" }}
                options={geometryTools}
                active={geometryTools.some(({ id }) => editor.toolActive(id))}
                choose={id => editor.addGeometry(id as GeometryTool)}
            />
        {/snippet}
        {#each geometries as [id, item] (id)}
            {@const target = { kind: "geometry" as const, id }}
            <ListRow
                icon={geometryIcon(item)}
                name={item.label}
                attributes={{ "data-select-geometry": id }}
                selected={editor.rowSelected("geometry", id)}
                select={event => editor.selectRow("geometry", id, event, visibleRows)}
                onmenu={event => editor.openMenu(target, event)}
                onmouseenter={() => editor.hoverSelection(target)}
                onmouseleave={() => editor.hoverSelection()}
            />
        {:else}{#if eligibleGeometry.length && editor.variableFilter.trim()}<EmptyState search />{/if}{/each}
    </Part>
{:else if h?.kind === "input" || h?.kind === "field"}
    {@const variable = h.kind === "input"}
    {@const table = variable ? "inputs" : "fields"}
    {@const name = declarationName(d, h.kind, h.id)}
    {#if name !== undefined}
        {@const builtin = isBuiltin(h.kind, h.id)}
        <PropertyPane {editor}>
            {#snippet title()}
                <PropertyTitle
                    {name}
                    category={variable ? i18n.t("variables.numeric") : i18n.t("common.field")}
                    icon={variable ? "inputs" : "field"}
                    label={variable ? i18n.t("variables.numericName") : i18n.t("variables.fieldName")}
                    {builtin}
                    rename={!builtin ? name => editor.edit(d => {
                        d[table][h!.id].label = name;
                    }) : undefined}
                    remove={builtin ? undefined : () => editor.removeSelected()}
                />
            {/snippet}
            {#if variable}
                {@const v = d.inputs[h!.id]}
                <Part>
                    <NumberInput
                        {editor}
                        label={i18n.t("common.currentValue")}
                        address={[table, h!.id, "value"]}
                        self={"input:" + h!.id}
                        range={v.range}
                        step={v.range[2]}
                    />
                </Part>
                <Part title={i18n.t("common.range")}>
                    {#each [i18n.t("variables.minimum"), i18n.t("variables.maximum"), i18n.t("variables.step")] as label, i (label)}
                        <NumberInput
                            {editor}
                            {label}
                            address={[table, h!.id, "range", i]}
                            kind="literal"
                            step={v.range[2]}
                            inputStep={i === 2}
                        />
                    {/each}
                </Part>
            {:else}
                {@const f = fieldSettings(d.fields, h.id)!}
                {@const precision = fieldPrecision(f)}
                <Part>
                    <FieldRow label={i18n.t("common.unit")} readOnlyValue={builtin ? f.unit ?? "" : undefined}>
                        <input
                            class="input-box"
                            aria-label={i18n.t("common.unit")}
                            value={f.unit ?? ""}
                            use:pendingInput={input => commitUnit(h!.id, input.value)}
                            onchange={e => commitUnit(h!.id, e.currentTarget.value)}
                        />
                    </FieldRow>
                    {#if builtin}
                        <FieldRow
                            label={i18n.t("common.precision")}
                            unit={f.unit}
                            readOnlyValue={displayValue(precision, precision)}
                        />
                    {:else}
                        <NumberInput
                            {editor}
                            label={i18n.t("common.precision")}
                            unit={f.unit}
                            address={["fields", h.id, "precision"]}
                            kind="literal"
                            step={precision}
                            fallback={defaultFieldPrecision}
                            inputStep
                        />
                    {/if}
                </Part>
            {/if}
        </PropertyPane>
    {/if}
{/if}


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { declarationName } from "../state/declarations.ts";
    import * as session from "../state/session.svelte.ts";
    import { defaultFieldPrecision, fieldIds, fieldPrecision, fieldSettings, inputIds, isBuiltin } from "../../core/design/defaults.ts";
    import { displayValue } from "../../core/design/display.ts";
    import { geometryIcon, matchesSearch } from "../state/inspector.ts";
    import { pendingInput } from "../state/pendingInput.ts";
    import AddButton from "./AddButton.svelte";
    import ListRow from "./ListRow.svelte";
    import EmptyState from "./EmptyState.svelte";
    import Part from "./Part.svelte";
    import FieldRow from "./FieldRow.svelte";
    import PropertyPane from "./PropertyPane.svelte";
    import PropertyTitle from "./PropertyTitle.svelte";
    import NumberInput from "./NumberInput.svelte";
    let { editor, properties = false }: { editor: session.Editor; properties?: boolean } = $props();
    let d = $derived(editor.project.design), h = $derived(editor.selection);
    const matches = (name: string): boolean => matchesSearch(editor.variableFilter, name);
    let inputs = $derived(inputIds(d.inputs).filter(id => matches(declarationName(d, "input", id)!)));
    let fields = $derived(fieldIds(d.fields).filter(id => matches(declarationName(d, "field", id)!)));
    let eligibleGeometry = $derived(Object.entries(d.geometry).filter(([, item]) => item.independent));
    let geometries = $derived(eligibleGeometry.filter(([, item]) => matches(item.label)));
    let visibleRows = $derived([
        ...inputs.map(id => ({ kind: "input" as const, id })),
        ...fields.map(id => ({ kind: "field" as const, id })),
        ...geometries.map(([id]) => ({ kind: "geometry" as const, id }))
    ]);
    const geometryTools = [{ id: "geometryPoint", name: i18n.t("common.point"), icon: "point" }, { id: "geometryCurve", name: i18n.t("common.curve"), icon: "curve" },
        { id: "geometryClosed", name: i18n.t("common.closedCurve"), icon: "closedPath" }] as const;
    type GeometryTool = typeof geometryTools[number]["id"];
    function commitUnit(id: string, text: string): void {
        const unit = text.trim();
        if (unit === (d.fields[id].unit ?? "")) return;
        editor.edit(d => {
            if (unit) d.fields[id].unit = unit;
            else delete d.fields[id].unit;
        });
    }
</script>