import { fieldSettings, heightId, seedId } from "../../core/design/defaults.ts";
import { type Design } from "../../core/design/v5.ts";
import * as i18n from "../i18n.svelte.ts";

export function declarationName(design: Design, kind: "input" | "field", id: string) {
    if (kind === "input" && id === seedId) return i18n.t("builtin.input.seed");
    if (kind === "field" && id === heightId) return i18n.t("builtin.field.height");
    const declarations = kind === "input" ? design.inputs : design.fields;
    return Object.hasOwn(declarations, id) ? declarations[id].label : undefined;
}

export function namedField(design: Design | undefined, id: string) {
    if (!design) return;
    const label = declarationName(design, "field", id), settings = fieldSettings(design.fields, id);
    if (label !== undefined && settings) return { ...settings, label };
}