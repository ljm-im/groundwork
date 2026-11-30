import { type FieldDeclaration, type InputDeclaration } from "./v5.ts";

export const defaultFieldPrecision = .1;
export type FieldSettings = Pick<FieldDeclaration, "unit" | "precision">;

export function fieldPrecision(field?: FieldSettings) {
    return field?.precision ?? defaultFieldPrecision;
}

export const seedId = "seed", heightId = "height";
export const reserved = {
    input: { [seedId]: { value: 1, range: [-10000, 10000, 1] as InputDeclaration["range"] } },
    field: { [heightId]: { unit: "m", precision: defaultFieldPrecision } }
} as const;

export function isBuiltin(kind: keyof typeof reserved, id: string) {
    return Object.hasOwn(reserved[kind], id);
}

export function inputIds(inputs: Record<string, InputDeclaration>) {
    return Object.keys(inputs).sort((a, b) => Number(b === seedId) - Number(a === seedId));
}

export function fieldIds(fields: Record<string, FieldDeclaration>) {
    return [heightId, ...Object.keys(fields)];
}

export function fieldSettings(fields: Record<string, FieldDeclaration>, id: string): FieldSettings | undefined {
    return id === heightId ? reserved.field[heightId] : Object.hasOwn(fields, id) ? fields[id] : undefined;
}

export function defaultInputRange(id: string): InputDeclaration["range"] {
    return id === seedId ? [...reserved.input[seedId].range] : [-10000, 10000, .1];
}