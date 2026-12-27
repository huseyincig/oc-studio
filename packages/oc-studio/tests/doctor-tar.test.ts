import { existsSync, mkdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractSafeTarGz, TarArchiveError } from "../src/doctor/doctor-tar.js";
import { buildTestTarGz, cleanupTempDirs, listTree, makeTempDir } from "./doctor-fixtures.js";
import type { TestTarEntry } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const link = (name: string, linkName: string): TestTarEntry => ({ name, type: "2", linkName });

function stage(): string {
  const dir = join(makeTempDir("oc-tar-chain-"), "stage");
  mkdirSync(dir);
  return dir;
}

describe.skipIf(process.platform === "win32")("tar symlink containment", () => {
  it.each([
    ["a dangling target behind a link", [link("a/b", ".."), link("a/l", "b/../escape")]],
    ["an existing directory behind a link", [link("a/b", ".."), link("a/l", "b/..")]],
    ["two hops of links", [link("a/b", ".."), link("a/m", "b/.."), link("l", "a/m/escape")]],
    ["a dangling link that itself escapes", [link("a/b", ".."), link("a/m", "b/../x"), link("l", "a/m")]],
    ["a link loop", [link("a", "b"), link("b", "a")]],
  ])("rejects %s", (_label, entries) => {
    const dir = stage();
    expect(() => extractSafeTarGz(buildTestTarGz(entries), dir)).toThrow(TarArchiveError);
    expect(listTree(dir).filter((path) => existsSync(path) && path.endsWith("/l"))).toEqual([]);
  });

  it("keeps chained and dangling links that stay inside", () => {
    const dir = stage();
    extractSafeTarGz(buildTestTarGz([
      { name: "lib/real", data: "x" },
      link("lib/alias", "real"),
      link("a/b", ".."),
      link("a/l", "b/lib/alias"),
      link("a/later", "b/lib/missing"),
    ]), dir);
    expect(readlinkSync(join(dir, "a", "l"))).toBe("b/lib/alias");
    expect(readlinkSync(join(dir, "a", "later"))).toBe("b/lib/missing");
  });
});
