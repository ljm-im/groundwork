<div class="list-empty">{search ? i18n.t("common.noMatches") : text}</div>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    let { text, search = false }: { text?: string; search?: boolean } = $props();
</script>