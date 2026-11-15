import { takeRememberedName } from "../state/naming";
import type { Joined } from "../state/naming";

const form = document.querySelector<HTMLFormElement>("form");
const failure = document.querySelector<HTMLElement>('[role="alert"]');

const FAILURE_MESSAGES: Record<string, string> = {
  invalid_obol: "That obol does not open this chamber.",
};
const GENERIC_FAILURE = "Could not join the chamber. Try again.";

interface Failure {
  error?: string;
}

async function failureMessage(response: Response): Promise<string> {
  const reply: Failure = await response.json().catch(() => ({}));
  return (reply.error && FAILURE_MESSAGES[reply.error]) ?? GENERIC_FAILURE;
}

function showFailure(message: string): void {
  if (!failure) return;
  failure.textContent = message;
  failure.hidden = false;
}

async function join(target: HTMLFormElement, obol: string): Promise<void> {
  const response = await fetch(target.action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ obol }),
  });

  if (response.ok) {
    const joined: Joined = await response.json();
    await takeRememberedName(joined);
    location.assign(joined.url);
    return;
  }

  showFailure(await failureMessage(response));
}

form?.addEventListener("submit", (event) => {
  event.preventDefault();
  if (failure) failure.hidden = true;

  join(form, String(new FormData(form).get("obol"))).catch(() => showFailure(GENERIC_FAILURE));
});
