package web

import "core:time"

import "../core"
import "../logfmt"

CHAMBER_SWEEP_INTERVAL :: 250 * time.Millisecond

report_residency :: proc(change: core.Residency_Change, chamber_id: string) {
	log_residency(change, chamber_id)
	count_residency(change)
}

@(private)
log_residency :: proc(change: core.Residency_Change, chamber_id: string) {
	switch change {
	case .loaded:
		logfmt.info("chamber_loaded", {"id", chamber_id})

	case .unloaded:
		logfmt.info("chamber_unloaded", {"id", chamber_id})

	case .evicted:
		logfmt.info("chamber_evicted", {"id", chamber_id})
	}
}
