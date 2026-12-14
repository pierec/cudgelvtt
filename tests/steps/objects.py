"""Builders for objects and op envelopes ([OBJ-1], [OBJ-7..17], [API-2]).

Every builder returns a complete, valid object. Keyword arguments override the
defaults: top-level fields (`x`, `y`, `w`, `h`, `z`, `parent`, `rot`, `id`) and the
props of the kind. `omit=(...)` drops top-level fields to exercise the defaults of
[OBJ-1c] and [OBJ-4]. `label_at`, `points`, a line's `bends` and `decorations` and a POI's `icon` are props that a kind carries only when given.
"""

import copy
import uuid
from typing import Any

JSON = dict[str, Any]

TOP_LEVEL = ("id", "kind", "parent", "x", "y", "w", "h", "rot", "z")

PROP_NAMES = {
    "note": ("text", "color", "size", "wrap"),
    "room": ("shape", "label", "color", "points", "label_at"),
    "image": ("file", "natural_w", "natural_h", "label", "label_at"),
    "line": ("weight", "dash", "color", "label", "points", "bends", "label_at", "decorations"),
    "poi": ("shape", "label", "color", "points", "label_at", "icon"),
    "frame": ("weight", "dash", "color", "label", "label_at", "square_scale", "hex_scale"),
}


def new_id() -> str:
    return str(uuid.uuid4())


def uuid_ordered_like(name: str) -> str:
    """A canonical uuid ([OPS-17]) whose ids sort as their names do, for names of up to 16 bytes."""
    digits = name.encode().hex()
    assert len(digits) <= 32, f"{name!r} is longer than 16 bytes, too long to keep its order in a uuid"
    digits = digits.ljust(32, "0")
    return f"{digits[:8]}-{digits[8:12]}-{digits[12:16]}-{digits[16:20]}-{digits[20:]}"


def free_end(dx: float, dy: float) -> JSON:
    return {"dx": dx, "dy": dy}


def attached_end(object_id: str) -> JSON:
    return {"object": object_id}


def bends_at(points: list[tuple[float, float]], anchor: tuple[float, float] = (0.0, 0.0)) -> list[JSON]:
    """Bends at world `points`, stored relative to the line anchor ([OBJ-14])."""
    return [free_end(x - anchor[0], y - anchor[1]) for x, y in points]


def zigzag(start: tuple[float, float], end: tuple[float, float], count: int, swing: float = 5) -> list[tuple[float, float]]:
    """`count` world points evenly spaced between `start` and `end`, alternately `swing` below and above."""
    return [
        (start[0] + (end[0] - start[0]) * (i + 1) / (count + 1), start[1] + (end[1] - start[1]) * (i + 1) / (count + 1) + (swing if i % 2 == 0 else -swing))
        for i in range(count)
    ]


def label_at(dx: float, dy: float) -> JSON:
    return free_end(dx, dy)


def poly_points(points: list[tuple[float, float]]) -> list[JSON]:
    return [{"x": x, "y": y} for x, y in points]


def default_props(kind: str) -> JSON:
    if kind == "note":
        return {"text": "", "color": "#f2e3bd", "size": 14, "wrap": True}
    if kind == "room":
        return {"shape": "rect", "label": "", "color": "#d9d2c3"}
    if kind == "line":
        return {"weight": "fine", "dash": "solid", "color": "#4a4036", "label": "", "points": [free_end(0, 0), free_end(50, 0)]}
    if kind == "poi":
        return {"shape": "rect", "label": "", "color": "#c9a66b"}
    if kind == "frame":
        return {"weight": "fine", "dash": "dashed", "color": "#4a4036", "label": ""}
    raise ValueError(f"no default props for kind {kind!r}")


DEFAULT_SIZE = {"note": (30, 20), "room": (40, 30), "image": (25, 25), "line": (0, 0), "poi": (5, 5), "frame": (100, 80)}


def build_object(kind: str, *, omit: tuple[str, ...] = (), props: JSON | None = None, **fields: Any) -> JSON:
    """A full object of `kind`; see the module docstring for the override rules."""
    prop_names = PROP_NAMES[kind]
    unknown = [name for name in fields if name not in TOP_LEVEL and name not in prop_names]
    if unknown:
        raise ValueError(f"unknown field(s) for kind {kind!r}: {unknown}")

    if props is None:
        base = default_props(kind) if kind != "image" else {}
        base.update({name: fields.pop(name) for name in list(fields) if name in prop_names})
        props = base
    elif any(name in prop_names for name in fields):
        raise ValueError("pass either props= or individual props, not both")

    if kind == "image" and props == {}:
        raise ValueError("an image needs file=, natural_w= and natural_h=")

    width, height = DEFAULT_SIZE[kind]
    obj: JSON = {
        "id": new_id(),
        "kind": kind,
        "parent": "",
        "x": 0,
        "y": 0,
        "w": width,
        "h": height,
        "rot": 0,
        "props": props,
    }
    obj.update(fields)

    for name in omit:
        obj.pop(name, None)

    return obj


def note(**fields: Any) -> JSON:
    return build_object("note", **fields)


def room(**fields: Any) -> JSON:
    return build_object("room", **fields)


def line(**fields: Any) -> JSON:
    return build_object("line", **fields)


def poi(**fields: Any) -> JSON:
    return build_object("poi", **fields)


def frame(**fields: Any) -> JSON:
    return build_object("frame", **fields)


def image(*, file: str, natural_w: int = 100, natural_h: int = 100, label: str = "", **fields: Any) -> JSON:
    return build_object("image", file=file, natural_w=natural_w, natural_h=natural_h, label=label, **fields)


def valid_object(kind: str, **fields: Any) -> JSON:
    """A valid object of any kind; images reference a placeholder file, so a server must be
    given a real upload via `image(file=...)` when the reference is validated."""
    if kind == "image":
        fields.setdefault("file", "0" * 64 + ".png")
        return image(**fields)
    return build_object(kind, **fields)


def add_op(obj: JSON, op_id: str | None = None) -> JSON:
    return {"op_id": op_id or new_id(), "type": "add", "object": copy.deepcopy(obj)}


def update_op(object_id: str, kind: str, patch: JSON, op_id: str | None = None) -> JSON:
    return {"op_id": op_id or new_id(), "type": "update", "id": object_id, "kind": kind, "patch": copy.deepcopy(patch)}


def delete_op(object_id: str, op_id: str | None = None) -> JSON:
    return {"op_id": op_id or new_id(), "type": "delete", "id": object_id}


def meta_op(op_id: str | None = None, **patch: Any) -> JSON:
    return {"op_id": op_id or new_id(), "type": "meta", "patch": patch}


def revert_op(seq: int, op_id: str | None = None) -> JSON:
    """A `revert` of the op applied with `seq` ([OPS-16])."""
    return {"op_id": op_id or new_id(), "type": "revert", "seq": seq}


def batch_op(ops: list[JSON], op_id: str | None = None) -> JSON:
    """A `batch` of `ops` ([OPS-12]); their own op ids are dropped, since a batch's ops carry none ([OPS-12e])."""
    inner = [{key: value for key, value in copy.deepcopy(op).items() if key != "op_id"} for op in ops]
    return {"op_id": op_id or new_id(), "type": "batch", "ops": inner}


def flattened(ops: list[JSON]) -> list[JSON]:
    """The ops a list stands for, each batch replaced by the ops it holds."""
    return [inner for op in ops for inner in (op.get("ops", []) if op.get("type") == "batch" else [op])]


def apply_to_known(known: JSON, op: JSON) -> JSON | None:
    """The client-side expectation of an object after an add or update op, for bookkeeping."""
    if op["type"] == "add":
        return copy.deepcopy(op["object"])
    if op["type"] == "update":
        updated = copy.deepcopy(known)
        updated.update(copy.deepcopy(op["patch"]))
        return updated
    return None
