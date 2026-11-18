#!/usr/bin/env -S uv run
"""Measure a large chamber end to end and write a report into out/perf/."""

import argparse
import json
import math
import os
import platform
import statistics
import struct
import subprocess
import sys
import tempfile
import time
import uuid
import zlib
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))

from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright  # noqa: E402

from steps import images, objects as objs  # noqa: E402
from steps.chamber import _hit, _hit_near, _lerp, _point  # noqa: E402
from steps.harness import ServerProcess, expect_eventually, launch_chromium  # noqa: E402
from steps.members import ChamberAccess, Member  # noqa: E402
from steps.metrics import OPS_APPLIED, OPS_LOST, OPS_WRITTEN, expect_exposition, read_metrics  # noqa: E402

JSON = dict[str, Any]
CHAMBER_NAME = "The Endless Stair"
MEMBER_NAME = "The Surveyor"
VIEWPORT = {"width": 1280, "height": 800}
BATCH_SIZE = 64
OP_SAMPLES = 20
PAN_STEPS = 20
PAN_STEP_MS = 25
WAIT_SECONDS = 30
REPEATS = 3

FRAME_SAMPLER = """() => {
  window.__perfFrames = [];
  window.__perfSampling = true;
  let last = performance.now();
  const tick = (now) => {
    window.__perfFrames.push(now - last);
    last = now;
    if (window.__perfSampling) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}"""


def percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, math.ceil(fraction * len(ordered)) - 1)]


def times(values: list[float]) -> dict[str, float | int]:
    return {
        "n": len(values),
        "median_ms": round(statistics.median(values) * 1000, 2),
        "p95_ms": round(percentile(values, 0.95) * 1000, 2),
        "worst_ms": round(max(values) * 1000, 2),
    }


def bytes_of(values: list[JSON]) -> int:
    return len(json.dumps(values, separators=(",", ":")).encode())


def stable_id(kind: str, index: int) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"cudgelvtt-perf/{kind}/{index}"))


def map_png(columns: int, rows: int, seed: int = 0) -> bytes:
    """A decodable grayscale PNG of an original rect-and-corridor map."""
    width, height = 1200, 800
    cell_w, cell_h = width // columns, height // rows
    pixels = bytearray([0x1C] * (width * height))

    def paint(x0: int, y0: int, x1: int, y1: int, value: int) -> None:
        for y in range(max(0, y0), min(height, y1)):
            for x in range(max(0, x0), min(width, x1)):
                pixels[y * width + x] = value

    for row in range(rows):
        for column in range(columns):
            left, top = column * cell_w + 12, row * cell_h + 12
            right, bottom = left + cell_w - 24, top + cell_h - 24
            paint(left, top, right, top + 3, 0xE8)
            paint(left, bottom - 3, right, bottom, 0xE8)
            paint(left, top, left + 3, bottom, 0xE8)
            paint(right - 3, top, right, bottom, 0xE8)
            if (column * 3 + row + seed) % 4 == 0:
                paint(left + 8, top + 8, left + 24, top + 24, 0x9A)

    for column in range(1, columns):
        y = cell_h // 2
        paint(column * cell_w - 14, y, column * cell_w + 14, y + 4, 0xE8)
    for row in range(1, rows):
        x = cell_w // 2
        paint(x, row * cell_h - 14, x + 4, row * cell_h + 14, 0xE8)

    raw = b"".join(b"\x00" + bytes(pixels[y * width:(y + 1) * width]) for y in range(height))
    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + images._png_chunk(b"IHDR", header) + images._png_chunk(b"IDAT", zlib.compress(raw)) + images._png_chunk(b"IEND", b"")


@dataclass
class Fixture:
    objects: list[JSON]
    rooms: list[JSON]
    notes: list[JSON]
    images: list[JSON]

    @property
    def count(self) -> int:
        return len(self.objects)


def build_fixture(rooms: int, image_files: list[str]) -> Fixture:
    columns = math.ceil(math.sqrt(rooms * 1.25))
    rows = math.ceil(rooms / columns)
    cell_w, cell_h = 130.0, 100.0
    origin_x, origin_y = 80.0, 100.0
    room_list: list[JSON] = []
    note_list: list[JSON] = []
    image_list: list[JSON] = []
    objects: list[JSON] = []

    for index in range(rooms):
        column, row = index % columns, index // columns
        x = origin_x + column * cell_w + 12
        y = origin_y + row * cell_h + 12
        shape = "poly" if index % 11 == 0 else "ellipse" if index % 7 == 0 else "rect"
        props: JSON = {"shape": shape, "label": f"Chamber {index + 1:03d}", "color": "#d9d2c3"}
        if shape == "poly":
            props["points"] = objs.poly_points([(0, 0), (0.85, 0.1), (1, 0.9), (0.2, 1)])
        room = objs.room(id=stable_id("room", index), x=x, y=y, w=96, h=68, z=2 + index, **props)
        room_list.append(room)
        objects.append(room)

    poi_count = max(1, rooms // 5)
    for index in range(poi_count):
        parent = room_list[(index * 7) % rooms]
        shape = "point" if index % 3 == 0 else "poly" if index % 5 == 0 else "rect"
        size = 0 if shape == "point" else 14
        props = {"shape": shape, "label": f"Mark {index + 1:02d}", "color": "#c9a66b"}
        if shape == "poly":
            props["points"] = objs.poly_points([(0, 0), (1, 0.2), (0.8, 1), (0.1, 0.8)])
        poi = objs.poi(
            id=stable_id("poi", index),
            parent=parent["id"],
            x=16 + (index * 13) % 60,
            y=12 + (index * 7) % 40,
            w=size,
            h=size,
            z=rooms + 3 + index,
            **props,
        )
        objects.append(poi)

    note_count = max(2, rooms // 13)
    for index in range(note_count):
        anchor = room_list[(index * 17) % rooms]
        text = "\n".join(
            [
                f"# Lead {index + 1:02d}",
                "North stair  **sealed**",
                "------------------------------------------------",
                "Three doors, one barred from within.",
                f"Rations  {index + 2}",
            ]
        )
        note = objs.note(
            id=stable_id("note", index),
            x=anchor["x"] + 118,
            y=anchor["y"] - 12,
            w=190,
            h=110,
            z=rooms + poi_count + 3 + index,
            text=text,
            wrap=True,
        )
        note_list.append(note)
        objects.append(note)

    line_count = max(2, rooms // 8)
    for index in range(line_count):
        start, end = room_list[index % rooms], room_list[(index * 11 + 1) % rooms]
        line = objs.line(
            id=stable_id("line", index),
            x=start["x"] + start["w"] / 2,
            y=start["y"] + start["h"] / 2,
            z=rooms + poi_count + note_count + 3 + index,
            label=f"Passage {index + 1:02d}" if index % 4 == 0 else "",
            points=[objs.attached_end(start["id"]), objs.attached_end(end["id"])],
        )
        objects.append(line)

    for index, file in enumerate(image_files):
        image = objs.image(
            id=stable_id("image", index),
            file=file,
            x=origin_x + columns * cell_w if index == 0 else origin_x,
            y=origin_y if index == 0 else origin_y + rows * cell_h + 100,
            w=700 if index == 0 else 800,
            h=467 if index == 0 else 500,
            z=1,
            label="Survey map" if index == 0 else "Lower halls",
        )
        image_list.append(image)
        objects.append(image)

    return Fixture(objects, room_list, note_list, image_list)


def seed(member: Member, fixture: Fixture) -> dict[str, Any]:
    durations: list[float] = []
    replies: list[int] = []

    for offset in range(0, len(fixture.objects), BATCH_SIZE):
        adds = [objs.add_op(obj) for obj in fixture.objects[offset:offset + BATCH_SIZE]]
        batch = objs.batch_op(adds)
        started = time.perf_counter()
        reply = member.post_op(batch)
        durations.append(time.perf_counter() - started)
        replies.append(reply.status)
        assert reply.status == 200 and reply.seq is not None, f"seeding failed: {reply.status} {reply.text}"

    return {
        "batches": len(durations),
        "batch_sizes": [len(fixture.objects[i:i + BATCH_SIZE]) for i in range(0, len(fixture.objects), BATCH_SIZE)],
        "batch_statuses": sorted(set(replies)),
        "wall_seconds": round(sum(durations), 3),
        "batch_ms": times(durations),
        "bytes": bytes_of(fixture.objects),
    }


def snapshot(member: Member, expected: int) -> dict[str, Any]:
    started = time.perf_counter()
    connection = member.connect()
    try:
        event = connection.wait_for_event("snapshot", WAIT_SECONDS)
        elapsed = time.perf_counter() - started
        count = len(event.data["objects"])
        assert count == expected, f"snapshot held {count} objects, expected {expected}"
        return {"connect_to_snapshot_ms": round(elapsed * 1000, 2), "bytes": len(event.raw), "objects": count}
    finally:
        connection.close()


def op_latency(member: Member, target: JSON, repeats: int) -> dict[str, Any]:
    durations: list[float] = []
    for index in range(repeats * OP_SAMPLES):
        op = objs.update_op(target["id"], target["kind"], {"x": target["x"] + (index % 2) * 5})
        started = time.perf_counter()
        reply = member.post_op(op)
        durations.append(time.perf_counter() - started)
        assert reply.status == 200 and reply.seq is not None, f"update failed: {reply.status} {reply.text}"
    return times(durations)


def server_state(server: ServerProcess) -> dict[str, Any]:
    def flushed() -> bool:
        exposition = expect_exposition(read_metrics(server))
        written = exposition.value(OPS_WRITTEN) + exposition.value(OPS_LOST)
        return written >= exposition.value(OPS_APPLIED)

    expect_eventually(flushed, WAIT_SECONDS, "the seeded ops to be written")
    exposition = expect_exposition(read_metrics(server))
    rss_kb = 0
    status = Path(f"/proc/{server.proc.pid}/status") if server.proc is not None else None
    if status is not None and status.exists():
        for line in status.read_text().splitlines():
            if line.startswith("VmRSS:"):
                rss_kb = int(line.split()[1])
                break
    return {
        "loaded_bytes": exposition.value("cudgelvtt_loaded_bytes"),
        "rss_mb": round(rss_kb / 1024, 1),
        "ops_applied": exposition.value("cudgelvtt_ops_applied_total"),
        "ops_written": exposition.value("cudgelvtt_ops_written_total"),
    }


def add_session(context: BrowserContext, member: Member, access: ChamberAccess, base: str) -> None:
    cookies = member.cookies.for_path(access.path)
    assert cookies, "the member holds no session cookie for the chamber"
    context.add_cookies(
        [
            {
                "name": cookie.name,
                "value": cookie.value,
                "domain": urlsplit(base).hostname or "127.0.0.1",
                "path": cookie.path,
                "httpOnly": "httponly" in cookie.attributes,
                "secure": "secure" in cookie.attributes,
                "sameSite": cookie.attributes.get("samesite", "Lax").capitalize(),
            }
            for cookie in cookies
        ]
    )


def pick_point(page: Page, object_id: str) -> tuple[float, float]:
    entries = seam(page, "renderList")
    index = next((i for i, entry in enumerate(entries) if entry["id"] == object_id), None)
    assert index is not None, f"{object_id} is not in the render list"
    entry = entries[index]
    canvas = page.locator("canvas").first.bounding_box()
    assert canvas is not None, "the board has no canvas"

    center = _point(entry["center"])
    zoom = float(seam(page, "view").get("zoom") or 1)

    def inset(point: tuple[float, float]) -> tuple[float, float]:
        dx, dy = center[0] - point[0], center[1] - point[1]
        distance = (dx * dx + dy * dy) ** 0.5
        return _lerp(point, center, min(1.0, 3.0 / zoom / distance)) if distance else point

    corners = [_point(corner) for corner in entry["corners"]]
    edges = [_lerp(corners[i], corners[(i + 1) % len(corners)], 0.5) for i in range(len(corners))]
    outline = [_point(vertex) for vertex in entry.get("outline") or []]
    path = [_point(vertex) for vertex in entry.get("path") or []]
    segments = [_lerp(path[i], path[i + 1], 0.5) for i in range(len(path) - 1)]
    interior = [*(_lerp(center, corner, 0.45) for corner in corners), center]
    candidates = [(p, False) for p in interior]
    candidates += [(p, True) for p in segments]
    candidates += [(inset(p), False) for p in (*edges, *corners, *outline)]

    for candidate, on_path in candidates:
        if not (on_path or _hit(entry, candidate)):
            continue
        if any(_hit_near(other, candidate) for other in entries[index + 1:]):
            continue
        x, y = screen_point(page, {"x": candidate[0], "y": candidate[1]})
        if 0 < x - canvas["x"] < VIEWPORT["width"] and 0 < y - canvas["y"] < VIEWPORT["height"]:
            return x, y
    raise AssertionError(f"no point of {object_id} is clickable")


def screen_point(page: Page, world: JSON) -> tuple[float, float]:
    canvas = page.locator("canvas").first.bounding_box()
    assert canvas is not None, "the board has no canvas"
    point = page.evaluate("([x, y]) => window.__vtt.worldToScreen(x, y)", [world["x"], world["y"]])
    x, y = (point["x"], point["y"]) if isinstance(point, dict) else point
    return canvas["x"] + x, canvas["y"] + y


def seam(page: Page, path: str) -> Any:
    return page.evaluate("(path) => path.split('.').reduce((value, part) => value?.[part], window.__vtt)", path)


def visible_rooms(page: Page, exclude: str | None = None) -> list[tuple[str, JSON]]:
    candidates = [
        room for room in seam(page, "renderList")
        if room["kind"] == "room" and len(room.get("outline") or []) == 4 and room["id"] != exclude
    ]
    centers = [room["center"] for room in candidates]
    points = page.evaluate("(centers) => centers.map((c) => window.__vtt.worldToScreen(c.x, c.y))", centers)
    return [
        (room["id"], room["center"])
        for room, point in zip(candidates, points)
        if 40 < (point["x"] if isinstance(point, dict) else point[0]) < VIEWPORT["width"] - 40
        and 80 < (point["y"] if isinstance(point, dict) else point[1]) < VIEWPORT["height"] - 80
    ]


def visible_note(page: Page) -> tuple[str, JSON]:
    notes = [entry for entry in seam(page, "renderList") if entry["kind"] == "note"]
    for note in notes:
        point = page.evaluate("(c) => window.__vtt.worldToScreen(c.x, c.y)", note["center"])
        x, y = (point["x"], point["y"]) if isinstance(point, dict) else point
        if 40 < x < VIEWPORT["width"] - 40 and 80 < y < VIEWPORT["height"] - 80:
            return note["id"], note["center"]
    raise AssertionError("no note is visible for the edit workload")


def select(page: Page, object_id: str, shift: bool = False) -> tuple[float, float]:
    page.get_by_role("button", name="select", exact=True).click()
    x, y = pick_point(page, object_id)
    if shift:
        page.keyboard.down("Shift")
    try:
        page.mouse.click(x, y)
    finally:
        if shift:
            page.keyboard.up("Shift")
    expected = 2 if shift else 1
    try:
        page.wait_for_function(
            "([id, count]) => window.__vtt.selection.length === count && window.__vtt.selection.includes(id)",
            arg=[object_id, expected],
            timeout=2000,
        )
    except Exception as error:
        raise AssertionError(f"clicking {object_id} did not select it: {error}") from error
    return x, y


def select_visible(page: Page, exclude: str | None = None, shift: bool = False) -> tuple[str, JSON, float, float]:
    for object_id, center in visible_rooms(page, exclude):
        try:
            x, y = select(page, object_id, shift)
            return object_id, center, x, y
        except AssertionError:
            continue
    raise AssertionError("no room is clickable for the drag workload")


def drag_selected(page: Page, object_id: str, center: JSON, start_x: float, start_y: float) -> float:
    page.mouse.move(start_x, start_y)
    page.mouse.down()
    started = time.perf_counter()
    for step in range(1, 9):
        page.mouse.move(start_x + step * 7, start_y + step * 4)
        page.wait_for_timeout(12)
    page.mouse.up()
    page.wait_for_function(
        """([id, x, y]) => {
          const entry = window.__vtt.renderList.find((item) => item.id === id);
          return entry && Math.abs(entry.center.x - x) + Math.abs(entry.center.y - y) > 0.5;
        }""",
        arg=[object_id, center["x"], center["y"]],
        timeout=WAIT_SECONDS * 1000,
    )
    return time.perf_counter() - started


def pan_frames(page: Page) -> list[float]:
    box = page.locator("canvas").first.bounding_box()
    assert box is not None, "the board has no canvas"
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.evaluate(FRAME_SAMPLER)
    page.mouse.move(x, y)
    page.mouse.down(button="right")
    for step in range(1, PAN_STEPS + 1):
        page.mouse.move(x + step * 8, y + step * 3)
        page.wait_for_timeout(PAN_STEP_MS)
    page.mouse.up(button="right")
    frames = page.evaluate("() => { window.__perfSampling = false; return window.__perfFrames; }")
    return [frame / 1000 for frame in frames[1:] if frame > 0]


def edit_note(page: Page, index: int) -> float:
    note_id, _ = visible_note(page)
    page.get_by_role("button", name="select", exact=True).click()
    x, y = pick_point(page, note_id)
    page.mouse.click(x, y)
    field = page.get_by_role("form", name="properties", exact=True).get_by_role("textbox", name="note text", exact=True)
    field.wait_for(state="visible", timeout=WAIT_SECONDS * 1000)
    text = f"The stair is barred from within, note {index + 1}."
    started = time.perf_counter()
    field.fill(text)
    field.press("Escape")
    page.wait_for_function(
        """([id, text]) => {
          const objects = window.__vtt.model.objects;
          const object = Array.isArray(objects) ? objects.find((item) => item.id === id) : objects[id];
          return object?.props?.text === text;
        }""",
        arg=[note_id, text],
        timeout=WAIT_SECONDS * 1000,
    )
    return time.perf_counter() - started


def ui_workloads(browser: Browser, server: ServerProcess, member: Member, access: ChamberAccess, fixture: Fixture, repeats: int) -> dict[str, Any]:
    context = browser.new_context(viewport=VIEWPORT, device_scale_factor=1, locale="en-US")
    images_seen: list[int] = []
    try:
        add_session(context, member, access, server.base)
        context.on("response", lambda response: images_seen.append(response.status) if "/img/" in response.url else None)
        page = context.new_page()

        started = time.perf_counter()
        page.goto(f"{server.base}{access.path}")
        page.wait_for_function(
            "(count) => window.__vtt && window.__vtt.renderList && window.__vtt.renderList.length === count",
            arg=fixture.count,
            timeout=WAIT_SECONDS * 1000,
        )
        cold_join = time.perf_counter() - started

        drags, multi_drags, edits = [], [], []
        for index in range(repeats):
            edits.append(edit_note(page, index))
            first, center, x, y = select_visible(page)
            drags.append(drag_selected(page, first, center, x, y))

        for _ in range(repeats):
            first, center, x, y = select_visible(page)
            select_visible(page, exclude=first, shift=True)
            multi_drags.append(drag_selected(page, first, center, x, y))

        frames = pan_frames(page)
        heap = page.evaluate("() => performance.memory ? performance.memory.usedJSHeapSize : null")
        return {
            "cold_join_ms": round(cold_join * 1000, 2),
            "render_list_objects": len(seam(page, "renderList")),
            "image_responses": {"count": len(images_seen), "statuses": sorted(set(images_seen))},
            "js_heap_mb": round(heap / 1024 / 1024, 1) if heap is not None else None,
            "frame_intervals_ms": times(frames),
            "long_frames_over_32ms": sum(frame > 0.032 for frame in frames),
            "note_edit": times(edits),
            "room_drag": times(drags),
            "multi_select_drag": times(multi_drags),
        }
    finally:
        context.close()


def restart_snapshot(server: ServerProcess, member: Member, expected: int) -> dict[str, Any]:
    started = time.perf_counter()
    server.restart()
    result = snapshot(member, expected)
    result["restart_seconds"] = round(time.perf_counter() - started, 3)
    return result


def run_profile(server: ServerProcess, browser: Browser, rooms: int, repeats: int) -> dict[str, Any]:
    member = Member(MEMBER_NAME, lambda: server.base)
    created = member.create_chamber(CHAMBER_NAME)
    assert created.status == 201, f"chamber creation failed: {created.status} {created.text}"
    access = ChamberAccess(created.json["id"], created.json["obol"], created.json["url"], CHAMBER_NAME)
    joined = member.join(access, name=MEMBER_NAME)
    assert joined.status == 200, f"join failed: {joined.status} {joined.text}"

    raw_images = [map_png(12, 8, index) for index in range(2)]
    files: list[str] = []
    for content in raw_images:
        uploaded = member.upload(content, "image/png")
        assert uploaded.status == 201, f"image upload failed: {uploaded.status} {uploaded.text}"
        files.append(uploaded.json["file"])

    fixture = build_fixture(rooms, files)

    result: dict[str, Any] = {
        "fixture": {
            "rooms": rooms,
            "objects": fixture.count,
            "kinds": {
                kind: sum(obj["kind"] == kind for obj in fixture.objects)
                for kind in ("room", "poi", "note", "line", "image")
            },
            "image_bytes": sum(len(content) for content in raw_images),
        }
    }
    result["seed"] = seed(member, fixture)
    result["snapshot"] = snapshot(member, fixture.count)
    result["op_latency"] = op_latency(member, fixture.rooms[0], repeats)
    result["server_state"] = server_state(server)
    result["ui"] = ui_workloads(browser, server, member, access, fixture, repeats)
    result["restart_snapshot"] = restart_snapshot(server, member, fixture.count)
    member.close()
    return result


def markdown(report: dict[str, Any]) -> str:
    lines = [
        "# Large chamber performance report",
        "",
        f"Generated {report['environment']['generated_at']} from commit `{report['environment']['commit']}`.",
        "These are observations, not pass/fail assertions.",
        "",
        f"Binary: `{report['environment']['binary']}`; Chromium: `{report['environment']['chromium']}`.",
        "",
    ]
    for profile in report["profiles"]:
        fixture = profile["fixture"]
        lines += [
            f"## {fixture['objects']} objects ({fixture['rooms']} rooms)",
            "",
            f"Seed: {fixture['kinds']}, {profile['seed']['bytes'] / 1024:.0f} KiB of objects in {profile['seed']['batches']} batches, {profile['seed']['wall_seconds']} s total.",
            "",
            "| Workload | median ms | p95 ms | worst ms |",
            "|---|---:|---:|---:|",
        ]
        rows = {
            "Seed batch": profile["seed"]["batch_ms"],
            "Op response": profile["op_latency"],
            "Frame interval": profile["ui"]["frame_intervals_ms"],
            "Note edit": profile["ui"]["note_edit"],
            "Room drag": profile["ui"]["room_drag"],
            "Multi-select drag": profile["ui"]["multi_select_drag"],
        }
        for name, values in rows.items():
            lines.append(f"| {name} | {values['median_ms']} | {values['p95_ms']} | {values['worst_ms']} |")
        lines += [
            "",
            f"Cold join to full render list: {profile['ui']['cold_join_ms']} ms. "
            f"SSE snapshot: {profile['snapshot']['connect_to_snapshot_ms']} ms, {profile['snapshot']['bytes']} bytes. "
            f"Restart plus snapshot: {profile['restart_snapshot']['restart_seconds']} s; "
            f"snapshot after restart: {profile['restart_snapshot']['connect_to_snapshot_ms']} ms.",
            "",
            f"Server: {profile['server_state']['rss_mb']} MiB RSS, "
            f"{profile['server_state']['loaded_bytes'] / 1024:.0f} KiB loaded, "
            f"{profile['server_state']['ops_written']:.0f}/{profile['server_state']['ops_applied']:.0f} ops written/applied. "
            f"Browser JS heap: {profile['ui']['js_heap_mb']} MiB; "
            f"{profile['ui']['long_frames_over_32ms']} frames over 32 ms during pan.",
            "",
        ]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", default=str(ROOT / "out" / "cudgelvtt"), help="the server binary to measure")
    parser.add_argument("--out", type=Path, default=ROOT / "out" / "perf", help="report directory")
    parser.add_argument("--rooms", type=int, nargs="+", default=[320], help="room counts to measure")
    parser.add_argument("--repeats", type=int, default=REPEATS, help="interaction samples per profile")
    options = parser.parse_args()

    with tempfile.TemporaryDirectory(prefix="cudgelvtt-perf-") as workdir:
        server = ServerProcess(options.binary, Path(workdir))
        try:
            server.start()
            with sync_playwright() as playwright:
                browser = launch_chromium(playwright)
                try:
                    profiles = [run_profile(server, browser, rooms, options.repeats) for rooms in options.rooms]
                finally:
                    browser.close()

            chromium = os.environ.get("VTT_CHROMIUM") or "playwright"
            report = {
                "environment": {
                    "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "commit": subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip(),
                    "binary": options.binary,
                    "chromium": chromium,
                    "platform": platform.platform(),
                    "python": platform.python_version(),
                    "viewport": VIEWPORT,
                    "repeats": options.repeats,
                },
                "profiles": profiles,
            }
        finally:
            server.close()

    options.out.mkdir(parents=True, exist_ok=True)
    (options.out / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    (options.out / "report.md").write_text(markdown(report))
    print(markdown(report))
    report_path = options.out / "report.md"
    print(f"Report written to {report_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
