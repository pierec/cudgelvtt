// What a refusal code says to the member.

import { SCALE_UNREADABLE } from "../domain/scale";
import { UPLOAD_UNANSWERED } from "../domain/sync";
import { IMAGE_UNREADABLE, IMAGE_UNSUPPORTED, IMAGE_UPLOADING } from "./image-adds.svelte";
import { BECKON_FAILED, EDITS_PAUSED, SESSION_REFUSAL } from "./sync.svelte";

const REFUSAL_MESSAGES: Record<string, string> = {
  [SESSION_REFUSAL]: "Your session has ended; rejoin to keep editing.",
  [EDITS_PAUSED]: "Edits are paused until the connection returns.",
  object_quota_exceeded: "The board holds as many objects as it may.",
  state_quota_exceeded: "The board holds as much as it may; trim some text or clear something away first.",
  image_quota_exceeded: "The chamber holds as many images as it may.",
  image_from_another_chamber: "That image belongs to another chamber and cannot be pasted here.",
  image_too_large: "That image is too large.",
  payload_too_large: "That change is too large.",
  event_too_large: "That change is too big to share with everyone; try it in smaller pieces.",
  stale_op: "The change was not confirmed in time; the board shows what the server kept.",
  revert_superseded: "Cannot undo.",
  revert_expired: "That is too old to undo.",
  [UPLOAD_UNANSWERED]: "The image did not reach the server; try again.",
  [IMAGE_UNREADABLE]: "That image could not be read.",
  [IMAGE_UNSUPPORTED]: "Only PNG, JPEG, WebP and GIF images can be added.",
  [IMAGE_UPLOADING]: "The image is still uploading.",
  [BECKON_FAILED]: "Beckon failed.",
  [SCALE_UNREADABLE]: "A scale is a number and a unit, such as 5 ft.",
};

export function refusalMessage(code: string): string {
  return REFUSAL_MESSAGES[code] ?? `The change was refused: ${code}.`;
}
