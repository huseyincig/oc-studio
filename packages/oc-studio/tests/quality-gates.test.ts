import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const load = (name: string) => import(pathToFileURL(join(repoRoot, "scripts", `${name}.mjs`)).href);

const prompts = await load("check-prompt-budget");
const pack = await load("check-package");
const secrets = await load("check-secrets");
const repo = await load("check-repository");

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "oc-gates-"));
  tempDirs.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function capture() {
  const chunks: string[] = [];
  return { write: (text: string) => void chunks.push(text), text: () => chunks.join("") };
}

describe("prompt budget report", () => {
  const budgets = { prompts: { "a.md": 10, "b.md": 10 }, total: 15, schema: 60 };
  const requiredPrompts = ["a.md", "b.md"];
  const schema = 'export const OC_DELEGATE_INPUT_SCHEMA = {\n  type: "object",\n} as const;\n';
  const base = {
    "packages/oc-studio/prompts/a.md": "a".repeat(20),
    "packages/oc-studio/prompts/b.md": "b".repeat(21),
    "packages/oc-studio/src/delegation.ts": schema,
  };
  const run = (files: Record<string, string>) =>
    prompts.checkPromptBudgets({ root: fixture(files), budgets, requiredPrompts });

  it("reports sizes without warnings within the baselines and rounds tokens up", () => {
    const result = run({ ...base, "packages/oc-studio/skills/s/SKILL.md": "one\ntwo\n" });
    expect(result).toMatchObject({ ok: true, totalTokens: 11, totalBaseline: 15, errors: [], warnings: [] });
    expect(result.schemaChars).toBe('{\n  type: "object",\n}'.length);
    expect(result.rows).toMatchObject([
      { file: "a.md", chars: 20, lines: 1, tokens: 5, baseline: 10 },
      { file: "b.md", chars: 21, lines: 1, tokens: 6, baseline: 10 },
    ]);
    expect(result.skills).toEqual({ count: 1, lines: 2, tokens: 2 });
  });

  it.each([
    ["a prompt above its baseline", { "packages/oc-studio/prompts/a.md": "a".repeat(41) }, /a\.md.*11 > 10/],
    ["a total above its baseline", {
      "packages/oc-studio/prompts/a.md": "a".repeat(40), "packages/oc-studio/prompts/b.md": "b".repeat(40),
    }, /total.*20 > 15/],
    ["a prompt without a baseline", { "packages/oc-studio/prompts/extra.md": "x" }, /no reference baseline.*extra\.md/],
    ["a schema above its baseline", {
      "packages/oc-studio/src/delegation.ts": schema.replace("object", "o".repeat(80)),
    }, /schema.*> 60/],
  ])("only warns on %s", (_name, override, expected) => {
    const files = { ...base, ...override };
    const result = run(files);
    expect(result).toMatchObject({ ok: true, errors: [] });
    expect(result.warnings.join("\n")).toMatch(expected);
  });

  it("measures prompts that have no baseline", () => {
    const result = run({ ...base, "packages/oc-studio/prompts/extra.md": "x\ny" });
    expect(result.rows).toContainEqual({ file: "extra.md", chars: 3, lines: 2, tokens: 1 });
    expect(result.totalTokens).toBe(12);
  });

  it("exits 0 when the repository layout only exceeds the reference baselines", () => {
    const files: Record<string, string> = { "packages/oc-studio/src/delegation.ts": schema };
    for (const name of Object.keys(prompts.REFERENCE_BASELINES.prompts)) {
      files[`packages/oc-studio/prompts/${name}`] = "x".repeat(100_000);
    }
    const out = capture();
    expect(prompts.main([], { root: fixture(files), write: out.write })).toBe(0);
    expect(out.text()).toContain("warning: creative-director.md");
    expect(out.text()).not.toContain("error:");
  });

  it.each([
    ["a missing schema", { "packages/oc-studio/src/delegation.ts": "export {};" }, /OC_DELEGATE_INPUT_SCHEMA/],
    ["an empty prompt", { "packages/oc-studio/prompts/a.md": " \n" }, /empty prompt.*a\.md/],
    ["an unreadable prompt", { "packages/oc-studio/prompts/dir.md/x": "x" }, /unreadable prompt.*dir\.md/],
  ])("fails on %s", (_name, override, expected) => {
    const result = run({ ...base, ...override });
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toMatch(expected);
  });

  it("fails on a missing required prompt", () => {
    const { "packages/oc-studio/prompts/b.md": _omitted, ...rest } = base;
    const result = run(rest);
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toMatch(/missing required prompt.*b\.md/);
  });

  it("requires every agency role prompt by default", () => {
    const errors = prompts.checkPromptBudgets({ root: fixture(base) }).errors.join("\n");
    for (const name of Object.keys(prompts.REFERENCE_BASELINES.prompts)) expect(errors).toContain(name);
  });

  it.each([
    ["no prompts directory", {}, /missing prompts directory/],
    ["no prompt files", { "packages/oc-studio/prompts/readme.txt": "x" }, /no prompt files/],
  ])("exits 1 with %s", (_name, files, expected) => {
    const out = capture();
    const root = fixture({ "packages/oc-studio/src/delegation.ts": schema, ...files });
    expect(prompts.main(["--json"], { root, write: out.write })).toBe(1);
    expect(JSON.parse(out.text()).errors.join("\n")).toMatch(expected);
  });

  it("passes on this repository with --json", () => {
    const out = capture();
    expect(prompts.main(["--json"], { write: out.write })).toBe(0);
    const result = JSON.parse(out.text());
    expect(result).toMatchObject({ ok: true, errors: [] });
    expect(result.totalTokens).toBeGreaterThan(0);
  });
});

describe("package gate", () => {
  const manifest = {
    version: "0.2.2",
    publishConfig: { access: "public" },
    exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
    files: ["dist"],
  };
  const toml = 'contract = "1.23"\nentry = "init.js"\nversion = "0.2.2"\n[[stores]]\nname = "x"\n';
  const valid: Record<string, string> = {
    "package.json": JSON.stringify(manifest),
    "CHANGELOG.md": "",
    "examples/oc-studio.opencode-go.json": "{}",
    "dist/index.js": "",
    "dist/index.d.ts": "",
    "upstream-manifest.json": '{"schemaVersion":1}',
    "gui-experimental/plugin.toml": toml,
    "gui-experimental/init.js": "",
    ...Object.fromEntries(["inkscape", "gimp", "krita", "pixabay"].map((id) => [`mcps/oc-${id}/dist/index.js`, ""])),
  };
  const errorsFor = (files: Record<string, string>) => pack.checkPackage(fixture(files)).errors.join("\n");

  it("passes a complete package", () => {
    expect(pack.checkPackage(fixture(valid))).toMatchObject({ ok: true, errors: [] });
  });

  it.each(["dist/index.d.ts", "mcps/oc-krita/dist/index.js", "gui-experimental/init.js"])("fails without %s", (path) => {
    const { [path]: _omitted, ...rest } = valid;
    expect(errorsFor(rest)).toContain(path);
  });

  it.each([
    ["escaping target", { files: ["../outside.js"] }, /outside\.js/],
    ["a bin field", { bin: "./dist/index.js" }, /bin must not be declared/],
    ["glob in files", { files: ["dist/*.js"] }, /glob/],
    ["missing nested condition", { exports: { "./x": { node: { default: "./dist/gone.js" } } } }, /gone\.js/],
  ])("rejects %s", (_name, override, expected) => {
    expect(errorsFor({ ...valid, "package.json": JSON.stringify({ ...manifest, ...override }) })).toMatch(expected);
  });

  it("rejects a target that leaves the package through a symlink", () => {
    const outside = fixture({ "secret.js": "" });
    const root = fixture({ ...valid, "package.json": JSON.stringify({ ...manifest, files: ["link.js"] }) });
    symlinkSync(join(outside, "secret.js"), join(root, "link.js"));
    expect(pack.checkPackage(root).errors.join("\n")).toMatch(/link\.js.*escapes/);
  });

  it.each([
    ["gui-experimental/plugin.toml", 'contract = "1.22"\nentry = "init.js"\n', /contract/],
    ["gui-experimental/plugin.toml", 'contract = "1.23"\n[x]\nentry = "init.js"\n', /entry/],
    ["upstream-manifest.json", "{", /upstream-manifest/],
    ["upstream-manifest.json", '{"schemaVersion":2}', /schemaVersion/],
  ])("rejects a bad %s", (path, text, expected) => {
    expect(errorsFor({ ...valid, [path]: text })).toMatch(expected);
  });
});

describe("third-party notices", () => {
  const readRepo = (path: string) => readFileSync(join(repoRoot, path));
  const notices = () => readRepo("THIRD_PARTY_NOTICES.md").toString("utf8");

  it("ships a byte-identical copy of the root notices in the package", () => {
    expect(readRepo("packages/oc-studio/THIRD_PARTY_NOTICES.md").equals(readRepo("THIRD_PARTY_NOTICES.md"))).toBe(true);
    expect(JSON.parse(readRepo("packages/oc-studio/package.json").toString("utf8")).files)
      .toContain("THIRD_PARTY_NOTICES.md");
  });

  it("copies the root notices into the package during the bundle step", () => {
    const files: Record<string, string> = {
      "scripts/bundle-mcps.mjs": readRepo("scripts/bundle-mcps.mjs").toString("utf8"),
      "THIRD_PARTY_NOTICES.md": "# Notices\n",
      "packages/oc-studio/package.json": "{}",
    };
    for (const id of ["inkscape", "gimp", "krita", "pixabay"]) {
      for (const path of ["src/index.ts", "dist/index.js", "skills/s.md", "pykrita/p.py"]) {
        files[`mcps/oc-${id}/${path}`] = "";
      }
    }
    const root = fixture(files);
    execFileSync(process.execPath, [join(root, "scripts/bundle-mcps.mjs")], { stdio: "pipe" });
    expect(readFileSync(join(root, "packages/oc-studio/THIRD_PARTY_NOTICES.md"), "utf8")).toBe("# Notices\n");
  });

  it("has a table row for every upstream manifest component", () => {
    const { components } = JSON.parse(readRepo("packages/oc-studio/upstream-manifest.json").toString("utf8"));
    const text = notices();
    expect(Object.keys(components).filter((key) => !text.includes(`\n| \`${key}\` |`))).toEqual([]);
  });

  it("keeps third-party skill attribution out of the skill documents", () => {
    const names = /ArnavPuri|moihars|mayorXBT|aosoficial|Vincentwei1021|davidpastorvicente|LevyBytes/i;
    const roots = [
      "packages/oc-studio/skills",
      ...readdirSync(join(repoRoot, "mcps")).map((name) => `mcps/${name}/skills`),
    ].filter((dir) => existsSync(join(repoRoot, dir)));
    const leaks = roots.flatMap((dir) =>
      readdirSync(join(repoRoot, dir), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .filter((path) => names.test(readFileSync(path, "utf8"))));
    expect(roots.length).toBeGreaterThan(1);
    expect(leaks).toEqual([]);
  });

  it.each([
    ["a missing package copy", {}, /missing THIRD_PARTY_NOTICES\.md/],
    ["a drifted package copy", { "packages/oc-studio/THIRD_PARTY_NOTICES.md": "old" }, /THIRD_PARTY_NOTICES\.md: differs/],
  ])("makes the package gate reject %s", (_name, copy, expected) => {
    const root = fixture({ "THIRD_PARTY_NOTICES.md": "new", "packages/oc-studio/package.json": "{}", ...copy });
    expect(pack.checkPackage(join(root, "packages/oc-studio")).errors.join("\n")).toMatch(expected);
  });
});

describe("secret gate", () => {
  const body = "a1B2c3D4".repeat(10);
  const samples: Array<[string, string]> = [
    ["private-key", `-----BEGIN ${"RSA PRIVATE"} KEY-----`],
    ["github-token", `ghp${"_"}${body.slice(0, 36)}`],
    ["github-token", `github_pat${"_"}${body.slice(0, 60)}`],
    ["ai-provider-key", `sk${"-"}${body.slice(0, 32)}`],
    ["ai-provider-key", `sk${"-ant-"}${body.slice(0, 40)}`],
    ["aws-access-key", `AK${"IA"}${"Q1W2E3R4T5Y6U7I8"}`],
    ["google-api-key", `AI${"za"}${body.slice(0, 35)}`],
    ["slack-token", `xox${"b-"}${body.slice(0, 24)}`],
    ["pixabay-key", `PIXABAY_API${"_KEY"}="12345678-${"abcdef12".repeat(3)}"`],
    ["pixabay-key", `https://pixabay.com/api/?key${"="}12345678-${"abcdef12".repeat(3)}`],
  ];

  it.each(samples)("detects %s", (pattern, sample) => {
    expect(secrets.scanText(`first\nvalue: ${sample}\n`)).toEqual([{ line: 2, pattern }]);
  });

  it("ignores placeholders only when the value itself is one", () => {
    const real = `ghp${"_"}${body.slice(0, 36)}`;
    for (const marker of ["EXAMPLE", "PLACEHOLDER", "REDACTED", "x".repeat(8), "0".repeat(8)]) {
      expect(secrets.scanText(`ghp${"_"}${marker}${body.slice(0, 36)}`)).toEqual([]);
    }
    expect(secrets.scanText(`EXAMPLE ${real}`)).toHaveLength(1);
  });

  it("ignores look-alikes", () => {
    expect(secrets.scanText(`task-${body.slice(0, 40)} sk${"-"}${"a-b-".repeat(10)}`)).toEqual([]);
  });

  it("scans tracked dist files, skips node_modules/binary/oversized/symlinks/missing and never echoes a value", () => {
    const secret = `ghp${"_"}${body.slice(0, 36)}`;
    const root = fixture({
      "src/a.ts": `\n${secret}\n`,
      "dist/a.js": secret,
      "pkg/node_modules/a.js": secret,
      "bin.dat": `\0${secret}`,
      "big.txt": `${secret}${" ".repeat(2 * 1024 * 1024)}`,
    });
    symlinkSync(join(root, "src/a.ts"), join(root, "link.ts"));
    const files = ["src/a.ts", "dist/a.js", "pkg/node_modules/a.js", "bin.dat", "big.txt", "link.ts", "gone.ts"];
    expect(secrets.scanFiles(root, files)).toEqual([
      { path: "src/a.ts", line: 2, pattern: "github-token" },
      { path: "dist/a.js", line: 1, pattern: "github-token" },
    ]);

    for (const argv of [[], ["--json"]]) {
      const out = capture();
      expect(secrets.main(argv, { root, files, write: out.write })).toBe(1);
      expect(out.text()).toContain("github-token");
      expect(out.text()).not.toContain(secret);
      expect(out.text()).not.toContain(body.slice(0, 8));
    }
  });

  it("lists tracked files and passes on this repository", () => {
    expect(secrets.listTrackedFiles(repoRoot)).toContain("AGENTS.md");
    expect(secrets.main([], { write: () => {} })).toBe(0);
  });
});

describe("repository gate", () => {
  // Assembled so the forbidden root never appears in this file.
  const forbidden = ["Yar", "atıcı"].join("");

  it.each([
    "a.bak", "a.ts.bak2", "a.orig", "a.rej", ".a.swp", "x/.DS_Store", "Thumbs.db", ".env", "x/.env.local",
    ".ENV", "x/.ENV.local", ".agentworks/state.json", ".AgentWorks/state.json", "a.tgz", "a.tar.gz", "a.zip", "packages/x/AGENTS.md",
  ])("rejects %s", (path) => {
    expect(repo.checkPaths([path])).toHaveLength(1);
  });

  it("allows ordinary paths", () => {
    expect(repo.checkPaths(["AGENTS.md", ".env.example", "src/index.ts", "a.gz.md"])).toEqual([]);
  });

  it("rejects the local .tests/ archive but not ordinary tests/ paths", () => {
    const archived = [".tests/test-index.md", "sub/.tests/matrices/test-results.csv"];
    expect(repo.checkPaths(archived)).toEqual(archived.map((path) => `${path}: local test archive must not be tracked`));
    expect(repo.checkPaths(["tests/test-index.md", "packages/oc-studio/tests/quality-gates.test.ts"])).toEqual([]);
  });

  it("rejects the local .reference/ archive and references to it but not ordinary reference/ paths", () => {
    expect(repo.checkPaths([".reference/watchlist.json"])).toEqual([
      ".reference/watchlist.json: local reference archive must not be tracked",
    ]);
    expect(repo.checkPaths(["reference/watchlist.json", "packages/oc-studio/skills/s/references/a.md"])).toEqual([]);
    expect(repo.checkLocalLeaks([{ path: "docs/a.md", text: "See .reference/watchlist.json\n" }])).toEqual([
      "docs/a.md:1: local reference path",
    ]);
    expect(repo.checkLocalLeaks([{ path: "docs/b.md", text: "See reference/watchlist.json\n" }])).toEqual([]);
  });

  it("rejects local .temp/ directories while allowing tracked .agents/ rules", () => {
    expect(repo.checkPaths([".temp/rapor/notes.md"])).toEqual([
      ".temp/rapor/notes.md: local temp directory must not be tracked",
    ]);
    expect(repo.checkPaths([".agents/rules/GEMINI.md"])).toEqual([]);
  });

  it("rejects personal machine paths and .temp references while allowing standard system/placeholder paths", () => {
    const errors = repo.checkLocalLeaks([
      { path: "AGENTS.md", text: "Repo at /opt/dev-workspace/app\n" },
      { path: "docs/a.md", text: "See /home/jdoe/work/file and /root/.gemini/skills/x\n" },
      { path: "docs/b.md", text: "Open C:\\Users\\jdoe\\proj and .temp/notes/plan.md\n" },
      { path: "ok.ts", text: 'const p = "/opt/homebrew/bin/uv";\nconst e = "C\\:/Users/name/proj/subs.srt";\n' },
    ]);
    expect(errors).toHaveLength(5);
    expect(errors.join("\n")).toContain("AGENTS.md:1: local workspace path");
    expect(errors.join("\n")).toContain("docs/a.md:1: local user home path");
    expect(errors.join("\n")).toContain("docs/a.md:1: local root agent config path");
    expect(errors.join("\n")).toContain("docs/b.md:1: local user home path");
    expect(errors.join("\n")).toContain("docs/b.md:1: local temp reference");
  });

  it("rejects the forbidden Turkish root in any case", () => {
    const errors = repo.checkTerminology([
      { path: "a.md", text: `ok\n${forbidden.toLocaleUpperCase("tr")}` },
      { path: "b.md", text: "Kreatif" },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("a.md:2");
  });

  it("requires identical locale keys", () => {
    expect(repo.checkLocaleParity({ a: "1", n: { b: "2" } }, { a: "x", n: { b: "y" } })).toEqual([]);
    const errors = repo.checkLocaleParity({ a: "1", only: "2" }, { a: "x", extra: "y" }).join("\n");
    expect(errors).toMatch(/tr\.json.*only/);
    expect(errors).toMatch(/en\.json.*extra/);
  });

  it("checks the tracked files of a repository", () => {
    const locales = "packages/oc-studio/gui-experimental/locales";
    const root = fixture({
      [`${locales}/en.json`]: '{"a":"1","b":"2"}',
      [`${locales}/tr.json`]: '{"a":"1"}',
      "packages/oc-studio/skills/s.md": forbidden,
      "docs/outside-scope.txt": "",
      "packages/other/outside-scope.md": forbidden,
      "old.bak": "",
      "nested/AGENTS.md": "",
      "untracked.orig": "",
    });
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "packages", "docs", "old.bak", "nested"], { cwd: root });
    const { ok, errors } = repo.checkRepository(root);
    expect(ok).toBe(false);
    expect(errors).toHaveLength(4);
    for (const part of ["old.bak", "nested/AGENTS.md", "skills/s.md:1", "missing key b"]) {
      expect(errors.join("\n")).toContain(part);
    }
  });

  it("passes on this repository", () => {
    expect(repo.checkRepository(repoRoot).errors).toEqual([]);
  });
});
