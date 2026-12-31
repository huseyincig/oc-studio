/** A linear-time element scanner; enough for auditing SVG markup, not a validating parser. */
export interface XmlElement {
    /** Local name, without a namespace prefix. */
    name: string;
    attributes: Map<string, string>;
    parent: XmlElement | undefined;
    /** Character data directly inside the element. */
    text: string;
}
export declare const MAX_ELEMENTS = 100000;
export declare const MAX_DEPTH = 256;
/** Every element in document order; comments, declarations and processing instructions are skipped. */
export declare function parseElements(markup: string): XmlElement[];
//# sourceMappingURL=proof-xml.d.ts.map