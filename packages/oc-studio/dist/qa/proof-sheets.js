/** Visual evidence sheets. Every function only draws and measures; none judges. */
import { drawText, textWidth } from "./proof-font.js";
import { BLACK, PANEL, WHITE, blendPixel, checker, containOnto, createRaster, crop, draw, fillRect, fit, resize, } from "./proof-raster.js";
const GAP = 12;
const HEADER = 28;
const CELL = 480;
const PANEL_MAX = 800;
const FEED_STRIP = 240;
const round = (value) => Math.round(value * 10_000) / 10_000;
function caption(target, text, x, y, width) {
    const scale = textWidth(text, 2) <= width ? 2 : 1;
    drawText(target, text.slice(0, Math.floor(width / (6 * scale))), x, y + (HEADER - 7 * scale) / 2, scale, WHITE);
}
/** Rows of labeled tiles; transparency shows as a checkerboard. */
function grid(tiles, columns, minTile = 240) {
    const width = Math.max(minTile, ...tiles.map((tile) => tile.image.width));
    const height = Math.max(...tiles.map((tile) => tile.image.height));
    const rows = Math.ceil(tiles.length / columns);
    const sheet = createRaster(GAP + columns * (width + GAP), GAP + rows * (height + HEADER + GAP));
    tiles.forEach((tile, index) => {
        const x = GAP + (index % columns) * (width + GAP);
        const y = GAP + Math.floor(index / columns) * (height + HEADER + GAP);
        caption(sheet, tile.label, x, y, width);
        checker(sheet, x, y + HEADER, tile.image.width, tile.image.height);
        draw(sheet, tile.image, x, y + HEADER);
    });
    return sheet;
}
/** Input order is swipe order. */
export async function contactSheet(count, load, feedStrip) {
    const tiles = [];
    const thumbs = [];
    for (let index = 0; index < count; index += 1) {
        const image = await load(index);
        tiles.push({ image: fit(image, CELL, CELL), label: `${index + 1}/${count}` });
        if (feedStrip)
            thumbs.push(fit(image, FEED_STRIP, FEED_STRIP - 2 * GAP));
    }
    const columns = Math.min(4, Math.ceil(Math.sqrt(count)));
    let sheet = grid(tiles, columns);
    if (feedStrip) {
        const stripWidth = GAP + thumbs.reduce((sum, thumb) => sum + thumb.width + GAP, 0);
        const out = createRaster(Math.max(sheet.width, stripWidth), sheet.height + FEED_STRIP);
        draw(out, sheet, 0, 0);
        fillRect(out, 0, sheet.height, out.width, FEED_STRIP, BLACK);
        let x = GAP;
        for (const thumb of thumbs) {
            draw(out, thumb, x, sheet.height + Math.floor((FEED_STRIP - thumb.height) / 2));
            x += thumb.width + GAP;
        }
        sheet = out;
    }
    return { image: sheet, metrics: { count, columns, feedStrip }, notes: ["Tiles follow the input order, left to right."] };
}
/** Composites one pixel onto white in place. */
function flatten(data, at) {
    const alpha = data[at + 3] / 255;
    if (alpha === 1)
        return;
    for (let channel = at; channel < at + 3; channel += 1)
        data[channel] = Math.round(data[channel] * alpha + 255 * (1 - alpha));
    data[at + 3] = 255;
}
/** Takes ownership of both rasters: they are flattened in place so no full-size copy is made. */
export function compareSheet(reference, source) {
    const resized = source.width !== reference.width || source.height !== reference.height;
    const mismatched = Math.abs((source.width / source.height) / (reference.width / reference.height) - 1) > 0.01;
    const contained = mismatched ? containOnto(source, reference.width, reference.height, WHITE) : undefined;
    const candidate = contained?.image ?? resize(source, reference.width, reference.height);
    const { left, top, width: fittedWidth, height: fittedHeight } = contained ?? { left: 0, top: 0, width: reference.width, height: reference.height };
    let total = 0;
    let alphaTotal = 0;
    let changed = 0;
    for (let at = 0; at < reference.data.length; at += 4) {
        const x = (at / 4) % reference.width;
        const y = Math.floor(at / 4 / reference.width);
        const measured = x >= left && x < left + fittedWidth && y >= top && y < top + fittedHeight;
        const alphaDelta = Math.abs(reference.data[at + 3] - candidate.data[at + 3]);
        flatten(reference.data, at);
        flatten(candidate.data, at);
        // Letterbox padding is drawn but never measured.
        if (!measured)
            continue;
        alphaTotal += alphaDelta;
        let peak = 0;
        for (let channel = at; channel < at + 3; channel += 1) {
            const delta = Math.abs(reference.data[channel] - candidate.data[channel]);
            total += delta;
            peak = Math.max(peak, delta);
        }
        if (peak > 8)
            changed += 1;
    }
    const pixels = fittedWidth * fittedHeight;
    const a = fit(reference, PANEL_MAX, PANEL_MAX);
    const b = fit(candidate, PANEL_MAX, PANEL_MAX);
    const c = createRaster(a.width, a.height, BLACK);
    const d = createRaster(a.width, a.height, BLACK);
    for (let at = 0; at < a.data.length; at += 4) {
        for (let channel = at; channel < at + 3; channel += 1) {
            c.data[channel] = Math.min(255, Math.abs(a.data[channel] - b.data[channel]) * 4);
            d.data[channel] = Math.round((a.data[channel] + b.data[channel]) / 2);
        }
    }
    const notes = ["Both images are composited onto white; meanAlphaDifference reports transparency changes separately."];
    if (mismatched) {
        notes.push("Aspect ratios differ; the candidate is letterboxed to preserve proportions rather than stretched.");
        notes.push("Difference metrics cover only the fitted candidate rectangle; fittedCoverage is its share of the reference.");
    }
    else if (resized)
        notes.push("The candidate was resampled to the reference size before comparison.");
    const width = Math.max(240, a.width);
    const sheet = createRaster(GAP + 3 * (width + GAP), GAP + 2 * (a.height + HEADER + GAP));
    const place = (image, label, column, row) => {
        const x = GAP + column * (width + GAP);
        const y = GAP + row * (a.height + HEADER + GAP);
        caption(sheet, label, x, y, width);
        draw(sheet, image, x, y + HEADER);
    };
    place(a, "REFERENCE", 0, 0);
    place(b, "CANDIDATE", 1, 0);
    place(c, "DIFFERENCE X4", 2, 0);
    place(d, "OVERLAY 50%", 2, 1);
    return {
        image: sheet,
        metrics: {
            metricKind: "diagnostic-pixel-difference-not-a-style-score",
            meanAbsoluteDifference: round(total / (pixels * 3 * 255)),
            meanAlphaDifference: round(alphaTotal / (pixels * 255)),
            changedPixelRatio: round(changed / pixels),
            resized,
            ...(mismatched ? {
                letterboxed: true, aspectRatioMismatch: true,
                fittedCoverage: round(pixels / (reference.width * reference.height)),
            } : {}),
        },
        notes,
    };
}
export function detailCrops(source, crops) {
    const tiles = crops.map((entry, index) => {
        const { x, y, width, height, zoom = 2 } = entry;
        if (x + width > source.width || y + height > source.height) {
            throw new Error(`oc_qa_proof crops[${index}] lies outside the ${source.width}x${source.height} image.`);
        }
        if (width * zoom * height * zoom > 4_000_000) {
            const pixels = width * zoom * height * zoom;
            throw new Error(`oc_qa_proof crops[${index}] is larger than 4 MP when zoomed: ${Math.round(width * zoom)}x${Math.round(height * zoom)} `
                + `(${Number((pixels / 1_000_000).toFixed(3))} MP). The cap is width * height * zoom^2 <= 4,000,000; got `
                + `${width} x ${height} x ${zoom}^2 = ${Math.round(pixels)}. Crop a smaller area: at most a `
                + `${Math.floor(400 / (zoom * zoom)) / 100} MP source crop at zoom ${zoom}.`);
        }
        const image = resize(crop(source, x, y, width, height), Math.round(width * zoom), Math.round(height * zoom));
        return { image, label: `${index + 1}. ${entry.label ?? ""} ${x},${y} ${Math.round(zoom * 100)}%` };
    });
    const columns = Math.min(3, Math.ceil(Math.sqrt(tiles.length)));
    return { image: grid(tiles, columns), metrics: { crops: crops.length }, notes: ["Zoom repeats pixels; nothing is smoothed."] };
}
export function alphaMatte(source) {
    const { width, height, data } = source;
    let hasAlpha = false;
    let semi = 0;
    let edge = 0;
    const alphaAt = (x, y) => data[(y * width + x) * 4 + 3];
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const alpha = alphaAt(x, y);
            if (alpha < 255)
                hasAlpha = true;
            if (alpha === 0)
                continue;
            if (alpha < 255) {
                semi += 1;
                edge += 1;
            }
            else if ((x > 0 && alphaAt(x - 1, y) === 0) || (x < width - 1 && alphaAt(x + 1, y) === 0)
                || (y > 0 && alphaAt(x, y - 1) === 0) || (y < height - 1 && alphaAt(x, y + 1) === 0))
                edge += 1;
        }
    }
    const small = fit(source, PANEL_MAX, PANEL_MAX);
    const cell = Math.max(160, small.width);
    const sheet = createRaster(GAP + 2 * (cell + GAP), GAP + 2 * (small.height + HEADER + GAP));
    const backgrounds = [
        ["BLACK", BLACK], ["WHITE", WHITE], ["MAGENTA", [255, 0, 255, 255]], ["CHECKER", undefined],
    ];
    backgrounds.forEach(([label, color], index) => {
        const x = GAP + (index % 2) * (cell + GAP);
        const y = GAP + Math.floor(index / 2) * (small.height + HEADER + GAP);
        caption(sheet, label, x, y, cell);
        if (color)
            fillRect(sheet, x, y + HEADER, small.width, small.height, color);
        else
            checker(sheet, x, y + HEADER, small.width, small.height);
        draw(sheet, small, x, y + HEADER);
    });
    return {
        image: sheet,
        metrics: {
            hasAlpha,
            semiTransparentEdgeRatio: hasAlpha && edge > 0 ? round(semi / edge) : 0,
            semiTransparentPixelRatio: round(semi / (width * height)),
        },
        notes: ["semiTransparentEdgeRatio is partially transparent pixels over all edge pixels: 0 is a hard cut."],
    };
}
const UNSAFE = [255, 0, 80, 90];
const BLEED = [255, 0, 0, 120];
const MARGIN = [255, 190, 0, 90];
/** Fractions of the canvas. These are studio working margins, not platform guarantees. */
const PRESETS = {
    instagram_4x5: {
        aspect: 4 / 5,
        zones: [{ name: "margin", insets: { top: 0.05, right: 0.06, bottom: 0.05, left: 0.06 }, color: UNSAFE }],
        note: "Studio margin for a 4:5 post; the side margins also clear the 3:4 profile-grid crop.",
    },
    reels_9x16: {
        aspect: 9 / 16,
        zones: [{
                name: "platform-ui", insets: { top: 250 / 1920, right: 140 / 1080, bottom: 380 / 1920, left: 54 / 1080 }, color: UNSAFE,
            }],
        note: "Static cover standard at 1080x1920 (250/140/380/54); for burned-in captions pass custom margins.",
    },
    youtube_16x9: {
        aspect: 16 / 9,
        zones: [{ name: "title-safe", insets: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 }, color: UNSAFE }],
        note: "5% title-safe margin; also keep the bottom-right corner clear of the duration badge.",
    },
    print_a4_bleed: {
        aspect: 216 / 303,
        zones: [
            { name: "bleed", insets: { top: 3 / 303, right: 3 / 216, bottom: 3 / 303, left: 3 / 216 }, color: BLEED },
            { name: "safe-margin", insets: { top: 6 / 303, right: 6 / 216, bottom: 6 / 303, left: 6 / 216 }, color: MARGIN },
        ],
        note: "Assumes a 216x303 mm canvas (A4 with 3 mm bleed, either orientation) and 3 mm safety inside the trim.",
    },
};
/** A landscape canvas swaps the portrait preset's axes. */
function presetFor(name, width, height) {
    const preset = PRESETS[name];
    if (name !== "print_a4_bleed" || width <= height)
        return preset;
    return {
        ...preset,
        aspect: 1 / preset.aspect,
        zones: preset.zones.map((zone) => ({
            ...zone,
            insets: { top: zone.insets.left, bottom: zone.insets.right, left: zone.insets.top, right: zone.insets.bottom },
        })),
    };
}
export function safeZoneOverlay(source, preset, margins) {
    const { width, height } = source;
    const chosen = preset ? presetFor(preset, width, height) : {
        aspect: undefined,
        zones: [{ name: "custom", insets: margins ?? {}, color: UNSAFE }],
        note: "Custom margins: below 1 is a fraction, otherwise pixels.",
    };
    const aspectMatches = chosen.aspect === undefined ? undefined : Math.abs((width / height) / chosen.aspect - 1) <= 0.01;
    const notes = [chosen.note];
    if (aspectMatches === false) {
        notes.push(`The ${width}x${height} aspect ratio does not match the ${preset} preset; its zones may be misplaced.`);
    }
    const image = createRaster(width, height, PANEL);
    checker(image, 0, 0, width, height);
    draw(image, source, 0, 0);
    const zones = chosen.zones.map(({ name, insets, color }) => {
        const px = (value, size) => Math.min(size, Math.round(value === undefined ? 0 : value < 1 ? value * size : value));
        const top = px(insets.top, height);
        const bottom = px(insets.bottom, height);
        const left = px(insets.left, width);
        const right = px(insets.right, width);
        const inside = (x, y) => x >= left && x < width - right && y >= top && y < height - bottom;
        const line = Math.max(1, Math.round(Math.min(width, height) / 540));
        for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
                if (!inside(x, y))
                    blendPixel(image, x, y, color[0], color[1], color[2], color[3]);
                else if (x < left + line || x >= width - right - line || y < top + line || y >= height - bottom - line) {
                    blendPixel(image, x, y, color[0], color[1], color[2], 255);
                }
            }
        }
        return { name, insetsPx: { top, right, bottom, left } };
    });
    const metrics = {
        width, height, preset: preset ?? "custom", ...(aspectMatches === undefined ? {} : { aspectMatches }), zones,
    };
    return { image, metrics, notes };
}
//# sourceMappingURL=proof-sheets.js.map