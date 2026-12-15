from pathlib import Path

import core_format_check


def write(path: Path, text: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def test_a_json_tag_in_the_core_is_caught(tmp_path: Path) -> None:
    path = write(
        tmp_path / "core" / "object.odin",
        'package core\n\nProps :: struct {\n\tlabel_at: Maybe(int) `json:",omitempty"`,\n}\n',
    )

    assert core_format_check.check(path) == [f"{path}:4: a json tag in the core"]


def test_a_plain_core_struct_is_not_caught(tmp_path: Path) -> None:
    path = write(
        tmp_path / "core" / "object.odin",
        "package core\n\n// no `json:` tag may stand here\nProps :: struct {\n\tlabel_at: Maybe(int),\n}\n",
    )

    assert core_format_check.check(path) == []


def test_a_core_object_as_a_wire_field_is_caught(tmp_path: Path) -> None:
    path = write(
        tmp_path / "web" / "op_wire.odin",
        'package web\n\nAdd_Op_Wire :: struct {\n\top_id: string,\n\tobject: core.Object,\n}\n',
    )

    assert core_format_check.check(path) == [
        f"{path}:5: Add_Op_Wire takes core.Object as a field type"
    ]


def test_a_core_props_inside_a_maybe_is_caught(tmp_path: Path) -> None:
    path = write(
        tmp_path / "store" / "writer.odin",
        "package store\n\nStored_Op :: struct {\n\tprops: Maybe(core.Props),\n}\n",
    )

    assert core_format_check.check(path) == [
        f"{path}:4: Stored_Op takes core.Props as a field type"
    ]


def test_an_envelope_field_is_caught_across_lines(tmp_path: Path) -> None:
    path = write(
        tmp_path / "web" / "op_wire.odin",
        "package web\n\nUpdate_Op_Wire :: struct {\n\tpatch: Maybe(\n\t\tcore.Object_Patch),\n}\n",
    )

    assert core_format_check.check(path) == [
        f"{path}:5: Update_Op_Wire takes core.Object_Patch as a field type"
    ]


def test_an_alias_is_caught(tmp_path: Path) -> None:
    path = write(
        tmp_path / "web" / "object_wire.odin",
        "package web\n\nObject_Wire :: core.Object\n",
    )

    assert core_format_check.check(path) == [f"{path}:3: Object_Wire aliases core.Object"]


def test_a_union_variant_is_caught(tmp_path: Path) -> None:
    path = write(
        tmp_path / "store" / "writer.odin",
        "package store\n\nStored_Thing :: union {\n\tcore.Object,\n}\n",
    )

    assert core_format_check.check(path) == [
        f"{path}:4: Stored_Thing takes core.Object as a variant"
    ]


def test_the_writers_unmarshaled_queue_records_are_exempt(tmp_path: Path) -> None:
    path = write(
        tmp_path / "store" / "writer.odin",
        "package store\n\nPending_State :: struct {\n\tmeta: core.Chamber_Meta,\n}\n",
    )

    assert core_format_check.check(path) == []


def test_adapter_owned_types_and_core_enums_are_not_caught(tmp_path: Path) -> None:
    path = write(
        tmp_path / "web" / "op_wire.odin",
        "package web\n\n"
        "Object_Wire :: struct {\n"
        "\tkind: core.Object_Kind,\n"
        "\tx, y: f64,\n"
        "\tprops: Props_Wire,\n"
        "}\n\n"
        "object_wire :: proc(object: core.Object) -> Object_Wire {\n"
        "\treturn Object_Wire{}\n"
        "}\n",
    )

    assert core_format_check.check(path) == []
