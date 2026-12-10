<aside
    class="inspector"
    class:closed={layout.propertiesClosed}
    style:--upper={layout.upper * 100 + "%"}
    inert={!!editor.busy}
>
    <div class="list-pane">
        <nav class="side-tabs" aria-label={i18n.t("sidebar.tabs")}>
            {#each tabs as [tab, label, icon] (tab)}
                <button
                    class="icon-button"
                    data-tab={tab}
                    data-tip={label}
                    aria-label={label}
                    aria-pressed={editor.tab === tab}
                    onclick={() => editor.changeTab(tab)}
                >
                    <Icon name={icon} />{#if tab === "issues" && errors}<i class="count-dot danger" id="issue-dot"></i>{/if}
                </button>
            {/each}
        </nav>
        <div bind:this={editor.panel} id="panel" class="panel-content">
            {#if editor.project}
                <Heading kind="panel-heading" title={tabs.find(([id]) => id === editor.tab)?.[1]}>
                    {#snippet actions()}
                        {#if editor.tab === "terrain"}
                            <AddButton
                                label={i18n.t("sidebar.newTerrain")}
                                options={geoTools}
                                choose={start}
                                active={geoTools.some(({ id }) => editor.toolActive(id))}
                            />
                        {:else if editor.tab === "objects"}
                            <AddButton
                                label={i18n.t("objects.newObject")}
                                options={objectTools}
                                choose={start}
                                active={objectTools.some(({ id }) => editor.toolActive(id))}
                            />
                        {:else if editor.tab === "marks"}
                            <AddButton
                                label={i18n.t("sidebar.newMark")}
                                options={markTools}
                                choose={start}
                                active={markTools.some(({ id }) => editor.toolActive(id))}
                            />
                        {/if}
                    {/snippet}
                </Heading>
                {#if search}
                    <Search
                        id={search.id}
                        label={search.label}
                        value={editor[search.key]}
                        change={value => editor[search!.key] = value}
                    />
                {/if}
                {#if editor.tab === "terrain"}<GeoList {editor} />
                {:else if editor.tab === "objects"}<Objects {editor} />
                {:else if editor.tab === "inputs"}<Declarations {editor} />
                {:else if editor.tab === "marks"}<Marks {editor} />
                {:else if editor.tab === "issues"}<Issues {editor} />
                {:else}<Layers {editor} />{/if}
            {/if}
        </div>
    </div>
    <button
        class="split horizontal"
        data-split="upper"
        data-tip={i18n.t("sidebar.resize")}
        aria-label={i18n.t("sidebar.resize")}
        onpointerdown={onresize}
        ondblclick={ontoggle}
        onkeydown={onkey}
    ></button>
    <div id="properties" hidden={layout.propertiesClosed}>
        {#if editor.project}
            {#key inspected}
                {#if editor.selectionPaths.length > 1 && editor.selectionType}
                    <SelectionProperties {editor} type={editor.selectionType} />
                {:else if editor.geometryPage}
                    {@const { id, item } = editor.geometryPage}
                    <GeometryProperties {editor} {id} {item} path={editor.curvePath ?? -1} />
                {:else if editor.selection?.kind === "geoNode"}<GeoProperties {editor} />
                {:else if editor.selection?.kind === "input" || editor.selection?.kind === "field"}<Declarations
                    {editor}
                    properties
                />
                {:else if editor.selection?.kind === "mark"}<Marks {editor} properties />
                {:else if editor.selection?.kind === "element"}
                    {#if editor.elementType(editor.selection.id) === "building"}<BuildingProperties {editor} />
                    {:else}<RoadProperties {editor} />{/if}
                {:else if editor.selection?.kind === "section"}<SectionProperties {editor} />
                {:else}<Terrain {editor} />{/if}
            {/key}
        {/if}
    </div>
</aside>


<style>
    :global {
        .inspector {
            --panel-inset: var(--space-3);
            display: grid;
            grid-template-rows: clamp(125px, var(--upper), calc(100% - 145px)) var(--split-target) minmax(0, 1fr);
            min-width: 0;
            min-height: 0;
            position: relative;
            z-index: var(--z-panel);
            background: var(--bg-panel);
        }
        .inspector.closed {
            grid-template-rows: minmax(0, 1fr) var(--split-target) 0;
        }
        .list-pane {
            display: grid;
            grid-template-columns: var(--tabs-w) minmax(0, 1fr);
            min-height: 0;
        }
        .side-tabs {
            display: flex;
            flex-direction: column;
            align-items: center;
            padding-block: var(--space-1);
            gap: var(--space-1);
            overflow: auto;
            background: var(--bg-sunken);
            box-shadow: inset -1px 0 var(--border-region);
        }
        .side-tabs button {
            position: relative;
        }
        .side-tabs button[aria-pressed="true"] {
            box-shadow: inset 2px 0 var(--accent);
        }
        .side-tabs button[aria-pressed="true"]:focus-visible {
            box-shadow: inset 2px 0 var(--accent), 0 0 0 2px var(--focus-ring);
        }
        .side-tabs .icon {
            width: var(--icon-tab);
            height: var(--icon-tab);
        }
        .side-tabs .count-dot {
            position: absolute;
            top: var(--space-1);
            right: var(--space-1);
        }
        .panel-content {
            min-width: 0;
            min-height: 0;
            overflow: auto;
            overflow-wrap: anywhere;
        }
        #panel {
            padding-block: 0 var(--panel-inset);
        }
        #panel .part-title, #panel .panel-inset {
            padding-inline: var(--panel-inset);
        }
        #panel .panel-inset .part-title {
            padding-inline: 0;
        }
        #panel .panel-inset {
            margin-block: var(--space-1);
        }
        #panel .panel-inset + .part {
            margin-top: var(--space-2);
        }
        #properties {
            min-width: 0;
            min-height: 0;
        }
        #properties .part > .list-row {
            width: calc(100% + 2 * var(--panel-inset));
            margin-inline: calc(-1 * var(--panel-inset));
        }
    }
</style>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import { type Layout } from "../state/layout.ts";
    import Terrain from "./Terrain.svelte";
    import Issues from "./Issues.svelte";
    import Layers from "./Layers.svelte";
    import Icon from "./Icon.svelte";
    import AddButton from "./AddButton.svelte";
    import Heading from "./Heading.svelte";
    import Search from "./Search.svelte";
    import { type Tool } from "../types.ts";
    import GeoList from "./GeoList.svelte";
    import GeoProperties from "./GeoProperties.svelte";
    import GeometryProperties from "./GeometryProperties.svelte";
    import Declarations from "./Declarations.svelte";
    import Marks from "./Marks.svelte";
    import Objects from "./Objects.svelte";
    import RoadProperties from "./RoadProperties.svelte";
    import BuildingProperties from "./BuildingProperties.svelte";
    import SelectionProperties from "./SelectionProperties.svelte";
    import SectionProperties from "./SectionProperties.svelte";

    type Props = {
        editor: session.Editor;
        layout: Layout;
        onresize: (e: PointerEvent) => void;
        ontoggle: () => void;
        onkey: (e: KeyboardEvent) => void;
    };

    let { editor, layout, onresize, ontoggle, onkey }: Props = $props();
    const tabs = [["terrain", i18n.t("common.terrainElement"), "terrain"], ["objects", i18n.t("objects.title"), "objects"], ["inputs", i18n.t("sidebar.variables"), "inputs"], ["marks", i18n.t("common.mark"), "marks"],
        ["issues", i18n.t("issues.title"), "issues"], ["layers", i18n.t("sidebar.display"), "display"]] as const;
    const geoTools = [{ id: "pen", name: i18n.t("sidebar.pen"), icon: "pen" }, { id: "rect", name: i18n.t("sidebar.rectangle"), icon: "rect" },
        { id: "circle", name: i18n.t("sidebar.circle"), icon: "circle" }, { id: "sector", name: i18n.t("sidebar.sector"), icon: "sector" }, { id: "strip", name: i18n.t("sidebar.strip"), icon: "strip" }] as const;
    const objectTools = [{ id: "road", name: i18n.t("objects.road"), icon: "road" },
        { id: "buildingRect", name: i18n.t("objects.buildingRect"), icon: "building" },
        { id: "buildingPen", name: i18n.t("objects.buildingPen"), icon: "building" }] as const;
    const markTools = [{ id: "textMark", name: i18n.t("marks.text"), icon: "textMark" }, { id: "scaleMark", name: i18n.t("marks.scale"), icon: "scaleMark" },
        { id: "section", name: i18n.t("common.section"), icon: "sectionMark" }] as const;
    const searches = {
        terrain: { id: "terrain-search", label: i18n.t("sidebar.findTerrain"), key: "terrainFilter" },
        objects: { id: "object-search", label: i18n.t("objects.find"), key: "objectFilter" },
        inputs: { id: "variable-search", label: i18n.t("sidebar.findVariable"), key: "variableFilter" },
        marks: { id: "mark-search", label: i18n.t("sidebar.findMark"), key: "markFilter" },
        issues: undefined, layers: undefined
    } as const;
    let search = $derived(searches[editor.tab]);
    function start(tool: string): void {
        editor.setTool(tool as Tool);
        editor.map.canvas.focus({ preventScroll: true });
    }
    let errors = $derived(editor.project?.issues.some(issue => issue.severity === "error"));
    let inspected = $derived.by(() => {
        const { selection, geometryPage } = editor;
        if (!selection) return null;
        const root = selection.kind + ":" + selection.id;
        return geometryPage ? [root, geometryPage.id, geometryPage.holder?.group, geometryPage.holder?.index].join(":") : root;
    });
</script>