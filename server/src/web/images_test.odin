package web

import "core:testing"

@(test)
an_uploaded_image_is_tagged_by_its_hash_name :: proc(t: ^testing.T) {
	file := "4b7cbf513930bb477ad95c248abb72d57f5272a8267bc39892b56fd1f2b04f1a.png"
	etag := image_entity_tag(file, context.temp_allocator)

	testing.expect_value(t, etag, `"4b7cbf513930bb477ad95c248abb72d57f5272a8267bc39892b56fd1f2b04f1a"`)
	testing.expect(t, if_none_match_matches(etag, etag))
	testing.expect(t, !if_none_match_matches(`"0000000000000000000000000000000000000000000000000000000000000000"`, etag))
}
