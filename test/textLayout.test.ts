import assert from "node:assert/strict";
import { test } from "node:test";
import { type Box } from "../src/core/math/geometry.ts";
import { layoutText, textGap } from "../src/render/textLayout.ts";

const entry = (id: string, priority: number, box: Box): { id: string; priority: number; box: Box; } => ({ id, priority, box });

test("Map text sorts by priority and preserves input order at the same priority", () => {
    const box: Box = [0, 0, 12, 10];
    const low = entry("A", 3, box), first = entry("B", 2, box), second = entry("C", 2, box);
    assert.deepEqual(layoutText([low, first, second], [], textGap), [first]);
    assert.deepEqual(layoutText([low, second, first], [], textGap), [second]);
});

test("A fixed obstacle blocks every priority and permits exactly four pixels of clearance", () => {
    const obstacle: Box = [0, 0, 12, 10];
    const near = entry("A", 0, [15, 0, 20, 10]), clear = entry("B", 1, [16, 0, 21, 10]);
    const nearClear = entry("C", 2, [16, 13, 21, 19]), below = entry("D", 3, [16, 14, 21, 20]);
    assert.deepEqual(layoutText([near, clear, nearClear, below], [obstacle], textGap), [clear, below]);
});