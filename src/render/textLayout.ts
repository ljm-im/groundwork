import { type Box } from "../core/math/geometry.ts";

export const textGap = 4;

export function textFits([left, top, right, bottom]: Box, occupied: readonly Box[], gap: number): boolean {
    return !occupied.some(([l, t, r, b]) => left < r + gap && right + gap > l && top < b + gap && bottom + gap > t);
}

export function layoutText<T extends { priority: number; box: Box }>(entries: readonly T[], obstacles: readonly Box[], gap: number): T[] {
    const occupied = [...obstacles], placed: T[] = [];
    for (const entry of entries.toSorted((a, b) => a.priority - b.priority)) {
        if (!textFits(entry.box, occupied, gap)) continue;
        occupied.push(entry.box);
        placed.push(entry);
    }
    return placed;
}