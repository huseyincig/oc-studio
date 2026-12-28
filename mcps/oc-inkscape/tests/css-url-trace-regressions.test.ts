import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runPathOps } from "../src/inkscape-runner";
import { parseSvg } from "../src/svg-xml";
import type { InkscapeBinary } from "../src/types";

describe("unterminated CSS url() rejection", () => {
  it.each([
    `<svg><rect style="fill:url(https://evil.example/p.png"/></svg>`,
    `<svg><rect fill="url(https://evil.example/p.png"/></svg>`,
    `<svg><rect mask="url(https://evil.example/p.png"/></svg>`,
    `<svg><rect fill="url(#ok) url(https://evil.example/p.png"/></svg>`,
    `<svg><rect style="fill:URL ('https://evil.example/p.png'"/></svg>`,
  ])("rejects %s", (svg) => {
    expect(() => parseSvg(svg)).toThrow(/Unsafe url/);
  });

  it.each([
    `<svg><rect style="fill:url(#g);mask:url('#m')"/></svg>`,
    `<svg><rect fill="url(#g)" mask='url("#m")' filter="url( #f )"/></svg>`,
  ])("keeps local references in %s", (svg) => {
    expect(() => parseSvg(svg)).not.toThrow();
  });
});

describe("CSS comment url() smuggling", () => {
  it.each([
    `<svg><rect style="/*url(#*/background:url(https://evil.example/p.png)"/></svg>`,
    `<svg><rect fill="/*url(#*/url(https://evil.example/p.png)"/></svg>`,
    `<svg><rect mask="/*url(#*/url(https://evil.example/p.png)"/></svg>`,
    `<svg><rect style="fill:red/**/"/></svg>`,
    `<svg><rect data-paint="/*url(#*/url(https://evil.example/p.png)"/></svg>`,
    `<svg><rect fill="url(#a/b)"/></svg>`,
    `<svg><rect fill="url(#a*b)"/></svg>`,
    `<svg><rect fill="url(#a(b)"/></svg>`,
  ])("rejects %s", (svg) => {
    expect(() => parseSvg(svg)).toThrow(/Unsafe/);
  });

  it.each([
    `<svg><rect fill="url(data:image/png;base64,iVBORw0KGgo=)"/></svg>`,
    `<svg><rect style="fill:url('data:image/png;base64,iVBORw0KGgo=')"/></svg>`,
    `<svg><rect fill="url(#gölge)" style="mask:URL( &quot;#layer:1&quot; )"/></svg>`,
  ])("keeps allowed references in %s", (svg) => {
    expect(() => parseSvg(svg)).not.toThrow();
  });
});

describe("SMIL animation URL values", () => {
  const evil = "https://evil.example/p.png";

  it.each([
    `<svg><image href="#a"><set attributeName="href" to="${evil}"/></image></svg>`,
    `<svg><image><set attributeName="xlink:href" to="${evil}"/></image></svg>`,
    `<svg><image><set to="${evil}" attributeName=" XLink:HREF "/></image></svg>`,
    `<svg><image><animate attributeName="src" from="#a" by="${evil}"/></image></svg>`,
    `<svg><image><animate attributeName="href" values="#a;${evil}"/></image></svg>`,
    `<svg><rect><set attributeName="mask" to="u\\72l(https://evil.example/m.svg#x)"/></rect></svg>`,
    `<svg><rect><animate attributeName="fill" from="u\\72l(${evil})" to="red"/></rect></svg>`,
    `<svg><rect><animate attributeName="fill" by="u\\72l(${evil})"/></rect></svg>`,
    `<svg><rect><animate attributeName="fill" values="red;u\\72l(${evil})"/></rect></svg>`,
  ])("rejects %s", (svg) => {
    expect(() => parseSvg(svg)).toThrow(/Unsafe/);
  });

  it("keeps non-URL animations", () => {
    const svg = `<svg><rect><animate attributeName="fill" values="red;url(#g);blue"/><set attributeName="opacity" to="0.5"/></rect></svg>`;
    expect(() => parseSvg(svg)).not.toThrow();
  });
});

describe("trace_bitmap action", () => {
  const binary = { cliPath: "/usr/bin/inkscape", guiPath: "/usr/bin/inkscape", version: "1.4.0", platform: "linux", source: "path" } as InkscapeBinary;
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  it("emits Inkscape 1.4 object-trace with all seven settings", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "oc-trace-")); dirs.push(dir);
    const svgPath = path.join(dir, "work.svg"), svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>`;
    writeFileSync(svgPath, svg);
    let actions: string | undefined;
    await runPathOps(binary, svgPath, "trace_bitmap", ["img1"], {
      executor: (invocation) => {
        actions = invocation.args.find((arg) => arg.startsWith("--actions="));
        const target = invocation.args.find((arg) => arg.startsWith("--export-filename="))!.slice("--export-filename=".length);
        writeFileSync(target, svg);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(actions).toBe("--actions=select-by-id:img1;object-trace:8,false,false,false,2,1.0,0.2");
  });
});
