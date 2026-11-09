package main

import "core:crypto"
import "core:fmt"
import "core:net"
import "core:os"

import "core"
import "store"
import "web"

DEFAULT_CONFIG_PATH :: "cudgelvtt.conf"

main :: proc() {
	config := load_config()

	address := net.parse_address(config.listen_host)
	if address == nil {
		exit_config_error({"listen.host", .invalid_value})
	}

	chamber_store: store.Store
	store.store_init(&chamber_store, config.data_dir)

	chambers: core.Chambers
	if !core.chambers_init(&chambers, store.storage_port(&chamber_store), config.quotas, crypto.rand_bytes) {
		exit_with("cudgelvtt: cannot read the data directory %q", config.data_dir)
	}

	endpoint := net.Endpoint{address, config.listen_port}
	if err := web.serve(&chambers, config.public_base_url, endpoint); err != nil {
		exit_with("cudgelvtt: cannot listen on %s:%d: %v", config.listen_host, config.listen_port, err)
	}
}

load_config :: proc() -> Config {
	config := config_default()

	if text, found := read_config_file(config_path()); found {
		if failure := config_apply_text(&config, text); failure.problem != .none {
			exit_config_error(failure)
		}
	}

	for entry in CONFIG_KEYS {
		value, found := os.lookup_env(config_env_name(entry.name), context.allocator)

		if found {
			if failure := config_set(&config, entry.name, value); failure.problem != .none {
				exit_config_error(failure)
			}
		}
	}

	return config
}

config_path :: proc() -> string {
	path := DEFAULT_CONFIG_PATH
	args := os.args[1:]

	for index := 0; index < len(args); index += 1 {
		if args[index] != "--config" {
			exit_with("cudgelvtt: unknown argument %q", args[index])
		}

		if index + 1 == len(args) {
			exit_with("cudgelvtt: --config needs a path")
		}

		index += 1
		path = args[index]
	}

	return path
}

read_config_file :: proc(path: string) -> (text: string, found: bool) {
	data, err := os.read_entire_file(path, context.allocator)

	if err == os.General_Error.Not_Exist {
		return "", false
	}

	if err != nil {
		exit_with("cudgelvtt: cannot read config file %q: %v", path, err)
	}

	return string(data), true
}

exit_config_error :: proc(failure: Config_Error) -> ! {
	if failure.problem == .unknown_key {
		exit_with("cudgelvtt: unknown config key %q", failure.key)
	}

	exit_with("cudgelvtt: invalid value for config key %q", failure.key)
}

exit_with :: proc(format: string, args: ..any) -> ! {
	fmt.eprintfln(format, ..args)
	os.exit(1)
}
