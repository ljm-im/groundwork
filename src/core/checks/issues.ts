import { type Issue } from "../design/results.ts";
import { findElementBase, type Design } from "../design/v5.ts";

export function objectIssues(project: { design: Design; issues: Issue[] }, selection?: { kind: string; id: string } | null): Issue[] {
    if (selection?.kind === "geoNode") return project.issues.filter(i => i.geoNode === selection.id);
    if (selection?.kind === "element") {
        const base = findElementBase(project.design, selection.id);
        return project.issues.filter(i => i.element === selection.id || base && i.geoNode === base.id);
    }
    return [];
}