import { type Section, type Point } from "../core/design/v5.ts";
import { pixelGridSpacing, visibleSectionRange, type SectionRange } from "../core/edit/display.ts";
import { sampleField, type RoadProfile, type Terrain } from "../core/design/results.ts";
import { clamp, distance, mixPoint, type Box } from "../core/math/geometry.ts";
import { canvasText, interfaceColors, mapColors, sectionColors, type Theme } from "./palette.ts";
import { displaySteps, markParameters } from "../core/design/functionTable.ts";
import { displayReading } from "../core/design/display.ts";

type Context = CanvasRenderingContext2D;
type Values = (number | undefined)[];
type Cut = {
    range: SectionRange;
    count: number;
    values: Values;
};
type CutCache = {
    a: Point;
    b: Point;
    terrain: Terrain;
    field: string;
    sizing?: Cut;
    visible?: Cut;
};
const sectionCuts = new WeakMap<Section<"resolved">, CutCache>();
const labelGap = 4, paddingX = 8, paddingY = 3;
const axisFont = canvasText.xs + "px " + canvasText.font;
const distanceReading = (value: number): string => displayReading(value, displaySteps.section, markParameters.scale.unit);

function sectionCut(section: Section<"resolved">, terrain: Terrain, field: string, length: number, range: SectionRange, count: number,
    key: "sizing" | "visible"): Values {
    const [a, b] = section.points;
    let cache = sectionCuts.get(section);
    if (!cache || cache.a !== a || cache.b !== b || cache.terrain !== terrain || cache.field !== field) {
        cache = { a, b, terrain, field };
        sectionCuts.set(section, cache);
    }
    const cut = cache[key], [start, end] = range;
    if (cut?.count === count && cut.range[0] === start && cut.range[1] === end) return cut.values;
    const values = Array.from({ length: count }, (_, i) =>
        sampleField(terrain, field, mixPoint(a, b, (start + (end - start) * i / (count - 1)) / (length || 1))));
    cache[key] = { range, count, values };
    return values;
}

export function sectionAxis(values: (number | undefined)[], precision: number, height: number): {
    first: number;
    last: number;
    step: number;
    ticks: string[];
} {
    let min = Infinity, max = -Infinity;
    for (const value of values) if (value !== undefined) {
        min = Math.min(min, value);
        max = Math.max(max, value);
    }
    if (min === Infinity) min = max = 0;
    const rows = Math.max(2, Math.min(6, Math.floor((height - 22) / 26)));
    const span = Math.max(10 * precision, max - min, Math.max(Math.abs(min), Math.abs(max)) * Number.EPSILON * rows * 8);
    const padding = (span - (max - min)) / 2;
    // Leave room for both endpoints to move out to strictly enclosing ticks.
    const unitSpan = span / precision;
    const quotient = unitSpan / (rows - 1);
    const multiple = Math.max(Math.floor(quotient * (1 + 2 * Number.EPSILON)) + 1, Math.round(pixelGridSpacing(rows / unitSpan, 1)));
    const step = multiple * precision;
    function snapIndex(value: number): number {
        const index = value / step, integer = Math.round(index);
        return Math.abs(index - integer) <= Math.abs(index) * Number.EPSILON * 2 ? integer : index;
    }
    const first = Math.min(Math.floor(snapIndex(min - padding)), Math.ceil(snapIndex(min)) - 1);
    const last = Math.max(first + 2, Math.ceil(snapIndex(max + padding)), Math.floor(snapIndex(max)) + 1);
    const ticks = Array.from({ length: last - first + 1 }, (_, i) => displayReading((first + i) * step, precision));
    return { first, last, step, ticks };
}

type AxisLabel = {
    text: string;
    x: number;
    y: number;
    align: CanvasTextAlign;
    baseline: CanvasTextBaseline;
    width: number;
    box: Box;
};

function axisLabel(ctx: Context, text: string, x: number, y: number, align: CanvasTextAlign,
    baseline: CanvasTextBaseline, maxWidth = Infinity): AxisLabel {
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    const metrics = ctx.measureText(text), width = Math.min(metrics.width, maxWidth);
    const scale = width / (metrics.width || 1);
    return { text, x, y, align, baseline, width, box: [x - metrics.actualBoundingBoxLeft * scale, y - metrics.actualBoundingBoxAscent,
        x + metrics.actualBoundingBoxRight * scale, y + metrics.actualBoundingBoxDescent] };
}

function middleTicks(ctx: Context, range: SectionRange, left: number, right: number, y: number, labels: AxisLabel[]): AxisLabel[] {
    const [start, end] = range, span = end - start, pixels = right - left;
    const minStep = 48 * span / pixels;
    for (let magnitude = 10 ** Math.floor(Math.log10(minStep)); magnitude <= span; magnitude *= 10) {
        for (const multiplier of [1, 2, 5]) {
            const step = magnitude * multiplier;
            if (step < minStep) continue;
            const first = Math.floor(start / step) + 1, last = Math.ceil(end / step) - 1;
            if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return [];
            const ticks: AxisLabel[] = [];
            for (let i = first; i <= last; i++) {
                const station = i * step, x = left + (station - start) / span * pixels;
                const tick = axisLabel(ctx, distanceReading(station), x, y, "center", "alphabetic");
                if (tick.box[0] - labels[0].box[2] >= 48 && labels[1].box[0] - tick.box[2] >= 48) ticks.push(tick);
            }
            if (ticks.every((tick, i) => !i || tick.box[0] - ticks[i - 1].box[2] >= 48)) return ticks;
        }
    }
    return [];
}

type PlotSamples = {
    values: Values;
    stations?: number[];
    road?: Values;
    read?: (s: number) => { value: number | undefined; grade?: number };
};

export type SectionPlot = PlotSamples & {
    w: number;
    h: number;
    left: number;
    right: number;
    top: number;
    bottom: number;
    length: number;
    range: SectionRange;
    precision: number;
    unit: string | undefined;
    first: number;
    last: number;
    step: number;
    xLabels: AxisLabel[];
    xTicks: AxisLabel[];
    yLabels: AxisLabel[];
    labelY: number;
};

export function prepareSection(ctx: Context, w: number, h: number, section: Section<"resolved">, terrain: Terrain,
    field: string, precision: number, unit: string | undefined, savedRange?: SectionRange): SectionPlot | undefined {
    const length = distance(...section.points);
    return preparePlot(ctx, w, h, length, precision, unit, savedRange,
        (range, count, key) => ({ values: sectionCut(section, terrain, field, length, range, count, key) }));
}

function roadReading({ length, points }: RoadProfile, spacing: number, s: number): { value: number | undefined; grade?: number } {
    if (points.length === 1) return { value: points[0][2] };
    let i = Math.min(Math.floor(s / spacing), points.length - 2);
    if (i < points.length - 2 && s >= (i + 1) * spacing) i++;
    const start = i * spacing, end = i + 2 === points.length ? length : (i + 1) * spacing;
    const a = points[i][2], b = points[i + 1][2];
    if (a === undefined || b === undefined) return { value: s === start ? a : s === end ? b : undefined };
    const grade = (b - a) / (end - start), value = s === end ? b : a + (s - start) * grade;
    return { value, grade };
}

export function prepareRoadProfile(ctx: Context, w: number, h: number, profile: RoadProfile, ground: RoadProfile | undefined,
    spacing: number, precision: number, savedRange?: SectionRange): SectionPlot | undefined {
    const { length, points } = profile, original = ground ?? profile;
    const read = (s: number): ReturnType<typeof roadReading> => roadReading(profile, spacing, s);
    return preparePlot(ctx, w, h, length, precision, "m", savedRange, ([start, end]) => {
        const stations = [start], values: Values = [roadReading(original, spacing, start).value];
        const road = ground ? [read(start).value] : undefined;
        for (let i = Math.floor(start / spacing) + 1; i < points.length - 1; i++) {
            const s = i * spacing;
            if (s >= end) break;
            if (s <= start) continue;
            stations.push(s);
            values.push(original.points[i][2]);
            road?.push(points[i][2]);
        }
        if (end > start) {
            stations.push(end);
            values.push(roadReading(original, spacing, end).value);
            road?.push(read(end).value);
        }
        return { stations, values, road, read };
    });
}

function preparePlot(ctx: Context, w: number, h: number, length: number, precision: number, unit: string | undefined,
    savedRange: SectionRange | undefined, cut: (range: SectionRange, count: number, key: "sizing" | "visible") => PlotSamples): SectionPlot | undefined {
    const range = visibleSectionRange(length, savedRange);
    const [start, end] = range, zoomed = start > 0 || end < length;
    const right = w - 5;
    // Size the left margin from the full line so changing the range keeps the zoom anchor fixed.
    const full = cut([0, length], Math.max(2, Math.ceil(right)), "sizing");
    const fullAxis = sectionAxis(full.road ? [...full.values, ...full.road] : full.values, precision, h);
    ctx.save();
    ctx.font = axisFont;
    const widths = fullAxis.ticks.map(text => ctx.measureText(text).width);
    for (const i of [fullAxis.first, fullAxis.last])
        widths.push(ctx.measureText(displayReading(i * fullAxis.step, precision, unit)).width + 2 * paddingX);
    const left = Math.min(Math.floor(w / 2), Math.ceil(Math.max(...widths)) + 5);
    if (right <= left) {
        ctx.restore();
        return;
    }
    const samples = cut(range, Math.max(2, Math.ceil(right - left)), "visible");
    const { first, last, step, ticks } = sectionAxis(samples.road ? [...samples.values, ...samples.road] : samples.values, precision, h);
    const labelY = h - 5, xTexts = [zoomed ? distanceReading(start) : "0", distanceReading(end)];
    ctx.textBaseline = "alphabetic";
    const xAscent = Math.max(...xTexts.map(text => ctx.measureText(text).actualBoundingBoxAscent));
    ctx.textBaseline = "middle";
    const yMetrics = ticks.map(text => ctx.measureText(text));
    const top = Math.ceil(Math.max(...yMetrics.map(m => m.actualBoundingBoxAscent))) + 4;
    const bottom = labelY - Math.ceil(xAscent + Math.max(...yMetrics.map(m => m.actualBoundingBoxDescent))) - 5;
    if (bottom <= top) {
        ctx.restore();
        return;
    }
    const labelWidth = Math.max(1, (right - left - labelGap) / 2);
    const xLabels = [
        axisLabel(ctx, xTexts[0], left, labelY, "left", "alphabetic", labelWidth),
        axisLabel(ctx, xTexts[1], right, labelY, "right", "alphabetic", labelWidth)
    ];
    const xTicks = zoomed ? middleTicks(ctx, range, left, right, labelY, xLabels) : [];
    const yLabels = ticks.map((text, i) => axisLabel(ctx, text, left - 3, bottom - i / (last - first) * (bottom - top), "right", "middle", left - 3));
    ctx.restore();
    return { w, h, left, right, top, bottom, length, range, precision, unit, first, last, step, ...samples, xLabels, xTicks, yLabels, labelY };
}

function drawLabel(ctx: Context, label: AxisLabel): void {
    if (label.width <= 0) return;
    ctx.textAlign = label.align;
    ctx.textBaseline = label.baseline;
    ctx.fillText(label.text, label.x, label.y, label.width);
}

function readingLabel(ctx: Context, text: string, [x, y]: Point, left: number, right: number, horizontal: boolean): AxisLabel {
    const width = Math.max(0, Math.min(ctx.measureText(text).width, right - left - 2 * paddingX));
    const half = width / 2 + paddingX;
    const center = horizontal ? clamp(x, left + half, right - half) : right - half;
    const label = axisLabel(ctx, text, center, y, "center", horizontal ? "alphabetic" : "middle", width);
    return { ...label, box: [center - half, label.box[1] - paddingY, center + half, label.box[3] + paddingY] };
}

function readingAt(ctx: Context, plot: SectionPlot, s: number): { x: number; y: number | undefined; labels: AxisLabel[]; } | undefined {
    const { left, right, bottom, top, labelY, range: [start, end], values, precision, unit, first, last, step } = plot;
    if (s < start || s > end) return;
    const t = (s - start) / (end - start || 1), x = left + t * (right - left);
    const i = t * (values.length - 1), base = Math.floor(i), fraction = i - base, a = values[base], b = values[base + 1];
    const result = plot.read?.(s);
    const value = result ? result.value : fraction === 0 ? a : a === undefined || b === undefined ? undefined : a + fraction * (b - a);
    const grade = result?.grade;
    const distance = plot.stations ? displayReading(s, displaySteps.length, "m") : distanceReading(s);
    const text = grade === undefined ? distance : distance + " " + displayReading(grade * 100, .1, "%");
    const labels = [readingLabel(ctx, text, [x, labelY], left, right, true)];
    const y = value === undefined ? undefined : bottom - (value / step - first) / (last - first) * (bottom - top);
    if (y !== undefined) labels.push(readingLabel(ctx, displayReading(value, precision, unit), [left - 3, y], 0, left - 3, false));
    return { x, y, labels };
}

function closeTo([l, t, r, b]: Box, [left, top, right, bottom]: Box): boolean {
    return r + labelGap > left && l - labelGap < right && b + labelGap > top && t - labelGap < bottom;
}

export function drawSection(ctx: Context, plot: SectionPlot, theme: Theme, s: number | undefined, radius: number): void {
    const { w, h, left, right, top, bottom, first, last, step, values, yLabels, xTicks, xLabels } = plot;
    const colors = interfaceColors[theme], { bgPanel, text } = mapColors[theme];
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.font = axisFont;
    const reading = s === undefined ? undefined : readingAt(ctx, plot, s);
    function line(x: number, y: number, toX: number, toY: number): void {
        ctx.moveTo(x, y);
        ctx.lineTo(toX, toY);
    }
    ctx.beginPath();
    for (const tick of yLabels) line(left, tick.y, right, tick.y);
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = .7;
    ctx.stroke();

    const [startDistance, endDistance] = plot.range;
    const sx = (i: number): number => {
        const fraction = plot.stations ? (plot.stations[i] - startDistance) / (endDistance - startDistance || 1) : i / (values.length - 1);
        return left + fraction * (right - left);
    };
    const sy = (v: number): number => bottom - (v / step - first) / (last - first) * (bottom - top);
    for (let i = 0; i < values.length;) {
        if (values[i] === undefined) {
            i++;
            continue;
        }
        const start = i;
        ctx.beginPath();
        ctx.moveTo(sx(i), sy(values[i]!));
        while (++i < values.length && values[i] !== undefined) ctx.lineTo(sx(i), sy(values[i]!));
        ctx.lineTo(sx(i - 1), bottom);
        ctx.lineTo(sx(start), bottom);
        ctx.closePath();
        ctx.fillStyle = sectionColors.ground;
        ctx.fill();
        ctx.strokeStyle = sectionColors.groundOutline;
        ctx.lineWidth = .8;
        ctx.stroke();
    }

    if (plot.road) {
        ctx.beginPath();
        let connected = false;
        for (const [i, z] of plot.road.entries()) {
            if (z === undefined) connected = false;
            else {
                if (connected) ctx.lineTo(sx(i), sy(z));
                else ctx.moveTo(sx(i), sy(z));
                connected = true;
            }
        }
        ctx.strokeStyle = mapColors[theme].roadEdge;
        ctx.lineWidth = 2;
        ctx.stroke();
    }

    if (xTicks.length) {
        ctx.beginPath();
        for (const tick of xTicks) line(tick.x, bottom, tick.x, bottom + 3);
        ctx.strokeStyle = colors.textSecondary;
        ctx.lineWidth = 1;
        ctx.stroke();
    }
    ctx.fillStyle = colors.textSecondary;
    for (const label of [...yLabels, ...xLabels, ...xTicks])
        if (!reading?.labels.some(readout => closeTo(label.box, readout.box))) drawLabel(ctx, label);

    if (reading) {
        const { x, y, labels } = reading;
        ctx.strokeStyle = colors.textSecondary;
        ctx.lineWidth = 1;
        ctx.beginPath();
        line(x, top, x, bottom);
        if (y !== undefined) line(left, y, right, y);
        ctx.stroke();
        if (y !== undefined) {
            ctx.fillStyle = text;
            ctx.beginPath();
            ctx.arc(x, y, 3, 0, 2 * Math.PI);
            ctx.fill();
        }
        for (const label of labels) {
            const [l, t, r, b] = label.box;
            ctx.beginPath();
            ctx.roundRect(l, t, r - l, b - t, radius);
            ctx.fillStyle = bgPanel;
            ctx.fill();
            ctx.strokeStyle = colors.border;
            ctx.stroke();
            ctx.fillStyle = text;
            drawLabel(ctx, label);
        }
    }
    ctx.restore();
}