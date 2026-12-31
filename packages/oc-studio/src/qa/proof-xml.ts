/** A linear-time element scanner; enough for auditing SVG markup, not a validating parser. */
export interface XmlElement {
  /** Local name, without a namespace prefix. */
  name: string;
  attributes: Map<string, string>;
  parent: XmlElement | undefined;
  /** Character data directly inside the element. */
  text: string;
}

export const MAX_ELEMENTS = 100_000;
export const MAX_DEPTH = 256;

const SPACE = /\s/;
const REFERENCE = /&(#x[0-9a-fA-F]+|#\d+|quot|amp|lt|gt|apos);/g;
const ENTITIES: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'" };

/** The predefined entities and character references, each decoded once. */
const decode = (value: string): string =>
  value.includes("&")
    ? value.replace(REFERENCE, (whole, body: string) => {
      if (body[0] !== "#") return ENTITIES[body]!;
      const code = body[1] === "x" ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    : value;

function readTag(markup: string, from: number): { name: string; attributes: Map<string, string>; end: number; empty: boolean } {
  let at = from;
  const until = (stop: (char: string) => boolean): string => {
    const start = at;
    while (at < markup.length && !stop(markup[at]!)) at += 1;
    return markup.slice(start, at);
  };
  const skipSpace = (): void => void until((char) => !SPACE.test(char));
  const name = until((char) => SPACE.test(char) || char === "/" || char === ">");
  const attributes = new Map<string, string>();
  let empty = false;
  while (at < markup.length && markup[at] !== ">") {
    skipSpace();
    if (markup[at] === "/") {
      empty = true;
      at += 1;
      continue;
    }
    if (markup[at] === ">") break;
    const key = until((char) => SPACE.test(char) || char === "=" || char === ">" || char === "/");
    skipSpace();
    if (markup[at] !== "=") {
      if (!key) at += 1;
      continue;
    }
    at += 1;
    skipSpace();
    const quote = markup[at];
    if (quote !== '"' && quote !== "'") continue;
    const close = markup.indexOf(quote, at + 1);
    attributes.set(key, decode(markup.slice(at + 1, close < 0 ? markup.length : close)));
    at = close < 0 ? markup.length : close + 1;
    empty = false;
  }
  return { name: name.slice(name.indexOf(":") + 1), attributes, end: at + 1, empty };
}

/** Every element in document order; comments, declarations and processing instructions are skipped. */
export function parseElements(markup: string): XmlElement[] {
  const elements: XmlElement[] = [];
  const open: XmlElement[] = [];
  const skipTo = (marker: string, from: number): number => {
    const found = markup.indexOf(marker, from);
    return found < 0 ? markup.length : found + marker.length;
  };
  for (let at = 0; at < markup.length;) {
    const next = markup.indexOf("<", at);
    const current = open.at(-1);
    if (current) current.text += decode(markup.slice(at, next < 0 ? markup.length : next));
    if (next < 0) break;
    if (markup.startsWith("<!--", next)) at = skipTo("-->", next + 4);
    else if (markup.startsWith("<![CDATA[", next)) {
      at = skipTo("]]>", next + 9);
      if (current) current.text += markup.slice(next + 9, at - 3);
    } else if (markup[next + 1] === "!" || markup[next + 1] === "?") at = skipTo(">", next + 2);
    else if (markup[next + 1] === "/") {
      open.pop();
      at = skipTo(">", next + 2);
    } else {
      const tag = readTag(markup, next + 1);
      const element: XmlElement = { name: tag.name, attributes: tag.attributes, parent: current, text: "" };
      if (elements.push(element) > MAX_ELEMENTS) throw new Error(`oc_qa_proof SVG has more than ${MAX_ELEMENTS} elements.`);
      if (!tag.empty && open.push(element) > MAX_DEPTH) {
        throw new Error(`oc_qa_proof SVG elements nest deeper than ${MAX_DEPTH} levels.`);
      }
      at = tag.end;
    }
  }
  return elements;
}
