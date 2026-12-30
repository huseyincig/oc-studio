import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "../skills/oc-voiceover-captions/scripts/prepare-tts-text.mjs",
);
const POSIX = process.platform !== "win32";

let root: string;
let work: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "oc-tts-text-"));
  work = join(root, "work");
  mkdirSync(work);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (name: string, content: string): string => {
  const path = join(work, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return name;
};
const read = (name: string): string => readFileSync(join(work, name), "utf8");
const written = (): boolean => existsSync(join(work, "vo.caption.txt")) || existsSync(join(work, "vo.tts.txt"));

/** Keeps a real managed cache on this machine out of every run. */
function run(...args: string[]) {
  return runWith({}, ...args);
}

function runWith(extra: NodeJS.ProcessEnv, ...args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: root, USERPROFILE: root, XDG_DATA_HOME: root, LOCALAPPDATA: root };
  delete env["OC_STUDIO_CMUDICT_PATH"];
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: work, encoding: "utf8", env: { ...env, ...extra } });
}

function prepare(text: string, ...extra: string[]) {
  const result = run(put("script.txt", text), "--out", "vo", ...extra);
  expect(result.status, result.stderr).toBe(0);
  const report = JSON.parse(result.stdout) as {
    captionFile: string;
    ttsFile: string;
    changes: Array<{ rule: string; from: string; to: string }>;
    warnings: string[];
    unresolvedTerms: string[];
    cmudict: string | null;
  };
  return { report, caption: read("vo.caption.txt"), tts: read("vo.tts.txt") };
}

/** Stands in for the managed venv python; answers only the isolated `-I -c` query. */
function fakePython(words: string[]): string {
  put("fake-python", `#!/bin/sh\n[ "$1" = "-I" ] && [ "$2" = "-c" ] || exit 9\nprintf '%s' '${JSON.stringify(words)}'\n`);
  chmodSync(join(work, "fake-python"), 0o755);
  return join(work, "fake-python");
}

describe("prepare-tts-text", () => {
  it("separates the approved caption from the spoken text", () => {
    const map = put("brand/pronunciation.json", JSON.stringify({ workflow: "vörkflov" }));
    const { report, caption, tts } = prepare("Yeni workflow hazır.\r\n\r\nV2 yayında.\n", "--map", map);
    expect(caption).toBe("Yeni workflow hazır.\n\nV2 yayında.\n");
    expect(tts).toBe("Yeni vörkflov hazır.\n\nversiyon 2 yayında.\n");
    expect(report.captionFile).toBe("vo.caption.txt");
    expect(report.ttsFile).toBe("vo.tts.txt");
    expect(report.changes).toEqual([
      { rule: "map", from: "workflow", to: "vörkflov" },
      { rule: "version", from: "V2", to: "versiyon 2" },
    ]);
    expect(report.warnings).toEqual([]);
  });

  it("preserves Turkish suffixes on mapped words and versions", () => {
    const map = put("map.json", JSON.stringify({ OpenCode: "Opın Kod", un: "YANLIŞ" }));
    const { tts } = prepare("OpenCode'un V2'de, OpenCode’a da V5'ten geçtik.", "--map", map);
    expect(tts).toBe("Opın Kod'un versiyon 2'de, Opın Kod’a da versiyon 5'ten geçtik.\n");
  });

  it("strips known studio tags with one warning each and tidies spacing", () => {
    const { report, caption, tts } = prepare("[NEŞELI]  Merhaba [duraklama 1.5].\nNasılsın?");
    expect(caption).toBe("Merhaba.\nNasılsın?\n");
    expect(tts).toBe(caption);
    expect(report.warnings).toHaveLength(2);
    expect(report.warnings.join(" ")).toContain("[duraklama 1.5]");
  });

  it("accepts every known studio tag and drops tag-only lines", () => {
    const names = "yavaş yavas hızlı hizli duraklama notr nötr neseli neşeli heyecan uyari uyarı merak ozur özür uzgun üzgün kizgin kızgın fisilti fısıltı";
    const tags = [...names.split(" "), "hız 1,2", "hiz 2", "duraklama 3", "HIZLI", "YAVAŞ"].map((tag) => `[${tag}]`);
    const { report, caption } = prepare(`Bir\n${tags.join(" ")}\nİki`);
    expect(caption).toBe("Bir\nİki\n");
    expect(report.warnings).toHaveLength(tags.length);
  });

  it.each(["Alıntı [sic] burada.", "Açık [ kaldı.", "[[notr]] iç içe", "[hız] sayısız"])(
    "rejects unknown bracket content without writing files: %s",
    (text) => {
      const result = run(put("script.txt", text), "--out", "vo");
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/bracket/i);
      expect(written()).toBe(false);
    },
  );

  it("never re-normalizes what turkce_normalize already handles", () => {
    const text = "%25 indirim, 1.500 TL, 01.03.2026 14:30, 0532 123 45 67, TBMM API, v0.2.1 ve V2.1.\n";
    const { report, caption, tts } = prepare(text);
    expect(tts).toBe(text);
    expect(caption).toBe(text);
    expect(report.changes).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  it.runIf(POSIX)("splits CamelCase only for words outside the upstream dictionary", () => {
    const python = fakePython(["youtube", "github", "api"]);
    const { report, tts } = prepare("YouTube'da GitHub ve OpenCode'un.", "--python", python);
    expect(tts).toBe("YouTube'da GitHub ve Open Code'un.\n");
    expect(report.changes).toEqual([{ rule: "camelcase", from: "OpenCode", to: "Open Code" }]);
    expect(report.warnings).toEqual([]);
  });

  const python3 = spawnSync("python3", ["--version"]).status === 0;

  it.runIf(POSIX && python3).each(["VARSAYILAN_SOZLUK", "VARSAYILAN"])(
    "reads the upstream dictionary exported as %s",
    (name) => {
      const venv = join(work, "venv");
      expect(spawnSync("python3", ["-m", "venv", "--without-pip", venv]).status).toBe(0);
      const python = join(venv, "bin", "python");
      const site = spawnSync(python, ["-c", "import sysconfig; print(sysconfig.get_paths()['purelib'])"], { encoding: "utf8" });
      const pkg = join(site.stdout.trim(), "turkce_normalize");
      mkdirSync(pkg, { recursive: true });
      writeFileSync(join(pkg, "__init__.py"), "");
      writeFileSync(join(pkg, "telaffuz.py"), `${name} = {"youtube": "yutub"}\n`);
      const { report, tts } = prepare("YouTube OpenCode", "--python", python);
      expect(tts).toBe("YouTube Open Code\n");
      expect(report.warnings).toEqual([]);
    },
  );

  it.runIf(POSIX)("has no false positives on look-alike names, URLs, emails and handles", () => {
    const text = "V8 motor, Volvo V60, iPhone, ChatGPT, macOS, https://x.com/OpenCode @OpenCode info@OpenCode.com OpenCode.ai\n";
    const map = put("map.json", JSON.stringify({ OpenCode: "Opın Kod" }));
    const { report, tts } = prepare(text, "--map", map, "--python", fakePython([]));
    expect(tts).toBe(text);
    expect(report.changes).toEqual([]);
    expect(report.warnings).toHaveLength(2);
    expect(report.warnings.join(" ")).toMatch(/V8.*V60/);
  });

  it("scans a long dotted token in linear time", () => {
    const text = "a.".repeat(100_000);
    const started = performance.now();
    const { tts } = prepare(text);
    // Generous for loaded CI and Node startup; quadratic backtracking takes far longer.
    expect(performance.now() - started).toBeLessThan(2000);
    expect(tts).toBe(`${text}\n`);
  });

  it("removes bidi and other invisible characters from the script", () => {
    const { caption, tts } = prepare("Mer\u202Ehaba\u2066 dün\u200Bya\u009B.\u2028\n\tSon\u0000.\r\n");
    expect(caption).toBe("Merhaba dünya.\nSon.\n");
    expect(tts).toBe(caption);
  });

  it("turns line and page separators into spaces instead of fusing words", () => {
    const { caption, tts } = prepare("Merhaba\u2028Dünya\u2029Yeni\vSatır\fSon\u0085Kelime");
    expect(caption).toBe("Merhaba Dünya Yeni Satır Son Kelime\n");
    expect(tts).toBe(caption);
    const invisible = prepare("Mer\u202Eha\u2066ba\u200B dün\u009Bya\u0000.");
    expect(invisible.caption).toBe("Merhaba dünya.\n");
    expect(invisible.tts).toBe(invisible.caption);
  });

  it.each(["\u202E", "\\u202e", "\\u2066", "\\u0000", "\\t"])("rejects an invisible character in a map value: %j", (char) => {
    const map = put("map.json", `{"a": "x${char}y"}`);
    const result = run(put("script.txt", "a"), "--out", "vo", "--map", map);
    expect(result.status).toBe(1);
    expect(written()).toBe(false);
  });

  it("still fails an SRT that carries an invisible character", () => {
    put("vo.caption.txt", "Merhaba.\n");
    put("vo.srt", "1\n00:00:00,000 --> 00:00:01,000\nMer\u202Ehaba.\n");
    expect(run("--check-srt", "vo.srt", "--caption", "vo.caption.txt").status).toBe(1);
  });

  it("scans a long run of spaces in linear time", () => {
    const script = put("script.txt", `a${" ".repeat(200_000)}b`);
    const started = performance.now();
    const result = run(script, "--out", "vo");
    expect(performance.now() - started).toBeLessThan(2000);
    expect(result.status, result.stderr).toBe(0);
    expect(read("vo.caption.txt")).toBe("a b\n");
  });

  it("keeps punctuation spacing around adjacent and stacked tags", () => {
    const { caption } = prepare("Bir[notr]iki [notr] , üç [notr] [neseli]. Dört [notr][neseli] beş");
    expect(caption).toBe("Bir iki, üç. Dört beş\n");
  });

  it("lets later maps win, prefers longer keys and respects token boundaries", () => {
    const brand = put("brand/pronunciation.json", JSON.stringify({ OpenCode: "marka", "OpenCode Studio": "Opın Kod Stüdyo", Kod: "YANLIŞ" }));
    const project = put("projects/a/pronunciation.json", JSON.stringify({ OpenCode: "Kod" }));
    const { tts } = prepare("OpenCode Studio, OpenCode, OpenCodeX, opencode", "--map", brand, "--map", project);
    expect(tts).toBe("Opın Kod Stüdyo, Kod, OpenCodeX, opencode\n");
  });

  it.each(['["a"]', "{", '{"a": 1}', '{"a": ""}', '{"a": "x\\ny"}', '{"a": "[notr]"}'])(
    "rejects an invalid map: %s",
    (json) => {
      const result = run(put("script.txt", "a"), "--out", "vo", "--map", put("map.json", json));
      expect(result.status).toBe(1);
      expect(written()).toBe(false);
    },
  );

  it.each([[[]], [["--python", "./missing-python"]]])("warns and continues without a usable python %j", (extra) => {
    const { report, tts } = prepare("OpenCode hazır.", ...extra);
    expect(tts).toBe("OpenCode hazır.\n");
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toMatch(/CamelCase/);
  });

  it("rejects paths outside the workspace", () => {
    writeFileSync(join(root, "secret.txt"), "gizli");
    put("script.txt", "Merhaba");
    for (const args of [
      ["../secret.txt", "--out", "vo"],
      ["script.txt", "--out", "../vo"],
      ["script.txt", "--out", "vo", "--map", "../secret.txt"],
      ["--check-srt", "../secret.txt", "--caption", "script.txt"],
      ["--check-srt", "script.txt", "--caption", "../secret.txt"],
    ]) {
      expect(run(...args).status, args.join(" ")).toBe(2);
    }
    expect(existsSync(join(root, "vo.tts.txt"))).toBe(false);
    expect(written()).toBe(false);
  });

  it.runIf(POSIX)("rejects symlinks that escape the workspace", () => {
    writeFileSync(join(root, "secret.txt"), "gizli");
    put("script.txt", "Merhaba");
    symlinkSync(join(root, "secret.txt"), join(work, "in.txt"));
    symlinkSync(root, join(work, "out-dir"));
    symlinkSync(join(root, "leak.txt"), join(work, "vo.tts.txt"));
    expect(run("in.txt", "--out", "safe").status).toBe(2);
    expect(run("script.txt", "--out", "out-dir/vo").status).toBe(2);
    expect(run("script.txt", "--out", "vo").status).toBe(2);
    expect(existsSync(join(root, "leak.txt"))).toBe(false);
    expect(existsSync(join(root, "vo.tts.txt"))).toBe(false);
  });

  it("refuses to overwrite an input", () => {
    put("vo.caption.txt", "Merhaba");
    expect(run("vo.caption.txt", "--out", "vo").status).toBe(2);
    put("script.txt", "Merhaba");
    linkSync(join(work, "script.txt"), join(work, "hard.tts.txt"));
    expect(run("script.txt", "--out", "hard").status).toBe(2);
    expect(read("vo.caption.txt")).toBe("Merhaba");
    expect(read("script.txt")).toBe("Merhaba");
  });

  it("rejects usage errors, missing files and oversized input", () => {
    put("script.txt", "Merhaba");
    put("big.txt", "a".repeat(1024 * 1024 + 1));
    for (const args of [
      [],
      ["script.txt"],
      ["script.txt", "--out"],
      ["script.txt", "--out", "vo", "--bogus", "x"],
      ["missing.txt", "--out", "vo"],
      ["big.txt", "--out", "vo"],
      ["--check-srt", "script.txt"],
    ]) {
      expect(run(...args).status, args.join(" ")).toBe(2);
    }
    expect(written()).toBe(false);
  });

  it("accepts an SRT whose split cues match the caption exactly", () => {
    put("vo.caption.txt", "OpenCode ile yıl\n2026 başladı.\n");
    put("vo.srt", "\uFEFF1\r\n00:00:00,000 --> 00:00:01,000\r\nOpenCode ile\r\nyıl\r\n\r\n2\r\n00:00:01,100 --> 00:00:02,000\r\n2026\r\n\r\n3\r\n00:00:02,100 --> 00:00:03,000\r\nbaşladı.\r\n");
    const result = run("--check-srt", "vo.srt", "--caption", "vo.caption.txt");
    expect(result.status, result.stderr).toBe(0);
  });

  it("fails when spoken spelling leaks into the SRT", () => {
    put("vo.caption.txt", "OpenCode hazır.\n");
    put("vo.srt", "1\n00:00:00,000 --> 00:00:01,000\nOpın Kod hazır.\n");
    const result = run("--check-srt", "vo.srt", "--caption", "vo.caption.txt");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Opın Kod");
    expect(result.stderr).toContain("OpenCode");
  });

  const ass = (...events: string[]): string => [
    "[Script Info]", "ScriptType: v4.00+", "",
    "[V4+ Styles]", "Format: Name, Fontname, Fontsize", "Style: Default,Arial,48", "",
    "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events, "",
  ].join("\r\n");
  const cue = (text: string, kind = "Dialogue"): string => `${kind}: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,${text}`;

  it("accepts a clean ASS whose styled cues match the caption", () => {
    put("vo.caption.txt", "OpenCode ile, yıl 2026\nbaşladı artık.\n");
    put("vo.ass", ass(
      cue("{\\an2\\fad(100,0)}Open{\\k20}Code ile,\\Nyıl"),
      cue("Opın Kod", "Comment"),
      cue("2026\\nbaşladı{\\c&H00FFFF&}\\hartık."),
    ));
    const result = run("--check-srt", "vo.ass", "--caption", "vo.caption.txt");
    expect(result.status, result.stderr).toBe(0);
  });

  it("fails when spoken spelling leaks into the ASS", () => {
    put("vo.caption.txt", "OpenCode hazır.\n");
    put("vo.ass", ass(cue("{\\b1}Opın Kod{\\b0} hazır.")));
    const result = run("--check-srt", "vo.ass", "--caption", "vo.caption.txt");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Opın Kod");
    expect(result.stderr).toContain("OpenCode");
  });

  it("fails an ASS without dialogue cues", () => {
    put("vo.caption.txt", "Merhaba.\n");
    put("vo.ass", ass(cue("Merhaba.", "Comment")));
    const result = run("--check-srt", "vo.ass", "--caption", "vo.caption.txt");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("No ASS cues");
  });
});

describe("prepare-tts-text with CMUdict", () => {
  const DICT = "workflow W ER1 K F L OW2\nopen OW1 P AH0 N\ncode K OW1 D\n";
  // runWith points both HOME and LOCALAPPDATA at root.
  const cached = (): string => join(root, ...(POSIX ? [".local", "share"] : []), "oc-studio", "cache", "cmudict", "cmudict.dict");
  const putCache = (content: string): void => {
    mkdirSync(dirname(cached()), { recursive: true });
    writeFileSync(cached(), content);
  };

  it("reports no dictionary without warning when the cache is absent", () => {
    const { report, tts } = prepare("Yeni workflow hazır.");
    expect(tts).toBe("Yeni workflow hazır.\n");
    expect(report.cmudict).toBeNull();
    expect(report.unresolvedTerms).toEqual(["workflow"]);
    expect(report.warnings).toEqual([]);
  });

  it("reports foreign and CamelCase terms when both dictionaries are missing", () => {
    const map = put("map.json", JSON.stringify({ OpenCode: "Opın Kod" }));
    const { report, tts } = prepare("OpenCode ile DeepSeek workflow hazır.", "--map", map);
    expect(tts).toBe("Opın Kod ile DeepSeek workflow hazır.\n");
    expect(report.unresolvedTerms).toEqual(["DeepSeek", "workflow"]);
    expect(report.warnings).toHaveLength(1);
  });

  it.runIf(POSIX)("reports terms outside the upstream list when only CMUdict is missing", () => {
    const python = fakePython(["youtube", "show"]);
    const { report, tts } = prepare("YouTube show, OpenCode workflow.", "--python", python);
    expect(tts).toBe("YouTube show, Open Code workflow.\n");
    expect(report.unresolvedTerms).toEqual(["OpenCode", "workflow"]);
    expect(report.warnings).toEqual([]);
  });

  it.runIf(POSIX)("leaves upstream-owned foreign words resolved without CMUdict or CamelCase", () => {
    const python = fakePython(["show"]);
    const { report, tts } = prepare("Yeni show hazır.", "--python", python);
    expect(tts).toBe("Yeni show hazır.\n");
    expect(report.unresolvedTerms).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  it("reports foreign and CamelCase terms when only --python is missing", () => {
    put("d.dict", DICT);
    const { report } = prepare("OpenCode workflow", "--cmudict", "d.dict");
    expect(report.unresolvedTerms).toEqual(["OpenCode", "workflow"]);
  });

  it.runIf(POSIX)("discovers the managed cache", () => {
    putCache(DICT);
    const { report, tts } = prepare("Yeni workflow'u aç.", "--python", fakePython([]));
    expect(tts).toBe("Yeni vörkflov'u aç.\n");
    expect(report.cmudict).toBe(realpathSync(cached()));
    expect(report.changes).toEqual([{ rule: "cmudict", from: "workflow", to: "vörkflov" }]);
  });

  it.runIf(POSIX)("prefers --cmudict over the environment variable over the cache", () => {
    putCache("workflow K OW1 D\n");
    put("env.dict", "workflow M EY1 K\n");
    put("flag.dict", DICT);
    put("script.txt", "workflow");
    const env = { OC_STUDIO_CMUDICT_PATH: join(work, "env.dict") };
    const args = ["script.txt", "--out", "vo", "--python", fakePython([])];
    expect(runWith(env, ...args).status).toBe(0);
    expect(read("vo.tts.txt")).toBe("meyk\n");
    expect(runWith(env, ...args, "--cmudict", "flag.dict").status).toBe(0);
    expect(read("vo.tts.txt")).toBe("vörkflov\n");
  });

  it.runIf(POSIX)("keeps map and version rules ahead of the dictionary", () => {
    put("d.dict", DICT);
    const map = put("map.json", JSON.stringify({ workflow: "iş akışı" }));
    const { tts } = prepare("workflow V2", "--map", map, "--cmudict", "d.dict", "--python", fakePython([]));
    expect(tts).toBe("iş akışı versiyon 2\n");
  });

  it.each([[[]], [["--python", "./missing-python"]]])("skips both stages with one warning without python %j", (extra) => {
    put("d.dict", DICT);
    const { report, tts } = prepare("OpenCode workflow", "--cmudict", "d.dict", ...extra);
    expect(tts).toBe("OpenCode workflow\n");
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toMatch(/CamelCase/);
    expect(report.changes).toEqual([]);
  });

  it.each(["missing.dict", "empty.dict", "."])("exits 2 for an unusable explicit --cmudict: %s", (path) => {
    put("empty.dict", "");
    const result = run(put("script.txt", "Merhaba"), "--out", "vo", "--cmudict", path);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/cmudict/i);
    expect(written()).toBe(false);
  });

  it("warns and continues when a discovered dictionary is unusable", () => {
    putCache("");
    const { report } = prepare("Merhaba");
    expect(report.cmudict).toBeNull();
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toMatch(/CMUdict/);
  });

  it("never overwrites the dictionary", () => {
    put("vo.tts.txt", DICT);
    put("script.txt", "Merhaba");
    expect(run("script.txt", "--out", "vo", "--cmudict", "vo.tts.txt").status).toBe(2);
    linkSync(join(work, "vo.tts.txt"), join(work, "hard.caption.txt"));
    expect(runWith({ OC_STUDIO_CMUDICT_PATH: join(work, "vo.tts.txt") }, "script.txt", "--out", "hard").status).toBe(2);
    expect(read("vo.tts.txt")).toBe(DICT);
  });

  it("does not accept --cmudict with --check-srt", () => {
    put("vo.caption.txt", "a");
    expect(run("--check-srt", "vo.caption.txt", "--caption", "vo.caption.txt", "--cmudict", "x").status).toBe(2);
  });
});

describe("prepare-tts-text --lang", () => {
  const DICT = "workflow W ER1 K F L OW2\n";

  it.each(["en", "de", "fr", "EN", "De", "fR"])("skips every Turkish-only transform for --lang %s", (lang) => {
    put("d.dict", DICT);
    const text = "The new workflow of OpenCode V2 and V9 is here.\n";
    const { report, caption, tts } = prepare(text, "--lang", lang, "--cmudict", "d.dict", "--python", "./missing-python");
    expect(caption).toBe(text);
    expect(tts).toBe(text);
    expect(report.changes).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.unresolvedTerms).toEqual([]);
    expect(report.cmudict).toBeNull();
  });

  it.each(["en", "de", "fr"])("strips studio tags and applies explicit maps for --lang %s", (lang) => {
    const map = put("map.json", JSON.stringify({ OpenCode: "open code" }));
    const { report, caption, tts } = prepare("[neseli] OpenCode V2 [duraklama 1.5].", "--lang", lang, "--map", map);
    expect(caption).toBe("OpenCode V2.\n");
    expect(tts).toBe("open code V2.\n");
    expect(report.changes.map((change) => change.rule)).toEqual(["studio-tag", "studio-tag", "map"]);
  });

  it.each(["en", "de", "fr"])("still rejects unknown bracket content for --lang %s", (lang) => {
    const result = run(put("script.txt", "Read [this]."), "--out", "vo", "--lang", lang);
    expect(result.status).toBe(1);
    expect(written()).toBe(false);
  });

  it.each(["'", "’"])("maps a term after a French elided article written with %s", (mark) => {
    const map = put("map.json", JSON.stringify({ OpenCode: "open code", API: "a pé i" }));
    const text = `D${mark}OpenCode, l${mark}API, qu${mark}OpenCode, jusqu${mark}OpenCode, c${mark}est l${mark}OpenCodeX.\n`;
    const { caption, tts } = prepare(text, "--lang", "fr", "--map", map);
    expect(caption).toBe(text);
    expect(tts).toBe(`D${mark}open code, l${mark}a pé i, qu${mark}open code, jusqu${mark}open code, c${mark}est l${mark}OpenCodeX.\n`);
  });

  it("only treats French elisions as word boundaries, and only for --lang fr", () => {
    const map = put("map.json", JSON.stringify({ hui: "YANLIS", OpenCode: "open code" }));
    expect(prepare("aujourd'hui", "--lang", "fr", "--map", map).tts).toBe("aujourd'hui\n");
    for (const lang of ["tr", "en", "de"]) {
      expect(prepare("d'OpenCode", "--lang", lang, "--map", map).tts, lang).toBe("d'OpenCode\n");
    }
  });

  it.each(["en", "de", "fr"])("preserves no-break spaces for --lang %s", (lang) => {
    const text = "«\u00A0Prêt\u00A0»\u00A0: 10\u202F000 vues\u202F!\n";
    const { caption, tts } = prepare(text, "--lang", lang);
    expect(caption).toBe(text);
    expect(tts).toBe(text);
  });

  it("removes a studio tag next to a French no-break space without adding a space", () => {
    const { caption } = prepare("«\u00A0[notr] Prêt [notr]\u00A0» [notr]\u202F!", "--lang", "fr");
    expect(caption).toBe("«\u00A0Prêt\u00A0»\u202F!\n");
  });

  it.each(["es", "", "fr-FR"])("rejects an unsupported --lang without writing files: %j", (lang) => {
    const result = run(put("script.txt", "Hello"), "--out", "vo", "--lang", lang);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/unsupported --lang.*tr, en, de, fr/i);
    expect(written()).toBe(false);
  });

  it("keeps the Turkish behavior for the default and an explicit --lang tr", () => {
    const text = "Yeni workflow\u00A0V2 hazır.";
    for (const extra of [[], ["--lang", "tr"], ["--lang", "TR"]]) {
      const { report, caption, tts } = prepare(text, ...extra);
      expect(caption).toBe("Yeni workflow V2 hazır.\n");
      expect(tts).toBe("Yeni workflow versiyon 2 hazır.\n");
      expect(report.unresolvedTerms).toEqual(["workflow"]);
    }
  });

  it.each(["tr", "en", "de", "fr"])("gates spoken spelling out of subtitles with --lang %s", (lang) => {
    put("vo.caption.txt", "OpenCode V2\u00A0!\n");
    put("ok.srt", "1\n00:00:00,000 --> 00:00:01,000\nOpenCode\nV2 !\n");
    put("leak.srt", "1\n00:00:00,000 --> 00:00:01,000\nopen code V2 !\n");
    const ok = run("--check-srt", "ok.srt", "--caption", "vo.caption.txt", "--lang", lang);
    expect(ok.status, ok.stderr).toBe(0);
    expect(run("--check-srt", "leak.srt", "--caption", "vo.caption.txt", "--lang", lang).status).toBe(1);
  });

  it("never overwrites an ignored dictionary", () => {
    put("vo.tts.txt", DICT);
    put("script.txt", "Hello");
    expect(run("script.txt", "--out", "vo", "--lang", "en", "--cmudict", "vo.tts.txt").status).toBe(2);
    expect(read("vo.tts.txt")).toBe(DICT);
  });
});

describe("voiceover performance and timing contract", () => {
  const flat = (path: string): string =>
    readFileSync(join(dirname(SCRIPT), "../../..", path), "utf8").replace(/\s+/g, " ");
  const VOICEOVER = "skills/oc-voiceover-captions/SKILL.md";
  const SCRIPT_CRAFT = "skills/oc-advertising-copywriting/references/video-and-animation-script-craft.md";
  const MOTION = "skills/oc-motion-video-production/SKILL.md";
  const EDITORIAL = "skills/oc-motion-video-production/references/editorial-shot-and-animation-craft.md";
  const FFMPEG = "skills/oc-ffmpeg-production/SKILL.md";
  const DESIGNER = "prompts/motion-designer.md";
  const DIRECTOR = "prompts/creative-director.md";
  const contract = (): string =>
    flat(VOICEOVER).split("## Voiceover Performance & Timing Contract")[1]?.split("## 1.")[0] ?? "";

  it("keeps tone independent from speed on every engine", () => {
    expect(contract()).toMatch(/emotion, tone or style never changes speaking speed/i);
    for (const engine of ["`seslen-tts`", "`piper-tts`"]) {
      expect(contract()).toContain(engine);
    }
    expect(flat(VOICEOVER)).not.toMatch(/ema[- ]lightning/i);
    for (const path of [SCRIPT_CRAFT, DESIGNER, DIRECTOR]) {
      expect(flat(path), path).toMatch(/(emotion|tone)[^.]{0,60}independent[^.]{0,40}speed/i);
    }
  });

  it("never turns energetic delivery into faster speech", () => {
    expect(contract()).toMatch(
      /lively or promotional delivery comes from wording, phrasing, voice\/tone selection and visual pacing, never from an automatic speed-up/i,
    );
    expect(flat(SCRIPT_CRAFT)).toMatch(/excited or energetic[^.]{0,80}never[^.]{0,40}faster speech/i);
  });

  it("keeps each engine's default natural speed unless the user asks", () => {
    expect(contract()).toMatch(/default natural (speech |speaking )?(rate|speed)/i);
    expect(contract()).toMatch(/unless the user explicitly (asks|requests)/i);
    expect(contract()).toMatch(/omit[\s\S]{0,80}`--hiz/i);
    expect(contract()).toContain("hiz=1.0");
    expect(contract()).toMatch(/omit[\s\S]{0,160}`--length-scale/i);
    for (const path of [SCRIPT_CRAFT, DESIGNER, DIRECTOR]) {
      expect(flat(path), path).toMatch(/default natural (speech |speaking )?(rate|speed)/i);
    }
    const voiceover = flat(VOICEOVER);
    expect(voiceover).not.toMatch(/excessive speedups/i);
    expect(voiceover).not.toContain("loudness and tempo");
    expect(flat(SCRIPT_CRAFT)).not.toContain("slower delivery");
  });

  it("forbids a second-pass speed shift on synthesized speech", () => {
    expect(contract()).toMatch(
      /never apply FFmpeg `atempo`, MakeMyClip speed\/time-stretch or HyperFrames `playbackRate`\/time-stretch to synthesized TTS audio unless the user explicitly requested a speed change/i,
    );
    expect(flat(FFMPEG)).toMatch(
      /never apply `atempo` or any speed\/tempo filter to synthesized TTS speech to cram lines into a duration unless the user explicitly requested a speed change/i,
    );
    for (const path of [MOTION, EDITORIAL]) {
      expect(flat(path), path).toMatch(
        /unsolicited post-synthesis speed-up or slow-down[^.]{0,80}HyperFrames, MakeMyClip or FFmpeg/i,
      );
    }
    for (const path of [DESIGNER, DIRECTOR]) expect(flat(path), path).toMatch(/post-synthesis speed-up or slow-down/i);
  });

  it("budgets script words over total scene time without counting pauses twice", () => {
    const craft = flat(SCRIPT_CRAFT).split("## Calibrate speech")[1]?.split("## Example C")[0] ?? "";
    expect(craft).toMatch(/average words per second of total scene time \(including pauses and visual holds\)/i);
    expect(craft).toMatch(/natural default speaking rate/i);
    expect(craft).toMatch(/pause and hold density, not engine speed/i);
    expect(craft).toContain("Provisional word budget = scene span × selected average.");
    expect(craft).not.toMatch(/actual speaking time|available speech seconds|budget separately/i);
  });

  it("treats a script's pace note as writing direction, not engine speed", () => {
    expect(flat(VOICEOVER)).toContain(
      "For authored speech, use the script's speaker, tone, language, phrasing, and pauses; a script's pace note shapes wording and pauses, not engine speed, unless the user explicitly asked for a different rate.",
    );
  });

  it("drives timing from measured voice and rewrites editable copy on overflow", () => {
    expect(contract()).toMatch(/measure the real duration[^.]{0,80}build scene and video timing from it/i);
    expect(contract()).toMatch(/rewrite or trim the editable text[^.]{0,120}never accelerate the voice/i);
    expect(flat(SCRIPT_CRAFT)).toMatch(/measured voice duration drives scene timing/i);
    expect(flat(SCRIPT_CRAFT)).toMatch(/rewrite or trim editable copy[^.]{0,120}never speed up the audio/i);
    expect(flat(MOTION)).toMatch(/measured TTS duration[\s\S]{0,400}back for rewrite/i);
    expect(flat(EDITORIAL)).toMatch(/measured TTS duration[\s\S]{0,300}rewrite/i);
    expect(flat(DESIGNER)).toMatch(/measured TTS (duration|timing)/i);
    expect(flat(DIRECTOR)).toMatch(/real voice duration[^.]{0,80}rewrit/i);
  });

  it("does not read the HyperFrames 0.85x–1.15x tolerance as permission", () => {
    for (const path of [VOICEOVER, MOTION]) {
      expect(flat(path), path).toMatch(
        /HyperFrames upstream's `0\.85x–1\.15x` speech-rate tolerance is not permission to automatically speed up or slow down synthesized speech/,
      );
    }
    expect(flat(DESIGNER)).toMatch(/`0\.85x–1\.15x` tolerance as automatic permission/);
  });

  it("never counts technical checks as listening", () => {
    for (const check of ["`ffprobe`", "loudness", "decode", "Whisper transcript"]) expect(contract()).toContain(check);
    expect(contract()).toMatch(/never auditory performance verification/i);
    expect(contract()).toMatch(/including audio-only work[^.]{0,80}`Listening check: NOT_RUN`/);
  });

  it("keeps the owning skills role-agnostic and the designer opening genre-neutral", () => {
    const role = /(?<!oc-)\b(creative.director|brand.strategist|copywriter|art.director|motion.designer|brand.guardian)\b/i;
    for (const path of [VOICEOVER, SCRIPT_CRAFT, MOTION, EDITORIAL, FFMPEG]) expect(flat(path), path).not.toMatch(role);
    expect(flat(DESIGNER)).not.toContain("Lead with the hook");
  });
});

describe("oc-voiceover-captions/SKILL.md", () => {
  it("documents the two-engine TTS preparation, leak gate, licensing and disclosure contract", () => {
    const voiceover = readFileSync(join(dirname(SCRIPT), "..", "SKILL.md"), "utf8");
    for (const required of ["prepare-tts-text.mjs", "--check-srt", "seslen-tts", "piper-tts", "-s nehir", "--denetimsiz", "CC BY-SA 4.0", "Listening check: NOT_RUN"]) {
      expect(voiceover).toContain(required);
    }
    for (const removed of ["edge-tts", "tr-TR-EmelNeural", "--rate"]) {
      expect(voiceover).not.toContain(removed);
    }
    expect(voiceover).toMatch(/ai[- ]generated|ai[- ]voice/i);
    expect(voiceover).not.toContain("vörkflov");
    expect(voiceover.replace(/\s+/g, " ")).toMatch(/single confidential client or brand codename[\s\S]{0,200}user approval[\s\S]{0,100}third-party/);
  });

  it("routes a missing OCR language pack through the coordinator without asking about languages", () => {
    const guardian = readFileSync(join(dirname(SCRIPT), "../../oc-brand-guardian-qa/SKILL.md"), "utf8");
    expect(guardian).toMatch(/delegated specialist reports it to the coordinator and does not ask the user about languages/);
    expect(guardian).toMatch(/`productionLanguages`[\s\S]{0,100}`targets: \["tesseract"\]`[\s\S]{0,50}`oc_doctor_apply`/);
    expect(guardian).not.toContain("one approval");
  });

  it("keeps AI-voice disclosure and technical TTS identifiers out of videos and visuals", () => {
    const skillRoot = join(dirname(SCRIPT), "..");
    const voiceover = readFileSync(join(skillRoot, "SKILL.md"), "utf8").replace(/\s+/g, " ");
    const piperRef = readFileSync(join(skillRoot, "references/piper-multilingual-direction.md"), "utf8").replace(/\s+/g, " ");
    const seslenRef = readFileSync(join(skillRoot, "references/seslen-turkish-direction.md"), "utf8").replace(/\s+/g, " ");
    const qaSkill = readFileSync(join(skillRoot, "../oc-brand-guardian-qa/SKILL.md"), "utf8").replace(/\s+/g, " ");
    const guardianPrompt = readFileSync(join(skillRoot, "../../prompts/brand-guardian.md"), "utf8").replace(/\s+/g, " ");

    expect(voiceover).toMatch(/AI-voice disclosure \(delivery notes only — never on video\)/);
    expect(voiceover).toMatch(/Never\*\* burn, render, or speak any AI\/model notice/i);
    expect(voiceover).toMatch(/Never print internal engine, CLI, or voice-model identifiers[\s\S]{0,160}rendered video frames, end-cards, burned captions, or client visuals/);
    expect(piperRef).toMatch(/delivery notes only \(never on video frames, end-cards/i);
    expect(seslenRef).toMatch(/delivery notes only \(never on video frames, end-cards/i);
    expect(qaSkill).toMatch(/unsolicited on-screen AI\/model notices[\s\S]{0,160}rendered frames, end-cards, captions, or client visuals/);
    expect(guardianPrompt).toMatch(/unsolicited on-screen AI\/model notices[\s\S]{0,160}rendered frames, end-cards, captions, or visuals/);
  });

  it("enforces Turkish foreign-term pronunciation maps, syllable padding, and multi-aspect consistency", () => {
    const voiceover = readFileSync(join(dirname(SCRIPT), "..", "SKILL.md"), "utf8").replace(/\s+/g, " ");
    expect(voiceover).toMatch(/Foreign-term & brand pronunciation gate[\s\S]{0,400}pronunciation\.json[\s\S]{0,200}before\*\* running `seslen-tts`/);
    expect(voiceover).toMatch(/silenceremove[\s\S]{0,160}80[–-]120 ms/);
    expect(voiceover).toMatch(/Multi-aspect consistency[\s\S]{0,200}16:9[\s\S]{0,30}9:16[\s\S]{0,200}pronunciation\.json/);
  });
});
