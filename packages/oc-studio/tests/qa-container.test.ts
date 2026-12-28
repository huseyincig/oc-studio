import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runQaCheck } from "../src/qa/qa-runner.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-box-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const check = async (name: string, content: string | Buffer) => {
  writeFileSync(join(root, name), content);
  return runQaCheck({ files: [name] }, { workspaceRoot: root, find: async () => undefined });
};

/** A stored ZIP; CRCs are zero because nothing extracts it. */
function zip(entries: Array<[string, string]>, comment = ""): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, body] of entries) {
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(body.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name + body));
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, directory, end, Buffer.from(comment)]);
}

function xcf(version = "v011", width = 640, height = 480, base = 0): Buffer {
  const header = Buffer.alloc(26);
  header.write(`gimp xcf ${version}\0`, "latin1");
  header.writeUInt32BE(width, 14);
  header.writeUInt32BE(height, 18);
  header.writeUInt32BE(base, 22);
  return header;
}

const PDF = `%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n${"% pad\n".repeat(600)}xref\n0 1\ntrailer\n<< /Root 1 0 R >>\nstartxref\n9\n%%EOF\n`;
const SVG = `\uFEFF<?xml version="1.0"?>\n<!DOCTYPE svg [ <!ENTITY ns "http://x"> ]>\n<!-- art -->\n<svg xmlns="http://www.w3.org/2000/svg" data-a=">"><svg><rect/></svg><svg/></svg>\n<!-- end -->\n`;
const KRA = zip([["mimetype", "application/x-krita"], ["maindoc.xml", "<DOC/>"]]);

const valid: Array<[string, string, string | Buffer]> = [
  ["pdf", "a.pdf", PDF],
  ["svg", "a.svg", SVG],
  ["self-closing svg", "a.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>\n'],
  ["prefixed svg", "a.svg", '<s:svg xmlns:s="http://www.w3.org/2000/svg"></s:svg>'],
  ["kra", "a.kra", KRA],
  ["kra with only maindoc and a comment", "a.kra", zip([["maindoc.xml", "<DOC/>"]], "note")],
  ["xcf", "a.xcf", xcf()],
  ["old xcf", "a.XCF", xcf("file")],
];

const corrupt: Array<[string, string, string | Buffer]> = [
  ["pdf without header", "a.pdf", PDF.slice(1)],
  ["truncated pdf", "a.pdf", PDF.slice(0, 200)],
  ["pdf without objects", "a.pdf", "%PDF-1.7\n%%EOF\n"],
  ["svg without root", "a.svg", "<html></html>"],
  ["truncated svg", "a.svg", SVG.slice(0, SVG.indexOf("<svg/>"))],
  ["unclosed outer svg", "a.svg", "<svg><svg></svg>"],
  ["unterminated svg tag", "a.svg", '<svg width="1'],
  ["svg closing tag inside a comment", "a.svg", "<svg><!-- </svg>"],
  ["text after self-closing svg", "a.svg", "<svg/><svg>"],
  ["kra without magic", "a.kra", "not a zip at all"],
  ["truncated kra", "a.kra", KRA.subarray(0, KRA.length - 30)],
  ["kra with a broken directory", "a.kra", Buffer.concat([KRA.subarray(0, 40), KRA.subarray(KRA.length - 22)])],
  ["zip that is not a krita file", "a.kra", zip([["readme.txt", "maindoc.xml mimetype"]])],
  ["xcf without magic", "a.xcf", "gimp xyz file and some more bytes here"],
  ["truncated xcf", "a.xcf", xcf().subarray(0, 20)],
  ["xcf with zero width", "a.xcf", xcf("v011", 0)],
  ["xcf with a bad version", "a.xcf", xcf("vABC")],
];

describe("bounded container checks", () => {
  it.each(valid)("keeps a valid %s incomplete, never pass", async (_label, name, content) => {
    const result = await check(name, content);
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual([["container-only", "warning"]]);
    expect(result.findings[0]!.message).toMatch(/not rendered/i);
    expect(result.status).toBe("incomplete");
    expect(result.files[0]).toMatchObject({ kind: "other", status: "incomplete", sha256: expect.any(String) });
  });

  it.each(corrupt)("blocks a %s", async (_label, name, content) => {
    const result = await check(name, content);
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual([["corrupt-container", "blocker"]]);
    expect(result.status).toBe("fail");
  });

  it("does not read an SVG above the size cap", async () => {
    const result = await check("big.svg", `<svg>${" ".repeat(8 * 1024 * 1024)}</svg>`);
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual([["too-large", "warning"]]);
    expect(result.status).toBe("incomplete");
  });

  it("stays linear on a PDF head made of one digit run", async () => {
    const started = performance.now();
    const result = await check("a.pdf", `%PDF-1.7\n${"1".repeat(64 * 1024)}\nstartxref\n9\n%%EOF\n`);
    expect(performance.now() - started).toBeLessThan(500);
    expect(result.findings.map((f) => f.code)).toEqual(["corrupt-container"]);
  });

  it("stays fast on hostile unterminated markup", async () => {
    for (const unit of ["<!--", "<svg ", "<!DOCTYPE ", "<?", '<svg a="']) {
      const result = await check("a.svg", `<svg>${unit.repeat(100_000)}`);
      expect(result.status).toBe("fail");
    }
  }, 10_000);
});
