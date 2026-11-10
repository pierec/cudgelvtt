package core

import "core:math"
import "core:testing"

@(test)
sides_resolve_to_the_addressed_wall_of_each_shape :: proc(t: ^testing.T) {
	cases := []struct {
		shape:    Shape,
		side:     Compass,
		expected: Point,
	} {
		{.rect, .N, {10, 0}},
		{.rect, .NE, {40, 5}},
		{.rect, .SE, {30, 20}},
		{.rect, .SW, {0, 15}},
		{.rect, .NW, {10, 0}},
		{.triangle, .E, {25, 5}},
		{.triangle, .SW, {30, 20}},
		{.triangle, .W, {5, 15}},
		{.hex, .N, {15, 0}},
		{.hex, .NE, {32.5, 2.5}},
		{.hex, .E, {37.5, 12.5}},
		{.hex, .S, {25, 20}},
		{.hex, .SW, {7.5, 17.5}},
		{.hex, .NW, {2.5, 7.5}},
		{.ellipse, .N, {20, 0}},
		{.ellipse, .NE, {34.142, 2.929}},
		{.ellipse, .E, {40, 10}},
		{.ellipse, .SW, {5.858, 17.071}},
	}

	for entry in cases {
		resolved := wall_point(entry.shape, 40, 20, entry.side, 0.25)
		near := math.abs(resolved.x - entry.expected.x) < 0.001 && math.abs(resolved.y - entry.expected.y) < 0.001
		testing.expectf(t, near, "%v %v resolved to %v, expected %v", entry.shape, entry.side, resolved, entry.expected)
	}
}
