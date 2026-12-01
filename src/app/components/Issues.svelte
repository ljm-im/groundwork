{#if errors.length}<Part title={i18n.t("issues.error")}><IssueRows {editor} issues={errors} /></Part>{/if}
{#if warnings.length}<Part title={i18n.t("issues.warning")}><IssueRows {editor} issues={warnings} /></Part>{/if}
{#if !errors.length && !warnings.length}<EmptyState text={i18n.t("issues.none")} />{/if}


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import IssueRows from "./IssueRows.svelte";
    import Part from "./Part.svelte";
    import EmptyState from "./EmptyState.svelte";
    let { editor }: { editor: session.Editor } = $props();
    let errors = $derived(editor.project.issues.filter(i => i.severity === "error"));
    let warnings = $derived(editor.project.issues.filter(i => i.severity === "warning"));
</script>