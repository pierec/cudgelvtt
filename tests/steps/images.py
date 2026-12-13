"""Small image fixtures for upload scenarios."""

import base64
import hashlib
import struct
import zlib


def _png_chunk(kind: bytes, payload: bytes) -> bytes:
    body = kind + payload
    return struct.pack(">I", len(payload)) + body + struct.pack(">I", zlib.crc32(body))


def png(width: int, height: int, seed: int = 0) -> bytes:
    """A valid grayscale PNG; `seed` varies the pixel content so the bytes differ."""
    row = b"\x00" + bytes((seed + x) % 256 for x in range(width))
    raw = row * height
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
        + _png_chunk(b"IDAT", zlib.compress(raw))
        + _png_chunk(b"IEND", b"")
    )


def png_solid(width: int, height: int, rgb: tuple[int, int, int]) -> bytes:
    """A valid RGB PNG filled with one color."""
    row = b"\x00" + bytes(rgb) * width
    raw = row * height
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + _png_chunk(b"IDAT", zlib.compress(raw))
        + _png_chunk(b"IEND", b"")
    )


def png_of_size(byte_count: int, seed: int = 0) -> bytes:
    """A valid PNG of exactly `byte_count` bytes, padded with an ancillary text chunk."""
    base = png(8, 8, seed)
    padding = byte_count - len(base) - 12
    assert padding >= 0, f"cannot build a PNG of {byte_count} bytes"
    filler = hashlib.sha256(str(seed).encode()).hexdigest().encode()
    payload = (b"k\x00" + (filler * (padding // len(filler) + 1)))[:padding]
    return base[:-12] + _png_chunk(b"tEXt", payload) + base[-12:]


def png_header(width: int, height: int) -> bytes:
    """A PNG that stops after its IHDR chunk: it declares a size and holds no pixels."""
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))


def gif(width: int, height: int) -> bytes:
    return gif_frames(width, height, [(0, 0, width, height)])


def gif_frames(screen_w: int, screen_h: int, frames: list[tuple[int, int, int, int]]) -> bytes:
    """A GIF with a `screen_w` by `screen_h` logical screen and one image descriptor per `(x, y, w, h)` frame."""
    descriptors = b"".join(b"\x2c" + struct.pack("<HHHH", x, y, w, h) + b"\x00\x02\x02\x44\x01\x00" for x, y, w, h in frames)
    return b"GIF89a" + struct.pack("<HH", screen_w, screen_h) + b"\x80\x00\x00\x00\x00\x00\xff\xff\xff" + descriptors + b";"


def jpeg(width: int, height: int) -> bytes:
    """JPEG header-level fixture: SOI, JFIF, SOF0 carrying the size, EOI. Not decodable."""
    app0 = b"\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    sof0 = b"\xff\xc0\x00\x0b\x08" + struct.pack(">HH", height, width) + b"\x01\x01\x11\x00"
    return b"\xff\xd8" + app0 + sof0 + b"\xff\xd9"


def _exif_turned(byte_order: bytes) -> bytes:
    """A TIFF block whose only IFD0 entry is an Orientation of 6, a quarter turn clockwise."""
    pack = "<" if byte_order == b"II" else ">"
    header = byte_order + struct.pack(f"{pack}HI", 42, 8)
    entry = struct.pack(f"{pack}HHIHH", 0x0112, 3, 1, 6, 0)
    return header + struct.pack(f"{pack}H", 1) + entry + struct.pack(f"{pack}I", 0)


def jpeg_turned(width: int, height: int) -> bytes:
    """The `jpeg` fixture with an EXIF segment turning it a quarter turn: it is drawn `height` wide. Not decodable."""
    payload = b"Exif\x00\x00" + _exif_turned(b"II")
    app1 = b"\xff\xe1" + struct.pack(">H", len(payload) + 2) + payload
    plain = jpeg(width, height)
    return plain[:2] + app1 + plain[2:]


def png_turned(width: int, height: int) -> bytes:
    """A valid PNG with an `eXIf` chunk turning it a quarter turn: it is drawn `height` wide."""
    plain = png(width, height)
    after_header = 8 + 12 + 13
    return plain[:after_header] + _png_chunk(b"eXIf", _exif_turned(b"MM")) + plain[after_header:]


TURNED_FORMATS = {"JPEG": (jpeg_turned, "image/jpeg", "turned.jpg"), "PNG": (png_turned, "image/png", "turned.png")}


# Files a drop or paste carries that the board cannot add ([UI-5o], [UI-5j]): content, file name and declared type.
SVG_DRAWING = b'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>'
HEIC_PHOTO = struct.pack(">I", 24) + b"ftypheic" + struct.pack(">I", 0) + b"mif1heic"
PDF_DOCUMENT = b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n"
OTHER_FILES: dict[str, tuple[bytes, str, str]] = {
    "an SVG drawing": (SVG_DRAWING, "drawing.svg", "image/svg+xml"),
    "a HEIC photo": (HEIC_PHOTO, "photo.heic", "image/heic"),
    "a PDF document": (PDF_DOCUMENT, "notes.pdf", "application/pdf"),
    "a text file named map.png": (b"These are the notes for the cellar, not a picture.\n", "map.png", "image/png"),
}


def webp(width: int, height: int) -> bytes:
    """WebP header-level fixture: a lossless `VP8L` chunk carrying the size in its header. Not decodable."""
    assert 1 <= width <= 1 << 14 and 1 <= height <= 1 << 14, "VP8L stores each dimension in 14 bits"
    packed = (width - 1) | (height - 1) << 14
    payload = b"\x2f" + struct.pack("<I", packed)
    chunk = b"VP8L" + struct.pack("<I", len(payload)) + payload + b"\x00"
    return b"RIFF" + struct.pack("<I", 4 + len(chunk)) + b"WEBP" + chunk


# Valid 64 by 64 GIFs, pre-generated with no runtime imaging dependency. Durations are in milliseconds;
# a missing loop extension plays once and loop=1 plays the initial sequence plus one repeat.
_GIF_FIXTURES: dict[str, str] = {
    "infinite 200 ms red-green-blue": (
        "R0lGODlhQABAAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQIFAAAACwAAAAAQABAAAAIaQABCBxIsKDBgwgT"
        "KlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3K"
        "tKnTp1CjSp1KtarVq1izagUQEAAh+QQIFAAAACwAAAAAQABAAIEA/wAAAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxI"
        "saLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarV"
        "q1izagUQEAAh+QQIFAAAACwAAAAAQABAAIEAAP8AAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPH"
        "jyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izagUQEAA7"
    ),
    "finite 1000 ms red-blue": (
        "R0lGODlhQABAAIEAAP8AAAAAAAAAAAAAACH5BAhkAAAALAAAAABAAEAAAAhpAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWLGDNq"
        "3Mixo8ePIEOKHEmypMmTKFOqXMmypcuXMGPKnEmzps2bOHPq3Mmzp8+fQIMKHUq0qNGjSJMqXcq0qdOnUKNKnUq1qtWrWLNqBRAQ"
        "ACH5BAhkAAAALAAAAABAAEAAgQAA/wAAAAAAAAAAAAhpAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWLGDNq3Mixo8ePIEOKHEmy"
        "pMmTKFOqXMmypcuXMGPKnEmzps2bOHPq3Mmzp8+fQIMKHUq0qNGjSJMqXcq0qdOnUKNKnUq1qtWrWLNqBRAQADs="
    ),
    "unequal-duration red-green-blue": (
        "R0lGODlhQABAAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQIMgAAACwAAAAAQABAAAAIaQABCBxIsKDBgwgT"
        "KlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3K"
        "tKnTp1CjSp1KtarVq1izagUQEAAh+QQIZAAAACwAAAAAQABAAIEA/wAAAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxI"
        "saLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarV"
        "q1izagUQEAAh+QQICgAAACwAAAAAQABAAIEAAP8AAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPH"
        "jyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izagUQEAA7"
    ),
    "10 ms red-green-blue": (
        "R0lGODlhQABAAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQIAQAAACwAAAAAQABAAAAIaQABCBxIsKDBgwgT"
        "KlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3K"
        "tKnTp1CjSp1KtarVq1izagUQEAAh+QQIAQAAACwAAAAAQABAAIEA/wAAAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxI"
        "saLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarV"
        "q1izagUQEAAh+QQIAQAAACwAAAAAQABAAIEAAP8AAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPH"
        "jyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izagUQEAA7"
    ),
    "finite 100 ms red-green-blue with one repeat": (
        "R0lGODlhQABAAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEBAAAh+QQICgAAACwAAAAAQABAAAAIaQABCBxIsKDBgwgT"
        "KlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3K"
        "tKnTp1CjSp1KtarVq1izagUQEAAh+QQICgAAACwAAAAAQABAAIEA/wAAAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxI"
        "saLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarV"
        "q1izagUQEAAh+QQICgAAACwAAAAAQABAAIEAAP8AAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPH"
        "jyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izagUQEAA7"
    ),
    "single-frame red": (
        "R0lGODdhQABAAIEAAP8AAAAAAAAAAAAAACwAAAAAQABAAEAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBD"
        "ihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izagUQEAA7"
    ),
    "long-first-frame red-green-blue": (
        "R0lGODlhQABAAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQIyAAAACwAAAAAQABAAAAIaQABCBxIsKDBgwgT"
        "KlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3K"
        "tKnTp1CjSp1KtarVq1izagUQEAAh+QQIyAAAACwAAAAAQABAAIEA/wAAAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxI"
        "saLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarV"
        "q1izagUQEAAh+QQICgAAACwAAAAAQABAAIEAAP8AAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPH"
        "jyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izagUQEAA7"
    ),
    "hidden-page red-green-blue": (
        "R0lGODlhQABAAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQILAEAACwAAAAAQABAAAAIaQABCBxIsKDBgwgT"
        "KlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3K"
        "tKnTp1CjSp1KtarVq1izagUQEAAh+QQIMgAAACwAAAAAQABAAIEA/wAAAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxI"
        "saLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarV"
        "q1izagUQEAAh+QQICgAAACwAAAAAQABAAIEAAP8AAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPH"
        "jyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izagUQEAA7"
    ),
    "100 ms red-green-blue": (
        "R0lGODlhQABAAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQICgAAACwAAAAAQABAAAAIaQABCBxIsKDBgwgT"
        "KlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3K"
        "tKnTp1CjSp1KtarVq1izagUQEAAh+QQICgAAACwAAAAAQABAAIEA/wAAAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxI"
        "saLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarV"
        "q1izagUQEAAh+QQICgAAACwAAAAAQABAAIEAAP8AAAAAAAAAAAAIaQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPH"
        "jyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izagUQEAA7"
    ),
}


GIF_FIXTURE_NAMES = tuple(_GIF_FIXTURES)


def gif_fixture(name: str) -> bytes:
    return base64.b64decode(_GIF_FIXTURES[name])


# `ink` is the board's label ink, `--ink` in the client's look.
COLORS: dict[str, tuple[int, int, int]] = {"red": (255, 0, 0), "green": (0, 255, 0), "blue": (0, 0, 255), "ink": (0x17, 0x13, 0x10)}
FORMATS = {"PNG": png, "GIF": gif, "JPEG": jpeg, "WEBP": webp}
CONTENT_TYPES = {"PNG": "image/png", "GIF": "image/gif", "JPEG": "image/jpeg", "WEBP": "image/webp"}


def image_of(format_name: str, width: int, height: int) -> bytes:
    return FORMATS[format_name.upper()](width, height)
