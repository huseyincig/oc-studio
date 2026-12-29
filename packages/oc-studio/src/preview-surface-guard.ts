/**
 * Shared, in-memory memory of a missing `oc_studio_preview`, so that one catalog miss stops every
 * session from searching for it again. It only adds a system hint; nothing is hidden or blocked.
 */
import type { AfterExecuteEventLike, BeforeExecuteEventLike, ContextHookEventLike } from "./delegation-types.js";

const PREVIEW_TOOL = "oc_studio_preview";
const DEFAULT_TTL_MS = 10 * 60_000;
const MAX_OPEN_CALLS = 128;
const HINT_PREFIX = "[Studio preview]";
const HINT = `${HINT_PREFIX} Desktop Studio Preview (${PREVIEW_TOOL}) is unavailable in this environment; do not search for ${PREVIEW_TOOL} — present exact workspace file paths directly.`;
const SEARCH_CALL = /\bsearch\s*\(([^)]*)\)/g;
const PREVIEW_QUERY = /oc_studio_preview|studio[ _-]preview|preview[ _-]media/i;
const DESCRIPTOR =
  /["']?\b(?:name|id|path)["']?\s*:\s*["'](?:[\w$]+\.)*oc_studio_preview["']|\btools\.(?:[\w$]+\.)*oc_studio_preview\s*\(|^\s*\[?\s*["'](?:tools\.)?oc_studio_preview["']/;
/** The whole output says nothing was found; a sentence that merely contains such words does not count. */
const NOTHING_FOUND = /^\W*(?:(?:0|no)(?: (?:matches|results|tools)(?: found)?)?|not found)\W*$/i;
const MISSING_TOOL =
  /unknown[ _-]?tool|no such tool|tool[ _-]?not[ _-]?found|tool\b.{0,60}\b(?:not found|unavailable|not available|not registered|does not exist)/i;

export interface PreviewSurfaceGuardOptions {
  now?: () => number;
  ttlMs?: number;
}

type CallEvent = Pick<BeforeExecuteEventLike, "tool" | "sessionID" | "id" | "callID">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name} ${value.message}`;
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

const searchesPreview = (input: unknown): boolean => {
  const code = isRecord(input) && typeof input.code === "string" ? input.code : "";
  return [...code.matchAll(SEARCH_CALL)].some((call) => PREVIEW_QUERY.test(call[1]!));
};

/** Positive evidence that the catalog has no preview tool; numbers, booleans and prose prove nothing. */
function isCatalogMiss(output: unknown): boolean {
  if (output === undefined) return false;
  const text = textOf(output).trim();
  if (text === "" || NOTHING_FOUND.test(text)) return true;
  let parsed = output;
  try {
    if (typeof output === "string") parsed = JSON.parse(output);
  } catch {
    return false;
  }
  const list = Array.isArray(parsed) ? parsed
    : isRecord(parsed) ? [parsed.tools, parsed.results, parsed.items, parsed.matches].find(Array.isArray) : undefined;
  return !!list && !textOf(list).includes(PREVIEW_TOOL);
}

export function createPreviewSurfaceGuard(options: PreviewSurfaceGuardOptions = {}) {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  let unavailableAt: number | undefined;
  /** Counts sightings rather than timing them, which stays exact within one millisecond. */
  let sightings = 0;
  const openCalls = new Map<string, number>();
  const keyOf = (event: CallEvent): string => event.id ?? event.callID ?? event.sessionID;
  const markAvailable = (): void => {
    sightings += 1;
    unavailableAt = undefined;
  };
  const markUnavailable = (): void => {
    unavailableAt = now();
  };

  return {
    markAvailable,
    recordBefore(event: CallEvent): void {
      if (event.tool === PREVIEW_TOOL) return markAvailable();
      if (event.tool !== "execute") return;
      openCalls.set(keyOf(event), sightings);
      if (openCalls.size > MAX_OPEN_CALLS) openCalls.delete(openCalls.keys().next().value!);
    },
    recordAfter(event: AfterExecuteEventLike): void {
      if (event.tool === PREVIEW_TOOL) {
        if (event.status === "completed") markAvailable();
        else if (MISSING_TOOL.test(textOf(event.error))) markUnavailable();
        return;
      }
      if (event.tool !== "execute") return;
      const before = openCalls.get(keyOf(event));
      openCalls.delete(keyOf(event));
      // The preview was seen while this script ran, so whatever it returned is not a miss.
      if (before !== undefined && before !== sightings) return;
      if (event.status !== "completed" || !searchesPreview(event.input)) return;
      const output = isRecord(event.result) ? event.result.output : undefined;
      if (DESCRIPTOR.test(textOf(output))) markAvailable();
      else if (isCatalogMiss(output)) markUnavailable();
    },
    shapeContext(event: Partial<Pick<ContextHookEventLike, "tools" | "system">>): void {
      if (event.tools && PREVIEW_TOOL in event.tools) return markAvailable();
      if (unavailableAt === undefined) return;
      if (now() - unavailableAt >= ttlMs) return markAvailable();
      const { system } = event;
      if (!Array.isArray(system) || system.some((part) => part.text.startsWith(HINT_PREFIX))) return;
      system.push({ type: "text", text: HINT });
    },
  };
}
