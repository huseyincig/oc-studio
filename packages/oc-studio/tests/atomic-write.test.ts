import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFileAtomicSync } from "../src/doctor/atomic-write.js";

const control = vi.hoisted(() => ({ chunk: undefined as number | undefined }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    writeSync: (fd: number, data: Buffer, offset = 0, length = data.length - offset) =>
      control.chunk === 0 ? 0 : actual.writeSync(fd, data, offset, Math.min(length, control.chunk ?? length)),
  };
});

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "oc-studio-atomic-")); });
afterEach(() => {
  control.chunk = undefined;
  rmSync(dir, { recursive: true, force: true });
});

describe("writeFileAtomicSync short writes", () => {
  it("writes every byte across partial writes", () => {
    const target = join(dir, "config.json");
    const content = "ğüşiöç-".repeat(20);
    control.chunk = 3;
    writeFileAtomicSync(target, content);
    expect(readFileSync(target, "utf8")).toBe(content);
  });

  it("fails on a stalled write without replacing the target or leaving a temp file", () => {
    const target = join(dir, "config.json");
    writeFileSync(target, "original", "utf8");
    control.chunk = 0;
    expect(() => writeFileAtomicSync(target, "replacement")).toThrow(/short write/i);
    expect(readFileSync(target, "utf8")).toBe("original");
    expect(readdirSync(dir)).toEqual(["config.json"]);
  });
});
