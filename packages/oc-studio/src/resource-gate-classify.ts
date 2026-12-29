/** Pure classification of tool calls that need a resource slot. Unknown input fails open. */
import { mediaKindOf } from "./qa/qa-media.js";
import { simpleCommands } from "./resource-gate-tokenize.js";

export type ResourcePool = "heavy" | "krita" | "static";

export interface ClassifiableCall {
  tool: string;
  input?: unknown;
  info?: { options?: { namespace?: string } };
}

const KRITA_TOOL = /^(?:mcp_+)?oc[-_]krita(?:_+|[.:/])(doc_[a-z_]+)$/;
const HELP_FLAGS = ["-h", "--help", "--version", "-version"];
const KEYWORDS = new Set(["then", "do", "else", "elif", "if", "while", "until", "!", "{"]);
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
/** MakeMyClip subcommands that encode or analyse media; every other one is a quick read or a UI/server. */
const CLIP_HEAVY = new Set([
  "render", "stabilize", "chroma_key", "silence_remove", "highlight_reel", "transition", "concat", "zoom_pan", "speed",
]);
const CLIP_TIMELINE_HEAVY = new Set(["export", "short", "transcribe", "silence", "remove-retakes", "check"]);
const CLIP_VALUE_FLAGS = ["-p", "--project", "-o", "--output"];
const HYPERFRAMES_VALUE_FLAGS = ["--log-level", "--cwd", "--config"];

/** Wrapper name to the options that consume the following word. */
const WRAPPERS: Record<string, readonly string[]> = {
  env: ["-u", "--unset", "-C", "--chdir"],
  time: ["-o", "-f"],
  nice: ["-n", "--adjustment"],
  timeout: ["-k", "--kill-after", "-s", "--signal"],
  npx: ["-p", "--package"],
  bunx: ["-p", "--package"],
  dlx: ["-p", "--package"],
  run: ["--with", "--python", "-p", "--project", "--directory", "--extra", "--group", "--env-file"],
};

/** Scoped packages whose basename (`cli`) does not name the program. */
const SCOPED_CLIS: Record<string, string> = { "@open-pencil/cli": "openpencil", "@gltf-transform/cli": "gltf-transform" };
const EARSHOT_HEAVY = new Set(["make", "make_set", "build", "pack", "kit", "render", "forge", "fit"]);
const OPENPENCIL_HEAVY = new Set(["export", "eval", "render", "convert", "import"]);
const GLTF_HEAVY = new Set([
  "optimize", "resize", "webp", "avif", "png", "jpeg", "etc1s", "uastc", "draco", "meshopt", "simplify", "merge",
]);
/** Global options that consume the following word, ahead of the subcommand. */
const GLTF_VALUE_FLAGS = ["--config", "--vertex-layout"];
const OPENPENCIL_VALUE_FLAGS = ["-c", "--config", "--format", "-f"];
const EARSHOT_VALUE_FLAGS = ["--threads"];

function programName(word: string): string {
  const scoped = word.toLowerCase().replace(/(?!^)@[^/]*$/, "");
  if (Object.hasOwn(SCOPED_CLIS, scoped)) return SCOPED_CLIS[scoped]!;
  const base = word.split(/[\\/]/).pop()!.toLowerCase();
  return base.replace(/(?!^)@.*$/, "").replace(/\.(?:exe|cmd)$/, "");
}

function skipOptions(words: string[], from: number, takesValue: readonly string[]): number {
  let index = from;
  while (words[index]?.startsWith("-")) index += takesValue.includes(words[index]!) ? 2 : 1;
  return index;
}

/** The program in command position and its arguments, with wrappers removed. */
export function unwrap(words: string[]): { name: string; args: string[] } {
  let index = 0;
  while (index < words.length) {
    const word = words[index]!;
    if (KEYWORDS.has(word) || ASSIGNMENT.test(word)) {
      index += 1;
      continue;
    }
    let name = programName(word);
    const next = words[index + 1];
    if ((name === "pnpm" && next === "dlx") || (name === "uv" && next === "run")) {
      name = next;
      index += 1;
    }
    const takesValue = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined;
    if (!takesValue) break;
    index = skipOptions(words, index + 1, takesValue);
    if (name === "timeout") index += 1;
  }
  let name = programName(words[index] ?? "");
  let args = words.slice(index + 1);
  const module = args.indexOf("-m");
  if (/^(?:python[\d.]*|py)$/.test(name) && module >= 0 && args.slice(0, module).every((arg) => arg.startsWith("-"))) {
    name = programName(args[module + 1] ?? "").replaceAll("_", "-");
    args = args.slice(module + 2);
  }
  return { name, args };
}

function isHeavyClip(args: string[]): boolean {
  const operands: string[] = [];
  for (let at = skipOptions(args, 0, CLIP_VALUE_FLAGS); at < args.length; at = skipOptions(args, at + 1, CLIP_VALUE_FLAGS)) {
    operands.push(args[at]!);
  }
  const [command = "", action = ""] = operands;
  return command === "timeline" ? CLIP_TIMELINE_HEAVY.has(action) : CLIP_HEAVY.has(command);
}

const subcommand = (args: string[], takesValue: readonly string[]): string =>
  args[skipOptions(args, 0, takesValue)] ?? "";

function isHeavy(name: string, args: string[]): boolean {
  if (args.some((arg) => HELP_FLAGS.includes(arg) || arg === "--list-voices")) return false;
  if (["gltf-transform", "deep-filter", "deep_filter"].includes(name) && args.includes("-V")) return false;
  // `-v` is a log level or verbosity switch for these, not a version request.
  const verbose = [
    "ffmpeg", "realesrgan-ncnn-vulkan", "scenedetect", "scenedetect-headless", "gltf-transform",
    "deep-filter", "deep_filter", "rhubarb",
  ];
  if (!verbose.includes(name) && args.includes("-v")) return false;
  const operand = args.find((arg) => !arg.startsWith("-"));
  switch (name) {
    case "clip":
      return isHeavyClip(args);
    case "hyperframes":
      return args[skipOptions(args, 0, HYPERFRAMES_VALUE_FLAGS)] === "render";
    case "ffmpeg":
      return args.includes("-i") && !args.some((arg, at) => (arg === "-frames:v" || arg === "-vframes") && args[at + 1] === "1");
    case "realesrgan-ncnn-vulkan":
      return args.includes("-i");
    case "whisper-cli":
      return args.some((arg) => arg === "-f" || arg === "--file" || /^[^-].*\.(?:wav|mp3|flac|ogg|m4a|mp4)$/i.test(arg));
    case "seslen":
    case "seslen-tts":
      return !args.includes("--sesler") && (operand !== undefined || args.some((arg) => arg.startsWith("--text")));
    // A bare invocation reads stdin; `python -m piper_tts` reaches here as `piper-tts`.
    case "piper":
    case "piper-tts":
    case "piper_tts":
    case "deep-filter":
    case "deep_filter":
    case "rhubarb":
      return true;
    // `python -m earshot.cli` reaches here as `earshot.cli`.
    case "earshot":
    case "earshot.cli":
      return EARSHOT_HEAVY.has(subcommand(args, EARSHOT_VALUE_FLAGS));
    case "openpencil":
      return OPENPENCIL_HEAVY.has(subcommand(args, OPENPENCIL_VALUE_FLAGS));
    case "gltf-transform":
      return GLTF_HEAVY.has(subcommand(args, GLTF_VALUE_FLAGS));
    case "rembg":
      return operand === "i" || operand === "p" || operand === "b";
    case "scenedetect":
    case "scenedetect-headless":
      return args.includes("-i") || args.includes("--input");
    default:
      return false;
  }
}

/** True when a command position in `command` starts a CPU/GPU heavy job. */
export function classifyShellCommand(command: string, depth = 0): boolean {
  return simpleCommands(command).some((words) => {
    const { name, args } = unwrap(words);
    if ((name === "sh" || name === "bash") && depth === 0) {
      const flag = args.findIndex((arg) => /^-[a-z]*c$/.test(arg));
      return flag >= 0 && classifyShellCommand(args[flag + 1] ?? "", depth + 1);
    }
    return isHeavy(name, args);
  });
}

export function shellCommandOf(input: unknown): string | undefined {
  const command = (input as { command?: unknown } | null | undefined)?.command;
  return typeof command === "string" ? command : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The part of a tool result that says its work keeps running in the background. */
function runningParts(result: unknown): Record<string, unknown>[] {
  if (!isRecord(result)) return [];
  const found = [result, result.output, result.metadata].filter(isRecord);
  return found.some((part) => part.status === "running") ? found : [];
}

const idIn = (parts: Record<string, unknown>[], ...keys: string[]): string | undefined =>
  parts.flatMap((part) => keys.map((key) => part[key])).find((id): id is string => typeof id === "string" && !!id);

/** Present when a shell call returned while its process keeps running. */
export function runningShell(result: unknown): { shellID?: string } | undefined {
  const parts = runningParts(result);
  if (parts.length === 0) return undefined;
  const shellID = idIn(parts, "shellID", "shellId");
  return shellID ? { shellID } : {};
}

/** Child session of a `subagent` call that returned while the child keeps running. */
export function runningChild(result: unknown): string | undefined {
  return idIn(runningParts(result), "sessionID");
}

/** Video and audio checks decode the whole file; still images are cheap. */
function decodesTimedMedia(input: unknown): boolean {
  const files = (input as { files?: unknown } | null | undefined)?.files;
  return Array.isArray(files) && files.some((file) =>
    typeof file === "string" && ["video", "audio"].includes(mediaKindOf(file)));
}

/** The pool a tool call must wait for; `null` runs immediately. Code Mode's outer `execute` is never gated. */
export function classifyToolCall(call: ClassifiableCall): ResourcePool | null {
  const { tool } = call;
  if (tool === "shell" || tool === "bash") {
    const command = shellCommandOf(call.input);
    return command !== undefined && classifyShellCommand(command) ? "heavy" : null;
  }
  if (tool === "oc_qa_check") return decodesTimedMedia(call.input) ? "heavy" : null;
  // Visual stills work runs in art-director children, so the static job limit is applied at their launch.
  if (tool === "subagent") return (call.input as { agent?: unknown } | null)?.agent === "art-director" ? "static" : null;
  if (KRITA_TOOL.test(tool)) return "krita";
  const namespace = call.info?.options?.namespace;
  return /^doc_[a-z_]+$/.test(tool) && (namespace === "oc-krita" || namespace === "oc_krita") ? "krita" : null;
}
