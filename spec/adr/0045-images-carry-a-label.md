# 0045. Images carry a label

- **Status:** Proposed
- **Date:** 2026-11-16

## Context

Rooms, POIs and lines carry a free-text `label` and an optional `label_at` offset ([OBJ-7], [OBJ-14], [OBJ-15], [OBJ-17]); images carry only `file`, `natural_w` and `natural_h` ([OBJ-10]). A GM who drops a map or a handout has no way to caption it on the board. The image prop set is part of the wire format, in `add` and `update` ops, snapshots and events, and of the storage format, as the stored props JSON of each image object, so extending it is a format change.

## Decision

An image's props become `file`, `natural_w`, `natural_h`, `label`, with an optional `label_at`, exactly as the other labelled kinds carry them. `label` is required on the wire: an image `add` or props `update` without it is rejected with `invalid_payload` ([OPS-10o]), like a room, POI or line without one. The client sends `label: ""` for every image it drops or pastes.

Stored images are not migrated. Image props stored before this change lack `label`, and the store decodes them leniently, so they load with an empty label and are written back with one on their next change.

The client draws an image's label centered just below the upright box bounding its drawn, rotated outline ([UI-39]), so the caption never covers the picture, and never rotates the label. Editing ([UI-29]), dragging ([UI-30]) and offset drawing ([UI-31c]) are the existing label paths, now open to images.

## Alternatives

- **`label` optional on images, missing meaning empty.** It would keep working for an image copied to the clipboard before the change and pasted after it ([UI-34m]), and for a tab still running the old client. Rejected by the user for consistency with the other labelled kinds: those cases fail once with a transient notice, and a reload or a fresh copy fixes them.
- **`label` optional and omitted from broadcasts when empty.** The prop set would vary between images, pushing presence checks into every client and step. Rejected.
- **The label centered on the image, as on a room.** It would cover the map or handout the image exists to show. Rejected.
- **The dropped file's name as the initial label.** File names such as screenshots' are mostly noise, and pasted images have none, so the two paths would differ. Rejected.

## Consequences

Every labelled kind now shares one label model, so the popover, label gestures and render list treat images like rooms, POIs and lines. A board copy made before the deploy that holds an image is refused when pasted, and an image add from a stale tab is refused until the tab reloads. The store must keep decoding image props leniently; if a stricter decoder is ever adopted, stored images without `label` need a migration first.
