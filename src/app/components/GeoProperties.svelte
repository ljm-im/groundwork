{#snippet param(address: Address)}
    <Parameter {editor} node={n} {address} />
{/snippet}
{#snippet curveInput(label: string, curve: ProfileCurve, index: number, holder: HolderLayer)}
    {@const slot = geometrySlot(d, n.id, index)!}
    {@const redrawLabel = i18n.t("common.selectOrRedraw", { name: i18n.t(placementRedrawLabel(slot)) })}
    <GeometryInput
        {label}
        active={holder.group === "shore" && editor.holderSelected("shore")}
        onclick={() => editor.openCurve(slot)}
        onmouseenter={() => editor.hoverHolder(holder.group, holder.index, true)}
        onmouseleave={clearHover}
        redraw={() => editor.pickOrRedrawCurve(slot.key, i18n.t(placementRedrawLabel(slot)))}
        {redrawLabel}
        redrawing={editor.curveToolActive(slot.key)}
        reference={{ editor, slot, name: index >= 0 && slot.holder?.label ? i18n.render(slot.holder.label) : label }}
    />
    {#if holder.group === "lines"}
        {@const source = editor.curves.holder(slot.holder!)}
        <CheckboxRow
            label={i18n.t(smoothIncrement.label)}
            checked={source.value.ease ?? smoothIncrement.default}
            change={ease => editor.setLineEase(slot.key, ease)}
        />
    {/if}
    {#if holder.group === "ridges" || holder.group === "valleys" || holder.group === "lines"}
        <CheckboxRow
            label={i18n.t("drawing.close")}
            checked={curve.closed}
            disabled={curve.nodes.length < 3}
            change={closed => editor.setCurveClosed(n.id, index, closed)}
        />
    {/if}
{/snippet}
{#snippet memberActions(group: FunctionMember, index: number)}
    {@const name = i18n.render(memberLabel(group))}
    {@const copy = i18n.t("common.copy", { name })}
    {@const remove = i18n.t("common.delete", { name })}
    <button
        class="icon-button"
        aria-label={copy}
        data-tip={copy}
        onclick={() => editor.changeMember(n.id, group, index, true)}
    ><Icon name="copy" /></button>
    <button
        class="icon-button danger"
        aria-label={remove}
        data-tip={remove}
        onclick={() => editor.changeMember(n.id, group, index, false)}
    ><Icon name="delete" /></button>
{/snippet}
{#snippet profileMembers(group: ProfileGroup, count: number)}
    {@const spec = profileGroups[group]}
    <Part title={i18n.t(spec.label)}>
        {#snippet actions()}<AddButton
            label={i18n.t("common.add", { name: i18n.t(spec.label) })}
            active={editor.toolActive(spec.tool, n.id)}
            action={() => editor.setTool(spec.tool, n.id)}
        />{/snippet}
        {#each Array(count).keys() as j (editor.subitemKey(n.id, group, j))}
            {@const path = profileIndex(f, group, j)}
            <Subitem
                label={i18n.t("common.indexedName", { name: i18n.t(spec.label), index: j + 1 })}
                open={editor.subitemOpen(n.id, group, j)}
                onclick={() => editor.toggleSubitem(n.id, group, j)}
                selected={editor.holderSelected(group, j)}
                onmouseenter={() => editor.hoverHolder(group, j)}
                onmouseleave={clearHover}
                reference={{ editor, slot: geometrySlot(d, n.id, path)! }}
            >
                {#snippet actions()}{@render memberActions(group, j)}{/snippet}
                {@render curveInput(i18n.t(spec.curve), geometryPath(resolved, path)!, path, holderLayer(group, j))}
            </Subitem>
        {/each}
    </Part>
{/snippet}
<PropertyPane {editor}>
    {#snippet title()}
        <PropertyTitle
            name={n.label}
            category={i18n.t("common.terrainElement")}
            icon="terrain"
            rename={name => editor.editNode(n.id, item => item.label = name)}
            disabled={!!n.disabled}
            toggle={() => editor.toggle(n.id)}
            copy={() => editor.duplicate(n.id)}
            remove={() => editor.removeGeo(n.id)}
        />
    {/snippet}
    {#snippet children(tab)}
        {#if tab === "label"}
            <LabelProperties
                {editor}
                target={{ group: "geoNodes", id: n.id }}
                showLabel={n.showLabel ?? false}
                setLabelVisibility={visible => editor.editNode(n.id, item => item.showLabel = visible)}
            />
        {:else if tab === "region"}
            {#if c.type === "outline"}
                <Part title={i18n.t("common.region")}>
                    {#snippet actions()}<AddButton
                        label={i18n.t("inspector.addOutline")}
                        active={editor.toolActive("addOutline", n.id)}
                        action={() => editor.setTool("addOutline", n.id)}
                    />{/snippet}
                    {#each c.outlines.keys() as i (editor.subitemKey(n.id, "outlines", i))}
                        {@const outline = geometryPath(resolved, i)!}
                        <Subitem
                            label={i18n.t("common.indexedName", { name: i18n.t("common.outline"), index: i + 1 })}
                            open={editor.subitemOpen(n.id, "outlines", i)}
                            onclick={() => editor.toggleSubitem(n.id, "outlines", i)}
                            outline={outline.nodes[0].id}
                            selected={editor.holderSelected("outlines", i)}
                            onmouseenter={() => editor.hoverHolder("outlines", i)}
                            onmouseleave={clearHover}
                            reference={{ editor, slot: geometrySlot(d, n.id, i)! }}
                        >
                            {#snippet actions()}
                                {#if c.outlines.length > 1}
                                    <button
                                        class="icon-button danger"
                                        aria-label={i18n.t("inspector.deleteOutline")}
                                        data-tip={i18n.t("inspector.deleteOutline")}
                                        onclick={() => editor.removeOutline(n.id, i)}
                                    ><Icon name="delete" /></button>
                                {/if}
                            {/snippet}
                            {@render curveInput(i18n.t("common.curve"), outline, i, holderLayer("outlines", i))}
                        </Subitem>
                    {/each}
                </Part>
            {:else if c.type === "strip"}
                {@const strip = c}
                {@const below = d.geoNodes.slice(0, d.geoNodes.indexOf(n)).filter(isTerrainNode)}
                {@const along = geoAt(d, strip.along)}
                {@const alongIndex = below.findIndex(node => node.id === strip.along)}
                {@const target = along && stripSelection(along, strip.outline)}
                <Part title={i18n.t("common.region")}>
                    <GeometryInput
                        label={i18n.t("inspector.stripAlong")}
                        icon="region"
                        summary={along?.label ?? strip.along}
                        active={false}
                        onclick={() => {
                            if (target) editor.selectPath(target);
                        }}
                        onmouseenter={() => editor.hoverSelectionPath(target)}
                        onmouseleave={clearHover}
                        redraw={() => editor.setTool("strip", n.id)}
                        redrawLabel={i18n.t("drawing.pickStripEdge")}
                        redrawing={editor.toolActive("strip", n.id)}
                        menu={{
                            label: i18n.t("inspector.pickStripTerrain"),
                            group: i18n.t("common.terrainElement"),
                            items: below.toReversed().flatMap(({ id, label }) =>
                                id === strip.within ? [] : [{ id, name: label, icon: "region", selected: id === strip.along }]),
                            choose: id => {
                                if (id === strip.along) return;
                                const index = below.findIndex(node => node.id === id);
                                editStrip({ along: id, within: below.slice(0, index).some(node => node.id === strip.within) ? strip.within : undefined });
                            }
                        }}
                    />
                    {#if along?.construction.type === "outline"}
                        <PropertySelect
                            label={i18n.t("common.outline")}
                            value={strip.outline === undefined ? "" : String(strip.outline)}
                            options={[{ id: "", name: i18n.t("inspector.allOutlines") },
                                ...along.construction.outlines.map((_, i) => ({ id: String(i), name: outlineName(i) }))]}
                            fallback={strip.outline === undefined ? undefined : outlineName(strip.outline)}
                            choose={id => editStrip({ ...strip, outline: id === "" ? undefined : Number(id), range: undefined })}
                        />
                    {/if}
                    {#if strip.outline !== undefined}
                        <FieldRow label={i18n.t("inspector.stripRange")} readOnlyValue={stripRangeLabel(strip, strip.outline)} />
                    {/if}
                    <PropertySelect
                        label={i18n.t("inspector.stripWithin")}
                        value={strip.within ?? ""}
                        options={[{ id: "", name: i18n.t("inspector.unrestricted") },
                            ...below.slice(0, Math.max(0, alongIndex)).toReversed().map(({ id, label }) => ({ id, name: label }))]}
                        fallback={strip.within === undefined ? undefined : geoAt(d, strip.within)?.label ?? strip.within}
                        choose={id => editStrip({ ...strip, within: id || undefined })}
                    />
                    {#each [0, 1] as i (i)}
                        <Parameter {editor} node={n} address={["widths", i]} construction />
                    {/each}
                </Part>
            {/if}
        {:else if tab === "function"}
            <Part>
                <PropertySelect
                    label={i18n.t("common.function")}
                    group={i18n.t("common.function")}
                    icon="function"
                    value={f.type}
                    options={allowedFunctions(n).map(id => ({ id, name: i18n.t(functionTable[id].name), builtin: isBuiltinFunction(id) }))}
                    choose={id => editor.switchFunction(n, id as GeoFunction["type"])}
                />
                <PropertySelect
                    label={i18n.t("common.outputTo")}
                    group={i18n.t("common.field")}
                    icon="field"
                    value={n.field}
                    options={fields}
                    fallback={declarationName(d, "field", n.field) ?? i18n.t("errors.missingField", { id: n.field })}
                    choose={id => editor.editNode(n.id, v => v.field = id)}
                />
                {#if f.type === "slope"}
                    <PropertySelect
                        label={i18n.t("inspector.slopeForm")}
                        value={f.kind}
                        options={[{ id: "path", name: i18n.t("inspector.alongPath") }, { id: "radial", name: i18n.t("inspector.radial") }]}
                        choose={kind => editor.switchFunction(n, "slope", kind === "radial" ? "radial" : "path")}
                    />
                {/if}
                {#each mainParameters as p (p.key.join("."))}
                    {#if p.type !== "geometry"}{@render param(p.key)}
                    {:else if f.type === "coast" && p.key[0] === "shore"}
                        {@render curveInput(i18n.t(p.label), geometryPath(resolved, -1)!, -1, holderLayer("shore"))}
                    {:else if f.type === "coast"}
                        <PointInput {editor} label={i18n.t(p.label)} holder={holderLayer("harbor")} />
                    {:else if f.type === "slope"}
                        <PointInput {editor} label={i18n.t(p.label)} holder={holderLayer("center")} />
                    {/if}
                {/each}
            </Part>
            {#if advancedParameters.length}
                <Part>
                    <Subitem
                        label={i18n.t("inspector.advanced")}
                        open={editor.subitemOpen(n.id, "advanced")}
                        onclick={() => editor.toggleSubitem(n.id, "advanced")}
                    >
                        {#each advancedParameters as p (p.key.join("."))}{@render param(p.key)}{/each}
                    </Subitem>
                </Part>
            {/if}
            {#if f.type === "mountain"}
                {@render profileMembers("ridges", f.ridges.length)}
                {@render profileMembers("valleys", f.valleys.length)}
                <Part title={i18n.t("drawing.peak")}>
                    {#snippet actions()}<AddButton
                        label={i18n.t("inspector.addPeak")}
                        active={editor.toolActive("peak", n.id)}
                        action={() => editor.setTool("peak", n.id)}
                    />{/snippet}
                    {#each f.peaks.keys() as j (editor.subitemKey(n.id, "peaks", j))}
                        <Subitem
                            label={i18n.t("common.indexedName", { name: i18n.t("drawing.peak"), index: j + 1 })}
                            open={editor.subitemOpen(n.id, "peaks", j)}
                            onclick={() => editor.toggleSubitem(n.id, "peaks", j)}
                            selected={editor.holderSelected("peaks", j)}
                            onmouseenter={() => editor.hoverHolder("peaks", j)}
                            onmouseleave={clearHover}
                        >
                            {#snippet actions()}{@render memberActions("peaks", j)}{/snippet}
                            <PointInput
                                {editor}
                                label={i18n.t(geoParameter(n, ["function", "peaks", j, "at"])!.label)}
                                holder={holderLayer("peaks", j)}
                            />
                            {#each memberParameters("peaks", j) as key (key.join("."))}
                                {@render param(key)}
                            {/each}
                        </Subitem>
                    {/each}
                </Part>
            {:else if f.type === "slope" && f.kind === "path"}
                {@render profileMembers("lines", f.lines.length)}
            {/if}
        {:else}<ObjectProblems {editor} />{/if}
    {/snippet}
</PropertyPane>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { declarationName } from "../state/declarations.ts";
    import * as session from "../state/session.svelte.ts";
    import { allowedFunctions, setStripSource, type StripSource } from "../../core/edit/geoNodes.ts";
    import { geometrySlot, memberLabel, profileGroups, profileIndex, type FunctionMember, type ProfileGroup } from "../../core/design/curveReferences.ts";
    import { isElementBase, type GeoNode, type ProfileCurve, type GeoFunction, type TerrainNode, type Strip } from "../../core/design/v5.ts";
    import { fieldIds, isBuiltin } from "../../core/design/defaults.ts";
    import { canWrite, functionParameters, functionTable, isBuiltinFunction, smoothIncrement } from "../../core/design/functionTable.ts";
    import { geoAt } from "../state/geoTools.ts";
    import { geoParameter, type Address } from "../../core/design/parameters.ts";
    import { geometryPath } from "../../core/edit/geoControls.ts";
    import { holderLayer, placementRedrawLabel, type HolderLayer, type SelectionPath } from "../../core/edit/selection.ts";
    import Icon from "./Icon.svelte";
    import AddButton from "./AddButton.svelte";
    import CheckboxRow from "./CheckboxRow.svelte";
    import FieldRow from "./FieldRow.svelte";
    import GeometryInput from "./GeometryInput.svelte";
    import PointInput from "./PointInput.svelte";
    import Part from "./Part.svelte";
    import LabelProperties from "./LabelProperties.svelte";
    import ObjectProblems from "./ObjectProblems.svelte";
    import PropertyPane from "./PropertyPane.svelte";
    import PropertyTitle from "./PropertyTitle.svelte";
    import PropertySelect from "./PropertySelect.svelte";
    import Parameter from "./Parameter.svelte";
    import Subitem from "./Subitem.svelte";

    let { editor }: { editor: session.Editor } = $props();
    let d = $derived(editor.project.design), n = $derived(geoAt(d, editor.selection!.id));
    let resolved = $derived(geoAt(editor.project.resolved, n.id));
    let c = $derived(n.construction), f = $derived(n.function);
    let fields = $derived(fieldIds(d.fields).filter(id => canWrite(f.type, id))
        .map(id => ({ id, name: declarationName(d, "field", id)!, builtin: isBuiltin("field", id) })));
    let specs = $derived(functionParameters(f));
    let mainParameters = $derived(specs.filter(p => !p.advanced && !p.key.includes("*") && (p.type !== "geometry" || p.default !== "empty")));
    let advancedParameters = $derived(specs.filter(p => p.advanced));
    function memberParameters(group: "peaks", i: number): (string | number)[][] {
        return specs.flatMap(p => p.key[0] === group && p.type !== "geometry" ? [[group, i, ...p.key.slice(2)]] : []);
    }
    function clearHover(): void {
        editor.hoverSelection();
    }
    function outlineName(index: number): string {
        return i18n.t("common.indexedName", { name: i18n.t("common.outline"), index: index + 1 });
    }
    const isTerrainNode = (node: GeoNode): node is TerrainNode => !isElementBase(node);
    function stripSelection(node: TerrainNode, index?: number): SelectionPath {
        const root = { kind: "geoNode", id: node.id } as const;
        return index !== undefined && node.construction.type === "outline" && node.construction.outlines[index] ?
            [root, holderLayer("outlines", index)] : [root];
    }
    function stripRangeLabel({ along, range }: Strip, index: number): string {
        if (!range) return i18n.t("inspector.wholeOutline");
        const source = editor.project.resolved.geoNodes.find(node => node.id === along), path = source && geometryPath(source, index);
        const from = path?.nodes.findIndex(node => node.id === range.from) ?? -1;
        const to = path?.nodes.findIndex(node => node.id === range.to) ?? -1;
        return from < 0 || to < 0 ? i18n.t("errors.missingRange") : i18n.t("inspector.stripRangeNodes", { from: from + 1, to: to + 1 });
    }
    function editStrip(source: StripSource): void {
        if (editor.tool === "strip") editor.cancelDrawing();
        void editor.editNode(n.id, node => setStripSource(node, source));
    }
</script>