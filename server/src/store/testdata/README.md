# Released-format chamber databases

Committed fixtures for the startup-upgrade tests in `../migrate_test.odin`.
Each file is `chamber.db` checkpointed (`wal_checkpoint(TRUNCATE)`, no sidecars)
from a chamber seeded through the HTTP API of the released binary named by the
file, and stopped cleanly (SIGTERM) so the writer's final pass landed.

| file | source tag | stamp | chamber id | obol |
| --- | --- | --- | --- | --- |
| `v1.0.0.db` | v1.0.0 | 9 | VRBH5G5T | VRBH5G5T-RVQ583U8P |
| `v1.7.0.db` | v1.7.0 | 9 | SPFPYE96 | SPFPYE96-WK3NBPZYE |
| `v1.9.0.db` | v1.9.0 | 10 | V9TEMTAF | V9TEMTAF-M4QKBHHWA |

The chamber ids and obol secrets above are the ones seeded into these files;
`migrate_test.odin` records the same values because the chamber id names the
directory a copied fixture loads from and the obol is checked against the
stored hash. Seeding used chamber name "The Sunken Vault" (via a meta op),
fixed object/op uuids (`seed_fixture.py`), a room, two notes, two lines, a
POI, an update and a rename; frames were rejected by v1.0.0 and accepted by
v1.7.0/v1.9.0, hexes were rejected by all three.

## Regenerating

Tests copy fixtures to a scratch store and never mutate these files.

1. In throwaway worktrees outside this tree, check out each tag and build only
   the server (`make -C server build`). The build embeds `out/client/`, which
   the seeding does not exercise: copy this tree's built `out/client/` into
   each worktree's `out/client/` first, and for v1.0.0 also stub `join.js`
   (a copy of `landing.js`; the asset name retired after v1.0.0).
2. Run `seed_fixture.py <tag-worktree>/out/cudgelvtt <port> <workdir> <out.db>`
   once per binary (ports 18081/18082/18083 were used). It starts the binary
   on a scratch data dir, creates and joins a chamber, posts the seed ops,
   stops the server with SIGTERM, checkpoints, and copies `chamber.db` out.
3. Record the new chamber id and obol from the script's JSON manifest in the
   table above and in `migrate_test.odin`, and verify the stamp with
   `PRAGMA user_version`.
