import { existsSync as fsExistsSync } from "node:fs";
import {
  deleteJsonProperty, findJsonProperty, insertJsonProperty, parseJsonc, scanJsonObject, setJsonPropertyValue,
  skipJsonTrivia,
} from "./doctor-jsonc.js";
import type { JsonObjectScan } from "./doctor-jsonc.js";

export interface MakeMyClipPatchOptions {
  command?: string[];
  workspaceDir?: string;
  ffmpegPath?: string;
  whisperPath?: string;
  whisperModelPath?: string;
  skillDir?: string;
  existsSync?: (candidatePath: string) => boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/** Builds non-empty MAKEMYCLIP_* env variables from resolved system paths. */
export function resolvedMakeMyClipEnv(options: MakeMyClipPatchOptions): Record<string, string> {
  const env: Record<string, string> = {};
  const add = (key: string, value: unknown): void => {
    const trimmed = nonEmpty(value);
    if (trimmed) env[key] = trimmed;
  };
  add("MAKEMYCLIP_FFMPEG_PATH", options.ffmpegPath);
  add("MAKEMYCLIP_WHISPER_PATH", options.whisperPath);
  add("MAKEMYCLIP_WHISPER_MODEL", options.whisperModelPath);
  add("MAKEMYCLIP_WORKSPACE", options.workspaceDir);
  return env;
}

function defaultCommand(options: MakeMyClipPatchOptions): string[] {
  if (Array.isArray(options.command) && options.command.length > 0 &&
      options.command.every((entry) => typeof entry === "string" && entry.trim().length > 0)) {
    return options.command.map((entry) => entry.trim());
  }
  return ["clip", "mcp"];
}

function commandIsUsable(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0 && typeof value[0] === "string" && value[0].trim().length > 0;
  }
  return typeof value === "string" && value.trim().length > 0;
}

function scanServersObject(text: string): JsonObjectScan | undefined {
  const mcpProp = findJsonProperty(scanJsonObject(text, skipJsonTrivia(text, 0)), "mcp");
  if (!mcpProp) return undefined;
  const mcpOpen = skipJsonTrivia(text, mcpProp.valueStart);
  if (text[mcpOpen] !== "{") return undefined;
  const serversProp = findJsonProperty(scanJsonObject(text, mcpOpen), "servers");
  if (!serversProp) return undefined;
  const serversOpen = skipJsonTrivia(text, serversProp.valueStart);
  return text[serversOpen] === "{" ? scanJsonObject(text, serversOpen) : undefined;
}

interface EntryState {
  scan: JsonObjectScan;
  parsed: Record<string, unknown>;
}
function readEntryState(text: string, server: string): EntryState | undefined {
  const servers = scanServersObject(text);
  if (!servers) return undefined;
  const prop = findJsonProperty(servers, server);
  if (!prop) return undefined;
  const open = skipJsonTrivia(text, prop.valueStart);
  if (text[open] !== "{") return undefined;
  try {
    const parsed = parseJsonc(text.slice(open, prop.valueEnd));
    return isRecord(parsed) ? { scan: scanJsonObject(text, open), parsed } : undefined;
  } catch {
    return undefined;
  }
}

/** Creates `mcp.servers` when absent; unchanged when `mcp` or `servers` is not an object. */
function ensureServersObject(text: string): string {
  const root = scanJsonObject(text, skipJsonTrivia(text, 0));
  const mcpProp = findJsonProperty(root, "mcp");
  if (!mcpProp) return insertJsonProperty(text, root, "mcp", { servers: {} });
  const mcpOpen = skipJsonTrivia(text, mcpProp.valueStart);
  if (text[mcpOpen] !== "{") return text;
  return insertJsonProperty(text, scanJsonObject(text, mcpOpen), "servers", {});
}

const ENTRY = "makemyclip-editor";

/** Sets one key of the entry's object property, keeping sibling spans. */
function setEntryObjectKey(text: string, property: string, key: string, value: unknown): string {
  const state = readEntryState(text, ENTRY);
  if (!state) return text;
  const prop = findJsonProperty(state.scan, property);
  const open = prop ? skipJsonTrivia(text, prop.valueStart) : -1;
  if (text[open] !== "{") {
    const current = isRecord(state.parsed[property]) ? state.parsed[property] as Record<string, unknown> : {};
    return setJsonPropertyValue(text, state.scan, property, { ...current, [key]: value });
  }
  const scan = scanJsonObject(text, open);
  return setJsonPropertyValue(text, scan, key, value);
}

/** OpenCode V2 reads `environment`; earlier releases wrote these variables to `env`. */
function migrateLegacyEnv(input: string): string {
  let text = input;
  const env = readEntryState(text, ENTRY)?.parsed.env;
  if (!isRecord(env)) return text;
  const managed = Object.keys(env).filter((key) => key.startsWith("MAKEMYCLIP_"));
  for (const key of managed) {
    const environment = readEntryState(text, ENTRY)?.parsed.environment;
    if (!isRecord(environment) || environment[key] === undefined) {
      text = setEntryObjectKey(text, "environment", key, env[key]);
    }
    const state = readEntryState(text, ENTRY)!;
    const envScan = scanJsonObject(text, skipJsonTrivia(text, findJsonProperty(state.scan, "env")!.valueStart));
    text = deleteJsonProperty(text, envScan, findJsonProperty(envScan, key)!);
  }
  const state = readEntryState(text, ENTRY)!;
  const remaining = state.parsed.env as Record<string, unknown>;
  if (managed.length > 0 && Object.keys(remaining).length === 0) {
    text = deleteJsonProperty(text, state.scan, findJsonProperty(state.scan, "env")!);
  }
  return text;
}

/** Additively upserts mcp.servers["makemyclip-editor"], preserving user-customized fields. */
export function patchMakeMyClipConfigText(
  input: string,
  options: MakeMyClipPatchOptions,
  warnings: string[],
): string {
  let text = scanServersObject(input) ? input : ensureServersObject(input);
  const servers = scanServersObject(text);
  if (!servers) return input;
  const desiredEnv = resolvedMakeMyClipEnv(options);
  if (!findJsonProperty(servers, "makemyclip-editor")) {
    return insertJsonProperty(text, servers, "makemyclip-editor", {
      type: "local",
      command: defaultCommand(options),
      environment: desiredEnv,
    });
  }
  let state = readEntryState(text, "makemyclip-editor");
  if (!state) {
    warnings.push("Skipping mcp.servers.makemyclip-editor: existing value is not an object.");
    return text;
  }
  if (Object.prototype.hasOwnProperty.call(state.parsed, "url")) {
    warnings.push("Skipping mcp.servers.makemyclip-editor: existing entry has a url property (remote server).");
    return text;
  }
  for (const property of ["env", "environment"]) {
    if (state.parsed[property] !== undefined && !isRecord(state.parsed[property])) {
      warnings.push(`Skipping mcp.servers.makemyclip-editor: existing ${property} is not an object.`);
      return text;
    }
  }
  if (typeof state.parsed.type !== "string" || state.parsed.type.trim().length === 0) {
    text = setJsonPropertyValue(text, state.scan, "type", "local");
    state = readEntryState(text, "makemyclip-editor");
    if (!state) return text;
  }
  if (state.parsed.type === "local" && !commandIsUsable(state.parsed.command)) {
    text = setJsonPropertyValue(text, state.scan, "command", defaultCommand(options));
    state = readEntryState(text, "makemyclip-editor");
    if (!state) return text;
  }
  text = migrateLegacyEnv(text);
  const exists = options.existsSync ?? fsExistsSync;
  for (const [key, value] of Object.entries(desiredEnv)) {
    state = readEntryState(text, "makemyclip-editor");
    if (!state) return text;
    const current = nonEmpty(isRecord(state.parsed.environment) ? state.parsed.environment[key] : undefined);
    if (current !== undefined) {
      if (current === value) continue;
      let currentExists = false;
      try {
        currentExists = exists(current);
      } catch {
        currentExists = false;
      }
      if (currentExists) continue;
    }
    text = setEntryObjectKey(text, "environment", key, value);
  }
  return text;
}
