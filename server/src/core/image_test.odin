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

@(test)
a_gif_frame_beyond_the_screen_widens_the_counted_box :: proc(t: ^testing.T) {
	content := gif_with_frames(100, 100, {{0, 0, 100, 100}, {50, 20, 60, 100}})

	info, _ := sniff_image(content)

	testing.expect_value(t, info, Image_Info{.gif, 100, 100})
	testing.expect_value(t, image_pixel_box(content, info), Pixel_Box{110, 120})
}

@(test)
a_gif_walk_steps_over_color_tables_and_extensions :: proc(t: ^testing.T) {
	content := make([dynamic]byte, context.temp_allocator)
	append(&content, "GIF89a")
	append(&content, 10, 0, 10, 0, 0x81, 0, 0)
	append(&content, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12)
	append(&content, 0x21, 0xf9, 4, 0, 0, 0, 0, 0)
	append(&content, 0x2c, 0, 0, 0, 0, 30, 0, 5, 0, 0x80, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 2, 2, 0x44, 0x01, 0)
	append(&content, 0x3b)

	info, _ := sniff_image(content[:])

	testing.expect_value(t, image_pixel_box(content[:], info), Pixel_Box{30, 10})
}

@(test)
a_truncated_gif_counts_the_frames_found_before_it_ends :: proc(t: ^testing.T) {
	whole := gif_with_frames(10, 10, {{0, 0, 20, 10}, {0, 0, 40, 10}})
	first_frame_only := whole[:13 + 10 + 6 + 5]

	info, _ := sniff_image(first_frame_only)

	testing.expect_value(t, image_pixel_box(first_frame_only, info), Pixel_Box{20, 10})
}

@(test)
only_a_gif_is_counted_beyond_its_header :: proc(t: ^testing.T) {
	png := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 0, 1, 44, 0, 0, 0, 200}

	info, _ := sniff_image(png)

	testing.expect_value(t, image_pixel_box(png, info), Pixel_Box{300, 200})
}

@(private = "file")
gif_with_frames :: proc(screen_w, screen_h: u16, frames: [][4]u16) -> []byte {
	content := make([dynamic]byte, context.temp_allocator)
	append(&content, "GIF89a")
	append(&content, byte(screen_w), byte(screen_w >> 8), byte(screen_h), byte(screen_h >> 8), 0, 0, 0)

	for frame in frames {
		append(&content, 0x2c, byte(frame[0]), byte(frame[0] >> 8), byte(frame[1]), byte(frame[1] >> 8))
		append(&content, byte(frame[2]), byte(frame[2] >> 8), byte(frame[3]), byte(frame[3] >> 8))
		append(&content, 0, 2, 2, 0x44, 0x01, 0)
	}

	append(&content, 0x3b)

	return content[:]
}

@(private = "file")
joined :: proc(parts: ..string) -> string {
	return strings.concatenate(parts, context.temp_allocator)
}
