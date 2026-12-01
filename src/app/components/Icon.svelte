<svg class="icon" viewBox="0 0 18 18" aria-hidden="true">
    {#if builtin || subtype}
        <defs>
            <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="18" height="18">
                <rect width="18" height="18" fill="white" stroke="none" />
                {#if builtin}<circle cx="15" cy="3" r="5" fill="black" stroke="none" />{/if}
                {#if subtype}<rect x="8.6" y="10" width="10" height="9" rx="2" fill="black" stroke="none" />{/if}
            </mask>
        </defs>
        <path d={icons[subtype ? "marks" : name]} mask={"url(#" + id + ")"} />
        {#if subtype}<path d={icons[name]} />{/if}
        {#if builtin}<circle cx="15" cy="3" r="2.5" fill="currentColor" stroke="none" />{/if}
    {:else}<path d={icons[name]} />{/if}
    {#if fill}<path d={fill} fill="currentColor" stroke="none" />{/if}
</svg>


<script module lang="ts">
    import { icons, type IconName } from "../icons.ts";

    export { type IconName };

    const mouseButtonFill: Partial<Record<IconName, string>> = {
        mouseLeft: "M8.8 2.1v5.7H3.8v-.5a5.2 5.2 0 0 1 5-5.2z",
        mouseRight: "M9.2 2.1a5.2 5.2 0 0 1 5 5.2v.5h-5z",
        mouseMiddle: "M9 2.7a1.65 1.65 0 0 1 1.65 1.65v1.5a1.65 1.65 0 1 1-3.3 0v-1.5A1.65 1.65 0 0 1 9 2.7z"
    };
</script>


<script lang="ts">
    const id = $props.id();
    let { name, builtin = false }: { name: IconName; builtin?: boolean } = $props();
    let subtype = $derived(name === "textMark" || name === "scaleMark" || name === "sectionMark");
    let fill = $derived(mouseButtonFill[name]);
</script>