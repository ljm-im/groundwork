import { heightId } from "../design/defaults.ts";
import { type Terrain } from "../design/results.ts";
import { type Point } from "../math/geometry.ts";

export type Ground = (point: Point) => number | undefined;

export function triangulatedGround(terrain: Terrain): Ground {
    const { values, defined } = terrain.fields[heightId];
    return triangulatedSampler(terrain.grid, values, defined);
}

export function triangulatedSampler(grid: Terrain["grid"], values: Float32Array, defined: Uint8Array): Ground {
    const { step, width, height } = grid, west = grid.x(0), north = grid.y(0);
    const east = west + (width - 1) * step, south = north - (height - 1) * step;
    return ([x, y]) => {
        if (width < 2 || height < 2 || x < west || x > east || y < south || y > north) return;
        const u = Math.min(width - 1, (x - west) / step), v = Math.min(height - 1, (north - y) / step);
        const c = Math.min(Math.floor(u), width - 2), r = Math.min(Math.floor(v), height - 2);
        const a = u - c, b = v - r, nw = r * width + c, se = nw + width + 1;
        if (!defined[nw] || !defined[se]) return;
        if (a === b) return (1 - a) * values[nw] + a * values[se];
        if (a > b) {
            const ne = nw + 1;
            if (defined[ne]) return (1 - a) * values[nw] + (a - b) * values[ne] + b * values[se];
        }
        else {
            const sw = nw + width;
            if (defined[sw]) return (1 - b) * values[nw] + (b - a) * values[sw] + a * values[se];
        }
    };
}