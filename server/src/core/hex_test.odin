package core

import "core:testing"

@(test)
hex_validation_checks_the_resulting_orientation_and_ratio :: proc(t: ^testing.T) {
	flat := Hex_Props{orientation = .flat, label = "Tile", color = "#d9d2c3"}
	pointy := Hex_Props{orientation = .pointy, label = "Tile", color = "#d9d2c3"}
	object := Object{kind = .hex, w = 40, h = 40 * (HEX_RATIO + 0.5e-9), props = flat}

	testing.expect_value(t, validate_object(object), Op_Rejection.none)
	testing.expect_value(t, validate_object(patched_object(object, {props = pointy})), Op_Rejection.invalid_size)
	testing.expect_value(t, validate_object(patched_object(object, {props = pointy, w = object.h, h = object.w})), Op_Rejection.none)
	testing.expect_value(t, validate_object(patched_object(object, {h = 40 * (HEX_RATIO + 2e-9)})), Op_Rejection.invalid_size)
	testing.expect_value(t, validate_object(patched_object(object, {w = 0})), Op_Rejection.invalid_size)
}
