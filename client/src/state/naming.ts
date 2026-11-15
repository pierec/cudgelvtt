// The display name this browser remembers, in any chamber ([UI-14], [UI-14b], [UI-14d], [UI-14e]).

import { postName } from "../domain/sync";

const REMEMBERED_NAME_KEY = "cudgelvtt.name";
const MAX_DISPLAY_NAME_LENGTH = 40;
const LOST_SOUL = /^Lost soul #[0-9A-Z]{4}$/;

export const INVALID_DISPLAY_NAME = "invalid_display_name";

const NAME_REFUSAL_MESSAGES: Record<string, string> = {
  name_taken: "Someone here already goes by that name.",
  [INVALID_DISPLAY_NAME]: "Enter a name of 1 to 40 characters.",
};

const GENERIC_NAME_REFUSAL = "Could not take that name. Try again.";

export function isLostSoul(name: string): boolean {
  return LOST_SOUL.test(name);
}

// Whether the server could take the name at all: 1 to 40 characters.
export function isValidDisplayName(name: string): boolean {
  return name !== "" && [...name].length <= MAX_DISPLAY_NAME_LENGTH;
}

export function nameRefusalMessage(code: string): string {
  return NAME_REFUSAL_MESSAGES[code] ?? GENERIC_NAME_REFUSAL;
}

export function rememberedName(): string {
  try {
    return localStorage.getItem(REMEMBERED_NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberName(name: string): void {
  try {
    localStorage.setItem(REMEMBERED_NAME_KEY, name);
  } catch {
    return;
  }
}

export interface Joined {
  id: string;
  name: string;
  url: string;
}

// A member joining under a lost-soul name takes the remembered name before the board connects, so others see
// them arrive under it; a refusal is left to the board, which prompts.
export async function takeRememberedName(joined: Joined): Promise<void> {
  const remembered = rememberedName();

  if (isLostSoul(joined.name) && isValidDisplayName(remembered)) {
    await postName(`/c/${encodeURIComponent(joined.id)}/name`, remembered);
  }
}
