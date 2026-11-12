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
	}

	for entry in cases {
		resolved := wall_point(entry.shape, 40, 20, entry.side, 0.25)
		near := math.abs(resolved.x - entry.expected.x) < 0.001 && math.abs(resolved.y - entry.expected.y) < 0.001
		testing.expectf(t, near, "%v %v resolved to %v, expected %v", entry.shape, entry.side, resolved, entry.expected)
	}
}

@(test)
ellipse_points_resolve_by_angle_whatever_the_side :: proc(t: ^testing.T) {
	cases := []struct {
		side:     Compass,
		at:       f64,
		expected: Point,
	} {
		{.N, 0, {20, 0}},
		{.NE, 0.125, {34.142, 2.929}},
		{.E, 0.25, {40, 10}},
		{.SW, 0.625, {5.858, 17.071}},
		{.NE, 0.1, {31.756, 1.910}},
		{.S, 0, {20, 0}},
		{.N, 1, {20, 0}},
	}

	for entry in cases {
		resolved := wall_point(.ellipse, 40, 20, entry.side, entry.at)
		near := math.abs(resolved.x - entry.expected.x) < 0.001 && math.abs(resolved.y - entry.expected.y) < 0.001
		testing.expectf(t, near, "%v at %v resolved to %v, expected %v", entry.side, entry.at, resolved, entry.expected)
	}
}
