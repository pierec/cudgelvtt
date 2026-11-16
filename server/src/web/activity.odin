package web

import "../core"
import "../logfmt"

// Logs what members do, never the obol they present nor their session ([CHAM-3g], [CHAM-4l]).
log_activity :: proc(activity: core.Activity, chamber_id: string, member: core.Peer, previous_name: string) {
	switch activity {
	case .chamber_created:
		logfmt.info("chamber_created", {"id", chamber_id})

	case .member_joined:
		logfmt.info("member_joined", {"id", chamber_id}, {"client_id", member.client_id}, {"name", member.name})

	case .obol_rejected:
		if chamber_id == "" {
			logfmt.warn("obol_rejected")
		} else {
			logfmt.warn("obol_rejected", {"id", chamber_id})
		}

	case .member_present:
		logfmt.info("member_present", {"id", chamber_id}, {"client_id", member.client_id}, {"name", member.name})

	case .member_absent:
		logfmt.info("member_absent", {"id", chamber_id}, {"client_id", member.client_id}, {"name", member.name})

	case .member_renamed:
		logfmt.info("member_renamed", {"id", chamber_id}, {"client_id", member.client_id}, {"name", member.name}, {"old_name", previous_name})
	}
}
