#!/usr/bin/env -S uv run
"""Shrink recent Claude Code and pi sessions of this repository into short digests for /retro."""

import argparse
import json
import re
import subprocess
import sys
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

PROMPT_CHARS = 600
LINE_CHARS = 300
LARGE_RESULT_BYTES = 20_000
REPEAT_THRESHOLD = 3
MAX_LISTED = 25
MAX_SUBAGENT_ERRORS = 5

CLAUDE_NOISE = (
    "<task-notification>",
    "<local-command-caveat>",
    "<local-command-stdout>",
    "<local-command-stderr>",
    "<bash-stdout>",
    "<bash-stderr>",
    "<system-reminder>",
    "Base directory for this skill",
    "<command-name>/clear",
)
INTERRUPTED = "[Request interrupted by user"
REJECTED = "The user doesn't want to proceed"
RETRO_INVOCATION = re.compile(r"^\s*(/retro\b|/skill:retro\b)")
PI_SKILL = re.compile(r"<skill name=\"([^\"]+)\"[^>]*>.*?</skill>\s*", re.S)
PI_SUBAGENT_LABEL = re.compile(r"^subagent-(.+?)-[0-9a-f]{8}-[0-9a-f-]{27}-\d+$")
COMMAND_MESSAGE = re.compile(r"<command-message>(.*?)</command-message>", re.S)
COMMAND_ARGS = re.compile(r"<command-args>(.*?)</command-args>", re.S)
PASTED = re.compile(r"<pasted_content[^>]*>(.*?)</pasted_content[^>]*>", re.S)
GATED_COMMAND = re.compile(r"\bmake\s+(gate|test-bdd|test|check|build|land)\b|tools/(gate|land)\.py|contract_commit\.py")


@dataclass
class Call:
    name: str
    summary: str
    timestamp: str = ""
    error: str | None = None
    result_bytes: int = 0


@dataclass
class Session:
    harness: str
    id: str
    path: Path
    cwd: str = ""
    label: str = ""
    models: list[str] = field(default_factory=list)
    timestamps: list[str] = field(default_factory=list)
    prompts: list[tuple[str, str]] = field(default_factory=list)
    calls: list[Call] = field(default_factory=list)
    interruptions: list[str] = field(default_factory=list)
    api_errors: list[str] = field(default_factory=list)
    last_text: str = ""
    subagents: list["Session"] = field(default_factory=list)

    @property
    def started(self) -> str:
        return min(self.timestamps, default="")

    @property
    def ended(self) -> str:
        return max(self.timestamps, default="")

    def add_model(self, model: str | None) -> None:
        if model and model not in self.models:
            self.models.append(model)


def clip(text: str, limit: int = LINE_CHARS) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= limit else flat[: limit - 1] + "…"


def error_excerpt(text: str) -> str:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if len(lines) <= 4:
        return clip(" ⏎ ".join(lines))
    return clip(" ⏎ ".join([lines[0], "…", *lines[-3:]]))


def collapse_pasted(text: str) -> str:
    return PASTED.sub(lambda m: f"[pasted {len(m.group(1))} chars: {clip(m.group(1), 160)}]", text)


def call_summary(name: str, arguments: dict) -> str:
    for key in ("command", "file_path", "path", "pattern", "skill", "description", "query", "url", "prompt"):
        value = arguments.get(key)
        if isinstance(value, str) and value:
            return clip(value, 200)
    return clip(json.dumps(arguments, ensure_ascii=False), 200)


def result_text(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    return ""


def result_size(content: object) -> int:
    if isinstance(content, list):
        return sum(len(b.get("text", "") or b.get("data", "")) for b in content if isinstance(b, dict))
    return len(content) if isinstance(content, str) else 0


def read_lines(path: Path) -> list[dict]:
    entries: list[dict] = []
    with path.open(encoding="utf-8", errors="replace") as handle:
        for line in handle:
            try:
                entries.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return entries


def claude_prompt(text: str) -> str | None:
    stripped = text.lstrip()
    if stripped.startswith(CLAUDE_NOISE):
        return None
    if stripped.startswith("<command-message>") or stripped.startswith("<command-name>"):
        name = COMMAND_MESSAGE.search(text)
        args = COMMAND_ARGS.search(text)
        command = f"/{name.group(1).strip()}" if name else stripped
        return f"{command} {args.group(1).strip() if args else ''}".strip()
    if stripped.startswith("<bash-input>"):
        return "! " + stripped.removeprefix("<bash-input>").split("</bash-input>")[0].strip()
    return text


def parse_claude(path: Path, label: str = "") -> Session:
    session = Session("claude", path.stem, path, label=label)
    pending: dict[str, Call] = {}

    for entry in read_lines(path):
        kind = entry.get("type")
        if entry.get("timestamp"):
            session.timestamps.append(entry["timestamp"])
        session.cwd = session.cwd or entry.get("cwd", "")

        if kind == "assistant":
            message = entry.get("message", {})
            session.add_model(message.get("model"))
            for block in message.get("content") or []:
                if block.get("type") == "tool_use":
                    call = Call(block.get("name", "?"), call_summary(block.get("name", ""), block.get("input") or {}), entry.get("timestamp", ""))
                    pending[block.get("id", "")] = call
                    session.calls.append(call)
                elif block.get("type") == "text" and block.get("text", "").strip():
                    session.last_text = block["text"]
            continue

        if kind != "user" or entry.get("isMeta") or entry.get("isSidechain"):
            continue

        content = entry.get("message", {}).get("content")
        texts = [content] if isinstance(content, str) else []
        for block in content if isinstance(content, list) else []:
            if block.get("type") == "text":
                texts.append(block.get("text", ""))
            elif block.get("type") == "tool_result":
                call = pending.get(block.get("tool_use_id", ""))
                body = result_text(block.get("content"))
                if call:
                    call.result_bytes = result_size(block.get("content"))
                    if block.get("is_error"):
                        call.error = error_excerpt(body)
                if body.startswith(REJECTED):
                    session.interruptions.append(f"{entry.get('timestamp', '')} rejected {call.name if call else 'a tool call'}")

        for text in texts:
            if text.startswith(INTERRUPTED):
                session.interruptions.append(f"{entry.get('timestamp', '')} interrupted")
                continue
            prompt = claude_prompt(text)
            if prompt:
                session.prompts.append((entry.get("timestamp", ""), prompt))

    subagent_dir = path.with_suffix("") / "subagents"
    for transcript in sorted(subagent_dir.glob("agent-*.jsonl")):
        meta_path = transcript.with_suffix(".meta.json")
        meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
        state = "stopped" if meta.get("stoppedByUser") else ("finished" if meta.get("finished") else "unfinished")
        sub_label = f"{meta.get('agentType', '?')} · {meta.get('description', '')} · {meta.get('model', '?')} · {state}"
        session.subagents.append(parse_claude(transcript, sub_label))

    return session


def parse_pi(path: Path, label: str = "") -> Session:
    session = Session("pi", path.stem.split("_")[-1], path, label=label)
    pending: dict[str, Call] = {}

    for entry in read_lines(path):
        kind = entry.get("type")
        if entry.get("timestamp"):
            session.timestamps.append(entry["timestamp"])

        if kind == "session":
            session.cwd = entry.get("cwd", "")
        elif kind == "model_change":
            session.add_model(entry.get("modelId"))
        elif kind == "session_info" and not session.label:
            name = entry.get("name", "")
            agent = PI_SUBAGENT_LABEL.match(name)
            session.label = agent.group(1) if agent else name
        if kind != "message":
            continue

        message = entry.get("message", {})
        role = message.get("role")
        timestamp = entry.get("timestamp", "")

        if role == "user":
            text = PI_SKILL.sub(lambda m: f"/{m.group(1)} ", result_text(message.get("content")))
            if text.strip():
                session.prompts.append((timestamp, text))
        elif role == "assistant":
            for block in message.get("content") or []:
                if block.get("type") == "toolCall":
                    call = Call(block.get("name", "?"), call_summary(block.get("name", ""), block.get("arguments") or {}), timestamp)
                    pending[block.get("id", "")] = call
                    session.calls.append(call)
                elif block.get("type") == "text" and block.get("text", "").strip():
                    session.last_text = block["text"]
            stop = message.get("stopReason")
            if stop == "error":
                session.api_errors.append(f"{timestamp} {clip(message.get('errorMessage', ''), 160)}")
            elif stop == "aborted":
                session.interruptions.append(f"{timestamp} interrupted")
        elif role == "toolResult":
            call = pending.get(message.get("toolCallId", ""))
            if call:
                call.result_bytes = result_size(message.get("content"))
                if message.get("isError"):
                    call.error = error_excerpt(result_text(message.get("content")))

    for transcript in sorted(path.with_suffix("").glob("*/run-*/session.jsonl")):
        session.subagents.append(parse_pi(transcript))

    return session


def repo_root() -> Path:
    common = subprocess.run(
        ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    return Path(common).parent


def claude_dir_name(root: Path) -> str:
    return re.sub(r"[^A-Za-z0-9]", "-", str(root))


def pi_dir_name(root: Path) -> str:
    return "--" + str(root).strip("/").replace("/", "-") + "--"


def candidates(root: Path, claude_home: Path, pi_home: Path) -> list[tuple[str, Path]]:
    found = [("claude", p) for d in claude_home.glob(claude_dir_name(root) + "*") for p in d.glob("*.jsonl")]
    found += [("pi", p) for d in pi_home.glob(pi_dir_name(root).removesuffix("--") + "*") for p in d.glob("*.jsonl")]
    return sorted(found, key=lambda item: item[1].stat().st_mtime, reverse=True)


def is_retro(session: Session) -> bool:
    return any(RETRO_INVOCATION.match(prompt) for _, prompt in session.prompts)


def select(found: list[tuple[str, Path]], last: int, since: str | None, min_turns: int) -> list[Session]:
    chosen: list[Session] = []
    for harness, path in found:
        if since and datetime.fromtimestamp(path.stat().st_mtime).date().isoformat() < since:
            break
        session = parse_claude(path) if harness == "claude" else parse_pi(path)
        if len(session.prompts) < min_turns or is_retro(session):
            continue
        chosen.append(session)
        if not since and len(chosen) >= last:
            break
    return chosen


def wall_time(session: Session) -> str:
    try:
        start = datetime.fromisoformat(session.started.replace("Z", "+00:00"))
        end = datetime.fromisoformat(session.ended.replace("Z", "+00:00"))
    except ValueError:
        return "?"
    minutes = int((end - start).total_seconds() // 60)
    return f"{minutes // 60}h{minutes % 60:02d}m"


def all_calls(session: Session) -> list[Call]:
    return session.calls + [c for sub in session.subagents for c in sub.calls]


def counted(lines: list[str], limit: int = MAX_LISTED) -> list[str]:
    hidden = len(lines) - limit
    return lines[:limit] + ([f"- … {hidden} more"] if hidden > 0 else [])


def tool_lines(session: Session) -> list[str]:
    lines: list[str] = []
    errors = [c for c in session.calls if c.error]
    if errors:
        lines.append(f"Failed calls ({len(errors)}):")
        lines += counted([f"- {c.timestamp[11:19]} {c.name} `{c.summary}` → {c.error}" for c in errors])

    large = sorted((c for c in session.calls if c.result_bytes >= LARGE_RESULT_BYTES), key=lambda c: -c.result_bytes)
    if large:
        lines.append(f"Large results (≥{LARGE_RESULT_BYTES // 1000} KB):")
        lines += counted([f"- {c.result_bytes // 1000} KB {c.name} `{c.summary}`" for c in large], 10)

    repeats = Counter((c.name, c.summary) for c in session.calls if c.name.lower() in ("read", "bash", "grep"))
    repeated = [f"- ×{n} {name} `{summary}`" for (name, summary), n in repeats.most_common() if n >= REPEAT_THRESHOLD]
    if repeated:
        lines.append("Repeated calls:")
        lines += counted(repeated, 10)

    gated = [c for c in session.calls if GATED_COMMAND.search(c.summary)]
    if gated:
        lines.append("Gate, build and land runs:")
        lines += counted([f"- {c.timestamp[11:19]} {'FAIL' if c.error else 'ok'} `{c.summary}`" for c in gated])
    return lines


def render(session: Session) -> str:
    calls = all_calls(session)
    out = [
        f"# {session.harness} {session.id}",
        f"- transcript: {session.path}",
        f"- cwd: {session.cwd}",
        f"- span: {session.started} → {session.ended} ({wall_time(session)})",
        f"- models: {', '.join(session.models) or '?'}",
        f"- user turns: {len(session.prompts)}; tool calls: {len(session.calls)} own, {len(calls)} with subagents; "
        f"failed: {sum(1 for c in calls if c.error)}; result bytes: {sum(c.result_bytes for c in calls) // 1000} KB",
        "- tools: " + ", ".join(f"{name}×{n}" for name, n in Counter(c.name for c in session.calls).most_common()),
        "",
        "## User turns",
    ]
    out += [f"- {ts[5:16]} {clip(collapse_pasted(prompt), PROMPT_CHARS)}" for ts, prompt in session.prompts]

    if session.interruptions or session.api_errors:
        out += ["", "## Interruptions and API errors"]
        out += counted([f"- {line}" for line in session.interruptions + session.api_errors])

    tools = tool_lines(session)
    if tools:
        out += ["", "## Tool trouble", *tools]

    if session.subagents:
        out += ["", f"## Subagents ({len(session.subagents)})"]
        for sub in session.subagents:
            errors = [c for c in sub.calls if c.error]
            out.append(
                f"- {sub.label or sub.id}: {len(sub.calls)} calls, {len(errors)} failed, "
                f"{sum(c.result_bytes for c in sub.calls) // 1000} KB results, {wall_time(sub)}; models {', '.join(sub.models) or '?'}"
            )
            out += [f"  - {c.name} `{c.summary}` → {c.error}" for c in errors[:MAX_SUBAGENT_ERRORS]]
            if sub.api_errors or sub.interruptions:
                out.append(f"  - {len(sub.interruptions)} interruptions, {len(sub.api_errors)} API errors")

    out += ["", "## Last assistant message", clip(session.last_text, PROMPT_CHARS)]
    return "\n".join(out) + "\n"


def index_line(session: Session, digest: Path) -> str:
    calls = all_calls(session)
    worktree = Path(session.cwd).name if session.cwd else "?"
    first = clip(collapse_pasted(session.prompts[0][1]), 80) if session.prompts else ""
    return (
        f"{session.started[:16]} {session.harness:6} {session.id[:8]} {worktree:28} turns={len(session.prompts)} "
        f"calls={len(calls)} failed={sum(1 for c in calls if c.error)} subagents={len(session.subagents)} "
        f"wall={wall_time(session)} {digest.name}  “{first}”"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="directory for the digests")
    parser.add_argument("--last", type=int, default=30, help="number of sessions (default 30)")
    parser.add_argument("--since", help="every session touched on or after YYYY-MM-DD, instead of --last")
    parser.add_argument("--min-turns", type=int, default=3, help="skip sessions with fewer user turns (default 3)")
    parser.add_argument("--claude-home", type=Path, default=Path.home() / ".claude" / "projects")
    parser.add_argument("--pi-home", type=Path, default=Path.home() / ".pi" / "agent" / "sessions")
    parser.add_argument("--root", type=Path, help="main checkout (default: from git)")
    args = parser.parse_args()

    root = args.root or repo_root()
    sessions = select(candidates(root, args.claude_home, args.pi_home), args.last, args.since, args.min_turns)
    if not sessions:
        print("no sessions matched", file=sys.stderr)
        return 1

    args.out.mkdir(parents=True, exist_ok=True)
    print(f"{len(sessions)} digests in {args.out}")
    for session in sorted(sessions, key=lambda s: s.started):
        digest = args.out / f"{session.started[:10]}-{session.harness}-{session.id[:8]}.md"
        digest.write_text(render(session))
        print(index_line(session, digest))
    return 0


if __name__ == "__main__":
    sys.exit(main())
