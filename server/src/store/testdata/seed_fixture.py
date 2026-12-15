"""Seed one chamber through a released binary's HTTP API and checkpoint its database.

Usage: seed_fixture.py <binary> <port> <workdir> <out.db>
Prints a JSON manifest: chamber id, obol, and the status of every seeded op.
"""

import http.cookiejar
import json
import shutil
import signal
import sqlite3
import subprocess
import sys
import time
import urllib.request
import urllib.error
from pathlib import Path

binary = Path(sys.argv[1])
port = int(sys.argv[2])
workdir = Path(sys.argv[3])
out_db = Path(sys.argv[4])

workdir.mkdir(parents=True, exist_ok=True)
data_dir = workdir / "data"
config = workdir / "cudgelvtt.conf"
config.write_text(f"listen.port = {port}\ndata_dir = {data_dir}\nmetrics.enable = false\n")

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
base = f"http://127.0.0.1:{port}"


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(base + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with opener.open(req, timeout=10) as resp:
            raw = resp.read()
            try:
                return resp.status, json.loads(raw or b"{}")
            except json.JSONDecodeError:
                return resp.status, {"raw": raw.decode(errors="replace")}
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw or b"{}")
        except json.JSONDecodeError:
            return e.code, {"raw": raw.decode(errors="replace")}


def uid(n):
    return f"00000000-0000-4000-8000-{n:012d}"


ROOM, NOTE, NOTE2, LINE, POI, FRAME, HEX, LINE2 = (uid(i) for i in range(1, 9))


def obj(oid, kind, x, y, w, h, props, z=1):
    return {"id": oid, "kind": kind, "parent": "", "x": x, "y": y, "w": w, "h": h, "rot": 0, "z": z, "props": props}


def add(oid_obj, n):
    return {"op_id": uid(100 + n), "type": "add", "object": oid_obj}


proc = subprocess.Popen([str(binary), "--config", str(config)], cwd=workdir, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
try:
    deadline = time.time() + 15
    while True:
        try:
            call("GET", "/")
            break
        except Exception:
            if time.time() > deadline or proc.poll() is not None:
                raise RuntimeError(f"server did not start:\n{proc.stdout.read() if proc.poll() is not None else ''}")
            time.sleep(0.1)

    status, created = call("POST", "/chambers", {"name": "Fixture chamber"})
    assert status == 201, (status, created)
    chamber_id, obol = created["id"], created["obol"]

    status, joined = call("POST", "/join", {"obol": obol})
    assert status == 200, (status, joined)

    ops = [
        ("room", add(obj(ROOM, "room", 0, 0, 400, 300, {"shape": "rect", "label": "Hall", "color": "#d9d2c3"}, 1), 1), True),
        ("note", add(obj(NOTE, "note", 1, 2, 30, 40, {"text": "Scrap", "color": "#ffd966", "size": 14, "wrap": True}, 2), 2), True),
        ("note2", add(obj(NOTE2, "note", 5, 6, 30, 40, {"text": "Second", "color": "#f2e3bd", "size": 12, "wrap": False}, 3), 3), True),
        ("line", add(obj(LINE, "line", 10, 10, 0, 0, {"weight": "bold", "dash": "dashed", "color": "#4a4036", "label": "Path", "points": [{"dx": 0, "dy": 0}, {"object": ROOM}]}, 4), 4), True),
        ("poi", add(obj(POI, "poi", 7, 8, 5, 5, {"shape": "rect", "label": "Statue", "color": "#c9a66b"}, 5), 5), True),
        ("frame", add(obj(FRAME, "frame", 0, 0, 200, 150, {"weight": "fine", "dash": "solid", "color": "#4a4036", "label": "Keep"}, 6), 6), False),
        ("hex", add(obj(HEX, "hex", 20, 20, 34.64, 40, {"orientation": "pointy", "label": "Tile", "color": "#d9d2c3"}, 7), 7), False),
        ("line_decorated", add(obj(LINE2, "line", 30, 30, 0, 0, {"weight": "fine", "dash": "solid", "color": "#4a4036", "label": "", "points": [{"dx": 0, "dy": 0}, {"dx": 50, "dy": 0}], "decorations": ["double"]}, 8), 8), False),
        ("update_note", {"op_id": uid(200), "type": "update", "id": NOTE, "kind": "note", "patch": {"x": 9}}, True),
        ("meta_rename", {"op_id": uid(201), "type": "meta", "patch": {"name": "The Sunken Vault"}}, True),
    ]

    results = {}
    for name, op, required in ops:
        status, reply = call("POST", f"/c/{chamber_id}/ops", op)
        results[name] = status
        if required:
            assert status == 200, (name, status, reply)

    print(json.dumps({"chamber_id": chamber_id, "obol": obol, "ops": results}))
finally:
    if proc.poll() is None:
        proc.send_signal(signal.SIGTERM)
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)

db = data_dir / "chambers" / chamber_id / "chamber.db"
conn = sqlite3.connect(db)
stamp = conn.execute("PRAGMA user_version").fetchone()[0]
conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
conn.close()
shutil.copyfile(db, out_db)
for suffix in ("-wal", "-shm"):
    side = Path(str(db) + suffix)
    if side.exists() and side.stat().st_size == 0:
        side.unlink()
print(f"stamp={stamp} -> {out_db} ({out_db.stat().st_size} bytes)", file=sys.stderr)
