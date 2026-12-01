{#each parts as part, index (index)}
    {@const name = index % 2 ? part.slice(1, -2) : ""}
    {@const snippet = name && Object.hasOwn(slots, name) ? slots[name] : undefined}
    {#if snippet}{@render snippet()}{:else}{part}{/if}
{/each}


<script lang="ts">
    import { type Snippet } from "svelte";

    let { text, slots }: { text: string; slots: Record<string, Snippet> } = $props();
    let parts = $derived(text.split(/(<[a-z][\w-]*\/>)/i));
</script>