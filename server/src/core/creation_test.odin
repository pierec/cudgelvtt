package core

import "core:testing"

@(test)
a_free_gate_ignores_any_danake :: proc(t: ^testing.T) {
	storage: Storage_Double
	chambers := test_chambers(&storage, 10)
	gate := creation_gate(.free, "")

	_, without := create_gated_chamber(&chambers, gate, nil, nil, context.temp_allocator)
	_, with := create_gated_chamber(&chambers, gate, nil, "TIN-COIN-7", context.temp_allocator)

	testing.expect_value(t, without, Creation_Rejection.none)
	testing.expect_value(t, with, Creation_Rejection.none)
}

@(test)
the_operators_danake_opens_a_chamber_in_any_grouping :: proc(t: ^testing.T) {
	storage: Storage_Double
	chambers := test_chambers(&storage, 10)
	gate := creation_gate(.danake, "Bone-Coin-7")

	_, missing := create_gated_chamber(&chambers, gate, nil, nil, context.temp_allocator)
	_, wrong := create_gated_chamber(&chambers, gate, nil, "TIN-COIN-7", context.temp_allocator)
	_, empty := create_gated_chamber(&chambers, gate, nil, "", context.temp_allocator)
	_, regrouped := create_gated_chamber(&chambers, gate, nil, " bo nec-oin\t7 ", context.temp_allocator)

	testing.expect_value(t, missing, Creation_Rejection.invalid_danake)
	testing.expect_value(t, wrong, Creation_Rejection.invalid_danake)
	testing.expect_value(t, empty, Creation_Rejection.invalid_danake)
	testing.expect_value(t, regrouped, Creation_Rejection.none)
}

@(test)
a_refused_danake_opens_no_chamber :: proc(t: ^testing.T) {
	storage: Storage_Double
	chambers := test_chambers(&storage, 1)
	gate := creation_gate(.danake, "BONE-COIN-7")

	_, refused := create_gated_chamber(&chambers, gate, nil, "TIN-COIN-7", context.temp_allocator)
	_, opened := create_gated_chamber(&chambers, gate, nil, "BONE-COIN-7", context.temp_allocator)

	testing.expect_value(t, refused, Creation_Rejection.invalid_danake)
	testing.expect_value(t, opened, Creation_Rejection.none)
}

@(test)
an_operators_danake_needs_eight_characters_once_set :: proc(t: ^testing.T) {
	testing.expect(t, operator_danake_valid(.free, ""))
	testing.expect(t, operator_danake_valid(.free, " - "))
	testing.expect(t, !operator_danake_valid(.free, "AB-CD EF-G"))
	testing.expect(t, operator_danake_valid(.free, "AB-CD EF-GH"))

	testing.expect(t, !operator_danake_valid(.danake, ""))
	testing.expect(t, !operator_danake_valid(.danake, "AB-CD EF-G"))
	testing.expect(t, operator_danake_valid(.danake, "AB-CD EF-GH"))
	testing.expect(t, operator_danake_valid(.danake, "żółwiekość"))
}

@(test)
canonical_danakes_fold_case_and_drop_separators :: proc(t: ^testing.T) {
	testing.expect_value(t, canonical_danake("bo nec-oin\n7", context.temp_allocator), "BONECOIN7")
}
