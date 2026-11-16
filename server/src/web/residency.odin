package web

import "core:time"

import "../core"
import "../logfmt"

CHAMBER_SWEEP_INTERVAL :: 250 * time.Millisecond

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
