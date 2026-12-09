import { flattenPath } from "../design/path.ts";
import { type Curve } from "../design/v5.ts";
import { mixPoint, stations } from "../math/geometry.ts";
import { type Ground } from "./ground.ts";

export type RoadProfile = {
    length: number;
    points: [number, number, number | undefined][];
    startHeight: number | undefined;
    endHeight: number | undefined;
    maxGrade: number | undefined;
};

export function roadProfile(centerline: Curve, step: number, ground: Ground): RoadProfile {
    const line = [centerline.nodes[0].p, ...flattenPath(centerline, step / 8).map(segment => segment.b)];
    const distances = stations(line), length = distances.at(-1)!;
    const points: RoadProfile["points"] = [];
    let segment = 0, previous = 0, maxGrade: number | undefined;
    function sample(s: number): void {
        while (s > distances[segment + 1]) segment++;
        const span = distances[segment + 1] - distances[segment];
        const point = s === length ? line.at(-1)! :
            mixPoint(line[segment], line[segment + 1], span ? (s - distances[segment]) / span : 0);
        const z = ground(point), last = points.at(-1)?.[2];
        if (z !== undefined && last !== undefined)
            maxGrade = Math.max(maxGrade ?? 0, Math.abs(z - last) / (s - previous));
        points.push([point[0], point[1], z]);
        previous = s;
    }
    sample(0);
    for (let i = 1; i * step < length - 1e-9; i++) sample(i * step);
    if (length > 0) sample(length);
    return { length, points, startHeight: points[0][2], endHeight: points.at(-1)![2], maxGrade };
}