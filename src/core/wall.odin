package core

import "core:math"

Point :: struct {
	x, y: f64,
}

// The point a side and `t` address on a room's outline, relative to the room's anchor ([ROOM-10]).
wall_point :: proc(shape: Shape, w, h: f64, side: Compass, t: f64) -> Point {
	if shape == .ellipse {
		return ellipse_side_point(w, h, side)
	}

	a, b := wall_ends(shape, w, h, side)

	return Point{a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)}
}

// The clockwise ends `A → B` of the wall a side addresses on an outline with straight walls ([ROOM-10b], [ROOM-10c]).
@(private = "file")
wall_ends :: proc(shape: Shape, w, h: f64, side: Compass) -> (a, b: Point) {
	#partial switch shape {
	case .triangle:
		apex, right, left := Point{w / 2, 0}, Point{w, h}, Point{0, h}

		switch side {
		case .N, .NE, .E:
			return apex, right

		case .SE, .S, .SW:
			return right, left

		case .W, .NW:
			return left, apex
		}

	case .hex:
		top_left, top_right, right := Point{w / 4, 0}, Point{3 * w / 4, 0}, Point{w, h / 2}
		bottom_right, bottom_left, left := Point{3 * w / 4, h}, Point{w / 4, h}, Point{0, h / 2}

		switch side {
		case .N:
			return top_left, top_right

		case .NE:
			return top_right, right

		case .E, .SE:
			return right, bottom_right

		case .S:
			return bottom_right, bottom_left

		case .SW:
			return bottom_left, left

		case .W, .NW:
			return left, top_left
		}
	}

	top_left, top_right, bottom_right, bottom_left := Point{0, 0}, Point{w, 0}, Point{w, h}, Point{0, h}

	switch side {
	case .N, .NW:
		return top_left, top_right

	case .NE, .E:
		return top_right, bottom_right

	case .SE, .S:
		return bottom_right, bottom_left

	case .SW, .W:
		return bottom_left, top_left
	}

	return {}, {}
}

// On an ellipse a side is a fixed point at its compass angle, N = 0° clockwise ([ROOM-10d]).
@(private = "file")
ellipse_side_point :: proc(w, h: f64, side: Compass) -> Point {
	theta := f64(side) * math.PI / 4

	return Point{w / 2 + (w / 2) * math.sin(theta), h / 2 - (h / 2) * math.cos(theta)}
}
