import { generateChamberName } from "../domain/chamber-names";

function required<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

interface Created {
  id: string;
  url: string;
  obol: string;
}

interface Failure {
  error?: string;
}

const createForm = required<HTMLFormElement>(document, "#create");
const joinForm = required<HTMLFormElement>(document, "#join");
const failure = required<HTMLElement>(createForm, '[role="alert"]');
const entry = required<HTMLElement>(document, ".entry");
const reveal = required<HTMLElement>(document, '[aria-label="obol"]');

const GENERIC_FAILURE = "Could not create the chamber. Try again.";
const FAILURE_MESSAGES: Record<string, string> = {
  chamber_limit: "This server holds no more chambers.",
};

function showFailure(message: string): void {
  failure.textContent = message;
  failure.hidden = false;
}

function showCreated(created: Created): void {
  const link = required<HTMLAnchorElement>(reveal, "[data-chamber-link]");
  link.href = `/c/${encodeURIComponent(created.id)}`;
  link.textContent = created.url;
  required<HTMLElement>(reveal, "[data-obol]").textContent = created.obol;
  entry.hidden = true;
  reveal.hidden = false;
}

const copyButton = required<HTMLButtonElement>(reveal, "[data-copy]");
const COPY_LABEL = "Copy";
const COPIED_LABEL = "Copied!";
const COPIED_MS = 2000;
let revertCopied: ReturnType<typeof setTimeout> | undefined;

async function copyObol(): Promise<void> {
  await navigator.clipboard.writeText(required<HTMLElement>(reveal, "[data-obol]").textContent ?? "");
  copyButton.textContent = COPIED_LABEL;
  clearTimeout(revertCopied);
  revertCopied = setTimeout(() => {
    copyButton.textContent = COPY_LABEL;
  }, COPIED_MS);
}

copyButton.addEventListener("click", () => {
  copyObol().catch(() => {});
});

async function create(name: string): Promise<void> {
  const response = await fetch(createForm.action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });

  if (response.ok) {
    showCreated(await response.json());
    return;
  }

  const reply: Failure = await response.json().catch(() => ({}));
  showFailure((reply.error && FAILURE_MESSAGES[reply.error]) ?? GENERIC_FAILURE);
}

createForm.addEventListener("submit", (event) => {
  event.preventDefault();
  failure.hidden = true;

  create(generateChamberName()).catch(() => showFailure(GENERIC_FAILURE));
});

const joinFailure = required<HTMLElement>(joinForm, '[role="alert"]');
const JOIN_FAILURE_MESSAGES: Record<string, string> = {
  invalid_obol: "That obol does not open this chamber.",
};
const GENERIC_JOIN_FAILURE = "Could not join the chamber. Try again.";

function showJoinFailure(message: string): void {
  joinFailure.textContent = message;
  joinFailure.hidden = false;
}

async function join(obol: string): Promise<void> {
  const response = await fetch(joinForm.action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ obol }),
  });

  if (response.ok) {
    const joined: { url: string } = await response.json();
    location.assign(joined.url);
    return;
  }

  const reply: Failure = await response.json().catch(() => ({}));
  showJoinFailure((reply.error && JOIN_FAILURE_MESSAGES[reply.error]) ?? GENERIC_JOIN_FAILURE);
}

joinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  joinFailure.hidden = true;

  join(String(new FormData(joinForm).get("obol"))).catch(() => showJoinFailure(GENERIC_JOIN_FAILURE));
});
