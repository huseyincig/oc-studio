/** Tells studio roles where the configured shared media library is. */
import { resolveSharedLibraryDir } from "./client-workspace.js";
import type { OcStudioConfig } from "./config.js";
import { CREATIVE_LAB_SEAT_ID } from "./creative-lab-config.js";
import type { ContextHookEventLike } from "./delegation.js";

const MAX_PATH_CHARS = 1024;
/** Line breaks and invisible or bidi characters that would let a path pose as other text. */
const UNSAFE_PATH = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** Composes onto the context hook; the line is static per directory, so prompt caches stay valid. */
export function withSharedLibraryHint(
  base: (event: ContextHookEventLike) => void | Promise<void>,
  getConfig: () => OcStudioConfig,
): (event: ContextHookEventLike) => void | Promise<void> {
  return (event) => {
    const result = base(event);
    const config = getConfig();
    const agent = event.agent;
    if (!agent || agent === CREATIVE_LAB_SEAT_ID || !Object.hasOwn(config.roles, agent)) return result;
    const directory = resolveSharedLibraryDir(config.global.sharedLibraryDir);
    // Omitted rather than cleaned up: a rewritten path would name a different directory.
    if (!directory || !Array.isArray(event.system)) return result;
    if (directory.length > MAX_PATH_CHARS || UNSAFE_PATH.test(directory)) return result;
    const text = `[Shared library] Configured path: ${JSON.stringify(directory)}. It is read-only: ` +
      "copy files from it into the workspace; never write or change anything there.";
    if (!event.system.some((part) => part.text === text)) event.system.push({ type: "text", text });
    return result;
  };
}
