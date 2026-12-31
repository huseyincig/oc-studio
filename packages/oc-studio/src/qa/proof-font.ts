/** 5x7 bitmap lettering for proof labels, so no font file or FFmpeg text filter is needed. */
import { fillRect } from "./proof-raster.js";
import type { Color } from "./proof-raster.js";
import type { Raster } from "./proof-png.js";

/** Each glyph is seven rows of five bits, two hex digits per row. */
const GLYPHS: Record<string, string> = {
  "0": "0e11131519110e", "1": "040c040404040e", "2": "0e11010204081f", "3": "1f02040201110e", "4": "02060a121f0202",
  "5": "1f101e0101110e", "6": "0608101e11110e", "7": "1f010204080808", "8": "0e11110e11110e", "9": "0e11110f01020c",
  A: "0e11111f111111", B: "1e11111e11111e", C: "0e11101010110e", D: "1c12111111121c", E: "1f10101e10101f",
  F: "1f10101e101010", G: "0e11101713110f", H: "1111111f111111", I: "0e04040404040e", J: "0702020202120c",
  K: "11121418141211", L: "1010101010101f", M: "111b1515111111", N: "11111915131111", O: "0e11111111110e",
  P: "1e11111e101010", Q: "0e11111115120d", R: "1e11111e141211", S: "0f10100e01011e", T: "1f040404040404",
  U: "1111111111110e", V: "11111111110a04", W: "1111111515150a", X: "11110a040a1111", Y: "1111110a040404",
  Z: "1f01020408101f", "-": "0000001f000000", "_": "0000000000001f", ".": "00000000000c0c", ":": "000c0c000c0c00",
  "%": "18190204081303", "+": "0004041f040400", "/": "00010204081000", "(": "02040808080402", ")": "08040202020408",
  "?": "0e110102040004", " ": "00000000000000", "#": "0a0a1f0a1f0a0a", "|": "04040404040404",
};

/** Maps a label onto the available glyphs; Turkish and accented letters lose their marks. */
const normalize = (text: string): string =>
  text.replaceAll("ı", "i").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();

export const textWidth = (text: string, scale: number): number => normalize(text).length * 6 * scale;

export function drawText(target: Raster, text: string, x: number, y: number, scale: number, color: Color): void {
  [...normalize(text)].forEach((char, index) => {
    const glyph = GLYPHS[char] ?? GLYPHS["?"]!;
    for (let row = 0; row < 7; row += 1) {
      const bits = Number.parseInt(glyph.slice(row * 2, row * 2 + 2), 16);
      for (let col = 0; col < 5; col += 1) {
        if (bits & (16 >> col)) fillRect(target, x + (index * 6 + col) * scale, y + row * scale, scale, scale, color);
      }
    }
  });
}
