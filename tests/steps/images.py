"""Small image fixtures for upload scenarios."""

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


def gif(width: int, height: int) -> bytes:
    return (
        b"GIF89a"
        + struct.pack("<HH", width, height)
        + b"\x80\x00\x00\x00\x00\x00\xff\xff\xff"
        + b"\x2c\x00\x00\x00\x00"
        + struct.pack("<HH", width, height)
        + b"\x00\x02\x02\x44\x01\x00;"
    )


def jpeg(width: int, height: int) -> bytes:
    """JPEG header-level fixture: SOI, JFIF, SOF0 carrying the size, EOI. Not decodable."""
    app0 = b"\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    sof0 = b"\xff\xc0\x00\x0b\x08" + struct.pack(">HH", height, width) + b"\x01\x01\x11\x00"
    return b"\xff\xd8" + app0 + sof0 + b"\xff\xd9"


def webp(width: int, height: int) -> bytes:
    """WebP header-level fixture: a lossless `VP8L` chunk carrying the size in its header. Not decodable."""
    assert 1 <= width <= 1 << 14 and 1 <= height <= 1 << 14, "VP8L stores each dimension in 14 bits"
    packed = (width - 1) | (height - 1) << 14
    payload = b"\x2f" + struct.pack("<I", packed)
    chunk = b"VP8L" + struct.pack("<I", len(payload)) + payload + b"\x00"
    return b"RIFF" + struct.pack("<I", 4 + len(chunk)) + b"WEBP" + chunk


# `ink` is the board's label ink, `--ink` in the client's look.
COLORS: dict[str, tuple[int, int, int]] = {"red": (255, 0, 0), "ink": (0x17, 0x13, 0x10)}
FORMATS = {"PNG": png, "GIF": gif, "JPEG": jpeg, "WEBP": webp}
CONTENT_TYPES = {"PNG": "image/png", "GIF": "image/gif", "JPEG": "image/jpeg", "WEBP": "image/webp"}


def image_of(format_name: str, width: int, height: int) -> bytes:
    return FORMATS[format_name.upper()](width, height)
