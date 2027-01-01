/** Tells studio roles where the configured shared media library and starter templates are. */
import { resolveSharedLibraryDir } from "./client-workspace.js";
import type { OcStudioConfig } from "./config.js";
import { CREATIVE_LAB_SEAT_ID } from "./creative-lab-config.js";
import type { ContextHookEventLike } from "./delegation.js";
import { templateHintLine, UNSAFE_PATH } from "./template-discovery.js";

const MAX_PATH_CHARS = 1024;
const MAX_REMEMBERED_HINTS = 256;
/** Production roles besides the director that start from templates. */
const TEMPLATE_ROLE_IDS = new Set(["art-director", "motion-designer"]);

/** Composes onto the context hook; the lines are stable for a session, so prompt caches stay valid. */
export function withSharedLibraryHint(
  base: (event: ContextHookEventLike) => void | Promise<void>,
  getConfig: () => OcStudioConfig,
  templates?: { workspaceDir: string; packageRoot: string },
): (event: ContextHookEventLike) => void | Promise<void> {
  const templateHints = new Map<string, string>();
  const templateHint = (sessionID: string, agent: string, sharedLibraryDir: string | undefined): string => {
    if (!templates) return "";
    const key = JSON.stringify([sessionID, agent, sharedLibraryDir]);
    let text = templateHints.get(key);
    if (text === undefined) {
      text = templateHintLine({ ...templates, sharedLibraryDir });
      templateHints.set(key, text);
      if (templateHints.size > MAX_REMEMBERED_HINTS) templateHints.delete(templateHints.keys().next().value!);
    }
    return text;
  };
  return (event) => {
    const result = base(event);
    const config = getConfig();
    const agent = event.agent;
    if (!agent || agent === CREATIVE_LAB_SEAT_ID || !Object.hasOwn(config.roles, agent)) return result;
    if (!Array.isArray(event.system)) return result;
    const push = (text: string): void => {
      if (text && !event.system!.some((part) => part.text === text)) event.system!.push({ type: "text", text });
    };
    const directory = resolveSharedLibraryDir(config.global.sharedLibraryDir);
    // Omitted rather than cleaned up: a rewritten path would name a different directory.
    const safe = !!directory && directory.length <= MAX_PATH_CHARS && !UNSAFE_PATH.test(directory);
    if (safe) {
      push(`[Shared library] Configured path: ${JSON.stringify(directory)}. It is read-only: ` +
        "copy files from it into the workspace; never write or change anything there.");
    }
    if (agent === config.global.directorId || TEMPLATE_ROLE_IDS.has(agent)) {
      push(templateHint(event.sessionID ?? "", agent, safe ? directory : undefined));
    }
    return result;
  };
}
