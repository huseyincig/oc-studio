/**
 * Pre-flight validation of SVG handed to GIMP's path importer: size cap, strict UTF-8, SVG root, and no
 * scripts, DTD entities or references to anything outside the document.
 */
import { closeSync, openSync, readSync, statSync } from "node:fs";
import path from "node:path";
export const MAX_SVG_BYTES = 1024 * 1024;
const FORBIDDEN = [
    [/<!\s*(?:DOCTYPE|ENTITY)/i, "DOCTYPE and ENTITY declarations are not allowed"],
    [/<\s*(?:[\w.-]+:)?script\b/i, "script elements are not allowed"],
    [/<\?xml-stylesheet/i, "stylesheet processing instructions are not allowed"],
    [/file:/i, "file: references are not allowed"],
    [/\bhref\s*=\s*(?:"(?!#)|'(?!#))/i, "external href references are not allowed"],
    [/url\(\s*(?!\s|["']?#)/i, "external url() references are not allowed"],
    [/@import/i, "external CSS imports are not allowed"],
    // XML decodes these after the literal checks above, so `&#117;rl(` would reach GIMP as `url(`.
    [/&#(?:\d+|x[0-9a-f]+);/i, "numeric character references are not allowed"],
    // CSS escapes hide the same keywords (`u\72l(`).
    [/\bstyle\s*=\s*(?:"[^"]*\\|'[^']*\\)/i, "CSS escapes are not allowed in style attributes"],
];
const STYLE_OPEN = /<\s*(?:[^\s<>/:]+:)?style\b/i;
const STYLE_CLOSE = /<\/(?:[^\s<>/:]+:)?style\b/gi;
const SVG_ROOT = /<(?:[\w.-]+:)?svg[\s/>]/y;
const SPACE = /\s*/y;
const PROLOG = [["<?xml", "?>"], ["<!--", "-->"]];
/** Linear scan past the XML declaration and comments; one regex for this backtracks exponentially. */
function hasSvgRoot(svg) {
    let index = 0;
    for (;;) {
        SPACE.lastIndex = index;
        SPACE.exec(svg);
        index = SPACE.lastIndex;
        const block = PROLOG.find(([open]) => svg.startsWith(open, index));
        if (!block)
            break;
        const end = svg.indexOf(block[1], index + block[0].length);
        if (end < 0)
            return false;
        index = end + block[1].length;
    }
    SVG_ROOT.lastIndex = index;
    return SVG_ROOT.test(svg);
}
/** First opening to last closing tag, so a `</style>` inside CDATA or a comment cannot end the scan early. */
function styleElementText(svg) {
    const open = STYLE_OPEN.exec(svg);
    if (!open)
        return "";
    let end = -1;
    for (const close of svg.matchAll(STYLE_CLOSE))
        end = close.index;
    return svg.slice(open.index, end > open.index ? end : svg.length);
}
function tooLarge() { return new Error(`SVG exceeds the ${MAX_SVG_BYTES} byte limit.`); }
export function assertSafeSvg(svg) {
    if (Buffer.byteLength(svg, "utf8") > MAX_SVG_BYTES)
        throw tooLarge();
    if (svg.includes("\0"))
        throw new Error("SVG must be UTF-8 text without NUL bytes.");
    for (const [pattern, reason] of FORBIDDEN) {
        if (pattern.test(svg))
            throw new Error(`Unsafe SVG: ${reason}.`);
    }
    if (styleElementText(svg).includes("\\"))
        throw new Error("Unsafe SVG: CSS escapes are not allowed in style elements.");
    if (!hasSvgRoot(svg))
        throw new Error("Input is not an SVG document.");
}
/** Read an already workspace-confined .svg file with a bounded buffer and return its validated text. */
export function readSafeSvgFile(filePath) {
    const name = path.basename(filePath);
    if (path.extname(filePath).toLowerCase() !== ".svg")
        throw new Error("import_svg_path only accepts .svg files.");
    let isFile = false;
    try {
        isFile = statSync(filePath).isFile();
    }
    catch { /* reported below */ }
    if (!isFile)
        throw new Error(`SVG input is not a regular file: ${name}`);
    const buffer = Buffer.alloc(MAX_SVG_BYTES + 1);
    let length = 0;
    const descriptor = openSync(filePath, "r");
    try {
        let read = 0;
        do {
            read = readSync(descriptor, buffer, length, buffer.length - length, length);
            length += read;
        } while (read > 0 && length < buffer.length);
    }
    finally {
        closeSync(descriptor);
    }
    if (length > MAX_SVG_BYTES)
        throw tooLarge();
    let svg;
    try {
        svg = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length));
    }
    catch {
        throw new Error(`SVG input is not valid UTF-8: ${name}`);
    }
    assertSafeSvg(svg);
    return svg;
}
//# sourceMappingURL=svg-input.js.map