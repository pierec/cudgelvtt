package web

import "core:encoding/json"

// The deepest nesting a valid body reaches: a polygon vertex of an object added in a batch
// ([OPS-12]), one level deeper than in a plain `add`.
BATCHED_OP_DEPTH :: 7
MAX_JSON_DEPTH :: 64
#assert(MAX_JSON_DEPTH >= BATCHED_OP_DEPTH)
JSON_BODY_SPECIFICATION :: json.Specification.JSON

json_within_depth :: proc(body: string, limit := MAX_JSON_DEPTH) -> bool {
	tokenizer := json.make_tokenizer(body, JSON_BODY_SPECIFICATION)
	depth := 0

	for {
		token, err := json.get_token(&tokenizer)

		if token.kind == .EOF {
			return token.offset == len(body)
		}

		if err != .None {
			return false
		}

		#partial switch token.kind {
		case .Open_Bracket, .Open_Brace:
			depth += 1
			if depth > limit {
				return false
			}

		case .Close_Bracket, .Close_Brace:
			depth = max(depth - 1, 0)
		}
	}
}
