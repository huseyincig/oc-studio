/** Editing, alignment, path operation and Live Path Effect MCP tools for oc-inkscape. */
import { statSync } from "node:fs";
import { textResult } from "./mcp-stdio.js";
import { runPathOps } from "./inkscape-runner.js";
import { findById, parseSvg, removeNode, serializeSvg, walkNodes } from "./svg-xml.js";
import { applyAlignDistribute, applyEditBatch } from "./svg-edit.js";
import { applyLpeToElement } from "./svg-builders.js";
import { extractDocumentSummary } from "./svg-audit.js";
import { loadBoxes } from "./svg-boxes.js";
import { loadWorkspaceImage, readWorkspaceImage } from "./image-source.js";
import { addSilhouetteGuide, traceSilhouette } from "./silhouette-trace.js";
import { offsetPathElements } from "./svg-path-target.js";
import { LPE_RECOMPUTE_NOTE, lpeEffectKey } from "./lpe-effects.js";
const PATH_OPS = ["union", "difference", "intersection", "division", "exclusion", "object_to_path", "combine", "break_apart", "simplify", "inset", "outset", "stroke_to_path", "text_to_path", "fit_page_to_content", "trace_bitmap", "fracture", "flatten", "split"];
const LPE_KINDS = ["fillet_chamfer", "mirror_symmetry", "bend", "envelope", "roughen", "power_stroke", "offset", "simplify", "spiro", "sketch", "tiling", "attach_path", "fill_between_strokes", "clone_original", "rotate_copies", "pattern_along_path", "ruler", "measure_segments", "perspective_envelope"];
const ALIGN_MODES = ["left", "center_x", "right", "top", "center_y", "bottom", "horizontal", "vertical"];
function argString(args, key) { return typeof args[key] === "string" ? args[key] : undefined; }
function reqString(args, key) {
    const value = argString(args, key);
    if (!value || !value.trim())
        throw new Error(`Missing required string argument "${key}".`);
    return value;
}
function argNumber(args, key) {
    const value = args[key];
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    return typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : undefined;
}
function argBool(args, key) { return typeof args[key] === "boolean" ? args[key] : undefined; }
function stringArray(args, key) { return Array.isArray(args[key]) ? args[key].filter((item) => typeof item === "string") : undefined; }
function isRecord(value) { return typeof value === "object" && value !== null && !Array.isArray(value); }
function jsonResult(payload) { return textResult(JSON.stringify(payload, null, 2)); }
function localName(name) { return name.includes(":") ? name.split(":").pop() ?? name : name; }
function isLpeDefinition(node) {
    return !!node && node.type === "element" && localName(node.name).toLowerCase() === "path-effect";
}
function isEffectReferencedElsewhere(root, effectId) {
    const needle = `#${effectId}`;
    let referenced = false;
    walkNodes(root, (node) => {
        if (referenced || node.type !== "element")
            return;
        for (const value of Object.values(node.attrs)) {
            let index = value.indexOf(needle);
            while (index >= 0) {
                const after = value[index + needle.length];
                if (after === undefined || !/[A-Za-z0-9_.:-]/.test(after)) {
                    referenced = true;
                    return;
                }
                index = value.indexOf(needle, index + 1);
            }
        }
    });
    return referenced;
}
function inferPreset(width, height) {
    const entries = [["ig_post_4x5", 1080, 1350], ["ig_square_1x1", 1080, 1080], ["ig_story_9x16", 1080, 1920], ["facebook_feed_ad", 1200, 628], ["youtube_thumb", 1280, 720], ["a4_portrait", 794, 1123], ["a4_landscape", 1123, 794], ["hd_16x9", 1920, 1080]];
    return entries.find(([, w, h]) => w === width && h === height)?.[0];
}
/** Build the editing, alignment, path-op, LPE and silhouette-guide tools bound to one runtime. */
export function createEditTools(runtime) {
    const editBatch = {
        name: "doc_edit_batch",
        description: "Apply up to 64 atomic typed DOM edits with $0/$1 intra-batch ids; snapshots only when changed. create_tile_clones {sourceId, id?, parentId?} links <use> tiles (max 400; a visible source is tile 0): layout \"grid\" {rows, cols, stepX, stepY, rowShift?, rotationStep?, scaleStep?} or \"radial\" {count, centerX, centerY, startAngle?, sweep?}. place_image {filePath (workspace PNG/JPEG/WebP, max 4 MiB), x?, y?, width?, height?, preserveAspectRatio?, id?, parentId?} returns natural size. create_shape accepts fillRule/clipRule (nonzero|evenodd); create_gradient spreadMethod; create_mesh_gradient {rows, cols (1-16), colors: (rows+1)x(cols+1) grid of CSS color or {color, opacity}, id?, x?, y?, width?, height?, gradientUnits?, applyTo?: element id (sets fill)} returns data.paint url(#id); browsers do not render SVG 2 mesh gradients, so deliver PNG/PDF via doc_export; create_symbol {sourceIds?|content?, viewBox?}, place it with create_clone {width, height}; create_text {shapeInside?, textLength?, lengthAdjust?}. Technical: project_isometric {targetId, plane: top|left|right, origin?}; create_dimension {from:{x,y}, to:{x,y}, offset?, label?, unit?, scale?, precision?}; create_callout {anchor, label:{x,y}, text}; create_guide {orientation: horizontal|vertical | angle, x?, y?, label?}. Pages: add_page {width?, height?, x?, y?, label?, margin?}; resize_page {pageId, width?, height?}; delete_page {pageId}; reorder_page {fromPage, toPage} (1-based; a new first page becomes the viewport).",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, ops: { type: "array", items: { type: "object" } }, dryRun: { type: "boolean" }, pruneDefs: { type: "boolean" }, label: { type: "string" } }, required: ["docId", "ops"] },
        async handler(args) {
            const docId = reqString(args, "docId");
            if (!Array.isArray(args.ops))
                throw new Error("`ops` must be an array of edit operations.");
            const dryRun = argBool(args, "dryRun") === true, svg = runtime.store.readWorkingCopy(docId);
            const result = applyEditBatch(svg, args.ops, { pruneDefs: argBool(args, "pruneDefs") === true, loadImage: (filePath) => loadWorkspaceImage(runtime.workspaceRoot, filePath) });
            let snapshotId = null;
            if (result.changed && !dryRun) {
                const session = runtime.store.writeWorkingCopy(docId, result.svg, { label: argString(args, "label") ?? "doc_edit_batch" });
                snapshotId = session.snapshots[session.snapshots.length - 1]?.id ?? null;
            }
            return jsonResult({ docId, changed: result.changed, snapshotId, created: result.created, modified: result.modified, deleted: result.deleted, opResults: result.opResults, dryRun, beforeHash: result.beforeHash, afterHash: result.afterHash });
        },
    };
    const writeSvg = {
        name: "doc_write_svg",
        description: "Replace a document with complete sanitized SVG markup after taking a pre-mutation snapshot.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, svg: { type: "string" }, label: { type: "string" } }, required: ["docId", "svg"] },
        async handler(args) {
            const docId = reqString(args, "docId"), svg = reqString(args, "svg"), root = parseSvg(svg);
            if (localName(root.name).toLowerCase() !== "svg")
                throw new Error("doc_write_svg requires an <svg> root element.");
            const canonical = serializeSvg(root), previous = runtime.store.readWorkingCopy(docId);
            const session = runtime.store.writeWorkingCopy(docId, canonical, { label: argString(args, "label") ?? "doc_write_svg" });
            return jsonResult({ docId, changed: previous !== canonical, snapshotId: session.snapshots[session.snapshots.length - 1]?.id ?? null, workingPath: session.workingPath, sizeBytes: Buffer.byteLength(canonical, "utf8"), summary: extractDocumentSummary(canonical) });
        },
    };
    const alignDistribute = {
        name: "doc_align_distribute",
        description: "Align or distribute elements against canvas, safe zone, selection or another target using live Inkscape geometry when available.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, mode: { type: "string", enum: ALIGN_MODES }, targetIds: { type: "array", items: { type: "string" }, minItems: 1 }, relativeTo: { type: "string" }, referenceId: { type: "string" }, preset: { type: "string" }, safeMargin: { type: "number" }, gap: { type: "number" }, label: { type: "string" } }, required: ["docId", "mode", "targetIds"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), mode = argString(args, "mode");
            if (!mode)
                throw new Error("Missing required alignment/distribution `mode`.");
            if (!ALIGN_MODES.includes(mode))
                throw new Error(`Unsupported alignment/distribution mode: ${mode}`);
            const explicit = stringArray(args, "targetIds");
            if (!explicit || explicit.length === 0)
                throw new Error("doc_align_distribute requires non-empty `targetIds`.");
            const session = runtime.store.getSession(docId), svg = runtime.store.readWorkingCopy(docId), summary = extractDocumentSummary(svg);
            const preset = argString(args, "preset") ?? inferPreset(summary.width, summary.height), relativeTo = argString(args, "relativeTo") ?? "canvas";
            const referenceId = argString(args, "referenceId") ?? argString(args, "referenceTargetId");
            const { boxes, source } = await loadBoxes(await runtime.resolveBinary(), session.workingPath, svg, summary.viewBox, runtime.runOptions(context?.signal));
            const targets = explicit;
            const safeMargin = argNumber(args, "safeMargin"), gap = argNumber(args, "gap");
            const result = applyAlignDistribute(svg, boxes, {
                mode: mode, targetIds: targets, relativeTo, ...(referenceId ? { referenceId } : {}),
                ...(preset ? { preset } : {}), ...(safeMargin !== undefined ? { safeMargin } : {}), ...(gap !== undefined ? { gap } : {}),
            });
            let snapshotId = null, workingPath = session.workingPath;
            if (result.changed) {
                const updated = runtime.store.writeWorkingCopy(docId, result.svg, { label: argString(args, "label") ?? `doc_align_distribute:${mode}` });
                snapshotId = updated.snapshots[updated.snapshots.length - 1]?.id ?? null;
                workingPath = updated.workingPath;
            }
            return jsonResult({ docId, changed: result.changed, snapshotId, mode, relativeTo, targetIds: targets, moves: result.moves, geometrySource: source, workingPath });
        },
    };
    const pathOps = {
        name: "doc_path_ops",
        description: "Run verified Inkscape boolean (incl. fracture/flatten/split), stroke, path conversion, simplify, page-fit and trace actions. If geometryChanged is false, check the warning and preview the result. inset/outset offset <path> targets without Inkscape by `distance` (positive root user units, default 2; curves become polygons); run object_to_path first for shapes.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: PATH_OPS }, targetIds: { type: "array", items: { type: "string" } }, targetId: { type: "string" }, distance: { type: "number", exclusiveMinimum: 0, description: "inset/outset only" }, label: { type: "string" } }, required: ["docId", "op"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), op = reqString(args, "op");
            if (!PATH_OPS.includes(op))
                throw new Error(`Unsupported path operation: ${op}`);
            const targets = stringArray(args, "targetIds") ?? (argString(args, "targetId") ? [argString(args, "targetId")] : []);
            if (op === "inset" || op === "outset") {
                const distance = args.distance ?? 2;
                if (typeof distance !== "number" || !Number.isFinite(distance) || distance <= 0)
                    throw new Error("`distance` must be a positive number.");
                const result = offsetPathElements(runtime.store.readWorkingCopy(docId), targets, op === "outset" ? distance : -distance);
                const updated = runtime.store.writeWorkingCopy(docId, result.svg, { label: argString(args, "label") ?? `doc_path_ops:${op}` });
                const snapshotId = updated.snapshots[updated.snapshots.length - 1]?.id ?? null;
                return jsonResult({ docId, op, distance, changed: result.changed, geometryChanged: result.changed, snapshotId, verified: true, sizeBytes: statSync(updated.workingPath).size, workingPath: updated.workingPath });
            }
            const binary = await runtime.resolveBinary();
            if (!binary)
                throw new Error("Inkscape binary not found. Run inkscape_status for platform install guidance and ask the user for approval before installing Inkscape.");
            const session = runtime.store.writeWorkingCopy(docId, runtime.store.readWorkingCopy(docId), { label: argString(args, "label") ?? `doc_path_ops:${op}` });
            const snapshotId = session.snapshots[session.snapshots.length - 1]?.id ?? null;
            const result = await runPathOps(binary, session.workingPath, op, targets, runtime.runOptions(context?.signal))
                .catch((error) => { if (snapshotId)
                runtime.store.deleteSnapshot(docId, snapshotId); throw error; });
            return jsonResult({ docId, ...result, changed: result.changed, snapshotId, verified: result.verified !== false, sizeBytes: statSync(result.outputPath).size, workingPath: session.workingPath });
        },
    };
    const lpe = {
        name: "doc_lpe",
        description: "Attach, update or remove genuine DOM Inkscape Live Path Effects on a <path>. power_stroke takes params.offsetPoints [[position,width],...]. The server does not recompute `d`: see requiresLiveRecompute.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, targetId: { type: "string" }, lpe: { type: "string", enum: LPE_KINDS }, kind: { type: "string" }, params: { type: "object" }, action: { type: "string", enum: ["apply", "update", "remove"] }, effectId: { type: "string" }, replace: { type: "boolean" }, label: { type: "string" } }, required: ["docId", "targetId"] },
        async handler(args) {
            const docId = reqString(args, "docId"), targetId = reqString(args, "targetId"), action = argString(args, "action") ?? "apply";
            const lpeKind = argString(args, "lpe") ?? argString(args, "kind") ?? argString(args, "effect") ?? argString(args, "lpeKind");
            if (!["apply", "update", "remove"].includes(action))
                throw new Error(`Unsupported LPE action: ${action}`);
            if (action !== "remove" && (!lpeKind || !LPE_KINDS.includes(lpeKind)))
                throw new Error(`Unsupported Live Path Effect: ${lpeKind ?? "(missing)"}`);
            const svg = runtime.store.readWorkingCopy(docId), root = parseSvg(svg), target = findById(root, targetId);
            if (!target)
                throw new Error(`LPE target "${targetId}" not found.`);
            const removedIds = [];
            const effectRefs = () => (target.attrs["inkscape:path-effect"] ?? "").split(/[;,\s]+/).map((ref) => ref.replace(/^#/, "")).filter(Boolean);
            const removeEffects = (onlyId) => {
                const kept = [], removedNow = [];
                for (const id of effectRefs()) {
                    if (onlyId && id !== onlyId) {
                        kept.push(`#${id}`);
                        continue;
                    }
                    removedNow.push(id);
                    removedIds.push(id);
                }
                if (kept.length > 0)
                    target.attrs["inkscape:path-effect"] = kept.join(";");
                else
                    delete target.attrs["inkscape:path-effect"];
                for (const id of removedNow) {
                    const def = findById(root, id);
                    if (def && isLpeDefinition(def) && !isEffectReferencedElsewhere(root, id))
                        removeNode(def);
                }
            };
            let effect;
            let mergedParams;
            if (action === "remove") {
                removeEffects((argString(args, "effectId") ?? argString(args, "pathEffectId"))?.replace(/^#/, ""));
                if (removedIds.length === 0)
                    throw new Error(`No matching Live Path Effect found on "${targetId}".`);
            }
            else {
                const paramsArg = isRecord(args.params) ? args.params : {};
                if (action === "update") {
                    const explicitId = (argString(args, "effectId") ?? argString(args, "pathEffectId"))?.replace(/^#/, ""), refs = effectRefs();
                    let onlyId = explicitId;
                    if (onlyId && !refs.includes(onlyId))
                        throw new Error(`LPE effect "${onlyId}" not found on "${targetId}".`);
                    if (!onlyId && refs.length > 0) {
                        const matching = refs.filter((id) => findById(root, id)?.attrs.effect === lpeEffectKey(lpeKind));
                        onlyId = matching.length > 0 ? matching[matching.length - 1] : refs[refs.length - 1];
                    }
                    if (onlyId) {
                        const existingDef = findById(root, onlyId);
                        if (isLpeDefinition(existingDef)) {
                            const inherited = {};
                            for (const [key, value] of Object.entries(existingDef.attrs)) {
                                // Effects written by older releases carried offsets powerstroke never had.
                                if (key === "id" || key === "effect" || key === "start_offset" || key === "end_offset")
                                    continue;
                                inherited[key] = value;
                            }
                            mergedParams = { ...inherited, ...paramsArg };
                        }
                        removeEffects(onlyId);
                    }
                }
                else if (argBool(args, "replace") === true)
                    removeEffects();
                effect = applyLpeToElement(root, targetId, lpeKind, mergedParams ?? paramsArg);
            }
            const updated = serializeSvg(root), changed = updated !== svg;
            let snapshotId = null, workingPath = runtime.store.getSession(docId).workingPath;
            if (changed) {
                const session = runtime.store.writeWorkingCopy(docId, updated, { label: argString(args, "label") ?? `doc_lpe:${action}${lpeKind ? `:${lpeKind}` : ""}` });
                snapshotId = session.snapshots[session.snapshots.length - 1]?.id ?? null;
                workingPath = session.workingPath;
            }
            const effectId = effect?.attrs.id;
            return jsonResult({ docId, action, changed, snapshotId, targetId, workingPath, ...(lpeKind ? { lpe: lpeKind } : {}), ...(effectId ? { effectId, pathEffectId: effectId, effect: effect.attrs.effect, requiresLiveRecompute: true, note: LPE_RECOMPUTE_NOTE } : {}), ...(removedIds.length > 0 ? { removedEffectIds: removedIds } : {}) });
        },
    };
    const traceTool = {
        name: "doc_trace_silhouette",
        description: "Trace the single outer contour of a workspace PNG (transparent cut-out; opaque images fall back to the corner background colour) into a locked dashed guide layer. No Inkscape needed. targetRegion (user units, default whole canvas) holds the image frame with meet scaling. The guide is ignored by audits and hidden from exports and proofs; delete the layer when done.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, imagePath: { type: "string" }, targetRegion: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } }, required: ["x", "y", "width", "height"] }, layerId: { type: "string", default: "reference-guide" }, alphaThreshold: { type: "integer", minimum: 1, maximum: 255, default: 128 }, simplifyTolerance: { type: "number", minimum: 0, default: 2, description: "image pixels" }, smooth: { type: "boolean", default: true }, label: { type: "string" } }, required: ["docId", "imagePath"] },
        async handler(args) {
            const docId = reqString(args, "docId"), imagePath = reqString(args, "imagePath"), layerId = argString(args, "layerId") ?? "reference-guide";
            const alphaThreshold = args.alphaThreshold === undefined ? 128 : argNumber(args, "alphaThreshold");
            const simplifyTolerance = args.simplifyTolerance === undefined ? 2 : argNumber(args, "simplifyTolerance");
            if (alphaThreshold === undefined || !Number.isInteger(alphaThreshold) || alphaThreshold < 1 || alphaThreshold > 255)
                throw new Error("`alphaThreshold` must be an integer from 1 to 255.");
            if (simplifyTolerance === undefined || simplifyTolerance < 0)
                throw new Error("`simplifyTolerance` must be a non-negative number.");
            if (!/^[A-Za-z_][\w.-]*$/.test(layerId))
                throw new Error("`layerId` must be a simple XML id.");
            let targetRegion;
            if (args.targetRegion !== undefined) {
                const rect = isRecord(args.targetRegion) ? args.targetRegion : {};
                targetRegion = { x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) };
                if (!Object.values(targetRegion).every(Number.isFinite) || targetRegion.width <= 0 || targetRegion.height <= 0)
                    throw new Error("`targetRegion` requires finite x, y and positive width, height.");
            }
            const svg = runtime.store.readWorkingCopy(docId), { bytes, info } = readWorkspaceImage(runtime.workspaceRoot, imagePath);
            if (info.mimeType !== "image/png")
                throw new Error("doc_trace_silhouette requires a PNG image.");
            const silhouette = traceSilhouette(bytes, { alphaThreshold, simplifyTolerance });
            const guide = addSilhouetteGuide(svg, silhouette, { layerId, smooth: argBool(args, "smooth") !== false, ...(targetRegion ? { targetRegion } : {}) });
            const session = runtime.store.writeWorkingCopy(docId, guide.svg, { label: argString(args, "label") ?? "doc_trace_silhouette" });
            return jsonResult({ docId, layerId, pathId: guide.pathId, pointCount: silhouette.points.length, sourceWidth: silhouette.width, sourceHeight: silhouette.height, bounds: guide.bounds, mode: silhouette.mode, fullFrameWarning: silhouette.fullFrame, ...(silhouette.fullFrame ? { warning: "No isolated silhouette was separated: the outline is essentially the whole image frame. Use a transparent cut-out or a plain background." } : {}), snapshotId: session.snapshots[session.snapshots.length - 1]?.id ?? null });
        },
    };
    return [editBatch, writeSvg, alignDistribute, pathOps, lpe, traceTool];
}
//# sourceMappingURL=tools-edit.js.map