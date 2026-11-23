// What a refusal code says to the member.

export const SESSION_REFUSAL = "invalid_session";

const REFUSAL_MESSAGES: Record<string, string> = {
  [SESSION_REFUSAL]: "Your session has ended; rejoin to keep editing.",
  object_quota_exceeded: "The board holds as many objects as it may.",
  image_quota_exceeded: "The chamber holds as many images as it may.",
  image_from_another_chamber: "That image belongs to another chamber and cannot be pasted here.",
  image_too_large: "That image is too large.",
  payload_too_large: "That change is too large.",
};

export function refusalMessage(code: string): string {
  return REFUSAL_MESSAGES[code] ?? `The change was refused: ${code}.`;
}
