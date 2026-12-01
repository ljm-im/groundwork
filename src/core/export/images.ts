import { MessageError } from "../message.ts";
import { png } from "./formats.ts";

export type FieldImageOptions = {
    field: string;
    min: number;
    max: number;
    bitDepth: 8 | 16;
    undefined: "min" | "transparent";
};

export type ImageExport = { kind: "grayscale"; options: FieldImageOptions } | { kind: "relief" };

type FieldImageData = {
    width: number;
    height: number;
    step: number;
    origin: [number, number];
    values: Float32Array;
    defined: Uint8Array;
    label: string;
    unit?: string;
};

export function exportFieldImage(data: FieldImageData, options: FieldImageOptions): Promise<Uint8Array<ArrayBuffer>> {
    const { field, min, max, bitDepth, undefined: missing } = options;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) throw new MessageError("errors.invertedImageRange");
    const { width, height, step, origin, label, unit, values, defined } = data, size = width * height;
    const alpha = missing === "transparent", bytes = bitDepth / 8, high = bitDepth === 16 ? 65535 : 255;
    const stride = (alpha ? 2 : 1) * bytes, pixels = new Uint8Array(size * stride), view = new DataView(pixels.buffer);
    const divisor = Number.isFinite(max - min) ? 1 : 2;
    const low = min / divisor, span = max / divisor - low;
    const write = bitDepth === 16 ? (at: number, value: number) => view.setUint16(at, value) :
        (at: number, value: number) => {
            pixels[at] = value;
        };
    for (let i = 0; i < size; i++) {
        if (!defined[i] || !Number.isFinite(values[i])) continue;
        const at = i * stride;
        const fraction = Math.max(0, Math.min(1, (values[i] / divisor - low) / span));
        write(at, Math.round(fraction * high));
        if (alpha) write(at + bytes, high);
    }
    const metadata = {
        format: "groundwork-field-image", version: 1, field, label, unit: unit ?? null,
        min, max, bitDepth, undefined: missing, origin, step, rowOrder: "north-to-south"
    };
    return png(width, height, pixels, { bitDepth, colorType: alpha ? 4 : 0, text: { keyword: "groundwork", value: JSON.stringify(metadata) } });
}