package core

import "base:runtime"
import "core:crypto/sha2"
import "core:encoding/hex"
import "core:strings"

SHA256_HEX_LENGTH :: sha2.DIGEST_SIZE_256 * 2
PNG_HEADER_LENGTH :: 24
GIF_HEADER_LENGTH :: 10
GIF_SCREEN_DESCRIPTOR_LENGTH :: 13
GIF_IMAGE_DESCRIPTOR_LENGTH :: 10
GIF_COLOR_TABLE_FLAG :: 0x80
GIF_COLOR_TABLE_SIZE_MASK :: 0x07
GIF_IMAGE_SEPARATOR :: 0x2c
GIF_EXTENSION_INTRODUCER :: 0x21
GIF_TRAILER :: 0x3b
WEBP_CHUNK_HEADER_LENGTH :: 20
WEBP_LOSSY_HEADER_LENGTH :: 30
WEBP_LOSSLESS_HEADER_LENGTH :: 25
WEBP_EXTENDED_HEADER_LENGTH :: 30
JPEG_SEGMENT_HEADER_LENGTH :: 4
JPEG_FRAME_HEADER_LENGTH :: 9
WEBP_LOSSLESS_SIGNATURE :: 0x2f
WEBP_DIMENSION_MASK :: 0x3fff
WEBP_DIMENSION_BITS :: 14

Image_Format :: enum {
	png,
	jpeg,
	webp,
	gif,
}

Image_Info :: struct {
	format: Image_Format,
	width:  int,
	height: int,
}

// Opaque to the core and the web adapter; only the storage adapter knows what it points at.
Image_Reader :: distinct rawptr

Image_Write :: enum {
	stored,
	quota_exceeded,
	failed,
}

Image_Read :: enum {
	found,
	missing,
	failed,
}

Image_Rejection :: enum {
	none,
	too_large,
	unsupported_image,
	quota_exceeded,
	storage_failed,
}

Uploaded_Image :: struct {
	file:      string,
	natural_w: int,
	natural_h: int,
}

image_extension :: proc(format: Image_Format) -> string {
	switch format {
	case .png:
		return "png"

	case .jpeg:
		return "jpg"

	case .webp:
		return "webp"

	case .gif:
		return "gif"
	}

	return ""
}

// A stored image is named by the lowercase hex SHA-256 of its content and a known extension, nothing else.
parse_image_file :: proc(file: string) -> (format: Image_Format, ok: bool) {
	if len(file) < SHA256_HEX_LENGTH + 1 || file[SHA256_HEX_LENGTH] != '.' {
		return {}, false
	}

	for character in transmute([]byte)file[:SHA256_HEX_LENGTH] {
		if !('0' <= character && character <= '9') && !('a' <= character && character <= 'f') {
			return {}, false
		}
	}

	extension := file[SHA256_HEX_LENGTH + 1:]

	for candidate in Image_Format {
		if extension == image_extension(candidate) {
			return candidate, true
		}
	}

	return {}, false
}

sniff_image :: proc(content: []byte) -> (info: Image_Info, ok: bool) {
	switch {
	case has_png_signature(content):
		info = png_info(content) or_return

	case has_gif_signature(content):
		info = gif_info(content) or_return

	case has_jpeg_signature(content):
		info = jpeg_info(content) or_return

	case has_webp_signature(content):
		info = webp_info(content) or_return

	case:
		return {}, false
	}

	return info, info.width > 0 && info.height > 0
}

store_image :: proc(chambers: ^Chambers, chamber_id: string, content: []byte, allocator: runtime.Allocator) -> (uploaded: Uploaded_Image, rejection: Image_Rejection) {
	if rejection = image_size_rejection(chambers, content); rejection != .none {
		return {}, rejection
	}

	info, recognised := sniff_image(content)
	if !recognised {
		return {}, .unsupported_image
	}

	if rejection = image_pixels_rejection(chambers, image_pixel_box(content, info)); rejection != .none {
		return {}, rejection
	}

	file := image_file_name(content, info.format, allocator)

	switch chambers.storage.write_image(chambers.storage.user_data, chamber_id, file, content, chamber_images_quota(chambers)) {
	case .stored:
		return Uploaded_Image{file, info.width, info.height}, .none

	case .quota_exceeded:
		return {}, .quota_exceeded

	case .failed:
		return {}, .storage_failed
	}

	return {}, .storage_failed
}

Pixel_Box :: struct {
	width:  int,
	height: int,
}

// The width and height an upload is counted by ([MEM-1q]): its header's, except for a GIF, whose
// frames may reach past its logical screen. Reads block headers only; no frame is decoded.
image_pixel_box :: proc(content: []byte, info: Image_Info) -> Pixel_Box {
	box := Pixel_Box{info.width, info.height}

	if info.format == .gif {
		widen_to_gif_frames(&box, content)
	}

	return box
}

Image_Source :: struct {
	reader: Image_Reader,
	format: Image_Format,
	size:   int,
}

load_image :: proc(chambers: ^Chambers, chamber_id: string, file: string) -> (source: Image_Source, outcome: Image_Read) {
	format, valid := parse_image_file(file)
	if !valid {
		return {}, .missing
	}

	reader, size, opened := chambers.storage.open_image(chambers.storage.user_data, chamber_id, file)
	if opened != .found {
		return {}, opened
	}

	return Image_Source{reader, format, size}, .found
}

read_image_chunk :: proc(chambers: ^Chambers, source: Image_Source, buffer: []byte) -> (count: int, ok: bool) {
	return chambers.storage.read_image_chunk(source.reader, buffer)
}

release_image :: proc(chambers: ^Chambers, source: Image_Source) {
	chambers.storage.close_image(source.reader)
}

@(private = "file")
image_file_name :: proc(content: []byte, format: Image_Format, allocator: runtime.Allocator) -> string {
	digest: [sha2.DIGEST_SIZE_256]byte
	context_256: sha2.Context_256
	sha2.init_256(&context_256)
	sha2.update(&context_256, content)
	sha2.final(&context_256, digest[:])

	encoded := hex.encode(digest[:], context.temp_allocator)

	return strings.concatenate({string(encoded), ".", image_extension(format)}, allocator)
}

@(private = "file")
has_png_signature :: proc(content: []byte) -> bool {
	return len(content) >= 8 && string(content[:8]) == "\x89PNG\r\n\x1a\n"
}

@(private = "file")
has_gif_signature :: proc(content: []byte) -> bool {
	return len(content) >= 6 && (string(content[:6]) == "GIF87a" || string(content[:6]) == "GIF89a")
}

@(private = "file")
has_jpeg_signature :: proc(content: []byte) -> bool {
	return len(content) >= 3 && content[0] == 0xff && content[1] == 0xd8 && content[2] == 0xff
}

@(private = "file")
has_webp_signature :: proc(content: []byte) -> bool {
	return len(content) >= 12 && string(content[:4]) == "RIFF" && string(content[8:12]) == "WEBP"
}

@(private = "file")
png_info :: proc(content: []byte) -> (info: Image_Info, ok: bool) {
	if len(content) < PNG_HEADER_LENGTH || string(content[12:16]) != "IHDR" {
		return {}, false
	}

	return Image_Info{.png, int(big_endian_u32(content[16:])), int(big_endian_u32(content[20:]))}, true
}

@(private = "file")
gif_info :: proc(content: []byte) -> (info: Image_Info, ok: bool) {
	if len(content) < GIF_HEADER_LENGTH {
		return {}, false
	}

	return Image_Info{.gif, int(little_endian_u16(content[6:])), int(little_endian_u16(content[8:]))}, true
}

// Grows `box` to hold each frame whose image descriptor is whole; a walk that runs out of bytes or
// meets an unknown block ends there.
@(private = "file")
widen_to_gif_frames :: proc(box: ^Pixel_Box, content: []byte) {
	if len(content) < GIF_SCREEN_DESCRIPTOR_LENGTH {
		return
	}

	position := GIF_SCREEN_DESCRIPTOR_LENGTH + gif_color_table_length(content[10])

	for position < len(content) {
		switch content[position] {
		case GIF_IMAGE_SEPARATOR:
			if position + GIF_IMAGE_DESCRIPTOR_LENGTH > len(content) {
				return
			}

			left := int(little_endian_u16(content[position + 1:]))
			top := int(little_endian_u16(content[position + 3:]))
			box.width = max(box.width, left + int(little_endian_u16(content[position + 5:])))
			box.height = max(box.height, top + int(little_endian_u16(content[position + 7:])))

			position += GIF_IMAGE_DESCRIPTOR_LENGTH + gif_color_table_length(content[position + 9])

			// the LZW minimum code size, then the frame's data blocks
			after, closed := skip_gif_sub_blocks(content, position + 1)
			if !closed {
				return
			}

			position = after

		case GIF_EXTENSION_INTRODUCER:
			// the extension's label, then its data blocks
			after, closed := skip_gif_sub_blocks(content, position + 2)
			if !closed {
				return
			}

			position = after

		case:
			return
		}
	}
}

@(private = "file")
gif_color_table_length :: proc(packed: byte) -> int {
	if packed & GIF_COLOR_TABLE_FLAG == 0 {
		return 0
	}

	return 3 << (uint(packed & GIF_COLOR_TABLE_SIZE_MASK) + 1)
}

// The position after the sub-blocks that begin at `position`, which end with a zero-length block.
@(private = "file")
skip_gif_sub_blocks :: proc(content: []byte, position: int) -> (after: int, ok: bool) {
	after = position

	for after < len(content) {
		length := int(content[after])
		after += 1 + length

		if length == 0 {
			return after, true
		}
	}

	return after, false
}

@(private = "file")
jpeg_info :: proc(content: []byte) -> (info: Image_Info, ok: bool) {
	position := 2

	for position + JPEG_SEGMENT_HEADER_LENGTH <= len(content) {
		if content[position] != 0xff {
			return {}, false
		}

		marker := content[position + 1]
		if marker == 0xff {
			position += 1
			continue
		}

		length := int(big_endian_u16(content[position + 2:]))
		if length < 2 {
			return {}, false
		}

		if is_jpeg_frame_marker(marker) {
			if position + 2 + JPEG_FRAME_HEADER_LENGTH > len(content) {
				return {}, false
			}

			height := int(big_endian_u16(content[position + 5:]))
			width := int(big_endian_u16(content[position + 7:]))

			return Image_Info{.jpeg, width, height}, true
		}

		position += 2 + length
	}

	return {}, false
}

@(private = "file")
is_jpeg_frame_marker :: proc(marker: byte) -> bool {
	return (0xc0 <= marker && marker <= 0xcf) && marker != 0xc4 && marker != 0xc8 && marker != 0xcc
}

@(private = "file")
webp_info :: proc(content: []byte) -> (info: Image_Info, ok: bool) {
	if len(content) < WEBP_CHUNK_HEADER_LENGTH {
		return {}, false
	}

	switch string(content[12:16]) {
	case "VP8 ":
		if len(content) < WEBP_LOSSY_HEADER_LENGTH {
			return {}, false
		}

		if content[23] != 0x9d || content[24] != 0x01 || content[25] != 0x2a {
			return {}, false
		}

		width := int(little_endian_u16(content[26:])) & WEBP_DIMENSION_MASK
		height := int(little_endian_u16(content[28:])) & WEBP_DIMENSION_MASK

		return Image_Info{.webp, width, height}, true

	case "VP8L":
		if len(content) < WEBP_LOSSLESS_HEADER_LENGTH || content[20] != WEBP_LOSSLESS_SIGNATURE {
			return {}, false
		}

		packed := u32(content[21]) | u32(content[22]) << 8 | u32(content[23]) << 16 | u32(content[24]) << 24
		width := int(packed & WEBP_DIMENSION_MASK) + 1
		height := int((packed >> WEBP_DIMENSION_BITS) & WEBP_DIMENSION_MASK) + 1

		return Image_Info{.webp, width, height}, true

	case "VP8X":
		if len(content) < WEBP_EXTENDED_HEADER_LENGTH {
			return {}, false
		}

		width := int(content[24]) | int(content[25]) << 8 | int(content[26]) << 16
		height := int(content[27]) | int(content[28]) << 8 | int(content[29]) << 16

		return Image_Info{.webp, width + 1, height + 1}, true
	}

	return {}, false
}

@(private = "file")
big_endian_u32 :: proc(bytes: []byte) -> u32 {
	return u32(bytes[0]) << 24 | u32(bytes[1]) << 16 | u32(bytes[2]) << 8 | u32(bytes[3])
}

@(private = "file")
big_endian_u16 :: proc(bytes: []byte) -> u16 {
	return u16(bytes[0]) << 8 | u16(bytes[1])
}

@(private = "file")
little_endian_u16 :: proc(bytes: []byte) -> u16 {
	return u16(bytes[1]) << 8 | u16(bytes[0])
}
