/** Structural and craft facts about an SVG master, read from the markup alone. */
import { readFileSync, statSync } from "node:fs";
import { IDENTITY, MAX_TRANSFORM_LENGTH, coordinate, corners, multiply, numbers, outline, parseTransform, resolveLength, transformed, } from "./proof-svg-geometry.js";
import { createImageReader } from "./proof-svg-images.js";
import { parseElements } from "./proof-xml.js";
const MAX_SVG_BYTES = 32 * 1024 * 1024;
const MAX_LISTED = 40;
/** Image boxes compared with text anchors. */
const MAX_COMPARED = 1000;
/** Content here is not painted where it is written. */
const HIDDEN = new Set(["defs", "clipPath", "mask", "pattern", "symbol", "marker"]);
const ROOT = { matrix: IDENTITY, indirect: false, none: false, nested: false, unmeasured: false };
const hasDisplayNone = ({ attributes }) => attributes.get("display")?.trim() === "none"
    || (attributes.get("style") ?? "").split(";").some((entry) => entry.replace(/\s|!important/g, "") === "display:none");
/** One pass in document order: a parent is always seen before its children. */
function contextsOf(elements, root) {
    const contexts = new Map();
    for (const element of elements) {
        const inherited = (element.parent && contexts.get(element.parent)) ?? ROOT;
        const transform = element.attributes.get("transform");
        const oversized = transform !== undefined && transform.length > MAX_TRANSFORM_LENGTH;
        contexts.set(element, {
            matrix: transform === undefined || oversized ? inherited.matrix : multiply(inherited.matrix, parseTransform(transform)),
            indirect: inherited.indirect || HIDDEN.has(element.name),
            none: inherited.none || hasDisplayNone(element),
            nested: inherited.nested || (element.name === "svg" && element !== root),
            unmeasured: inherited.unmeasured || oversized,
        });
    }
    return contexts;
}
/** `font-family` declarations of a style attribute or sheet; quoted values may hold separators. */
const styleFamilies = (css) => [...css.matchAll(/(?:^|[;{\s])font-family\s*:((?:"[^"]*"|'[^']*'|[^;{}"'])*)/gi)]
    .map((match) => match[1].replace(/!important/i, ""));
const familyNames = (list) => list.split(",").map((name) => name.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
/** The shown size of an image in user units; undefined when a length cannot be resolved. */
function shownSize(element, source, viewport) {
    const given = (name) => {
        const value = element.attributes.get(name)?.trim();
        return value === undefined || value === "auto" ? null : resolveLength(value, viewport?.[name]);
    };
    const width = given("width");
    const height = given("height");
    if (width === undefined || height === undefined)
        return undefined;
    if (width !== null && height !== null)
        return { width, height };
    const intrinsic = source.size;
    if (!intrinsic)
        return undefined;
    if (width !== null)
        return { width, height: (width * intrinsic.height) / intrinsic.width };
    if (height !== null)
        return { width: (height * intrinsic.width) / intrinsic.height, height };
    return intrinsic;
}
export function auditSvg(svgPath, workspaceRoot) {
    if (statSync(svgPath).size > MAX_SVG_BYTES)
        throw new Error("oc_qa_proof svg_audit reads SVG files up to 32 MB.");
    const elements = parseElements(readFileSync(svgPath, "utf8"));
    const root = elements.find((element) => element.name === "svg");
    if (!root)
        throw new Error("oc_qa_proof could not find an <svg> root in the file.");
    const declared = numbers(root.attributes.get("viewBox"));
    const length = (name) => resolveLength(root.attributes.get(name) ?? "", undefined);
    const width = length("width");
    const height = length("height");
    const viewBox = declared.length === 4 ? declared
        : width && height ? [0, 0, width, height] : undefined;
    const viewport = viewBox && { width: viewBox[2], height: viewBox[3] };
    const rootScale = viewport && width ? width / viewport.width : viewport && height ? height / viewport.height : 1;
    const inchesPerUnit = rootScale / 96;
    const contexts = contextsOf(elements, root);
    const reader = createImageReader(svgPath, workspaceRoot);
    const fonts = new Set();
    const images = [];
    const imageBoxes = [];
    const anchors = [];
    const overflow = [];
    let overflowCount = 0;
    let unmeasuredPaths = 0;
    let textCount = 0;
    let foreignObjects = 0;
    let uses = 0;
    let unresolvedImages = 0;
    const measure = (element, box) => {
        if (!viewBox)
            return;
        const [x, y, w, h] = viewBox;
        const beyond = Object.entries({ left: x - box[0], top: y - box[1], right: box[2] - (x + w), bottom: box[3] - (y + h) })
            .filter(([, value]) => value > 0.5);
        if (beyond.length === 0)
            return;
        overflowCount += 1;
        if (overflow.length >= MAX_LISTED)
            return;
        const id = element.attributes.get("id");
        overflow.push({
            element: element.name, ...(id === undefined ? {} : { id }),
            ...Object.fromEntries(beyond.map(([side, value]) => [side, Math.round(value * 10) / 10])),
        });
    };
    const inventory = (element, context) => {
        const { attributes } = element;
        const source = reader.read(attributes.get("href") ?? attributes.get("xlink:href") ?? "");
        const item = { ...source.info };
        if (source.size)
            Object.assign(item, { pixelWidth: source.size.width, pixelHeight: source.size.height });
        if (context.indirect)
            item.indirect = true;
        if (context.none)
            item.hidden = true;
        if (context.nested)
            item.nestedViewport = true;
        images.push(item);
        if (context.indirect || context.none || context.nested || context.unmeasured)
            return;
        const shown = shownSize(element, source, viewport);
        if (!shown) {
            unresolvedImages += 1;
            return;
        }
        const { matrix } = context;
        if (source.size) {
            const ppi = [
                source.size.width / (shown.width * Math.hypot(matrix[0], matrix[1]) * inchesPerUnit),
                source.size.height / (shown.height * Math.hypot(matrix[2], matrix[3]) * inchesPerUnit),
            ];
            // "meet" shrinks to the tighter side, "slice" grows to the looser one, "none" stretches both.
            const effective = /none|slice/.test(attributes.get("preserveAspectRatio") ?? "") ? Math.min(...ppi) : Math.max(...ppi);
            if (Number.isFinite(effective))
                item.effectivePpi = Math.round(effective);
        }
        const x = coordinate(element, "x", "x", viewport);
        const y = coordinate(element, "y", "y", viewport);
        const box = x !== undefined && y !== undefined ? transformed(matrix, corners(x, y, shown.width, shown.height)) : undefined;
        if (!box)
            return;
        if (imageBoxes.length < MAX_COMPARED)
            imageBoxes.push(box);
        measure(element, box);
    };
    for (const element of elements) {
        const { name, attributes } = element;
        const context = contexts.get(element);
        const families = [
            ...(attributes.has("font-family") ? [attributes.get("font-family")] : []),
            ...styleFamilies(attributes.get("style") ?? ""),
            ...(name === "style" ? styleFamilies(element.text) : []),
        ];
        families.flatMap(familyNames).forEach((family) => fonts.add(family));
        if (name === "foreignObject")
            foreignObjects += 1;
        if (name === "text")
            textCount += 1;
        if (name === "use")
            uses += 1;
        if (element === root)
            continue;
        if (name === "image")
            inventory(element, context);
        if (name === "image" || context.indirect || context.none || context.nested || context.unmeasured)
            continue;
        if (name === "path")
            unmeasuredPaths += 1;
        if (name === "text") {
            const x = coordinate(element, "x", "x", viewport) ?? 0;
            const y = coordinate(element, "y", "y", viewport) ?? 0;
            const anchor = transformed(context.matrix, [x, y]);
            if (anchor)
                anchors.push([anchor[0], anchor[1]]);
        }
        const points = outline(element, viewport);
        const box = points && transformed(context.matrix, points);
        if (box)
            measure(element, box);
    }
    const textOverRaster = anchors.filter(([x, y]) => imageBoxes.some(([x1, y1, x2, y2]) => x >= x1 && x <= x2 && y >= y1 && y <= y2)).length;
    const embedded = images.filter((item) => item.source === "embedded");
    const all = [...contexts.values()];
    const notes = ["Bounds cover rect, image, circle, ellipse, line and polygon shapes; paths, strokes and text extents are not measured."];
    if (textCount > 0)
        notes.push(`${textCount} live <text> element(s): outline them for logo and print delivery, or confirm the fonts ship.`);
    if (textOverRaster > 0) {
        notes.push("Text sits over raster images: check WCAG contrast on the rendered export with region_contrast; a "
            + "feathered shade or a quiet zone of the image can carry legibility without an opaque box.");
    }
    if (uses > 0)
        notes.push(`${uses} <use> reference(s) are not expanded.`);
    if (images.some((item) => item.indirect)) {
        notes.push("Some images are indirect (inside defs, pattern, symbol, mask or similar); their printed size and PPI are unknown.");
    }
    if (unresolvedImages > 0)
        notes.push(`${unresolvedImages} image size(s) could not be resolved, so effectivePpi is omitted.`);
    if (all.some((context) => context.none))
        notes.push("display:none subtrees are not measured.");
    if (all.some((context) => context.nested))
        notes.push("Content of a nested <svg> viewport is not measured.");
    if (all.some((context) => context.unmeasured))
        notes.push("An oversized transform attribute left its subtree unmeasured.");
    if (reader.limited())
        notes.push("The linked file limit was reached; some linked images were not read.");
    return {
        metrics: {
            ...(viewBox ? { viewBox } : {}),
            viewBoxDeclared: declared.length === 4,
            images: {
                count: images.length, embeddedCount: embedded.length,
                embeddedBytes: embedded.reduce((sum, item) => sum + Number(item.bytes), 0),
                items: images.slice(0, MAX_LISTED),
            },
            foreignObjectCount: foreignObjects,
            fontFamilies: [...fonts].sort(),
            textElementCount: textCount,
            textOverRaster,
            boundsOverflow: overflow,
            boundsOverflowCount: overflowCount,
            unmeasuredPathCount: unmeasuredPaths,
        },
        notes,
    };
}
//# sourceMappingURL=proof-svg.js.map