// The size an image file shows at, read from the start of its bytes rather than by decoding its picture: PNG, JPEG,
// WebP and GIF, the formats the server stores ([UI-5d], [UI-5o]). A JPEG's or PNG's EXIF quarter turn is applied, as
// browsers draw it, so a portrait phone photo keeps a portrait box ([UI-5k]); a WebP's is not, as Chromium draws it
// unturned, and a GIF's size is its logical screen.

import type { ImageSize } from "./image-add";

// The declared types of the files the board can add.
export const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp", "image/gif"];

// How much of a file is read first; JPEG metadata can push the frame header further, which reads on.
export const HEADER_BYTES = 64 * 1024;

const READ_GROWTH = 4;

// The size, or a request for more of the file because what was read ends before the size does, or a file that is not
// one of the four formats or whose header is broken.
export type HeaderRead = { size: ImageSize } | { more: true } | { unreadable: true };

const MORE: HeaderRead = { more: true };
const UNREADABLE: HeaderRead = { unreadable: true };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const GIF_SIGNATURE = [0x47, 0x49, 0x46, 0x38];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const EXIF_ORIENTATION_TAG = 0x0112;

// The first of `files` declared as a type the board can add, if any ([UI-5p]).
export function addableImage<F extends Blob>(files: readonly F[]): F | undefined {
  return files.find((file) => IMAGE_TYPES.includes(file.type));
}

// Reads the start of `file`, reading on while its metadata runs past what was read; rejects a file whose size cannot
// be read ([UI-5j]).
export async function readImageSize(file: Blob): Promise<ImageSize> {
  let length = Math.min(HEADER_BYTES, file.size);

  for (;;) {
    const read = imageHeaderSize(new Uint8Array(await file.slice(0, length).arrayBuffer()), length >= file.size);

    if ("size" in read) {
      return read.size;
    }

    if ("unreadable" in read) {
      throw new Error("the image's size cannot be read from its file");
    }

    length = Math.min(file.size, length * READ_GROWTH);
  }
}

// `bytes` is the start of the file, `whole` when it is all of it.
export function imageHeaderSize(bytes: Uint8Array, whole: boolean): HeaderRead {
  const short = whole ? UNREADABLE : MORE;

  if (startsWith(bytes, PNG_SIGNATURE)) {
    return pngSize(bytes, short);
  }

  if (startsWith(bytes, GIF_SIGNATURE)) {
    return gifSize(bytes, short);
  }

  if (startsWith(bytes, JPEG_SIGNATURE)) {
    return jpegSize(bytes, short);
  }

  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    return webpSize(bytes, short);
  }

  return bytes.length < 12 && !whole ? MORE : UNREADABLE;
}

// Walks the chunks after IHDR up to the image data, for an eXIf chunk, which comes before it.
function pngSize(bytes: Uint8Array, short: HeaderRead): HeaderRead {
  if (bytes.length < 24) {
    return short;
  }

  if (ascii(bytes, 12, 4) !== "IHDR") {
    return UNREADABLE;
  }

  const width = u32be(bytes, 16);
  const height = u32be(bytes, 20);
  let position = 8 + 8 + u32be(bytes, 8) + 4;

  for (;;) {
    if (position + 8 > bytes.length) {
      return short;
    }

    const length = u32be(bytes, position);
    const type = ascii(bytes, position + 4, 4);

    if (type === "IDAT" || type === "IEND") {
      return sized(width, height);
    }

    if (type === "eXIf") {
      const end = position + 8 + length;

      return end > bytes.length ? short : oriented(width, height, tiffOrientation(bytes.subarray(position + 8, end)));
    }

    position += 8 + length + 4;
  }
}

function gifSize(bytes: Uint8Array, short: HeaderRead): HeaderRead {
  if (bytes.length < 10) {
    return short;
  }

  const version = ascii(bytes, 3, 3);

  return version === "87a" || version === "89a" ? sized(u16le(bytes, 6), u16le(bytes, 8)) : UNREADABLE;
}

// Walks the segments up to the frame header, noting the orientation in an EXIF segment on the way.
function jpegSize(bytes: Uint8Array, short: HeaderRead): HeaderRead {
  let position = 2;
  let orientation: number | null = null;

  for (;;) {
    while (bytes[position] === 0xff && bytes[position + 1] === 0xff) {
      position += 1;
    }

    if (position + 4 > bytes.length) {
      return short;
    }

    if (bytes[position] !== 0xff) {
      return UNREADABLE;
    }

    const marker = bytes[position + 1]!;
    if (isStandaloneMarker(marker)) {
      position += 2;
      continue;
    }

    if (marker === 0xd9 || marker === 0xda) {
      return UNREADABLE;
    }

    const length = u16be(bytes, position + 2);
    if (length < 2) {
      return UNREADABLE;
    }

    if (isFrameMarker(marker)) {
      return position + 9 > bytes.length ? short : oriented(u16be(bytes, position + 7), u16be(bytes, position + 5), orientation);
    }

    const end = position + 2 + length;

    if (marker === 0xe1) {
      if (end > bytes.length) {
        return short;
      }

      orientation = exifOrientation(bytes.subarray(position + 4, end)) ?? orientation;
    }

    position = end;
  }
}

function isStandaloneMarker(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

// A start-of-frame marker: every 0xC0 to 0xCF but DHT (C4), JPG (C8) and DAC (CC).
function isFrameMarker(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function webpSize(bytes: Uint8Array, short: HeaderRead): HeaderRead {
  if (bytes.length < 30) {
    return short;
  }

  switch (ascii(bytes, 12, 4)) {
    case "VP8 ":
      return bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a ? sized(u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff) : UNREADABLE;

    case "VP8L": {
      if (bytes[20] !== 0x2f) {
        return UNREADABLE;
      }

      const packed = u32le(bytes, 21);

      return sized((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1);
    }

    case "VP8X":
      return sized(u24le(bytes, 24) + 1, u24le(bytes, 27) + 1);
  }

  return UNREADABLE;
}

// Orientations 5 to 8 turn the picture a quarter turn, so it is drawn as tall as it is stored wide.
function oriented(width: number, height: number, orientation: number | null): HeaderRead {
  return orientation !== null && orientation >= 5 && orientation <= 8 ? sized(height, width) : sized(width, height);
}

// The orientation tag of a JPEG's APP1 segment, if it is EXIF and has one.
export function exifOrientation(segment: Uint8Array): number | null {
  return ascii(segment, 0, 6) === "Exif\0\0" ? tiffOrientation(segment.subarray(6)) : null;
}

// The orientation tag in the first IFD of TIFF-structured EXIF data, if it has one.
function tiffOrientation(tiff: Uint8Array): number | null {
  const order = ascii(tiff, 0, 2);
  if (tiff.length < 8 || (order !== "II" && order !== "MM")) {
    return null;
  }

  const little = order === "II";
  const u16 = (at: number): number => (little ? u16le(tiff, at) : u16be(tiff, at));
  const ifd = little ? u32le(tiff, 4) : u32be(tiff, 4);
  if (ifd + 2 > tiff.length) {
    return null;
  }

  for (let index = 0; index < u16(ifd); index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > tiff.length) {
      return null;
    }

    if (u16(entry) === EXIF_ORIENTATION_TAG) {
      return u16(entry + 8);
    }
  }

  return null;
}

function sized(width: number, height: number): HeaderRead {
  return width > 0 && height > 0 ? { size: { width, height } } : UNREADABLE;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return bytes.length >= prefix.length && prefix.every((byte, index) => bytes[index] === byte);
}

function ascii(bytes: Uint8Array, at: number, length: number): string {
  return at + length > bytes.length ? "" : String.fromCharCode(...bytes.subarray(at, at + length));
}

function u16be(bytes: Uint8Array, at: number): number {
  return (bytes[at]! << 8) | bytes[at + 1]!;
}

function u16le(bytes: Uint8Array, at: number): number {
  return bytes[at]! | (bytes[at + 1]! << 8);
}

function u24le(bytes: Uint8Array, at: number): number {
  return bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16);
}

function u32be(bytes: Uint8Array, at: number): number {
  return ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
}

function u32le(bytes: Uint8Array, at: number): number {
  return (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0;
}
