/** Minimal dependency-free PNG reading and writing for QA evidence. */
import { deflateSync, inflateSync } from "node:zlib";
export const MAX_PIXELS = 64_000_000;
export const MAX_SIDE = 16_384;
const SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Chunks of a PNG up to IEND; stops at the first truncated one. */
export function* pngChunks(bytes) {
    if (!bytes.subarray(0, 8).equals(SIGNATURE))
        return;
    for (let offset = 8; offset + 12 <= bytes.length;) {
        const length = bytes.readUInt32BE(offset);
        if (offset + 12 + length > bytes.length)
            return;
        const type = bytes.toString("latin1", offset + 4, offset + 8);
        yield { type, data: bytes.subarray(offset + 8, offset + 8 + length) };
        if (type === "IEND")
            return;
        offset += 12 + length;
    }
}
function unfilter(raw, rowBytes, height, step) {
    const out = Buffer.alloc(rowBytes * height);
    for (let y = 0; y < height; y += 1) {
        const filter = raw[y * (rowBytes + 1)];
        if (filter > 4)
            return undefined;
        const source = y * (rowBytes + 1) + 1;
        const row = y * rowBytes;
        for (let x = 0; x < rowBytes; x += 1) {
            const left = x >= step ? out[row + x - step] : 0;
            const up = y > 0 ? out[row - rowBytes + x] : 0;
            let predicted = 0;
            if (filter === 1)
                predicted = left;
            else if (filter === 2)
                predicted = up;
            else if (filter === 3)
                predicted = (left + up) >> 1;
            else if (filter === 4) {
                const corner = x >= step && y > 0 ? out[row - rowBytes + x - step] : 0;
                const estimate = left + up - corner;
                const a = Math.abs(estimate - left);
                const b = Math.abs(estimate - up);
                const c = Math.abs(estimate - corner);
                predicted = a <= b && a <= c ? left : b <= c ? up : corner;
            }
            out[row + x] = (raw[source + x] + predicted) & 255;
        }
    }
    return out;
}
/** undefined: not a PNG this reader handles (corrupt, interlaced or above the pixel cap). */
export function decodePng(bytes) {
    let header;
    let palette;
    let transparency;
    const parts = [];
    for (const { type, data } of pngChunks(bytes)) {
        if (type === "IHDR")
            header = data;
        else if (type === "PLTE")
            palette = data;
        else if (type === "tRNS")
            transparency = data;
        else if (type === "IDAT")
            parts.push(data);
    }
    if (!header || header.length < 13 || parts.length === 0)
        return undefined;
    const width = header.readUInt32BE(0);
    const height = header.readUInt32BE(4);
    const depth = header[8];
    const colorType = header[9];
    const channels = CHANNELS[colorType];
    if (!channels || header[12] !== 0 || ![1, 2, 4, 8, 16].includes(depth))
        return undefined;
    if (!width || !height || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS)
        return undefined;
    if (colorType === 3 && !palette)
        return undefined;
    const rowBytes = Math.ceil((width * channels * depth) / 8);
    let raw;
    try {
        raw = inflateSync(Buffer.concat(parts), { maxOutputLength: (rowBytes + 1) * height });
    }
    catch {
        return undefined;
    }
    if (raw.length < (rowBytes + 1) * height)
        return undefined;
    const pixels = unfilter(raw, rowBytes, height, Math.max(1, Math.ceil((channels * depth) / 8)));
    if (!pixels)
        return undefined;
    const data = Buffer.alloc(width * height * 4);
    const max = (1 << Math.min(depth, 8)) - 1;
    /** The stored sample at its full depth. */
    const sample = (y, index) => {
        const row = y * rowBytes;
        if (depth === 8)
            return pixels[row + index];
        if (depth === 16)
            return pixels.readUInt16BE(row + index * 2);
        const bit = index * depth;
        return (pixels[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
    };
    const byte = (value) => (depth === 16 ? value >> 8 : Math.round((value * 255) / max));
    const keyed = (values) => transparency !== undefined && transparency.length >= values.length * 2
        && values.every((value, index) => transparency.readUInt16BE(index * 2) === value);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const out = (y * width + x) * 4;
            const first = x * channels;
            let r;
            let g;
            let b;
            let a = 255;
            if (colorType === 3) {
                const index = sample(y, first);
                [r, g, b] = [palette[index * 3] ?? 0, palette[index * 3 + 1] ?? 0, palette[index * 3 + 2] ?? 0];
                a = transparency?.[index] ?? 255;
            }
            else if (colorType === 0 || colorType === 4) {
                const gray = sample(y, first);
                r = g = b = byte(gray);
                if (colorType === 4)
                    a = byte(sample(y, first + 1));
                else if (keyed([gray]))
                    a = 0;
            }
            else {
                const rgb = [sample(y, first), sample(y, first + 1), sample(y, first + 2)];
                [r, g, b] = [byte(rgb[0]), byte(rgb[1]), byte(rgb[2])];
                if (colorType === 6)
                    a = byte(sample(y, first + 3));
                else if (keyed(rgb))
                    a = 0;
            }
            data[out] = r;
            data[out + 1] = g;
            data[out + 2] = b;
            data[out + 3] = a;
        }
    }
    return { width, height, data };
}
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1)
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
});
function chunk(type, data) {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    let crc = 0xffffffff;
    for (let index = 4; index < data.length + 8; index += 1)
        crc = CRC_TABLE[(crc ^ out[index]) & 255] ^ (crc >>> 8);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, data.length + 8);
    return out;
}
export function encodePng({ width, height, data }) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 6, 0, 0, 0], 8);
    const rowBytes = width * 4;
    const rows = Buffer.alloc((rowBytes + 1) * height);
    for (let y = 0; y < height; y += 1) {
        const target = y * (rowBytes + 1);
        rows[target] = 2; // "Up" filter: flat design areas compress far better.
        for (let x = 0; x < rowBytes; x += 1) {
            const at = y * rowBytes + x;
            rows[target + 1 + x] = (data[at] - (y > 0 ? data[at - rowBytes] : 0)) & 255;
        }
    }
    return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
//# sourceMappingURL=proof-png.js.map