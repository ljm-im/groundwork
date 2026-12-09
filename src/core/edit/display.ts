export const layerDefaults = {
    geoNodes: false,
    objects: true,
    geometry: false,
    sections: true,
    contours: true,
    contourLabels: true,
    labels: true,
    marks: true,
    issues: true,
    grid: true,
    fineGrid: false
};

export const gridDefaults = { mode: "pixels" as "meters" | "pixels", meters: 10, pixels: 80 };
export type GridDisplay = typeof gridDefaults;

export type SectionRange = readonly [start: number, end: number];

export function visibleSectionRange(length: number, range?: SectionRange): SectionRange {
    if (range) {
        const start = Math.max(0, range[0]), end = Math.min(length, range[1]);
        if (end - start >= 1 - Number.EPSILON * Math.max(1, length))
            return start === range[0] && end === range[1] ? range : [start, end];
    }
    return [0, length];
}

export function pixelGridSpacing(scale: number, pixels: number): number {
    const target = pixels / scale, decade = 10 ** Math.floor(Math.log10(target));
    return [1, 2, 5, 10].map(n => n * decade).reduce((best, step) =>
        Math.abs(step - target) < Math.abs(best - target) ? step : best);
}