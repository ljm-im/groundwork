import { bounds, type Box, type Point } from "../core/math/geometry.ts";
import { type HighlightState } from "./geoOverlay.ts";
import { overlay, type MapColors } from "./palette.ts";

type Edge = { a: Point; b: Point };

export const roadEdgeWidth = 1;
export const roadWidth = (meters: number, scale: number): number => Math.max(3, meters * scale);
const directions: Point[] = [[-1, 0], [1, 0], [0, -1], [0, 1]];

function direction({ a, b }: Edge): Point {
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy) || 1;
    return [dx / length, dy / length];
}

export function roadBandBounds(edges: readonly Edge[], radius: number): Box | undefined {
    const points: Point[] = [];
    let previous: Point | undefined;
    for (const edge of edges) {
        const [x, y] = direction(edge), { a, b } = edge;
        if (!x && !y) continue;
        for (const [px, py] of [a, b]) points.push([px - radius * y, py + radius * x], [px + radius * y, py - radius * x]);
        if (previous) for (const [dx, dy] of directions) {
            if (dx * previous[0] + dy * previous[1] >= 0 && dx * x + dy * y <= 0)
                points.push([a[0] + radius * dx, a[1] + radius * dy]);
        }
        previous = [x, y];
    }
    if (points.length) return bounds(points);
}

function bandPath(edges: readonly Edge[], extension = 0): Path2D {
    const path = new Path2D(), first = edges[0], last = edges.at(-1)!;
    const start = direction(first), end = direction(last);
    path.moveTo(first.a[0] - start[0] * extension, first.a[1] - start[1] * extension);
    for (const { b } of edges.slice(0, -1)) path.lineTo(...b);
    path.lineTo(last.b[0] + end[0] * extension, last.b[1] + end[1] * extension);
    return path;
}

export function paintRoadBand(ctx: CanvasRenderingContext2D, canvas: OffscreenCanvas, edges: readonly Edge[], width: number, dpr: number,
    colors: MapColors, state?: HighlightState): void {
    const line = edges.filter(({ a, b }) => a[0] !== b[0] || a[1] !== b[1]);
    const outer = width + 2 * roadEdgeWidth, outline = state ? overlay.selectedWidth : 0;
    const box = roadBandBounds(line, outer / 2);
    if (!box) return;
    const pad = 2 * outline + 1;
    const left = Math.max(0, Math.floor((box[0] - pad) * dpr)), top = Math.max(0, Math.floor((box[1] - pad) * dpr));
    const right = Math.min(ctx.canvas.width, Math.ceil((box[2] + pad) * dpr)), bottom = Math.min(ctx.canvas.height, Math.ceil((box[3] + pad) * dpr));
    const frameWidth = right - left, frameHeight = bottom - top;
    if (frameWidth <= 0 || frameHeight <= 0) return;
    if (canvas.width < frameWidth) canvas.width = frameWidth;
    if (canvas.height < frameHeight) canvas.height = frameHeight;
    const band = canvas.getContext("2d")!;
    band.resetTransform();
    band.clearRect(0, 0, frameWidth, frameHeight);
    band.setTransform(dpr, 0, 0, dpr, -left, -top);
    band.lineJoin = "round";
    band.lineCap = "butt";
    const path = bandPath(line);
    function stroke(shape: Path2D, pixels: number, color: string, composite: GlobalCompositeOperation = "source-over", alpha = 1): void {
        band.globalCompositeOperation = composite;
        band.globalAlpha = alpha;
        band.strokeStyle = color;
        band.lineWidth = pixels;
        band.stroke(shape);
    }
    if (state) {
        stroke(bandPath(line, outline), outer + 2 * outline, colors.accent, "source-over", state === "hovered" ? overlay.segmentHoverOpacity : 1);
        stroke(path, outer, colors.roadEdge, "destination-out");
    }
    stroke(path, outer, colors.roadEdge);
    stroke(path, width, colors.roadEdge, "destination-out");
    stroke(path, width, colors.roadSurface, "destination-over");
    ctx.drawImage(canvas, 0, 0, frameWidth, frameHeight, left, top, frameWidth, frameHeight);
}