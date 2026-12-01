import { declarationLabel, fieldSettings } from "../../core/design/defaults.ts";
import { type Design } from "../../core/design/v5.ts";
import * as i18n from "../i18n.svelte.ts";

export function declarationName(design: Design, kind: "input" | "field", id: string): string | undefined {
    const label = declarationLabel(design, kind, id);
    return label && i18n.render(label);
}

export function namedField(design: Design | undefined, id: string): {
    label: string;
    unit?: string | undefined;
    precision?: number | undefined;
} | undefined {
    if (!design) return;
    const label = declarationName(design, "field", id), settings = fieldSettings(design.fields, id);
    if (label !== undefined && settings) return { ...settings, label };
}