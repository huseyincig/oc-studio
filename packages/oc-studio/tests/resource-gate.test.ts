import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EffortStateManager } from "../src/effort-state.js";
import { watchSessionLifecycle } from "../src/lifecycle.js";
import { classifyShellCommand, classifyToolCall } from "../src/resource-gate-classify.js";
import { MAX_QUEUED_JOBS, createResourceGate } from "../src/resource-gate.js";
import type { ResourceGate, ResourceGateOptions } from "../src/resource-gate.js";
import { OcStudioRpc } from "../src/rpc.js";
import { RESOURCE_GATE_UPDATED_EVENT, resourceGateSnapshotSchema } from "../src/rpc-resource-gate.js";

const HEAVY = "ffmpeg -i in.mp4 out.mp4";
const gates: ResourceGate[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  for (const gate of gates.splice(0)) gate.dispose();
  vi.useRealTimers();
});

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

interface Call {
  tool: string;
  sessionID: string;
  id: string;
  codemode?: boolean;
  input: unknown;
  info?: { options?: { namespace?: string } };
}

const shell = (id: string, options: Partial<Call> & { command?: string } = {}): Call => {
  const { command = HEAVY, ...rest } = options;
  return { tool: "shell", sessionID: "s1", id, input: { command }, ...rest };
};
const krita = (id: string, sessionID = "s1"): Call => ({ tool: "oc-krita_doc_open", sessionID, id, input: {} });

function setup(maxHeavy = 1, overrides: Partial<ResourceGateOptions> = {}) {
  const waits: Array<[string, boolean]> = [];
  const changes: number[] = [];
  const gate = createResourceGate({
    hardware: { limits: async () => ({ maxHeavyConcurrentJobs: maxHeavy, maxParallelStaticJobs: 3 }) },
    onWaitChange: (sessionID, waiting) => waits.push([sessionID, waiting]),
    onChange: () => changes.push(Date.now()),
    ...overrides,
  });
  gates.push(gate);
  const before = gate.wrapBefore(async () => undefined);
  const after = gate.wrapAfter(async () => undefined);
  const admitted: string[] = [];
  const rejected: string[] = [];
  /** Starts a `before` hook and records whether it lets the call through. */
  const start = async (call: Call): Promise<void> => {
    void before({ ...call }).then(
      () => admitted.push(call.id),
      (error: Error) => rejected.push(`${call.id}:${error.message}`),
    );
    await settle();
  };
  const finish = async (call: Call, extra: Record<string, unknown> = {}): Promise<void> => {
    await after({ status: "completed", result: {}, ...call, ...extra });
    await settle();
  };
  const emit = async (type: string, data: Record<string, unknown>, created = Date.now()): Promise<void> => {
    gate.handleEvent({ type, data, created });
    await settle();
  };
  return { gate, start, finish, emit, admitted, rejected, waits, changes };
}

const background = (shellID: string) => ({ result: { metadata: { status: "running", shellID } } });

describe("shell command classifier", () => {
  it.each([
    "ffmpeg -i in.mp4 out.mp4",
    "ffmpeg -v error -i in.mp4 out.mp4",
    "/usr/bin/ffmpeg -y -i a.mov b.mp4",
    "C:\\tools\\ffmpeg.exe -i a.mov b.mp4",
    "npx hyperframes render",
    "npx --yes hyperframes@0.4.1 render -o out.mp4",
    "bunx hyperframes render",
    "pnpm dlx hyperframes render",
    "FOO=1 BAR=\"a b\" nice -n 10 timeout 600 ffmpeg -i a b",
    "env -u HOME time uv run rembg i in.png out.png",
    "cd projects && ffmpeg -i a b",
    "true || ffmpeg -i a b",
    "ls; ffmpeg -i a b",
    "cat x | ffmpeg -i pipe:0 b",
    "sleep 1 & ffmpeg -i a b",
    "cd x\nffmpeg \\\n  -i a b",
    "(cd x && ffmpeg -i a b)",
    "ffmpeg -i a b 2>&1",
    "bash -lc 'cd x && ffmpeg -i a b'",
    "sh -c \"realesrgan-ncnn-vulkan -i a.png -o b.png\"",
    "realesrgan-ncnn-vulkan -i a.png -o b.png -v",
    "whisper-cli -m model.bin -f audio.wav",
    "whisper-cli audio.wav",
    "seslen \"Merhaba dünya\"",
    "seslen-tts --text merhaba -o out.wav",
    "piper --model voices/en_US-joe-medium.onnx -f out.wav -- 'Hello'",
    "echo Hello | /opt/venv/bin/piper -m en_US-joe-medium.onnx -f out.wav",
    "piper.exe -m a.onnx -f out.wav",
    "piper-tts -m a.onnx -f out.wav",
    "python3 -m piper -m a.onnx -f out.wav",
    "python -m piper_tts -m a.onnx",
    "python3 -m rembg p in out",
    "rembg b",
    "scenedetect -i video.mp4 detect-content",
    "scenedetect -v info -i video.mp4 detect-content",
    "scenedetect-headless -i video.mp4 detect-content",
    "scenedetect-headless -v info --input video.mp4 detect-content",
    "python -m scenedetect_headless -i video.mp4 detect-content",
    ...["render", "stabilize", "chroma_key", "silence_remove", "highlight_reel", "transition", "concat", "zoom_pan", "speed"]
      .map((sub) => `clip ${sub} in.mp4`),
    ...["export", "short", "transcribe", "silence", "remove-retakes", "check"].map((sub) => `clip timeline ${sub}`),
    "cd projects && /usr/local/bin/clip render timeline.json",
    "clip timeline --project proj.json export",
    "clip timeline -p foo.json short",
    ...["make", "make_set", "build", "pack", "kit", "render", "forge", "fit"].map((sub) => `earshot ${sub} out`),
    "/home/u/.local/bin/earshot make click",
    "python3 -m earshot.cli make click",
    ...["export", "eval", "render"].map((sub) => `openpencil ${sub} design.fig`),
    "npx --yes @open-pencil/cli@0.19.0 export design.fig",
    ...["optimize", "resize", "webp", "avif", "png", "jpeg", "etc1s", "uastc", "draco", "meshopt", "simplify", "merge"]
      .map((sub) => `gltf-transform ${sub} in.glb out.glb`),
    ...["--config cfg.mjs", "--config=cfg.mjs", "--vertex-layout separate", "-v", "--verbose"]
      .map((flags) => `gltf-transform ${flags} optimize in.glb out.glb`),
    ...["-c cfg.json", "--config cfg.json", "--format png", "-f png"].map((flags) => `openpencil ${flags} export a.fig`),
    "earshot --threads 4 make \"whoosh\" -o w.wav",
    "earshot --threads=4 make click",
    "openpencil import design.svg",
    "openpencil convert design.fig design.pen",
    "gltf-transform optimize in.glb out.glb -v",
    "npx @gltf-transform/cli optimize in.glb out.glb",
    "deep-filter noisy.wav -o out",
    "/home/u/.local/bin/deep-filter -D noisy.wav",
    "deep_filter -v noisy.wav",
    "deep-filter.exe noisy.wav",
    "rhubarb -o mouth.json voice.wav",
    "rhubarb.exe voice.wav",
    "cd audio && rhubarb -f json -r phonetic voice.wav",
    "rhubarb -V voice.wav",
  ])("treats %j as heavy", (command) => {
    expect(classifyShellCommand(command)).toBe(true);
  });

  it.each([
    "echo \"ffmpeg -i\"",
    "echo 'a && ffmpeg -i b c'",
    "ls # ; ffmpeg -i a b",
    "grep ffmpeg -i log.txt",
    "ffmpeg -version",
    "ffmpeg -formats",
    "ffmpeg -ss 1 -i a.mp4 -frames:v 1 thumb.png",
    "ffmpeg -i a.mp4 -vframes 1 thumb.png",
    "ffprobe -i a.mp4",
    "npx hyperframes check",
    "npx hyperframes preview",
    "npx hyperframes status",
    "npx hyperframes doctor",
    "npx hyperframes render --help",
    "hyperframes -v",
    "realesrgan-ncnn-vulkan -h",
    "whisper-cli --help",
    "whisper-cli",
    "seslen --help",
    ...["piper", "piper-tts", "piper_tts"].flatMap((bin) =>
      ["--help", "-h", "--version", "--list-voices"].map((flag) => `${bin} ${flag}`)),
    "python3 -m piper --help",
    "seslen --sesler",
    "seslen",
    "rembg s",
    "rembg --version",
    "scenedetect version",
    "scenedetect-headless version",
    "scenedetect-headless --help",
    ...["doctor", "fonts", "inspect render", "ui", "mcp", "--help", "render --help"].map((sub) => `clip ${sub}`),
    ...["new", "show", "list", "presets", "targets", "log", "undo", "redo", "--help", "export --help"]
      .map((sub) => `clip timeline ${sub}`),
    "clip timeline",
    "clip timeline --project proj.json info",
    "clip timeline --project export info",
    "clip",
    "timeout 5",
    "env",
    "",
    "\"unterminated",
    ...["--help", "--version", "sounds", "doctor", "bank", "make --help"].map((sub) => `earshot ${sub}`),
    ...["--help", "--version", "tree a.fig", "find a.fig", "lint a.fig", "analyze a.fig", "export --help"]
      .map((sub) => `openpencil ${sub}`),
    ...["--help", "--version", "inspect a.glb", "validate a.glb", "optimize --help"]
      .map((sub) => `gltf-transform ${sub}`),
    "earshot",
    "gltf-transform --config optimize inspect a.glb",
    "openpencil --format export tree a.fig",
    "earshot --threads make sounds",
    "gltf-transform -V",
    "gltf-transform -V optimize in.glb out.glb",
    ...["-h", "--help", "-V", "--version"].map((flag) => `deep-filter ${flag}`),
    "deep_filter --version",
    ...["-h", "--help", "--version"].map((flag) => `rhubarb ${flag}`),
  ])("treats %j as light", (command) => {
    expect(classifyShellCommand(command)).toBe(false);
  });

  it("classifies tool calls and fails open on anything unknown", () => {
    const call = (tool: string, input: unknown = {}, namespace?: string) =>
      classifyToolCall({ tool, input, ...(namespace ? { info: { options: { namespace } } } : {}) });
    expect(call("shell", { command: HEAVY })).toBe("heavy");
    expect(call("bash", { command: HEAVY })).toBe("heavy");
    expect(call("shell", {})).toBeNull();
    expect(call("shell", { command: 3 })).toBeNull();
    expect(call("execute", { command: HEAVY, code: HEAVY })).toBeNull();
    expect(call("read", { command: HEAVY })).toBeNull();
    for (const tool of ["oc-krita_doc_open", "oc_krita_doc_save", "mcp__oc-krita__doc_export", "oc-krita.doc_open"]) {
      expect(call(tool)).toBe("krita");
    }
    expect(call("doc_open", {}, "oc-krita")).toBe("krita");
    expect(call("doc_open", {}, "oc_krita")).toBe("krita");
    expect(call("doc_open", {}, "oc-gimp")).toBeNull();
    expect(call("doc_open")).toBeNull();
    for (const tool of ["oc-krita_krita_status", "oc-krita_krita_bridge_setup", "oc-gimp_doc_open"]) {
      expect(call(tool)).toBeNull();
    }
    expect(call("krita_status", {}, "oc-krita")).toBeNull();
  });

  it("classifies technical QA by the media it has to decode", () => {
    const call = (input: unknown) => classifyToolCall({ tool: "oc_qa_check", input });
    expect(call({ files: ["a.mp4"] })).toBe("heavy");
    expect(call({ files: ["a.WAV"] })).toBe("heavy");
    expect(call({ files: ["a.png", "b.mov"] })).toBe("heavy");
    for (const input of [{ files: ["a.png", "b.jpg", "c.svg", 3] }, { files: [] }, { files: "a.mp4" }, {}, undefined]) {
      expect(call(input)).toBeNull();
    }
  });
});

const WHISPER_BINS = [
  "whisper", "whisper-cli", "whisper-cpp", "whisper.cpp", "whisper-main", "faster-whisper", "faster_whisper",
];

describe("Whisper CLI coverage", () => {
  it.each([
    ...WHISPER_BINS.map((bin) => `${bin} -m m.bin -f a.wav`),
    ...["-f a.wav", "--file a.wav", "--file=a.wav", "-f=a.wav", "-fa.wav", "-m m.bin", "--model small", "--model=small"]
      .map((args) => `whisper-cli ${args}`),
    ...["wav", "mp3", "flac", "ogg", "m4a", "mp4", "mkv", "mov", "webm", "aac", "opus", "m4v", "ts", "avi"]
      .map((extension) => `whisper a.${extension}`),
    "python -m whisper a.mkv --model small",
    "python3 -m faster_whisper a.webm",
    "whisper-cli.exe --file=a.opus",
  ])("treats %j as heavy", (command) => {
    expect(classifyShellCommand(command)).toBe(true);
  });

  it.each([
    ...WHISPER_BINS.flatMap((bin) =>
      ["-h", "--help", "--version", "-version", "--list-models"].map((flag) => `${bin} ${flag}`)),
    "python -m whisper --help",
    "python -m faster_whisper --version",
    "whisper",
    // A long-running daemon would hold the heavy slot and stall every later batch job.
    "whisper-server -m model.bin",
    "whisper-server.exe --model=small --port 8080",
  ])("treats %j as light", (command) => {
    expect(classifyShellCommand(command)).toBe(false);
  });
});

describe("inventory heavy CLI coverage", () => {
  it.each([
    "gmic in.png -inpaint mask.png output out.png",
    "gmic input.png mask.png channels[1] 0 inpaint[0] [1],9 output[0] repaired.png",
    "gmic -v 0 in.png blur 3",
    "gmic.exe in.png blur 3",
    "typst compile a.typ a.pdf",
    "typst c a.typ",
    "typst --color never compile a.typ",
    "tesseract page.png stdout -l tur+eng --oem 1 --psm 3",
    ...["--export-filename=out.png", "--export-filename out.png", "-o out.png", "--export-type=png", "--export-type png",
      "--export-png out.png", "--export-pdf out.pdf", "--batch-process", "--actions=export-do", "--actions export-do"]
      .map((flags) => `inkscape in.svg ${flags}`),
    ...["gimp", "gimp-console", "gimp-3", "gimp-console-3"].flatMap((bin) =>
      ["-i -b '(gimp-quit 0)'", "--batch '(x)'", "--batch='(x)'", "--no-interface"].map((flags) => `${bin} ${flags}`)),
    "ffmpeg.bat -i a b",
    "C:\\tools\\ffmpeg.ps1 -i a b",
    ...["gimp-console-3.2", "gimp-console-3.0", "gimp-3.2", "gimp-console-3.2.exe"]
      .map((bin) => `${bin} -i -b '(gimp-quit 0)'`),
    "inkscape.com in.svg --export-filename=out.png",
    "inkscape in.svg -w 1080 -h 1920 -o out.png",
    "inkscape.exe -h 1920 in.svg --export-type=png",
  ])("treats %j as heavy", (command) => {
    expect(classifyShellCommand(command)).toBe(true);
  });

  it.each([
    "gmic",
    ...["-h", "--help", "-version", "--version", "version", "help inpaint"].map((args) => `gmic ${args}`),
    ...["fonts", "init @preview/x", "--help", "--version", "compile --help"].map((args) => `typst ${args}`),
    "typst",
    "tesseract --list-langs",
    "tesseract --tessdata-dir data --list-langs",
    "tesseract --print-parameters x",
    "tesseract --version",
    "tesseract -v",
    "inkscape --version",
    "inkscape drawing.svg",
    "inkscape --query-all drawing.svg",
    "gimp --version",
    "gimp photo.xcf",
    "gimp-console-3 --help",
    "gimp-3.2 photo.xcf",
    "gimp-console-3.2 --version",
    ...["--help", "-?", "--version"].map((flag) => `inkscape ${flag}`),
    "inkscape in.svg -o out.png --help",
    "inkscape in.svg -o out.png -?",
  ])("treats %j as light", (command) => {
    expect(classifyShellCommand(command)).toBe(false);
  });
});

describe("Windows shell wrappers", () => {
  it.each([
    "powershell -NoProfile -Command \"whisper-cli -m m.bin a.wav\"",
    "PowerShell.exe -COMMAND ffmpeg -i in.mp4 out.mp4",
    "pwsh -c \"ffmpeg -i in.mp4 out.mp4\"",
    "cmd /c gmic in.png -inpaint mask.png output out.png",
    "cmd.exe /d /s /C \"cd x && ffmpeg -i a b\"",
    "cmd /k ffmpeg -i a b",
    "cmd /c powershell -c \"ffmpeg -i a b\"",
    "cmd /c \"C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe\" -i a b",
    "cmd //c ffmpeg -i a b",
    "cmd //k ffmpeg -i a b",
    "powershell -Com \"whisper -m m.bin a.wav\"",
    ...["-co", "-com", "-comm", "-comma", "-comman"].map((flag) => `pwsh ${flag} "ffmpeg -i a b"`),
  ])("treats %j as heavy", (command) => {
    expect(classifyShellCommand(command)).toBe(true);
  });

  it.each([
    "cmd /c dir",
    "cmd ffmpeg -i a b",
    "powershell -NoProfile -Command \"Get-ChildItem\"",
    "pwsh -c",
    "cmd /c cmd /c cmd /c ffmpeg -i a b",
    "cmd /c echo \"a & ffmpeg -i b\"",
    "powershell -Command echo \"a; ffmpeg -i b\"",
    "cmd ///c ffmpeg -i a b",
    "powershell -config \"ffmpeg -i a b\"",
  ])("treats %j as light", (command) => {
    expect(classifyShellCommand(command)).toBe(false);
  });
});

describe("MakeMyClip MCP classification", () => {
  const call = (tool: string, namespace?: string) =>
    classifyToolCall({ tool, input: {}, ...(namespace ? { info: { options: { namespace } } } : {}) });

  /** `tools/list` of `clip mcp` v0.7.7; `true` marks the tools that decode or encode media. */
  it.each([
    ["timeline_transcript", true], ["timeline_export", true], ["timeline_check", true],
    ["timeline_show", false], ["timeline_edit", false], ["timeline_undo", false], ["timeline_redo", false],
    ["doctor", false], ["fonts", false],
  ] as const)("classifies the real clip mcp tool %s (heavy: %s)", (action, heavy) => {
    const pool = heavy ? "heavy" : null;
    expect(call(`makemyclip-editor_${action}`)).toBe(pool);
    expect(call(`mcp_makemyclip_editor_${action}`)).toBe(pool);
    expect(call(action, "makemyclip-editor")).toBe(pool);
  });

  const heavyActions = [
    "transcribe", "transcript", "render", "export", "short", "shorts", "stabilize", "chroma_key", "silence",
    "silence_remove", "remove_retakes", "highlight_reel", "concat", "extract_audio", "burn_captions",
  ];

  it.each([
    ...heavyActions.flatMap((action) => [action, `timeline_${action}`]),
    "timeline-export", "timeline-transcript", "chroma-key", "silence-remove", "remove-retakes", "highlight-reel",
    "extract-audio", "burn-captions", "zoom_pan", "zoom-pan", "check",
  ])("puts %s in the heavy pool, prefixed or namespaced", (action) => {
    expect(call(`makemyclip-editor_${action}`)).toBe("heavy");
    for (const namespace of ["makemyclip-editor", "makemyclip_editor", "makemyclip"]) {
      expect(call(action, namespace)).toBe("heavy");
    }
  });

  it("recognizes every prefix spelling", () => {
    for (const tool of [
      "mcp_makemyclip_editor_render", "mcp__makemyclip-editor__export", "makemyclip.transcribe",
      "makemyclip-editor/concat", "makemyclip-editor:stabilize",
    ]) {
      expect(call(tool)).toBe("heavy");
    }
  });

  it("leaves lightweight and foreign tools ungated", () => {
    for (const action of [
      "list_projects", "get_timeline", "status", "inspect", "info", "open", "timeline_get", "probe",
      // Too generic: these may name lightweight timeline edits.
      "speed", "transition", "timeline_speed", "timeline_transition",
    ]) {
      expect(call(`makemyclip-editor_${action}`)).toBeNull();
      expect(call(action, "makemyclip-editor")).toBeNull();
    }
    expect(call("render")).toBeNull();
    expect(call("render", "other")).toBeNull();
  });

  it("never gates GIMP or Inkscape MCP tools, which run inside a static slot", () => {
    for (const namespace of ["oc-gimp", "oc-inkscape"]) {
      for (const action of ["export", "render", "doc_export"]) {
        expect(call(`${namespace}_${action}`)).toBeNull();
        expect(call(action, namespace)).toBeNull();
      }
    }
  });
});

describe("resource gate and backgrounded tool success", () => {
  const running = { status: "running", shellID: "sh_1" };
  const director = (id: string, sessionID = "s1"): Call =>
    ({ tool: "subagent", sessionID, id, input: { agent: "art-director", prompt: id } });
  const oneStatic = () =>
    setup(1, { hardware: { limits: async () => ({ maxHeavyConcurrentJobs: 1, maxParallelStaticJobs: 1 }) } });

  it("keeps a backgrounded shell's slot when the success event arrives before the after hook", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.start(shell("b", { sessionID: "s2" }));
    await env.emit("session.tool.success", { sessionID: "s1", callID: "a", metadata: running });
    expect(env.gate.snapshot().heavy.active).toBe(1);
    expect(env.admitted).toEqual(["a"]);
    await env.finish(shell("a"), { result: running });
    expect(env.gate.snapshot().heavy.active).toBe(1);
    await env.emit("session.execution.succeeded", { sessionID: "s1" });
    expect(env.admitted).toEqual(["a"]);
    await env.emit("shell.exited", { id: "sh_1" });
    expect(env.admitted).toEqual(["a", "b"]);
    await env.finish(shell("b", { sessionID: "s2" }));
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("releases at the success event when the shell already ended", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.emit("shell.exited", { id: "sh_1" });
    await env.emit("session.tool.success", { sessionID: "s1", id: "a", metadata: running });
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("binds the shell ID that only the after hook reports", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.emit("session.tool.success", { sessionID: "s1", id: "a", metadata: { status: "running" } });
    await env.finish(shell("a"), background("sh_1"));
    expect(env.gate.snapshot().heavy.active).toBe(1);
    await env.emit("shell.exited", { id: "sh_1" });
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("keeps a background subagent's static slot until the child, not the parent, ends", async () => {
    const env = oneStatic();
    const metadata = { status: "running", sessionID: "child" };
    await env.start(director("a"));
    await env.start(director("b", "s2"));
    await env.emit("session.tool.success", { sessionID: "s1", id: "a", metadata });
    await env.finish(director("a"), { result: { metadata } });
    await env.emit("session.execution.succeeded", { sessionID: "s1" });
    expect(env.admitted).toEqual(["a"]);
    await env.emit("session.execution.succeeded", { sessionID: "child" });
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("releases a static slot at the success event when the child already ended", async () => {
    const env = oneStatic();
    await env.start(director("a"));
    await env.start(director("b", "s2"));
    await env.emit("session.execution.succeeded", { sessionID: "child" });
    await env.emit("session.tool.success", { sessionID: "s1", id: "a", metadata: { status: "running", sessionID: "child" } });
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("still releases a foreground lease when the tool failed", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.emit("session.tool.failed", { sessionID: "s1", id: "a", metadata: running });
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it.each(["output", "metadata", "structured", "result"])("reads a running shell from data.%s", async (field) => {
    const env = setup();
    await env.start(shell("a"));
    await env.emit("session.tool.success", { sessionID: "s1", id: "a", [field]: running });
    expect(env.gate.snapshot().heavy.active).toBe(1);
    await env.emit("shell.exited", { id: "sh_1" });
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it.each(["structured", "result"])("reads a running child from data.%s", async (field) => {
    const env = oneStatic();
    await env.start(director("a"));
    await env.start(director("b", "s2"));
    await env.emit("session.tool.success", { sessionID: "s1", id: "a", [field]: { status: "running", sessionID: "child" } });
    await env.emit("session.execution.succeeded", { sessionID: "s1" });
    expect(env.admitted).toEqual(["a"]);
    await env.emit("session.execution.succeeded", { sessionID: "child" });
    expect(env.admitted).toEqual(["a", "b"]);
  });

  const noChild = { sessionID: "s1", id: "a", metadata: { status: "running" } };
  const withChild = { result: { metadata: { status: "running", sessionID: "child" } } };

  it("binds the child that only the after hook reports", async () => {
    const env = oneStatic();
    await env.start(director("a"));
    await env.start(director("b", "s2"));
    await env.emit("session.tool.success", noChild);
    expect(env.admitted).toEqual(["a"]);
    await env.finish(director("a"), withChild);
    await env.emit("session.execution.succeeded", { sessionID: "s1" });
    expect(env.admitted).toEqual(["a"]);
    await env.emit("session.execution.succeeded", { sessionID: "child" });
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("releases at the after hook when the late-bound child already ended", async () => {
    const env = oneStatic();
    await env.start(director("a"));
    await env.emit("session.tool.success", noChild);
    await env.emit("session.execution.succeeded", { sessionID: "child" });
    await env.finish(director("a"), withChild);
    expect(env.gate.snapshot().static.active).toBe(0);
  });

  it.each(["succeeded", "failed", "interrupted"])(
    "releases a static slot that never learned its child when the execution %s",
    async (end) => {
      const env = oneStatic();
      await env.start(director("a"));
      await env.start(director("b", "s2"));
      await env.emit("session.tool.success", noChild);
      expect(env.admitted).toEqual(["a"]);
      await env.emit(`session.execution.${end}`, { sessionID: "s1" });
      expect(env.admitted).toEqual(["a", "b"]);
    },
  );
});

describe("resource gate and oc_qa_check", () => {
  const qa = (id: string, ...files: string[]): Call => ({ tool: "oc_qa_check", sessionID: "guardian", id, input: { files } });
  const report = { result: { content: "Technical QA: pass.", output: { status: "pass" } } };

  it("queues video and audio checks behind a render and releases them after", async () => {
    const env = setup();
    await env.start(shell("render"));
    await env.start(qa("video", "a.mp4"));
    await env.start(qa("audio", "a.wav"));
    expect(env.admitted).toEqual(["render"]);
    expect(env.gate.snapshot().heavy).toMatchObject({ active: 1, queued: 2 });
    await env.finish(shell("render"));
    expect(env.admitted).toEqual(["render", "video"]);
    await env.finish(qa("video", "a.mp4"), report);
    expect(env.admitted).toEqual(["render", "video", "audio"]);
    await env.finish(qa("audio", "a.wav"), { status: "error", error: new Error("boom") });
    expect(env.gate.snapshot().heavy).toMatchObject({ active: 0, queued: 0 });
  });

  it("runs image checks immediately", async () => {
    const env = setup();
    await env.start(shell("render"));
    await env.start(qa("images", "a.png", "b.jpg"));
    expect(env.admitted).toEqual(["render", "images"]);
    expect(env.gate.snapshot().heavy).toMatchObject({ active: 1, queued: 0 });
  });
});

describe("resource gate admission", () => {
  it("queues FIFO while limits are still pending and admits up to the limit", async () => {
    let resolve!: (value: { maxHeavyConcurrentJobs: number; maxParallelStaticJobs: number }) => void;
    const limits = new Promise<{ maxHeavyConcurrentJobs: number; maxParallelStaticJobs: number }>((done) => {
      resolve = done;
    });
    const env = setup(1, { hardware: { limits: () => limits } });
    for (const id of ["a", "b", "c"]) await env.start(shell(id));
    expect(env.admitted).toEqual([]);
    expect(env.gate.snapshot().heavy).toEqual({ active: 0, queued: 3 });
    resolve({ maxHeavyConcurrentJobs: 2, maxParallelStaticJobs: 3 });
    await settle();
    expect(env.admitted).toEqual(["a", "b"]);
    expect(env.gate.snapshot().heavy).toEqual({ active: 2, queued: 1, limit: 2 });
    await env.finish(shell("a"));
    expect(env.admitted).toEqual(["a", "b", "c"]);
  });

  it("runs the base hook first and skips light calls", async () => {
    const env = setup();
    const order: string[] = [];
    const before = env.gate.wrapBefore(async () => void order.push("base"));
    await before(shell("a", { command: "ls" }));
    expect(order).toEqual(["base"]);
    expect(env.gate.snapshot().heavy.active).toBe(0);
    const failing = env.gate.wrapBefore(async () => {
      throw new Error("refused");
    });
    await expect(failing(shell("b"))).rejects.toThrow("refused");
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("keeps Krita single-file and independent of heavy jobs", async () => {
    const env = setup();
    await env.start(shell("h"));
    await env.start(krita("k1"));
    await env.start(krita("k2"));
    expect(env.admitted).toEqual(["h", "k1"]);
    expect(env.gate.snapshot().krita).toEqual({ active: 1, queued: 1, limit: 1 });
    await env.finish(krita("k1"));
    expect(env.admitted).toEqual(["h", "k1", "k2"]);
  });

  it("releases once on error, tool failure and repeated release signals", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.start(shell("b"));
    await env.start(shell("c"));
    await env.finish(shell("a"), { status: "error", error: new Error("boom") });
    await env.emit("session.tool.failed", { sessionID: "s1", id: "a" });
    await env.finish(shell("a"));
    expect(env.admitted).toEqual(["a", "b"]);
    await env.emit("session.tool.failed", { sessionID: "s1", id: "b" });
    await env.emit("session.tool.success", { sessionID: "s1", id: "b" });
    expect(env.admitted).toEqual(["a", "b", "c"]);
    expect(env.gate.snapshot().heavy).toMatchObject({ active: 1, queued: 0 });
  });

  it("evicts an interrupted waiter so it never takes a ghost slot", async () => {
    const env = setup();
    await env.start(shell("a", { sessionID: "holder" }));
    await env.start(shell("b"));
    await env.emit("session.execution.interrupted", { sessionID: "s1" });
    expect(env.admitted).toEqual(["a"]);
    expect(env.rejected).toEqual(["b:[oc-studio] Queued job cancelled: the session or tool call ended."]);
    expect(env.gate.snapshot().heavy).toMatchObject({ active: 1, queued: 0 });
    await env.finish(shell("a", { sessionID: "holder" }));
    expect(env.gate.snapshot().heavy.active).toBe(0);
    expect(env.waits).toEqual([["holder", true], ["holder", false], ["s1", true], ["s1", false]]);
  });

  it("ignores terminal events older than the lease", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.start(shell("b", { sessionID: "s2" }));
    for (const type of ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]) {
      await env.emit(type, { sessionID: "s1" }, 999_999);
      await env.emit(type, { sessionID: "s2" }, 999_999);
    }
    expect(env.gate.snapshot().heavy).toMatchObject({ active: 1, queued: 1 });
    await env.emit("session.execution.succeeded", { sessionID: "s1" });
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("keeps a background lease past the turn and releases it when the shell exits", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.finish(shell("a"), background("sh_1"));
    await env.start(shell("b", { sessionID: "s2" }));
    await env.emit("session.tool.success", { sessionID: "s1", id: "a" });
    await env.emit("session.execution.succeeded", { sessionID: "s1" });
    await env.emit("session.execution.failed", { sessionID: "s1" });
    await env.emit("session.execution.interrupted", { sessionID: "s1" });
    expect(env.admitted).toEqual(["a"]);
    await env.emit("shell.exited", { id: "sh_1", status: "exited" });
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("bounds background leases after an event stream reconnect", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.finish(shell("a"), background("sh_lost"));
    await env.start(shell("b", { sessionID: "s2" }));
    env.gate.onReconnect();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(env.admitted).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(env.admitted).toEqual(["a", "b"]);
    // Foreground work is released by its own hook, so it keeps the normal expiry.
    env.gate.onReconnect();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(env.gate.snapshot().heavy.active).toBe(1);
  });

  it("never extends a background lease on reconnect", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.finish(shell("a"), background("sh_1"));
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000 - 10_000);
    env.gate.onReconnect();
    env.gate.onReconnect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("releases a background lease already past its expiry on reconnect", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.finish(shell("a"), background("sh_1"));
    // The clock moved while timers did not, as after a machine sleep.
    vi.setSystemTime(Date.now() + 3 * 60 * 60_000);
    env.gate.onReconnect();
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("is told about a resubscribed event stream", async () => {
    const controller = new AbortController();
    let subscriptions = 0;
    let reconnects = 0;
    const ctx = {
      event: {
        subscribe: () => (async function* () {
          subscriptions += 1;
          if (subscriptions === 1) throw new Error("transport reset");
          await new Promise<void>((resolve) => controller.signal.addEventListener("abort", () => resolve(), { once: true }));
        })(),
      },
    } as unknown as Parameters<typeof watchSessionLifecycle>[0];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const done = watchSessionLifecycle(ctx, {
      signal: controller.signal,
      effortState: new EffortStateManager(),
      emitState: async () => undefined,
      onReconnect: () => void (reconnects += 1),
      reconnect: { initialDelayMs: 10, settleMs: 20 },
    });
    await vi.advanceTimersByTimeAsync(29);
    expect(reconnects).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(reconnects).toBe(1);
    controller.abort();
    await done;
    warn.mockRestore();
  });

  it("releases immediately when the shell ended before the lease was bound", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.emit("shell.deleted", { id: "sh_1" });
    await env.finish(shell("a"), background("sh_1"));
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("binds and releases through shell job updates", async () => {
    const env = setup();
    const job = (status: string) => ({
      info: { kind: "shell", sessionID: "s1", shellID: "sh_9", command: HEAVY, status },
    });
    await env.start(shell("a"));
    await env.finish(shell("a"), { result: { metadata: { status: "running" } } });
    await env.emit("experimental.job.updated", job("running"));
    await env.emit("experimental.job.updated", job("running"));
    expect(env.gate.snapshot().heavy.active).toBe(1);
    await env.emit("experimental.job.updated", job("completed"));
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it.each(["succeeded", "failed"])("keeps Code Mode leases through a tool event, drops them when the execution %s", async (end) => {
    const env = setup(2);
    await env.start(shell("x", { codemode: true }));
    await env.start(shell("x", { codemode: true, command: "rembg i a b" }));
    await env.emit("session.tool.success", { sessionID: "s1", id: "x" });
    expect(env.gate.snapshot().heavy.active).toBe(2);
    await env.emit(`session.execution.${end}`, { sessionID: "s1" });
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("tracks parallel Code Mode calls that share one call ID", async () => {
    const env = setup(2);
    const first = shell("x", { codemode: true });
    const second = shell("x", { codemode: true, command: "rembg i a b" });
    await env.start(first);
    await env.start(second);
    expect(env.gate.snapshot().heavy.active).toBe(2);
    await env.finish(second, background("sh_2"));
    await env.finish(first);
    expect(env.gate.snapshot().heavy.active).toBe(1);
    await env.emit("shell.exited", { id: "sh_2" });
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("releases everything for a deleted session", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.finish(shell("a"), background("sh_1"));
    await env.start(shell("b"));
    await env.start(shell("c", { sessionID: "s2" }));
    await env.emit("session.deleted", { sessionID: "s1" });
    expect(env.admitted).toEqual(["a", "c"]);
    expect(env.rejected).toEqual(["b:[oc-studio] Queued job cancelled: the session or tool call ended."]);
    expect(env.gate.snapshot().heavy).toMatchObject({ active: 1, queued: 0 });
  });

  it("fails open with a lease once the queue is full", async () => {
    const env = setup();
    for (let index = 0; index <= MAX_QUEUED_JOBS + 1; index += 1) await env.start(shell(`c${index}`));
    expect(env.admitted).toEqual(["c0", `c${MAX_QUEUED_JOBS + 1}`]);
    expect(env.gate.snapshot().heavy).toEqual({ active: 2, queued: MAX_QUEUED_JOBS, limit: 1 });
  });

  it("fails open after the heavy wait and expires stale leases", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.start(shell("b"));
    await vi.advanceTimersByTimeAsync(15 * 60_000 - 1);
    expect(env.admitted).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(env.admitted).toEqual(["a", "b"]);
    expect(env.gate.snapshot().heavy.active).toBe(2);
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(env.gate.snapshot().heavy.active).toBe(0);
    await vi.advanceTimersByTimeAsync(250);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refuses a Krita call that waited out an active operation instead of overlapping it", async () => {
    const env = setup();
    await env.start(krita("k1"));
    const refused = expect(env.gate.wrapBefore(async () => undefined)(krita("k2", "s2"))).rejects.toThrow(
      "[oc-studio] Krita bridge is busy with another operation; retry after the active Krita task finishes.",
    );
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await refused;
    expect(env.gate.snapshot().krita).toEqual({ active: 1, queued: 0, limit: 1 });
    expect(env.waits).toEqual([["s2", true], ["s2", false]]);
    await env.finish(krita("k1"));
    await env.start(krita("k3"));
    expect(env.admitted).toEqual(["k1", "k3"]);
  });

  it("refuses a Krita call at once when its queue is full", async () => {
    const env = setup();
    for (let index = 0; index <= MAX_QUEUED_JOBS; index += 1) await env.start(krita(`k${index}`));
    await expect(env.gate.wrapBefore(async () => undefined)(krita("extra", "s2"))).rejects.toThrow("Krita bridge is busy");
    expect(env.admitted).toEqual(["k0"]);
    expect(env.gate.snapshot().krita).toEqual({ active: 1, queued: MAX_QUEUED_JOBS, limit: 1 });
    expect(env.waits).toEqual([["s1", true]]);
  });

  it("runs heavy jobs one at a time when the hardware probe fails", async () => {
    const env = setup(4, {
      hardware: {
        limits: async () => {
          throw new Error("probe");
        },
      },
    });
    await env.start(shell("a"));
    await env.start(shell("b"));
    await env.start(shell("c"));
    expect(env.admitted).toEqual(["a"]);
    expect(env.gate.snapshot()).toMatchObject({ heavy: { active: 1, queued: 2, limit: 1 }, static: { limit: 1 } });
    await env.finish(shell("a"));
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("keeps a known limit when a later probe fails", async () => {
    let fail = false;
    const env = setup(2, {
      hardware: {
        limits: async () => {
          if (fail) throw new Error("probe");
          return { maxHeavyConcurrentJobs: 2, maxParallelStaticJobs: 3 };
        },
      },
    });
    await env.start(shell("a"));
    fail = true;
    await env.start(shell("b"));
    expect(env.admitted).toEqual(["a", "b"]);
    expect(env.gate.snapshot().heavy.limit).toBe(2);
  });

  it("rejects queued waiters and clears timers on abort", async () => {
    const controller = new AbortController();
    const env = setup(1, { signal: controller.signal });
    await env.start(shell("a"));
    await env.start(shell("b"));
    await env.start(krita("k1"));
    await env.start(krita("k2"));
    controller.abort();
    await settle();
    expect(env.admitted).toEqual(["a", "k1"]);
    expect(env.rejected).toEqual([
      "b:[oc-studio] Queued job cancelled: the plugin was disposed.",
      "k2:[oc-studio] Queued job cancelled: the plugin was disposed.",
    ]);
    expect(env.gate.snapshot().heavy).toMatchObject({ active: 0, queued: 0 });
    expect(vi.getTimerCount()).toBe(0);
    await env.start(shell("c"));
    expect(env.admitted).toEqual(["a", "k1", "c"]);
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("reports waiting only when a session starts and stops waiting", async () => {
    const env = setup();
    await env.start(shell("a"));
    env.waits.length = 0;
    await env.start(shell("b"));
    await env.start(shell("c"));
    expect(env.waits).toEqual([["s1", true]]);
    await env.finish(shell("a"));
    expect(env.waits).toEqual([["s1", true]]);
    await env.finish(shell("b"));
    expect(env.waits).toEqual([["s1", true], ["s1", false]]);
  });

  it("coalesces a burst of changes into one event after 250ms", async () => {
    const env = setup(8);
    env.gate.snapshot();
    await vi.advanceTimersByTimeAsync(250);
    env.changes.length = 0;
    for (const id of ["a", "b", "c", "d"]) await env.start(shell(id));
    await vi.advanceTimersByTimeAsync(249);
    expect(env.changes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(env.changes).toHaveLength(1);
  });

  it("probes lazily from a snapshot and reports static jobs", async () => {
    const env = setup(2, { getStaticActive: () => 1 });
    expect(env.gate.snapshot()).toEqual({
      heavy: { active: 0, queued: 0 },
      krita: { active: 0, queued: 0, limit: 1 },
      static: { active: 1 },
    });
    await vi.advanceTimersByTimeAsync(250);
    expect(env.changes).toHaveLength(1);
    expect(env.gate.snapshot()).toMatchObject({ heavy: { limit: 2 }, static: { active: 1, limit: 3 } });
  });
});

describe("resource gate and automation sessions", () => {
  const automation = "ses_aut_1";

  it("never queues or leases automation calls, and still runs the base hooks", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.start(shell("auto", { sessionID: automation }));
    await env.start(krita("kauto", automation));
    expect(env.admitted).toEqual(["a", "auto", "kauto"]);
    expect(env.gate.snapshot()).toMatchObject({ heavy: { active: 1, queued: 0 }, krita: { active: 0, queued: 0 } });
    const seen: string[] = [];
    await env.gate.wrapBefore(async () => void seen.push("before"))(shell("x", { sessionID: automation }));
    await env.gate.wrapAfter(async () => void seen.push("after"))({ ...shell("x", { sessionID: automation }) });
    expect(seen).toEqual(["before", "after"]);
  });

  it("ignores automation job events", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.finish(shell("a"), background("sh_1"));
    await env.emit("experimental.job.updated", {
      info: { kind: "shell", sessionID: automation, shellID: "sh_1", command: HEAVY, status: "completed" },
    });
    expect(env.gate.snapshot().heavy.active).toBe(1);
  });
});

describe("resource gate idle reconciliation", () => {
  it("releases only this session's background shells that are no longer running", async () => {
    const env = setup(3);
    await env.start(shell("a"));
    await env.finish(shell("a"), background("sh_a"));
    await env.start(shell("b"));
    await env.finish(shell("b"), background("sh_b"));
    await env.start(shell("c", { sessionID: "s2" }));
    await env.finish(shell("c", { sessionID: "s2" }), background("sh_c"));
    await env.start(shell("d"));
    expect(env.gate.reconcileIdle("s1", [{ kind: "shell", shellID: "sh_b" }, { kind: "subagent" }])).toBe(1);
    await settle();
    expect(env.admitted).toEqual(["a", "b", "c", "d"]);
    expect(env.gate.snapshot().heavy).toMatchObject({ active: 3, queued: 0 });
    // "d" is still in the foreground, so only "b" is left to release.
    expect(env.gate.reconcileIdle("s1", [])).toBe(1);
    expect(env.gate.reconcileIdle("s1", [])).toBe(0);
    expect(env.gate.snapshot().heavy.active).toBe(2);
  });

  it("keeps a background lease without a shell ID while any shell is still listed", async () => {
    const env = setup();
    await env.start(shell("a"));
    await env.finish(shell("a"), { result: { metadata: { status: "running" } } });
    expect(env.gate.reconcileIdle("s1", [{ kind: "shell", shellID: "sh_unknown" }])).toBe(0);
    expect(env.gate.reconcileIdle("s1", [{ kind: "codemode" }])).toBe(1);
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });
});

describe("resource gate RPC contract", () => {
  it("publishes a strict snapshot schema and the update event", () => {
    expect(RESOURCE_GATE_UPDATED_EVENT).toBe("resourceGate.updated");
    expect(Object.keys(OcStudioRpc.events)).toContain(RESOURCE_GATE_UPDATED_EVENT);
    const output = OcStudioRpc.methods.getState.output as unknown as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(output.properties.resourceGate).toBe(resourceGateSnapshotSchema);
    expect(output.required).not.toContain("resourceGate");
    expect(resourceGateSnapshotSchema.additionalProperties).toBe(false);
    for (const pool of Object.values(resourceGateSnapshotSchema.properties)) {
      expect(pool.additionalProperties).toBe(false);
    }
  });
});
