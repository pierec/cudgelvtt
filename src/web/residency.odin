package web

import "core:fmt"
import "core:nbio"
import "core:time"

import "../core"

CHAMBER_SWEEP_INTERVAL :: 250 * time.Millisecond

// Chamber ids are canonical codes from the core's alphabet, so they are logged bare.
log_residency :: proc(change: core.Residency_Change, chamber_id: string) {
	switch change {
	case .loaded:
		fmt.printfln("event=chamber_loaded id=%s", chamber_id)

	case .unloaded:
		fmt.printfln("event=chamber_unloaded id=%s", chamber_id)

	case .evicted:
		fmt.printfln("event=chamber_evicted id=%s", chamber_id)
	}
}

@(private)
schedule_chamber_sweep :: proc(state: ^Web_State) {
	nbio.timeout_poly(CHAMBER_SWEEP_INTERVAL, state, on_chamber_sweep)
}

@(private = "file")
on_chamber_sweep :: proc(_: ^nbio.Operation, state: ^Web_State) {
	core.sweep_chambers(state.chambers)

	schedule_chamber_sweep(state)
}
