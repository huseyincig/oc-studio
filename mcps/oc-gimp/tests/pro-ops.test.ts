import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildGimpPythonScript } from "../src/gimp-python-gen";
import { findPython3 } from "./python-probe";

const fakeGiRoot = fileURLToPath(new URL("./fake_gi", import.meta.url));
const python3 = findPython3();
const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

type Call = Record<string, any> & { kind: string };
function run(action: string, params: Record<string, unknown>, env: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "oc-gimp-pro-"));
  tempDirs.push(root);
  const script = path.join(root, "job.py"), jobFile = path.join(root, "job.json");
  const resultFile = path.join(root, "result.json"), logFile = path.join(root, "calls.ndjson");
  writeFileSync(script, buildGimpPythonScript(), "utf8");
  writeFileSync(jobFile, JSON.stringify({
    action, params, workingXcfPath: path.join(root, "work.xcf"), outputPath: path.join(root, "out.png"), ...extra,
  }), "utf8");
  const child = spawnSync(python3 ?? "python3", ["-B", script], {
    encoding: "utf8", timeout: 20000,
    env: {
      ...process.env, PYTHONPATH: fakeGiRoot, PYTHONDONTWRITEBYTECODE: "1", OC_GIMP_JOB_FILE: jobFile,
      OC_GIMP_RESULT_FILE: resultFile, FAKE_GIMP_LOG: logFile, FAKE_CANVAS_W: "20", FAKE_CANVAS_H: "10", ...env,
    },
  });
  const payload = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, "utf8")) as { ok: boolean; data: any; error: string | null } : null;
  const calls = existsSync(logFile)
    ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Call)
    : [];
  const of = (kind: string) => calls.filter((call) => call.kind === kind);
  const ok = () => { expect(payload?.ok, `${child.stderr}\n${payload?.error}`).toBe(true); return payload!.data; };
  const fails = (message: RegExp) => {
    expect(payload?.ok).toBe(false);
    expect(payload?.error).toMatch(message);
    expect(of("file_save")).toHaveLength(0);
  };
  return { payload, calls, of, ok, fails };
}
const ops = (action: string, list: Array<Record<string, unknown>>, env: Record<string, string> = {}) => run(action, { ops: list }, env);
const edit = (op: Record<string, unknown>, env?: Record<string, string>) => ops("edit_batch", [{ layer: "base", ...op }], env);
const mask = (list: Array<Record<string, unknown>>, env?: Record<string, string>) => ops("mask_ops", list.map((op) => ({ layer: "base", ...op })), env);
const select = (list: Array<Record<string, unknown>>, env?: Record<string, string>) => ops("selection_ops", list, env);
const filter = (op: Record<string, unknown>, env?: Record<string, string>) =>
  ops("filter_ops", [{ kind: "add_filter", layer: "base", ...op }], { FAKE_EXTRA_LAYER: "1", ...env });
const configured = (job: ReturnType<typeof run>) => Object.fromEntries(job.of("config_set").map((call) => [call.name, call.value]));

describe.skipIf(python3 === null)("P0 GIMP 3 compatibility", () => {
  it("feathers a mask with a string abyss-policy, merging without append", () => {
    const job = mask([{ kind: "add_mask" }, { kind: "feather_mask", radius: 4 }]);
    job.ok();
    expect(configured(job)["abyss-policy"]).toBe("none");
    expect(job.of("filter_merge")).toMatchObject([{ target: "mask" }]);
    expect(job.of("filter_append")).toHaveLength(0);
  });

  it.each(["invert_mask", "levels_mask"])("%s merges directly into the mask", (kind) => {
    const job = mask([{ kind: "add_mask" }, { kind }]);
    job.ok();
    expect(job.of("filter_merge")).toMatchObject([{ target: "mask" }]);
  });

  it("passes the linear argument to the invert fallback", () => {
    const job = mask([{ kind: "add_mask" }, { kind: "invert_mask" }], { FAKE_FILTER_FAIL: "gegl:invert-gamma" });
    job.ok();
    expect(job.of("drawable_invert")).toMatchObject([{ target: "mask", linear: false }]);
  });

  it("merges layer filters without appending them first", () => {
    const job = filter({ operation: "gegl:gaussian-blur", merge: true });
    job.ok();
    expect(job.of("filter_merge")).toHaveLength(1);
    expect(job.of("filter_append")).toHaveLength(0);
  });

  it("configures color-balance range with string nicks", () => {
    const job = ops("color_grade", [{ kind: "color_balance", layer: "base", highlights: { cyanRed: 10 } }]);
    expect(job.ok().results[0]).toMatchObject({ filtered: true, destructive: false });
    expect(configured(job).range).toBe("highlights");
  });

  it("sets blendMode and opacity before appending a non-destructive filter", () => {
    const job = filter({ operation: "gegl:high-pass", blendMode: "overlay", opacity: 0.6 });
    job.ok();
    expect(job.of("filter_set_blend_mode")[0].value).toContain("OVERLAY");
    expect(job.of("filter_set_opacity")[0].value).toBe(0.6);
    const order = job.calls.map((call) => call.kind).filter((kind) => kind.startsWith("filter_"));
    expect(order.indexOf("filter_set_opacity")).toBeLessThan(order.indexOf("filter_append"));
  });

  it.each(["gegl:displace", "gegl:variable-blur"])("rejects %s without its aux input", (operation) => {
    filter({ operation }).fails(/auxInputLayer/);
  });

  it("binds the aux input and reports the forced merge", () => {
    const job = filter({ operation: "gegl:variable-blur", auxInputLayer: "overlay" });
    expect(job.ok().results[0]).toMatchObject({ merged: true, destructive: true });
    expect(job.of("filter_set_aux_input")).toMatchObject([{ pad: "aux", source: "overlay" }]);
    expect(job.of("filter_merge")).toHaveLength(1);
  });

  it("drives both displacement axes from one map", () => {
    const job = filter({ operation: "gegl:displace", auxInputLayer: "overlay" });
    job.ok();
    expect(job.of("filter_set_aux_input").map((call) => call.pad)).toEqual(["aux", "aux2"]);
  });

  it.each([
    ["non-destructive aux", { operation: "gegl:displace", auxInputLayer: "overlay", merge: false }, /merge/i],
    ["aux on a single-input op", { operation: "gegl:vignette", auxInputLayer: "overlay" }, /auxInputLayer/],
    ["unknown blendMode", { operation: "gegl:high-pass", blendMode: "sparkle" }, /Unknown blendMode/],
    ["out-of-range opacity", { operation: "gegl:high-pass", opacity: 40 }, /opacity/i],
    ["curves without points", { operation: "gimp:curves" }, /points/],
  ])("rejects %s", (_label, op, message) => { filter(op).fails(message); });

  it("applies real curve points instead of an identity filter", () => {
    const job = filter({ operation: "gimp:curves", points: [0, 0, 128, 160, 255, 255] });
    expect(job.ok().results[0]).toMatchObject({ destructive: true });
    expect(job.of("curves_spline")[0].points).toEqual([0, 0, 128 / 255, 160 / 255, 1, 1]);
    expect(job.of("filter_new")).toHaveLength(0);
  });

  it("reports smart_sharpen as destructive", () => {
    const job = ops("filter_ops", [{ kind: "smart_sharpen", layer: "base" }]);
    expect(job.ok().results[0]).toMatchObject({ destructive: true });
  });

  it.each([{ kind: "set_layer_props" }, { kind: "add_layer" }])("rejects an unknown blendMode in $kind", (op) => {
    edit({ ...op, blendMode: "sparkle" }).fails(/Unknown blendMode/);
  });

  it("replaces a mask by default and reports the target", () => {
    const job = mask([{ kind: "add_mask" }, { kind: "add_mask", maskType: "black" }]);
    expect(job.ok().results[1]).toMatchObject({ targetName: "base", targetExplicit: true, replacedExisting: true });
  });

  it("refuses to discard a mask when replaceExisting is false", () => {
    mask([{ kind: "add_mask" }, { kind: "add_mask", replaceExisting: false }]).fails(/replaceExisting/);
    select([{ kind: "mask_from_selection", layer: "base" }, { kind: "mask_from_selection", layer: "base", replaceExisting: false }])
      .fails(/replaceExisting/);
  });
});

describe.skipIf(python3 === null)("selection and mask I/O", () => {
  it.each(["alpha", "mask"])("selects from %s with select_item", (source) => {
    const job = ops("selection_ops", [{ kind: "selection_from", layer: "base", source, operation: "add" }]);
    if (source === "mask") { job.fails(/no mask/); return; }
    job.ok();
    expect(job.of("select_item")).toMatchObject([{ name: "base", operation: "Gimp.ChannelOps.ADD" }]);
  });

  it("borders, saves and reloads a named channel", () => {
    const job = select([
      { kind: "select_all" }, { kind: "select_rect", width: 5, height: 5 },
      { kind: "selection_border", radius: 3, feather: 2 }, { kind: "save_channel", channelName: "fringe" },
      { kind: "load_channel", channelName: "fringe", operation: "intersect" }, { kind: "selection_from", source: "channel", channelName: "fringe" },
    ]);
    job.ok();
    expect(job.of("selection_border")).toMatchObject([{ radius: 3 }]);
    expect(job.of("selection_feather")).toMatchObject([{ radius: 2 }]);
    expect(job.of("channel_set_name")).toMatchObject([{ name: "fringe" }]);
    expect(job.of("select_item").map((call) => call.name)).toEqual(["fringe", "fringe"]);
  });

  it.each([
    ["border without a selection", { kind: "selection_border", radius: 3 }, /selection/i],
    ["saving an empty selection", { kind: "save_channel", channelName: "a" }, /selection/i],
    ["loading a missing channel", { kind: "load_channel", channelName: "nope" }, /Channel not found/],
  ])("rejects %s", (_label, op, message) => { select([op]).fails(message); });

  it("loads a PNG as a mask without touching layer pixels", () => {
    const job = mask([{ kind: "mask_from_file", path: "/w/m.png", maskChannel: "luminance" }], { FAKE_IMPORT_W: "20", FAKE_IMPORT_H: "10", FAKE_GRAY: "77" });
    expect(job.ok().results[0]).toMatchObject({ targetName: "base", channelUsed: "luminance" });
    expect(job.of("buffer_set")).toMatchObject([{ role: "mask", length: 200, sample: Array(8).fill(77) }]);
    expect(job.of("image_insert_layer")).toHaveLength(0);
  });

  it("uses a PNG's alpha matte when it has transparency", () => {
    const job = mask([{ kind: "mask_from_file", path: "/w/m.png" }], { FAKE_IMPORT_W: "20", FAKE_IMPORT_H: "10", FAKE_ALPHA: "40" });
    expect(job.ok().results[0]).toMatchObject({ channelUsed: "alpha" });
    expect(job.of("buffer_set")[0].sample).toEqual(Array(8).fill(40));
  });

  it("rejects a mask file whose size matches neither layer nor canvas", () => {
    mask([{ kind: "mask_from_file", path: "/w/m.png" }], { FAKE_IMPORT_W: "3", FAKE_IMPORT_H: "3" }).fails(/3x3/);
  });

  it("paints a gradient on the mask in layer-local coordinates", () => {
    const job = mask([{ kind: "gradient_mask", gradientType: "radial", x1: 7, y1: 5, x2: 17, y2: 5 }], { FAKE_LAYER_OFFSETS: "2,1" });
    job.ok();
    const call = job.of("edit_gradient_fill")[0];
    expect(call.target).toBe("mask");
    expect(call.args[0]).toContain("RADIAL");
    expect(call.args.slice(6)).toEqual([5, 4, 15, 4]);
  });

  it("refuses to export a missing mask", () => {
    run("export_mask", { layer: "base" }).fails(/no mask/);
  });

  it("intersects a luminosity mask with layer alpha", () => {
    const plain = mask([{ kind: "luminosity_lights" }], { FAKE_ALPHA: "0" });
    plain.ok();
    const cut = mask([{ kind: "luminosity_lights", intersectAlpha: true }], { FAKE_ALPHA: "0" });
    cut.ok();
    expect(plain.of("buffer_set")[0].sample[0]).toBeGreaterThan(0);
    expect(cut.of("buffer_set")[0].sample[0]).toBe(0);
  });

  it("intersects a luminosity mask with an existing mask", () => {
    const job = mask([{ kind: "add_mask" }, { kind: "luminosity_lights", intersectAlpha: true }], { FAKE_GRAY: "0" });
    expect(job.ok().results[1]).toMatchObject({ intersectedMask: true });
    expect(job.of("buffer_set")[0].sample[0]).toBe(0);
  });
});

describe.skipIf(python3 === null)("linear mask buffers", () => {
  // GIMP 3 stores masks as linear "Y u8"; "Y' u8" would turn 128 into 55.
  const maskReads = (job: ReturnType<typeof run>) => job.of("buffer_get").filter((call) => call.role === "mask");
  const maskWrites = (job: ReturnType<typeof run>) => job.of("buffer_set").filter((call) => call.role === "mask");
  const sized = { FAKE_IMPORT_W: "20", FAKE_IMPORT_H: "10" };

  it.each([
    ["luminosity", { kind: "luminosity_lights" }],
    ["mask_from_file", { kind: "mask_from_file", path: "/w/m.png" }],
  ])("writes a %s mask as Y u8", (_label, op) => {
    const job = mask([op], sized);
    job.ok();
    expect(maskWrites(job).map((call) => call.format)).toEqual(["Y u8"]);
  });

  it("reads the existing mask as Y u8 when intersecting", () => {
    const job = mask([{ kind: "add_mask" }, { kind: "luminosity_lights", intersectAlpha: true }]);
    job.ok();
    expect(maskReads(job)[0].args).toContain("Y u8");
    expect(maskReads(job)[0].args).not.toContain("Y' u8");
  });

  it.each([
    ["export_mask", "export_mask", { layer: "base" }],
    ["mask preview", "render_preview", { layer: "base", viewMode: "mask", format: "png" }],
  ])("reads the mask as Y u8 and keeps gray pixels as Y' u8 for %s", (_label, action, params) => {
    const job = run(action, params, { FAKE_BASE_MASK: "1" });
    job.ok();
    expect(maskReads(job)[0].args).toContain("Y u8");
    expect(maskReads(job)[0].args).not.toContain("Y' u8");
    expect(job.of("buffer_set").map((call) => call.format)).toEqual(["Y' u8"]);
  });
});

describe.skipIf(python3 === null)("preview layer targets", () => {
  const preview = (params: Record<string, unknown>, env: Record<string, string>, extra?: Record<string, unknown>) =>
    run("render_preview", { format: "png", ...params }, env, extra);
  const removed = (job: ReturnType<typeof run>) => job.of("image_remove_layer").map((call) => call.name);

  it("resolves a numeric layer id before duplicating", () => {
    const job = preview({ layer: 2 }, { FAKE_EXTRA_LAYER: "1" });
    job.ok();
    expect(removed(job)).toEqual(["base"]);
  });

  it("resolves a numeric layer id for the mask view", () => {
    preview({ layer: 1, viewMode: "mask" }, { FAKE_BASE_MASK: "1" }).ok();
  });

  it("maps a numeric layer id into the comparison snapshot", () => {
    const job = preview({ layer: 2 }, { FAKE_EXTRA_LAYER: "1" }, { compareXcfPath: "/snap/before.xcf" });
    job.ok();
    expect(removed(job)).toEqual(["base", "base"]);
  });

  it("rejects oversized imported layers", () => {
    edit({ kind: "import_layer", path: "/w/huge.png" }, { FAKE_IMPORT_W: "20000" }).fails(/exceed limits/);
  });
});

describe.skipIf(python3 === null)("transforms, structure and retouch", () => {
  const quad = { x0: 0, y0: 0, x1: 10, y1: 1, x2: 0, y2: 8, x3: 10, y3: 9 };

  it("applies a four-corner perspective transform", () => {
    const job = edit({ kind: "transform_perspective", ...quad });
    job.ok();
    expect(job.of("transform_perspective")[0].points).toEqual([0, 0, 10, 1, 0, 8, 10, 9]);
  });

  it.each([
    ["a missing corner", { kind: "transform_perspective", ...quad, y3: undefined }, {}, /y3/],
    ["a collapsed quad", { kind: "transform_perspective", x0: 0, y0: 0, x1: 0, y1: 0, x2: 0, y2: 0, x3: 0, y3: 0 }, {}, /degenerate/i],
    ["a live selection", { kind: "shear_layer", axis: "horizontal", magnitude: 4 }, { FAKE_SELECTION: "1" }, /select_none/],
    ["a bad axis", { kind: "shear_layer", axis: "z", magnitude: 4 }, {}, /axis/],
  ])("rejects %s", (_label, op, env, message) => { edit(op, env as Record<string, string>).fails(message); });

  it("shears a layer", () => {
    const job = edit({ kind: "shear_layer", axis: "vertical", magnitude: -12 });
    job.ok();
    expect(job.of("transform_shear")).toMatchObject([{ magnitude: -12, orientation: "Gimp.OrientationType.VERTICAL" }]);
  });

  it("creates a pass-through group and moves layers into it", () => {
    const job = edit({ kind: "add_group_layer", name: "grp", passThrough: true, layers: ["base"] });
    expect(job.ok().layers.map((layer: { name: string }) => layer.name)).toEqual(["grp", "base"]);
    expect(job.of("image_reorder_item")).toMatchObject([{ name: "base", parent: "grp" }]);
  });

  it("sets composite mode and alpha lock", () => {
    const job = edit({ kind: "set_layer_props", compositeMode: "clip_to_backdrop", lockAlpha: true });
    job.ok();
    expect(job.of("layer_set_composite_mode")[0].value).toContain("CLIP_TO_BACKDROP");
    expect(job.of("layer_set_lock_alpha")[0].value).toBe(true);
    edit({ kind: "set_layer_props", compositeMode: "nope" }).fails(/compositeMode/);
  });

  it("heals a spot in drawable coordinates with a restored context", () => {
    const job = edit({ kind: "heal_spot", x: 8, y: 6, sourceX: 12, sourceY: 6, brushSize: 9, hardness: 0.3, opacity: 80 }, { FAKE_LAYER_OFFSETS: "2,1" });
    expect(job.ok().results[0]).toMatchObject({ destructive: true });
    expect(job.of("heal")).toMatchObject([{ target: "base", source: "base", x: 10, y: 5, strokes: [6, 5] }]);
    expect(job.of("context").map((call) => [call.name, call.value])).toEqual(expect.arrayContaining([["brush_size", 9], ["brush_hardness", 0.3], ["opacity", 80]]));
    expect(job.of("context_push")).toHaveLength(1);
    expect(job.of("context_pop")).toHaveLength(1);
  });

  it("clones a stroke from another layer", () => {
    const job = edit({ kind: "clone_stroke", sourceLayer: "overlay", sourceX: 1, sourceY: 2, points: [{ x: 3, y: 4 }, { x: 5, y: 6 }] }, { FAKE_EXTRA_LAYER: "1" });
    job.ok();
    expect(job.of("clone")).toMatchObject([{ source: "overlay", x: 1, y: 2, strokes: [3, 4, 5, 6] }]);
  });

  it.each([
    ["no source point", { kind: "heal_spot", x: 1, y: 1 }, /sourceX/],
    ["no stroke points", { kind: "clone_stroke", sourceX: 1, sourceY: 1 }, /points/],
    ["an oversized brush", { kind: "heal_spot", x: 1, y: 1, sourceX: 2, sourceY: 2, brushSize: 5000 }, /brushSize/],
  ])("rejects retouch with %s", (_label, op, message) => { edit(op).fails(message); });

  it.each(["gegl:shadows-highlights", "gegl:long-shadow", "gegl:noise-cie-lch", "gegl:bilateral-filter"])("allowlists %s", (operation) => {
    filter({ operation }).ok();
    filter({ operation }, { FAKE_MISSING_OPS: operation }).fails(/not available in this GIMP/);
  });
});

describe.skipIf(python3 === null)("color management", () => {
  it("converts the image to sRGB", () => {
    const job = ops("color_grade", [{ kind: "convert_color_profile", profile: "srgb" }]);
    expect(job.ok().results[0]).toMatchObject({ destructive: true });
    expect(job.of("image_convert_color_profile")).toHaveLength(1);
    ops("color_grade", [{ kind: "convert_color_profile", profile: "/etc/x.icc" }]).fails(/srgb/);
  });

  it.each(["png", "jpg", "tiff", "webp"])("embeds the ICC profile in %s exports", (format) => {
    const job = run("export", { format });
    job.ok();
    expect(configured(job)).toMatchObject({ "include-color-profile": true, "save-color-profile": true });
  });
});

describe.skipIf(python3 === null)("preview inspection", () => {
  const preview = (params: Record<string, unknown>, env?: Record<string, string>, extra?: Record<string, unknown>) =>
    run("render_preview", { format: "png", ...params }, env, extra);

  it("magnifies a region without shrinking it", () => {
    const job = preview({ region: { x: 2, y: 2, width: 6, height: 4 }, zoom: 4, maxDimension: 8 });
    expect(job.ok()).toMatchObject({ width: 24, height: 16 });
    expect(job.of("context_set_interpolation")[0].value).toContain("NONE");
  });

  it.each([
    ["zoom without a region", { zoom: 2 }, /region/],
    ["zoom above 4", { zoom: 8, region: { x: 0, y: 0, width: 2, height: 2 } }, /zoom/],
    ["a mask view of an unmasked layer", { viewMode: "mask", layer: "base" }, /no mask/],
    ["an unknown backdrop", { backdrop: "plaid" }, /backdrop/],
  ])("rejects %s", (_label, params, message) => { preview(params).fails(message); });

  it("renders composite alpha as grayscale", () => {
    const job = preview({ viewMode: "alpha" }, { FAKE_ALPHA: "90" });
    job.ok();
    expect(job.of("buffer_set")[0]).toMatchObject({ format: "Y' u8", sample: Array(8).fill(90) });
  });

  it.each(["black", "white", "magenta"])("puts a %s backdrop under the flattened composite", (backdrop) => {
    const job = preview({ backdrop });
    job.ok();
    expect(job.of("image_merge_visible_layers").length).toBeGreaterThan(0);
    expect(job.of("edit_fill").some((call) => call.target === "__preview_backdrop__")).toBe(true);
  });

  it("draws a checker backdrop", () => {
    const job = preview({ backdrop: "checker" });
    job.ok();
    expect(job.of("buffer_set")[0]).toMatchObject({ role: "layer:__preview_backdrop__", length: 800, sample: [204, 204, 204, 255, 204, 204, 204, 255] });
  });

  it("places the snapshot beside the current document", () => {
    const job = preview({}, {}, { compareXcfPath: "/snap/before.xcf" });
    expect(job.ok()).toMatchObject({ width: 48, height: 10 });
    expect(job.of("file_load").map((call) => call.path)).toContain("/snap/before.xcf");
    expect(job.of("layer_set_offsets").map((call) => call.x)).toEqual([0, 28]);
  });
});
