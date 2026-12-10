<div class="geo-stack">
    {#each rows as row (row.key)}
        {@const insertion = mark === row.key + "-before" ? "before" : mark === row.key + "-after" ? "after" : undefined}
        {#if !row.node}
            <ListRow
                icon="eye"
                name={anchor ? i18n.t("inspector.viewportHidden", { count: hiddenCount }) : i18n.t("inspector.viewport")}
                {insertion}
                rowAttributes={{ "data-stack-row": row.key }}
                ondragstart={e => start(e, null)}
                ondragend={clear}
            >
                {#snippet actions()}
                    {#if anchor}<button
                        class="icon-button"
                        data-tip={i18n.t("inspector.backToTop")}
                        aria-label={i18n.t("inspector.backToTop")}
                        onclick={() => editor.showThrough(null)}
                    ><Icon name="up" /></button>{/if}
                {/snippet}
            </ListRow>
        {:else}
            {@const n = row.node}
            {@const details = row.detail!}
            <ListRow
                icon={details.baseType ?? "terrain"}
                name={details.label}
                description={details.baseOf === undefined ? undefined : details.name}
                problem={problems.get(n.id)?.join("\n")}
                {insertion}
                rowAttributes={{ "data-stack-row": row.key }}
                attributes={{ "data-geo-node": n.id, ...(details.baseOf === undefined ? {} : { "data-base-of": details.baseOf }) }}
                muted={!!n.disabled}
                outside={!!anchor && stack.indexOf(n) < hiddenCount}
                referenced={editor.hoverRefs.includes(n.id)}
                selected={editor.rowSelected("geoNode", n.id)}
                select={event => editor.selectRow("geoNode", n.id, event, visibleRows)}
                onmenu={event => editor.openMenu({ kind: "geoNode", id: n.id }, event)}
                ondragstart={e => start(e, n.id)}
                ondragend={clear}
                onmouseenter={() => {
                    if (dragged !== undefined || editor.tool !== "select" || editor.gesture) return;
                    editor.hoverSelection({ kind: "geoNode", id: n.id });
                    editor.hover(details.refs ?? []);
                }}
                onmouseleave={() => {
                    editor.hoverSelection();
                    editor.hover([]);
                }}
            >
                {#snippet detail()}
                    {#if details.functionType}<small class="list-detail"><Icon name="function" builtin={isBuiltinFunction(details.functionType)} />{details.name}{#if details.amount}<span
                        class="flat-amount"
                        use:flagOverflow
                    >{details.amount}</span>{/if}</small>{/if}
                    {#if details.along}<small class="along">{details.along}</small>{/if}
                    {#if details.field}<small class="field-detail"><Icon name="field" />{details.field}</small>{/if}
                {/snippet}
            </ListRow>
        {/if}
    {:else}<EmptyState search={!!editor.terrainFilter.trim()} text={i18n.t("inspector.noTerrain")} />{/each}
</div>


<style>
    .geo-stack {
        margin-top: var(--space-1);
    }
    .list-detail {
        display: flex;
        justify-content: flex-end;
        gap: var(--space-1);
        overflow: hidden;
    }
    .field-detail {
        display: flex;
        align-items: center;
        gap: var(--space-1);
        white-space: nowrap;
    }
    .flat-amount, .along {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .flat-amount:global([data-overflow]) {
        visibility: hidden;
    }
</style>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { declarationName } from "../state/declarations.ts";
    import { onDestroy, onMount } from "svelte";
    import { SvelteMap } from "svelte/reactivity";
    import * as session from "../state/session.svelte.ts";
    import { fieldSettings, heightId } from "../../core/design/defaults.ts";
    import { functionTable, isBuiltinFunction, parameterDefault, parameterStep } from "../../core/design/functionTable.ts";
    import { geoParameter } from "../../core/design/parameters.ts";
    import { flagOverflow, referenceLabel } from "../state/numbers.ts";
    import { displayValue } from "../../core/design/display.ts";
    import { reorderGeo } from "../../core/edit/geoNodes.ts";
    import { isElementBase, type Expression, type GeoFunction, type GeoNode, type TerrainNode } from "../../core/design/v5.ts";
    import { matchesSearch, terrainStack } from "../state/inspector.ts";
    import { designProblemText } from "../state/designMessages.ts";
    import { stripDescription } from "../state/mapText.ts";
    import Icon from "./Icon.svelte";
    import ListRow from "./ListRow.svelte";
    import EmptyState from "./EmptyState.svelte";
    let { editor }: { editor: session.Editor } = $props();
    let d = $derived(editor.project.design), stack = $derived(terrainStack(d));
    let slots = $derived(editor.numberEdits.slots);
    let anchor = $derived(stack.find(n => n.id === editor.viewport)), hiddenCount = $derived(anchor ? stack.indexOf(anchor) + 1 : 0);
    let problems = $derived.by(() => {
        const byNode = new SvelteMap<string, string[]>();
        for (const issue of editor.project.issues) {
            const id = issue.geoNode;
            if (issue.severity !== "error" || !id) continue;
            const message = designProblemText(issue, d, "property"), messages = byNode.get(id);
            if (messages) messages.push(message);
            else byNode.set(id, [message]);
        }
        return byNode;
    });
    let order = $derived.by(() => {
        const result: { key: string; node?: GeoNode; detail?: ReturnType<typeof rowDetail> }[] =
            stack.map(n => ({ key: "n:" + n.id, node: n, detail: rowDetail(n) }));
        result.splice(hiddenCount, 0, { key: "viewport" });
        return result;
    });
    let rows = $derived.by(() => {
        const matches = order.filter(r => r.node && r.detail && matchesSearch(editor.terrainFilter, r.detail.label,
            r.detail.name, r.detail.amount, r.detail.along, r.detail.field));
        return matches.length ? order.filter(row => !row.node || matches.includes(row)) : [];
    });
    let visibleRows = $derived(rows.flatMap(row => row.node && !isElementBase(row.node) ? [{ kind: "geoNode" as const, id: row.node.id }] : []));
    let mark = $state("");
    let dragged: string | null | undefined;
    let insertion: { index: number; viewport: string | null; at: number } | undefined;
    function rowDetail(n: GeoNode): {
        label: string;
        name: string;
        baseOf?: string;
        baseType?: "road" | "building";
        functionType?: GeoFunction["type"];
        refs?: string[];
        amount?: string;
        along?: string;
        field?: string;
    } {
        if (isElementBase(n)) {
            const owner = d.elements.find(element => element.id === n.element), baseType = owner?.object.type ?? "road";
            return {
                label: owner?.label ?? n.element,
                name: i18n.t(baseType === "building" ? "objects.buildingBase" : "objects.roadBase"),
                baseOf: n.element,
                baseType
            };
        }
        const c = n.construction, f = n.function;
        return {
            label: n.label,
            name: i18n.t(functionTable[f.type].name),
            functionType: f.type,
            refs: c.type === "strip" ? c.within === undefined ? [c.along] : [c.along, c.within] : [],
            amount: f.type === "flat" ? flatAmount(n, f.amount) : undefined,
            along: c.type === "strip" ? stripDescription(d, c) : undefined,
            field: n.field !== heightId ? declarationName(d, "field", n.field) ?? i18n.t("errors.missingField", { id: n.field }) : undefined
        };
    }
    function flatAmount(n: TerrainNode, authored: Expression | undefined): string {
        const p = geoParameter(n, ["function", "amount"]);
        if (!p || p.type === "geometry") return "";
        const value = authored ?? parameterDefault(p, n.id);
        return (typeof value === "number" && value < 0 ? "" : "+") + displayValue(value, parameterStep(p, fieldSettings(d.fields, n.field)), "", key => {
            const item = referenceLabel(key, d, slots);
            return item.name + (item.property ? "." + item.property : "");
        });
    }
    const mime = "application/x-groundwork-stack";
    function start(e: DragEvent, id: string | null): void {
        if (id !== null && editor.selectionPaths.length > 1 && editor.rowSelected("geoNode", id))
            editor.select({ kind: "geoNode", id });
        editor.hoverSelection();
        editor.hover([]);
        dragged = id;
        e.dataTransfer!.setData(mime, JSON.stringify(id));
        e.dataTransfer!.effectAllowed = "move";
    }
    function clearMark(): void {
        mark = "";
        insertion = undefined;
    }
    function clear(): void {
        clearMark();
        dragged = undefined;
    }
    onMount(() => {
        const panel = editor.panel;
        function over(e: DragEvent): void {
            if (dragged === undefined || !e.dataTransfer?.types.includes(mime)) return;
            const bounds = panel.getBoundingClientRect();
            if (e.clientX < bounds.left || e.clientX >= bounds.right || e.clientY < bounds.top || e.clientY >= bounds.bottom) {
                clearMark();
                return;
            }
            e.preventDefault();
            const elements = [...panel.querySelectorAll<HTMLElement>("[data-stack-row]")];
            const before = elements.find(el => {
                const b = el.getBoundingClientRect();
                return e.clientY < b.top + b.height / 2;
            });
            const key = (before ?? elements.at(-1))?.dataset.stackRow;
            if (!key) return;
            const line = key + (before ? "-before" : "-after");
            const at = e.clientY < elements[0].getBoundingClientRect().top ? 0 :
                e.clientY >= elements.at(-1)!.getBoundingClientRect().bottom ? order.length : order.findIndex(r => r.key === key) + (before ? 0 : 1);
            if (line !== mark || insertion?.at !== at) {
                const list = order.map(r => r.key);
                const item = dragged === null ? "viewport" : "n:" + dragged;
                const next = list.filter(k => k !== item);
                next.splice(at - Number(list.indexOf(item) < at), 0, item);
                const v = next.indexOf("viewport"), viewport = v ? next[v - 1].slice(2) : null;
                const index = next.filter(k => k !== "viewport").reverse().indexOf(item);
                try {
                    if (dragged !== null) reorderGeo({ ...d }, dragged, index);
                    insertion = { index, viewport, at };
                    mark = line;
                }
                catch {
                    clearMark();
                }
            }
            e.dataTransfer.dropEffect = insertion ? "move" : "none";
        }
        function drop(e: DragEvent): void {
            const target = insertion, id = dragged;
            if (!target || id === undefined) return;
            e.preventDefault();
            clear();
            if (id === null) editor.showThrough(target.viewport);
            else editor.edit(d => {
                reorderGeo(d, id, target.index);
            }, () => {
                editor.viewport = target.viewport;
            });
        }
        function leave(e: DragEvent): void {
            if (!(e.relatedTarget instanceof Node) || !panel.contains(e.relatedTarget)) clearMark();
        }
        panel.addEventListener("dragover", over);
        panel.addEventListener("drop", drop);
        panel.addEventListener("dragleave", leave);
        return () => {
            panel.removeEventListener("dragover", over);
            panel.removeEventListener("drop", drop);
            panel.removeEventListener("dragleave", leave);
        };
    });
    onDestroy(() => {
        if (editor.hoverRefs.length) editor.hover([]);
    });
</script>