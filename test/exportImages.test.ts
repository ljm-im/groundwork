import { hasMessage } from "./localization.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldRange } from "../src/core/design/results.ts";
import { png } from "../src/core/export/formats.ts";
import { exportFieldImage } from "../src/core/export/images.ts";
import { decodePng } from "./exportFiles.ts";

test("PNG round-trips 8- and 16-bit grayscale, grayscale with alpha, and RGBA", async () => {
    for (const bitDepth of [8, 16] as const) for (const [colorType, channels] of [[0, 1], [4, 2], [6, 4]] as const) {
        const bytes = Uint8Array.from({ length: 2 * channels * bitDepth / 8 }, (_, i) => 0xab - i);
        const image = decodePng(await png(2, 1, bytes, { bitDepth, colorType }));
        assert.deepEqual([image.width, image.height, image.bitDepth, image.colorType, image.internationalText], [2, 1, bitDepth, colorType, undefined]);
        assert.deepEqual(image.pixels, bytes);
    }
});

test("Field images clip and round samples in grid order with both missing-value modes", async () => {
    const samples = { values: Float32Array.of(-1, 0, .5, 1, 2, 99), defined: Uint8Array.of(1, 1, 1, 1, 1, 0) };
    const data = { width: 3, height: 2, origin: [-120, 340] as [number, number], step: 1, ...samples, label: "高度" };
    const options = { field: "height", min: 0, max: 1 };
    assert.deepEqual(fieldRange(samples), [-1, 2]);
    assert.equal(fieldRange({ ...samples, defined: new Uint8Array(6) }), undefined);
    const solid = decodePng(await exportFieldImage({ ...data, unit: "m" }, { ...options, bitDepth: 8, undefined: "min" }));
    assert.deepEqual([solid.width, solid.height, solid.bitDepth, solid.colorType], [3, 2, 8, 0]);
    assert.deepEqual([...solid.pixels], [0, 0, 128, 255, 255, 0]);
    const transparent = decodePng(await exportFieldImage(data, { ...options, bitDepth: 16, undefined: "transparent" }));
    assert.deepEqual([transparent.width, transparent.height, transparent.bitDepth, transparent.colorType], [3, 2, 16, 4]);
    const expected = [0, 65535, 0, 65535, 32768, 65535, 65535, 65535, 65535, 65535, 0, 0];
    assert.deepEqual([...transparent.pixels], expected.flatMap(value => [value >> 8, value & 255]));
    assert.equal(transparent.internationalText?.keyword, "groundwork");
    assert.deepEqual(JSON.parse(transparent.internationalText!.value), {
        format: "groundwork-field-image", version: 1, ...options, label: "高度", unit: null, bitDepth: 16,
        undefined: "transparent", origin: [-120, 340], step: 1, rowOrder: "north-to-south"
    });
    assert.equal(JSON.parse(solid.internationalText!.value).unit, "m");
    assert.throws(() => exportFieldImage(data, { ...options, max: 0, bitDepth: 8, undefined: "min" }), hasMessage("errors.invertedImageRange"));
});