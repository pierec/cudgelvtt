package core

import "core:strings"
import "core:testing"

@(test)
a_png_reports_its_header_size :: proc(t: ^testing.T) {
	content := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 0, 1, 44, 0, 0, 0, 200}

	info, ok := sniff_image(content)

	testing.expect(t, ok)
	testing.expect_value(t, info, Image_Info{.png, 300, 200})
}

@(test)
a_gif_reports_its_logical_screen_size :: proc(t: ^testing.T) {
	info, ok := sniff_image([]byte{'G', 'I', 'F', '8', '9', 'a', 44, 1, 200, 0})

	testing.expect(t, ok)
	testing.expect_value(t, info, Image_Info{.gif, 300, 200})
}

@(test)
text_named_like_an_image_is_not_one :: proc(t: ^testing.T) {
	_, ok := sniff_image(transmute([]byte)string("just some words, nothing to see"))

	testing.expect(t, !ok)
}

@(test)
a_truncated_header_is_not_an_image :: proc(t: ^testing.T) {
	_, png_ok := sniff_image([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0, 0})
	_, jpeg_ok := sniff_image([]byte{0xff, 0xd8, 0xff})
	_, webp_ok := sniff_image(transmute([]byte)string("RIFF\x00\x00\x00\x00WEBPVP8L"))

	testing.expect(t, !png_ok)
	testing.expect(t, !jpeg_ok)
	testing.expect(t, !webp_ok)
}

@(test)
a_zero_sized_image_is_refused :: proc(t: ^testing.T) {
	_, ok := sniff_image([]byte{'G', 'I', 'F', '8', '9', 'a', 0, 0, 0, 0})

	testing.expect(t, !ok)
}

@(test)
only_a_hash_and_known_extension_names_an_image :: proc(t: ^testing.T) {
	hash := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

	_, png_ok := parse_image_file(joined(hash, ".png"))
	_, jpg_ok := parse_image_file(joined(hash, ".jpg"))
	_, upper_ok := parse_image_file(joined("0123456789ABCDEF0123456789abcdef0123456789abcdef0123456789abcdef", ".png"))
	_, unknown_ok := parse_image_file(joined(hash, ".svg"))
	_, bare_ok := parse_image_file(hash)
	_, traversal_ok := parse_image_file("../chamber.db")
	_, staging_ok := parse_image_file(joined(".staging-", hash, ".png"))

	testing.expect(t, png_ok)
	testing.expect(t, jpg_ok)
	testing.expect(t, !upper_ok)
	testing.expect(t, !unknown_ok)
	testing.expect(t, !bare_ok)
	testing.expect(t, !traversal_ok)
	testing.expect(t, !staging_ok)
}

@(private = "file")
joined :: proc(parts: ..string) -> string {
	return strings.concatenate(parts, context.temp_allocator)
}
