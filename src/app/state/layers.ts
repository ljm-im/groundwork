import * as i18n from "../i18n.svelte.ts";
import { gridDefaults, layerDefaults, type GridDisplay } from "../../core/edit/display.ts";

export const layerNames = {
    geoNodes: i18n.t("layers.terrainOutlines"),
    sections: i18n.t("common.section"),
    labels: i18n.t("layers.terrainNames"),
    objects: i18n.t("objects.title"),
    marks: i18n.t("common.mark"),
    issues: i18n.t("layers.issuePositions"),
    geometry: i18n.t("layers.geometryVariables")
};

const storageKey = "groundwork/map-display-v1";

type DisplaySettings = {
    layers: {
        geoNodes: boolean;
        objects: boolean;
        geometry: boolean;
        sections: boolean;
        contours: boolean;
        contourLabels: boolean;
        labels: boolean;
        marks: boolean;
        issues: boolean;
        grid: boolean;
        fineGrid: boolean;
    };
    grid: {
        mode: "meters" | "pixels";
        meters: number;
        pixels: number;
    };
};

export function readDisplaySettings(): DisplaySettings {
    const layers = { ...layerDefaults }, grid = { ...gridDefaults };
    try {
        const stored = JSON.parse(localStorage.getItem(storageKey) ?? "null");
        for (const key of Object.keys(layers) as (keyof typeof layers)[])
            if (typeof stored?.layers?.[key] === "boolean") layers[key] = stored.layers[key];
        if (stored?.grid?.mode === "meters") grid.mode = "meters";
        for (const key of ["meters", "pixels"] as const) {
            const value = stored?.grid?.[key];
            if (Number.isFinite(value) && value > 0) grid[key] = value;
        }
    }
    catch { /* Display settings remain available in memory. */ }
    return { layers, grid };
}

export function saveDisplaySettings(layers: typeof layerDefaults, grid: GridDisplay): void {
    try {
        localStorage.setItem(storageKey, JSON.stringify({ layers, grid }));
    }
    catch { /* Display settings remain available in memory. */ }
}