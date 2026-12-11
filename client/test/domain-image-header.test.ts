import { describe, expect, it } from "vitest";

import { addableImage, exifOrientation, HEADER_BYTES, imageHeaderSize, readImageSize } from "../src/domain/image-header";

const bytes = (...parts: (number[] | string | Uint8Array)[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((part) => (typeof part === "string" ? [...part].map((char) => char.charCodeAt(0)) : [...part])));

const be16 = (value: number): number[] => [value >> 8, value & 0xff];
const le16 = (value: number): number[] => [value & 0xff, value >> 8];
const be32 = (value: number): number[] => [...be16(value >>> 16), ...be16(value & 0xffff)];
const le32 = (value: number): number[] => [...le16(value & 0xffff), ...le16(value >>> 16)];

function png(width: number, height: number, ...before: Uint8Array[]): Uint8Array {
  return bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), "IHDR", be32(width), be32(height), [8, 6, 0, 0, 0], be32(0), ...before, be32(0), "IDAT");
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  return bytes(be32(data.length), type, data, be32(0));
}

// TIFF-structured EXIF whose first IFD holds a camera make before its orientation.
function tiff(orientation: number, order: "II" | "MM"): Uint8Array {
  const u16 = order === "II" ? le16 : be16;
  const u32 = order === "II" ? le32 : be32;

  return bytes(order, u16(42), u32(8), u16(2), u16(0x010f), u16(2), u32(4), "Cam\0", u16(0x0112), u16(3), u32(1), u16(orientation), [0, 0], u32(0));
}

function exifSegment(orientation: number, order: "II" | "MM"): Uint8Array {
  const payload = bytes("Exif\0\0", tiff(orientation, order));

  return bytes([0xff, 0xe1], be16(payload.length + 2), payload);
}

function jpeg(width: number, height: number, ...before: Uint8Array[]): Uint8Array {
  const sof = bytes([0xff, 0xc0], be16(17), [8], be16(height), be16(width), [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);

  return bytes([0xff, 0xd8], ...before, sof, [0xff, 0xda, 0, 2]);
}

function app(marker: number, length: number): Uint8Array {
  return bytes([0xff, marker], be16(length + 2), new Uint8Array(length));
}

describe("an image file's header size", () => {
  it("reads a PNG's IHDR", () => {
    expect(imageHeaderSize(png(640, 480), false)).toEqual({ size: { width: 640, height: 480 } });
  });

  it("turns a PNG whose eXIf orientation is a quarter turn", () => {
    expect(imageHeaderSize(png(640, 480, pngChunk("gAMA", new Uint8Array(4)), pngChunk("eXIf", tiff(6, "MM"))), false)).toEqual({ size: { width: 480, height: 640 } });
  });

  it("asks for more when a PNG's chunks before its image data run past what was read", () => {
    const file = png(640, 480, pngChunk("iCCP", new Uint8Array(70_000)));

    expect(imageHeaderSize(file.subarray(0, HEADER_BYTES), false)).toEqual({ more: true });
    expect(imageHeaderSize(file, true)).toEqual({ size: { width: 640, height: 480 } });
  });

  it.each(["GIF87a", "GIF89a"])("reads a %s logical screen", (signature) => {
    expect(imageHeaderSize(bytes(signature, le16(320), le16(200), [0, 0, 0]), false)).toEqual({ size: { width: 320, height: 200 } });
  });

  it("reads a JPEG's frame header", () => {
    expect(imageHeaderSize(jpeg(4000, 3000), false)).toEqual({ size: { width: 4000, height: 3000 } });
  });

  it.each([5, 6, 7, 8])("turns a JPEG whose EXIF orientation is %i", (orientation) => {
    expect(imageHeaderSize(jpeg(4000, 3000, exifSegment(orientation, "II")), false)).toEqual({ size: { width: 3000, height: 4000 } });
  });

  it.each([1, 2, 3, 4])("keeps a JPEG whose EXIF orientation is %i upright", (orientation) => {
    expect(imageHeaderSize(jpeg(4000, 3000, exifSegment(orientation, "MM")), false)).toEqual({ size: { width: 4000, height: 3000 } });
  });

  it("reads a progressive JPEG's frame header past its other segments", () => {
    const sof2 = bytes([0xff, 0xc2], be16(17), [8], be16(300), be16(200), new Uint8Array(9));

    expect(imageHeaderSize(bytes([0xff, 0xd8], app(0xe0, 14), app(0xdb, 65), app(0xc4, 30), sof2), false)).toEqual({ size: { width: 200, height: 300 } });
  });

  it("asks for more when a JPEG's metadata runs past what was read", () => {
    const file = jpeg(4000, 3000, exifSegment(6, "MM"), app(0xe2, 40_000), app(0xe2, 40_000));

    expect(imageHeaderSize(file.subarray(0, HEADER_BYTES), false)).toEqual({ more: true });
    expect(imageHeaderSize(file, true)).toEqual({ size: { width: 3000, height: 4000 } });
  });

  it("asks for more when the EXIF segment itself is cut", () => {
    expect(imageHeaderSize(jpeg(4000, 3000, exifSegment(6, "II")).subarray(0, 12), false)).toEqual({ more: true });
  });

  it("reads a lossy WebP", () => {
    const file = bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8 ", [0, 0, 0, 0], [0, 0, 0], [0x9d, 0x01, 0x2a], le16(800), le16(600));

    expect(imageHeaderSize(file, false)).toEqual({ size: { width: 800, height: 600 } });
  });

  it("reads a lossless WebP", () => {
    const file = bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8L", [0, 0, 0, 0], [0x2f], le32((799 | (599 << 14)) >>> 0), [0, 0, 0, 0, 0]);

    expect(imageHeaderSize(file, false)).toEqual({ size: { width: 800, height: 600 } });
  });

  it("reads an extended WebP's canvas", () => {
    const file = bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8X", [10, 0, 0, 0], [0x08, 0, 0, 0], [799 & 0xff, 799 >> 8, 0], [599 & 0xff, 599 >> 8, 0]);

    expect(imageHeaderSize(file, false)).toEqual({ size: { width: 800, height: 600 } });
  });

  it("calls a file in another format unreadable", () => {
    expect(imageHeaderSize(bytes("BM", new Uint8Array(40)), true)).toEqual({ unreadable: true });
    expect(imageHeaderSize(bytes("<svg xmlns='http://www.w3.org/2000/svg'/>"), true)).toEqual({ unreadable: true });
    expect(imageHeaderSize(bytes("These are the notes for the cellar.\n"), false)).toEqual({ unreadable: true });
  });

  it("calls a cut file unreadable once it is all read", () => {
    expect(imageHeaderSize(png(640, 480).subarray(0, 20), true)).toEqual({ unreadable: true });
    expect(imageHeaderSize(png(640, 480).subarray(0, 20), false)).toEqual({ more: true });
  });

  it("calls a zero-sized image unreadable", () => {
    expect(imageHeaderSize(png(0, 480), false)).toEqual({ unreadable: true });
  });

  it("reads no orientation from an APP1 that is not EXIF", () => {
    expect(exifOrientation(bytes("http://ns.adobe.com/xap/1.0/\0"))).toBeNull();
  });
});

describe("reading an image file's size", () => {
  const fileOf = (content: Uint8Array, type = "image/png"): Blob => new Blob([content.slice().buffer as ArrayBuffer], { type });

  it("reads the size from the start of the file", async () => {
    await expect(readImageSize(fileOf(png(640, 480)))).resolves.toEqual({ width: 640, height: 480 });
  });

  it("reads on while the metadata runs past the first read", async () => {
    const file = fileOf(jpeg(4000, 3000, exifSegment(6, "II"), app(0xe2, 60_000), app(0xe2, 60_000), app(0xe2, 60_000)), "image/jpeg");

    await expect(readImageSize(file)).resolves.toEqual({ width: 3000, height: 4000 });
  });

  it("rejects a file whose size cannot be read", async () => {
    await expect(readImageSize(fileOf(bytes("These are the notes for the cellar, not a picture.\n")))).rejects.toThrow();
    await expect(readImageSize(fileOf(new Uint8Array(0)))).rejects.toThrow();
  });
});

describe("the image a drop or paste adds", () => {
  const file = (type: string): Blob => new Blob([], { type });

  it("is the first file declared as PNG, JPEG, WebP or GIF", () => {
    const files = [file("application/pdf"), file("image/svg+xml"), file("image/webp"), file("image/png")];

    expect(addableImage(files)).toBe(files[2]);
  });

  it.each(["image/png", "image/jpeg", "image/webp", "image/gif"])("may be a %s", (type) => {
    expect(addableImage([file(type)])?.type).toBe(type);
  });

  it("is none among files of other types", () => {
    expect(addableImage([file("image/heic"), file("image/svg+xml"), file("application/pdf"), file("")])).toBeUndefined();
  });
});
