import { type TranslationKey } from "../../i18n/i18n.ts";
import { message, type Message, type MessagePart } from "../message.ts";
import { jsonPath, type Address } from "./address.ts";

const collections = { geo: "geoNodes", element: "elements", input: "inputs", field: "fields", geometry: "geometry", mark: "marks", section: "sections" } as const;
export type Location = { kind: keyof typeof collections; id: string; index?: number; path: Address } | { kind: "project"; path: Address };
export type DesignProblem = { message: Message; location?: Location };

export function quotedLocation(name: MessagePart, property?: MessagePart): Message {
    return property ? message("common.quotedProperty", { name, property }) : message("common.quotedName", { name });
}

export function problemPath(location?: Location): string {
    if (!location) return "";
    const root = location.kind === "project" ? [] : [collections[location.kind], location.index ?? location.id];
    return jsonPath([...root, ...location.path]);
}

export class DesignError extends Error {
    readonly problems: DesignProblem[];

    constructor(problems: DesignProblem[]) {
        super(problems.map(({ location, message }) => [problemPath(location), message.key].filter(Boolean).join(" ")).join("\n"));
        this.name = "DesignError";
        this.problems = problems;
    }
}

export function check(ok: unknown, detail: Message | TranslationKey, location?: Location): asserts ok {
    if (!ok) throw new DesignError([{ message: typeof detail === "string" ? message(detail) : detail, location }]);
}