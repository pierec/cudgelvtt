/**
 * Enforce the cudgelvtt contract rules for pi agents.
 *
 * Approved spec/scenario files are committed by tools/contract_commit.py
 * through a one-shot marker. Raw `--no-verify`, a hand-set marker, or a
 * changed core.hooksPath is denied.
 *
 * Every change happens in a linked worktree on its own branch: edits to
 * tracked paths and commits in the main checkout, or in any worktree on main,
 * are denied. Git-ignored paths such as out/ stay writable.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const CONTRACT_ENV = "CUDGEL_CONTRACT_COMMIT";
const WORKTREE_REASON =
	"The main checkout stays on main. Create a worktree: " +
	"git worktree add -b <type>/<slug> ../cudgelvtt-<slug> main, then work there.";
const COMMITTING_SUBCOMMANDS = new Set(["commit", "cherry-pick", "revert", "am"]);

const GLOBAL_VALUE_OPTIONS = new Set([
	"-c", "-C", "--config-env", "--exec-path", "--git-dir", "--work-tree", "--namespace", "--super-prefix",
]);
const GLOBAL_PREFIX_OPTIONS = [
	"--config-env=", "--exec-path=", "--git-dir=", "--work-tree=", "--namespace=", "--super-prefix=",
];
const COMMIT_VALUE_OPTIONS = new Set(["m", "F", "C", "e", "t", "u"]);
const COMMIT_LONG_VALUE_OPTIONS = new Set([
	"--message", "--file", "--author", "--date", "--template", "--cleanup", "--edit", "--fixup", "--squash",
]);

function shellTokens(command: string): string[][] {
	const commands: string[][] = [];
	let current: string[] = [];
	let value = "";
	let quote: "'" | '"' | undefined;
	let started = false;

	const pushToken = () => {
		if (started) current.push(value);
		value = "";
		started = false;
	};
	const pushCommand = () => {
		pushToken();
		if (current.length > 0) commands.push(current);
		current = [];
	};

	for (let i = 0; i < command.length; i += 1) {
		const char = command[i];
		if (quote) {
			if (char === "\\" && quote === '"' && i + 1 < command.length) {
				value += command[i + 1];
				i += 1;
			} else if (char === quote) {
				quote = undefined;
			} else {
				value += char;
			}
			continue;
		}
		if (char === "\\" && i + 1 < command.length) {
			value += command[i + 1];
			started = true;
			i += 1;
		} else if (char === "'" || char === '"') {
			quote = char;
			started = true;
		} else if (/\s/.test(char)) {
			pushToken();
		} else if (char === ";" || char === "|" || (char === "&" && command[i + 1] === "&") ||
			(char === "|" && command[i + 1] === "|")) {
			pushCommand();
			if ((char === "&" && command[i + 1] === "&") || (char === "|" && command[i + 1] === "|")) i += 1;
		} else {
			value += char;
			started = true;
		}
	}
	pushCommand();
	return commands;
}

function isGit(program: string): boolean {
	const name = program.slice(program.lastIndexOf("/") + 1);
	return name === "git" || name === "git.exe";
}

function envPrefixAllowsGit(prefix: string[]): boolean {
	return prefix.every((token) =>
		/^[A-Za-z_][A-Za-z0-9_]*=/.test(token) || token === "env" || token === "command" || token === "sudo");
}

function globalGitOptions(args: string[]): string[] {
	const global: string[] = [];
	let index = 0;
	while (index < args.length) {
		const value = args[index];
		if (value === "--") {
			index += 1;
			break;
		}
		if (GLOBAL_VALUE_OPTIONS.has(value)) {
			global.push(value);
			if (index + 1 < args.length) global.push(args[index + 1]);
			index += 2;
			continue;
		}
		if (GLOBAL_PREFIX_OPTIONS.some((option) => value.startsWith(option))) {
			global.push(value);
			index += 1;
			continue;
		}
		if (/^-[^-\s]+$/.test(value)) {
			global.push(value);
			index += 1;
			continue;
		}
		break;
	}
	return global;
}

function setsHooksPath(global: string[]): boolean {
	for (let index = 0; index < global.length; index += 1) {
		const value = global[index];
		const next = global[index + 1] ?? "";
		if (value === "-c" || value === "--config-env") {
			if (next.split("=", 1)[0] === "core.hooksPath") return true;
		}
		if (value.startsWith("--config-env=core.hooksPath=")) return true;
	}
	return false;
}

function configChangesHooksPath(args: string[]): boolean {
	if (!args.includes("core.hooksPath")) return false;
	return args.some((value) => value.startsWith("--unset") || (value !== "core.hooksPath" && !value.startsWith("-")));
}

function commitSkipsHooks(args: string[]): boolean {
	for (let index = 0; index < args.length; index += 1) {
		const value = args[index];
		if (value === "--") return false;
		if (value.startsWith("--no-verify")) return true;
		if (COMMIT_LONG_VALUE_OPTIONS.has(value)) {
			index += 1;
			continue;
		}
		if (!value.startsWith("-") || value.startsWith("--")) continue;

		const flags = value.slice(1);
		for (let position = 0; position < flags.length; position += 1) {
			const flag = flags[position];
			if (flag === "n") return true;
			if (COMMIT_VALUE_OPTIONS.has(flag)) {
				if (position === flags.length - 1) index += 1;
				break;
			}
		}
	}
	return false;
}

function git(dir: string, args: string[]): string[] | undefined {
	try {
		return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
			.split("\n")
			.filter((line) => line.length > 0);
	} catch {
		return undefined;
	}
}

function existingDir(path: string): string | undefined {
	let candidate = path;
	for (;;) {
		if (existsSync(candidate) && statSync(candidate).isDirectory()) return candidate;
		const parent = dirname(candidate);
		if (parent === candidate) return undefined;
		candidate = parent;
	}
}

function onMainCheckout(dir: string, repository: string): boolean {
	const lines = git(dir, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--abbrev-ref", "HEAD"]);
	if (!lines || lines.length < 3) return false;

	const [gitDir, common, branch] = lines;
	if (common !== repository) return false;
	return gitDir === common || branch === "main";
}

function repositoryOf(cwd: string): string | undefined {
	return git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"])?.[0];
}

function editOnMain(path: string, cwd: string): boolean {
	const repository = repositoryOf(cwd);
	const dir = existingDir(path);
	if (!repository || !dir || !onMainCheckout(dir, repository)) return false;
	return spawnSync("git", ["-C", dir, "check-ignore", "-q", path]).status !== 0;
}

function commitDirOnMain(dir: string, cwd: string): boolean {
	const repository = repositoryOf(cwd);
	const existing = existingDir(dir);
	return !!repository && !!existing && onMainCheckout(existing, repository);
}

function gitDirectory(global: string[], dir: string): string {
	for (let index = 0; index < global.length; index += 1) {
		if (global[index] === "-C" && index + 1 < global.length) dir = resolvePath(global[index + 1], dir);
	}
	return dir;
}

function bashViolation(command: string, cwd: string): string | undefined {
	let dir = cwd;
	for (const tokens of shellTokens(command)) {
		if (tokens[0] === "cd" && tokens.length > 1) {
			dir = resolvePath(tokens[1], dir);
			continue;
		}
		if (tokens.some((token) => basename(token) === "contract_commit.py") && commitDirOnMain(dir, cwd)) {
			return WORKTREE_REASON;
		}

		if (tokens.some((token) => token.startsWith(`${CONTRACT_ENV}=`))) {
			return `Only tools/contract_commit.py may set ${CONTRACT_ENV}; use uv run tools/contract_commit.py.`;
		}

		const gitIndex = tokens.findIndex((token) => isGit(token));
		if (gitIndex === -1 || !envPrefixAllowsGit(tokens.slice(0, gitIndex))) continue;

		const env = tokens.slice(0, gitIndex).join(" ");
		if (/core\.hooksPath/i.test(env)) {
			return "Changing core.hooksPath is forbidden; run make hooks instead.";
		}

		const args = tokens.slice(gitIndex + 1);
		const global = globalGitOptions(args);
		if (setsHooksPath(global)) {
			return "Changing core.hooksPath is forbidden; run make hooks instead.";
		}

		const subcommandIndex = global.length;
		const subcommand = args[subcommandIndex];
		if (subcommand === "config" && configChangesHooksPath(args.slice(subcommandIndex + 1))) {
			return "Changing core.hooksPath is forbidden; run make hooks instead.";
		}
		if (subcommand === "commit" && commitSkipsHooks(args.slice(subcommandIndex + 1))) {
			return "git commit --no-verify is forbidden; use uv run tools/contract_commit.py for approved contract files.";
		}
		if (COMMITTING_SUBCOMMANDS.has(subcommand) && commitDirOnMain(gitDirectory(global, dir), cwd)) {
			return WORKTREE_REASON;
		}
	}
	return undefined;
}

function resolvePath(raw: string, cwd: string): string {
	const expanded = raw.startsWith("~/") ? resolve(homedir(), raw.slice(2)) : raw;
	if (!isAbsolute(expanded)) return resolve(cwd, expanded);
	if (existsSync(expanded)) return resolve(expanded);
	if (
		expanded.startsWith("/tests/features/") ||
		expanded === "/spec/vtt-spec.md" ||
		expanded === "/spec/vtt-decisions.md" ||
		expanded === "/acceptance.md"
	) {
		return resolve(cwd, `.${expanded}`);
	}
	return resolve(expanded);
}

function isWithin(root: string, candidate: string): boolean {
	const rel = relative(root, candidate);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function protectedDisplay(candidate: string, cwd: string): string | undefined {
	const targets = [
		resolve(cwd, "tests", "features"),
		resolve(cwd, "spec", "vtt-spec.md"),
		resolve(cwd, "spec", "vtt-decisions.md"),
		resolve(cwd, "acceptance.md"),
	];
	return targets.find((target) => isWithin(target, candidate));
}

export default function agentGuard(pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName === "edit" || event.toolName === "write") {
			const input = event.input as { path?: string };
			if (typeof input.path !== "string") return undefined;

			const candidate = resolvePath(input.path, ctx.cwd);
			if (editOnMain(candidate, ctx.cwd)) return { block: true, reason: WORKTREE_REASON };
			if (!protectedDisplay(candidate, ctx.cwd)) return undefined;

			const display = relative(ctx.cwd, candidate) || candidate;
			if (!ctx.hasUI) {
				return { block: true, reason: `${display} is protected and no UI is available to confirm.` };
			}
			const allowed = await ctx.ui.confirm(
				"Protected contract file",
				`${display} is protected. Change it anyway?`,
			);
			if (!allowed) return { block: true, reason: `${display} is protected; user declined the change.` };
		}

		if (event.toolName === "bash") {
			const input = event.input as { command?: string };
			if (typeof input.command !== "string") return undefined;

			const reason = bashViolation(input.command, ctx.cwd);
			if (reason) return { block: true, reason };
		}

		return undefined;
	});
}
