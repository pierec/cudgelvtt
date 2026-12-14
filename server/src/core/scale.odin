package core

import "base:runtime"
import "core:strings"

MAX_SCALE_UNIT_LENGTH :: 16

// One square, or one step between neighbouring hex centres, is worth `amount` of `unit` ([SCALE-1]).
Scale :: struct {
	amount: f64,
	unit:   string,
}

// [SCALE-6]: a scale's unit is trimmed before it is checked and stored.
@(private)
trimmed_scale :: proc(scale: Maybe(Scale)) -> Maybe(Scale) {
	carried, is_carried := scale.?
	if !is_carried {
		return nil
	}

	return Scale{amount = carried.amount, unit = strings.trim_space(carried.unit)}
}

// [SCALE-7]: a positive amount, and a unit of 1 to 16 characters that a chamber name could hold. No
// scale at all is valid: an unset chamber scale, or a frame that sets none.
@(private)
valid_scale :: proc(scale: Maybe(Scale)) -> bool {
	carried, is_carried := scale.?
	if !is_carried {
		return true
	}

	_, unit_ok := trimmed_within(carried.unit, MAX_SCALE_UNIT_LENGTH)

	return unit_ok && carried.amount > 0
}

@(private)
clone_scale :: proc(scale: Maybe(Scale), allocator: runtime.Allocator) -> Maybe(Scale) {
	carried, is_carried := scale.?
	if !is_carried {
		return nil
	}

	return Scale{amount = carried.amount, unit = strings.clone(carried.unit, allocator)}
}

@(private)
free_scale :: proc(scale: Maybe(Scale), allocator: runtime.Allocator) {
	if carried, is_carried := scale.?; is_carried {
		delete(carried.unit, allocator)
	}
}

@(private)
replace_scale :: proc(held: ^Maybe(Scale), scale: Maybe(Scale), allocator: runtime.Allocator) {
	free_scale(held^, allocator)
	held^ = clone_scale(scale, allocator)
}
