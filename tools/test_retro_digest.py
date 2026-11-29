import json
import os
from pathlib import Path

import retro_digest as rd

ROOT = Path("/home/member/coding/cudgelvtt")


def write_jsonl(path: Path, entries: list[dict], mtime: float | None = None) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(e) + "\n" for e in entries))
    if mtime is not None:
        os.utime(path, (mtime, mtime))
    return path


def claude_user(text: object, at: str = "2026-11-28T10:00:00Z", **extra: object) -> dict:
    return {"type": "user", "timestamp": at, "cwd": str(ROOT), "message": {"role": "user", "content": text}, **extra}


def claude_tool_use(call_id: str, name: str, arguments: dict, at: str = "2026-11-28T10:01:00Z") -> dict:
    content = [{"type": "tool_use", "id": call_id, "name": name, "input": arguments}]
    return {"type": "assistant", "timestamp": at, "message": {"model": "claude-opus-5-5", "content": content}}


def claude_result(call_id: str, body: str, error: bool = False) -> dict:
    return claude_user([{"type": "tool_result", "tool_use_id": call_id, "content": body, "is_error": error}])


def claude_session(home: Path, name: str, prompts: list[str], mtime: float = 1000.0) -> Path:
    entries = [claude_user(p) for p in prompts]
    return write_jsonl(home / rd.claude_dir_name(ROOT) / f"{name}.jsonl", entries, mtime)


def pi_message(role: str, content: list[dict], **extra: object) -> dict:
    return {"type": "message", "timestamp": "2026-11-28T11:00:00Z", "message": {"role": role, "content": content, **extra}}


def test_claude_session_keeps_real_prompts_and_names_slash_commands(tmp_path: Path) -> None:
    path = write_jsonl(tmp_path / "s.jsonl", [
        claude_user("<command-message>change</command-message>\n<command-name>/change</command-name>\n<command-args>add fog</command-args>"),
        claude_user("<task-notification>\n<task-id>x</task-id>"),
        claude_user("<system-reminder>noise</system-reminder>", isMeta=True),
        claude_user("<command-name>/clear</command-name>"),
        claude_user([{"type": "text", "text": "use the odin skill"}]),
        claude_user("<bash-input>make gate</bash-input>"),
    ])

    session = rd.parse_claude(path)

    assert [p for _, p in session.prompts] == ["/change add fog", "use the odin skill", "! make gate"]


def test_claude_session_records_failures_interruptions_and_result_sizes(tmp_path: Path) -> None:
    path = write_jsonl(tmp_path / "s.jsonl", [
        claude_tool_use("a", "Bash", {"command": "make gate"}),
        claude_result("a", "Exit code 2\nstep lint failed\nmore\nlast\nreally last", error=True),
        claude_tool_use("b", "Read", {"file_path": "/x/spec.md"}),
        claude_result("b", "y" * 25_000),
        claude_tool_use("c", "Edit", {"file_path": "/x/a.ts"}),
        claude_result("c", "The user doesn't want to proceed with this tool use."),
        claude_user("[Request interrupted by user]"),
    ])

    session = rd.parse_claude(path)
    gate, read, _ = session.calls

    assert gate.error == "Exit code 2 ⏎ … ⏎ more ⏎ last ⏎ really last"
    assert read.result_bytes == 25_000 and read.error is None
    assert [i.split()[1:] for i in session.interruptions] == [["rejected", "Edit"], ["interrupted"]]
    assert "Gate, build and land runs:" in rd.render(session)


def test_claude_subagents_carry_their_meta(tmp_path: Path) -> None:
    path = write_jsonl(tmp_path / "s.jsonl", [claude_user("go")])
    sub = write_jsonl(tmp_path / "s" / "subagents" / "agent-1.jsonl", [claude_tool_use("a", "Bash", {"command": "ls"})])
    sub.with_suffix(".meta.json").write_text(json.dumps(
        {"agentType": "reviewer", "description": "review fog", "model": "opus", "finished": True}
    ))

    session = rd.parse_claude(path)

    assert [s.label for s in session.subagents] == ["reviewer · review fog · opus · finished"]
    assert len(rd.all_calls(session)) == 1


def test_pi_session_collapses_skills_and_records_errors(tmp_path: Path) -> None:
    path = write_jsonl(tmp_path / "2026-11-28T11-00-00-000Z_0123abcd.jsonl", [
        {"type": "session", "cwd": str(ROOT), "timestamp": "2026-11-28T11:00:00Z"},
        {"type": "model_change", "modelId": "kimi"},
        pi_message("user", [{"type": "text", "text": '<skill name="experiment" location="x">body</skill>\n\nfoggy board'}]),
        pi_message("assistant", [{"type": "toolCall", "id": "1", "name": "bash", "arguments": {"command": "make test"}}]),
        pi_message("toolResult", [{"type": "text", "text": "boom"}], toolCallId="1", isError=True),
        pi_message("assistant", [], stopReason="error", errorMessage="429 limit"),
    ])
    write_jsonl(path.with_suffix("") / "u1" / "run-0" / "session.jsonl", [
        {"type": "session_info", "name": "subagent-reviewer-8e590f25-2765-4006-8eda-7b7cfba62cc4-1"},
    ])

    session = rd.parse_pi(path)

    assert session.id == "0123abcd" and session.models == ["kimi"]
    assert [p for _, p in session.prompts] == ["/experiment foggy board"]
    assert session.calls[0].error == "boom"
    assert session.api_errors == ["2026-11-28T11:00:00Z 429 limit"]
    assert [s.label for s in session.subagents] == ["reviewer"]


def test_candidates_cover_worktrees_of_both_harnesses_newest_first(tmp_path: Path) -> None:
    claude_home, pi_home = tmp_path / "claude", tmp_path / "pi"
    old = claude_session(claude_home, "old", ["a"], mtime=100)
    worktree = write_jsonl(claude_home / (rd.claude_dir_name(ROOT) + "-fog") / "wt.jsonl", [], mtime=300)
    pi = write_jsonl(pi_home / "--home-member-coding-cudgelvtt-fog--" / "p.jsonl", [], mtime=200)
    write_jsonl(claude_home / "-home-member-coding-other" / "x.jsonl", [], mtime=400)

    found = rd.candidates(ROOT, claude_home, pi_home)

    assert found == [("claude", worktree), ("pi", pi), ("claude", old)]


def test_select_skips_short_and_retro_sessions_and_stops_at_last(tmp_path: Path) -> None:
    home = tmp_path / "claude"
    three = ["one", "two", "three"]
    claude_session(home, "newest", three, mtime=500)
    claude_session(home, "short", ["one", "two"], mtime=400)
    claude_session(home, "retro", ["<command-message>retro</command-message>", "b", "c"], mtime=300)
    claude_session(home, "older", three, mtime=200)
    claude_session(home, "oldest", three, mtime=100)

    chosen = rd.select(rd.candidates(ROOT, home, tmp_path / "pi"), last=2, since=None, min_turns=3)

    assert [s.id for s in chosen] == ["newest", "older"]
