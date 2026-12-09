import { type Issue } from "../design/results.ts";

export function objectIssues(project: { issues: Issue[] }, selection?: { kind: string; id: string } | null): Issue[] {
    if (selection?.kind === "geoNode") return project.issues.filter(i => i.geoNode === selection.id);
    if (selection?.kind === "element") return project.issues.filter(i => i.element === selection.id);
    return [];
}