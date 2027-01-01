/** Argument validation for brush paint and vector path ops, run before GIMP is launched. */
import { isObject } from "./mcp-stdio.js";
import { resolveWorkspacePath } from "./session-paths.js";
import { assertSafeSvg, readSafeSvgFile } from "./svg-input.js";
import type { JsonObject, JsonValue } from "./types.js";

export const PAINT_MODES = ["dodge", "burn"];
export const TONE_RANGES = ["shadows", "midtones", "highlights"];
export const STROKE_METHODS = ["line", "paint"];
const SELECTION_OPERATIONS = ["replace", "add", "subtract", "intersect"];
export const NUMERIC_LIMITS = {
  exposure: [0, 100], pressure: [0, 100], brushSize: [1, 1000], hardness: [0, 1], opacity: [0, 100], lineWidth: [0.1, 1000],
} as const;
const COLOR_RE = /^(?:#?(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})|white|black|red|green|blue|yellow|gray|grey|orange)$/i;
const MAX_NAME_LENGTH = 256;

function checkRanges(op: JsonObject, label: string): void {
  for (const [key, [low, high]] of Object.entries(NUMERIC_LIMITS)) {
    const value = op[key];
    if (value !== undefined && !(typeof value === "number" && value >= low && value <= high)) {
      throw new Error(`${label}.${key} must be a number from ${low} to ${high}.`);
    }
  }
}
function checkChoice(value: JsonValue | undefined, allowed: readonly string[], label: string): void {
  if (value !== undefined && !(typeof value === "string" && allowed.includes(value))) {
    throw new Error(`${label} must be one of ${allowed.join(", ")}.`);
  }
}
function checkName(value: JsonValue | undefined, label: string): void {
  if (!(typeof value === "string" && value.length > 0 && value.length <= MAX_NAME_LENGTH)) {
    throw new Error(`${label} must be a non-empty string of at most ${MAX_NAME_LENGTH} characters.`);
  }
}
function checkBoolean(value: JsonValue | undefined, label: string): void {
  if (value !== undefined && typeof value !== "boolean") throw new Error(`${label} must be a boolean.`);
}
function checkColor(value: JsonValue | undefined, label: string): void {
  if (value !== undefined && !(typeof value === "string" && COLOR_RE.test(value))) throw new Error(`${label}.color must be a hex or named color.`);
}
function checkStroke(op: JsonObject, label: string, minimum: number): void {
  const points: JsonValue | undefined = op.points ?? (op.x !== undefined ? [{ x: op.x, y: op.y }] : undefined);
  if (!Array.isArray(points) || points.length < minimum || points.length > 1024) {
    throw new Error(`${label}.points must contain between ${minimum} and 1024 {x, y} points.`);
  }
  points.forEach((point, index) => {
    if (!isObject(point) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error(`${label}.points[${index}] requires finite numeric x and y.`);
  });
}

/** Replace `path` or inline `svg` with validated SVG text, so Python never opens a user file. */
function canonicalizeSvg(workspaceRoot: string, op: JsonObject, label: string): void {
  const { path: file, svg } = op;
  if ((file === undefined) === (svg === undefined)) throw new Error(`${label} requires exactly one of \`path\` or \`svg\`.`);
  if (file !== undefined) {
    if (typeof file !== "string" || !file.trim()) throw new Error(`${label}.path must be a non-empty string.`);
    op.svg = readSafeSvgFile(resolveWorkspacePath(workspaceRoot, file).absolutePath);
  } else {
    if (typeof svg !== "string") throw new Error(`${label}.svg must be a string.`);
    assertSafeSvg(svg);
  }
  for (const key of ["path", "sourcePath", "file"]) delete op[key];
  if (op.name !== undefined) checkName(op.name, `${label}.name`);
  checkBoolean(op.merge, `${label}.merge`);
  checkBoolean(op.scale, `${label}.scale`);
}

/** Validate one paint or path edit op in place; other kinds are left untouched. */
export function prepareVectorPaintOp(workspaceRoot: string, kind: string, op: JsonObject, label: string): void {
  switch (kind) {
    case "dodge_burn":
    case "smudge_stroke":
    case "airbrush_stroke":
      checkRanges(op, label);
      checkStroke(op, label, kind === "smudge_stroke" ? 2 : 1);
      if (kind === "dodge_burn") {
        checkChoice(op.mode, PAINT_MODES, `${label}.mode`);
        checkChoice(op.range, TONE_RANGES, `${label}.range`);
      }
      if (kind === "airbrush_stroke") checkColor(op.color, label);
      return;
    case "stroke_path":
      checkRanges(op, label);
      checkName(op.pathName, `${label}.pathName`);
      checkChoice(op.strokeMethod, STROKE_METHODS, `${label}.strokeMethod`);
      checkColor(op.color, label);
      return;
    case "import_svg_path":
      canonicalizeSvg(workspaceRoot, op, label);
  }
}

export function assertPathSelectionArgs(args: JsonObject): void {
  checkName(args.pathName, "pathName");
  checkChoice(args.operation, SELECTION_OPERATIONS, "operation");
  checkBoolean(args.antialias, "antialias");
}
