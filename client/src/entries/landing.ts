import { generateChamberName } from "../domain/chamber-names";
import { createFailure, creationMode, creationRequest, GENERIC_CREATE_FAILURE } from "../domain/creation";
import "./pause-rivers-on-hide";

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

interface Joined {
  url: string;
}

const JOIN_FAILURE_MESSAGES: Record<string, string> = {
  invalid_obol: "That obol does not open this chamber.",
};
const GENERIC_JOIN_FAILURE = "Could not join the chamber. Try again.";

function showFailure(message: string, alert: HTMLElement): void {
  alert.textContent = message;
  alert.hidden = false;
}

async function join(target: HTMLFormElement, obol: string, alert: HTMLElement): Promise<void> {
  const response = await fetch(target.action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ obol }),
  });

  if (response.ok) {
    const joined: Joined = await response.json();
    location.assign(joined.url);
    return;
  }

  const reply: Failure = await response.json().catch(() => ({}));
  showFailure((reply.error && JOIN_FAILURE_MESSAGES[reply.error]) ?? GENERIC_JOIN_FAILURE, alert);
}

function wireJoinForm(form: HTMLFormElement): void {
  const alert = required<HTMLElement>(form, '[role="alert"]');
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    alert.hidden = true;
    join(form, String(new FormData(form).get("obol")), alert).catch(() => showFailure(GENERIC_JOIN_FAILURE, alert));
  });
}

const main = required<HTMLElement>(document, "main");
const threshold = main.dataset["threshold"];

if (threshold === "chamber-join") {
  wireJoinForm(required<HTMLFormElement>(document, "#chamber-join"));
} else {
  initLanding();
}

function initLanding(): void {
  const createForm = required<HTMLFormElement>(document, "#create");
  const joinForm = required<HTMLFormElement>(document, "#join");
  const failure = required<HTMLElement>(createForm, '[role="alert"]');
  const entry = required<HTMLElement>(document, ".entry");
  const reveal = required<HTMLElement>(document, '[aria-label="obol"]');
  const landingView = required<HTMLElement>(document, "[data-threshold-landing]");
  const joinView = required<HTMLElement>(document, "[data-threshold-join]");
  const chamberTitle = required<HTMLElement>(document, ".chamber-title");
  const chamberJoinForm = required<HTMLFormElement>(document, "#chamber-join");
  const chamberJoinAlert = required<HTMLElement>(chamberJoinForm, '[role="alert"]');
  const epigraph = document.querySelector<HTMLElement>(".epigraph");

  const mode = creationMode(main.dataset["creation"]);
  let createdName = "";
  let createdChamberId = "";

  function showCreated(created: Created): void {
    const link = required<HTMLAnchorElement>(reveal, "[data-chamber-link]");
    link.href = `/c/${encodeURIComponent(created.id)}`;
    link.textContent = created.url;
    required<HTMLElement>(reveal, "[data-obol]").textContent = created.obol;
    createdChamberId = created.id;
    entry.hidden = true;
    reveal.hidden = false;
    history.pushState({ threshold: "obol-reveal", chamberId: created.id }, "", `/c/${encodeURIComponent(created.id)}/reveal`);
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

  async function create(name: string, danake = "", alert: HTMLElement = failure): Promise<void> {
    const response = await fetch(createForm.action, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(creationRequest(name, mode, danake)),
    });

    if (response.ok) {
      createdName = name;
      showCreated(await response.json());
      return;
    }

    const reply: Failure = await response.json().catch(() => ({}));
    showFailure(createFailure(reply.error), alert);
  }

  const payStep = mode === "danake" ? mountPayStep(entry, createForm, failure, mode, create) : null;

  createForm.addEventListener("submit", (event) => {
    event.preventDefault();
    failure.hidden = true;

    if (payStep) {
      payStep.open();
      return;
    }

    create(generateChamberName()).catch(() => showFailure(GENERIC_CREATE_FAILURE, failure));
  });

  function swapWordmark(mode: "landing" | "join"): void {
    const current = document.querySelector<HTMLElement>("[data-wordmark]");
    if (!current) return;
    const wantTag = mode === "join" ? "p" : "h1";
    if (current.tagName.toLowerCase() === wantTag) {
      current.className = mode === "join" ? "wordmark small" : "wordmark";
      return;
    }
    const next = document.createElement(wantTag);
    next.className = mode === "join" ? "wordmark small" : "wordmark";
    next.setAttribute("data-wordmark", "");
    next.append(...current.childNodes);
    current.replaceWith(next);
  }

  function showChamberJoin(chamberId: string, name: string, push: boolean): void {
    const joinPath = `/c/${encodeURIComponent(chamberId)}/join`;
    chamberTitle.textContent = name;
    chamberJoinForm.action = joinPath;
    chamberJoinAlert.hidden = true;
    landingView.hidden = true;
    joinView.hidden = false;
    if (epigraph) epigraph.hidden = true;
    document.title = name;
    swapWordmark("join");
    if (push) history.pushState({ threshold: "chamber-join", chamberId, name }, "", joinPath);
  }

  function showLandingEntry(): void {
    joinView.hidden = true;
    landingView.hidden = false;
    reveal.hidden = true;
    entry.hidden = false;
    if (epigraph) epigraph.hidden = false;
    document.title = "Cudgel VTT";
    swapWordmark("landing");
  }

  function showReveal(): void {
    joinView.hidden = true;
    landingView.hidden = false;
    reveal.hidden = false;
    entry.hidden = true;
    if (epigraph) epigraph.hidden = false;
    document.title = "Cudgel VTT";
    swapWordmark("landing");
  }

  const revealedLink = required<HTMLAnchorElement>(reveal, "[data-chamber-link]");
  revealedLink.addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const chamberId = revealedLink.href.split("/").pop() ?? "";
    if (!chamberId) return;
    showChamberJoin(chamberId, createdName, true);
  });

  window.addEventListener("popstate", (event) => {
    if (location.pathname === "/") {
      showLandingEntry();
      return;
    }
    const revealMatch = location.pathname.match(/^\/c\/([^/]+)\/reveal$/);
    if (revealMatch) {
      const revealId = revealMatch[1] ?? "";
      if (createdChamberId && decodeURIComponent(revealId) === createdChamberId) {
        showReveal();
      } else {
        location.assign(location.pathname);
      }
      return;
    }
    const match = location.pathname.match(/^\/c\/([^/]+)\/join$/);
    if (match) {
      const state = event.state as { threshold?: string; chamberId?: string; name?: string } | null;
      const chamberId = state?.chamberId ?? match[1] ?? "";
      const name = state?.name ?? createdName;
      showChamberJoin(chamberId, name, false);
    }
  });

  wireJoinForm(joinForm);
  wireJoinForm(chamberJoinForm);
}

function mountPayStep(
  entry: HTMLElement,
  createForm: HTMLFormElement,
  failure: HTMLElement,
  mode: ReturnType<typeof creationMode>,
  create: (name: string, danake?: string, alert?: HTMLElement) => Promise<void>,
): { open: () => void } {
  const template = required<HTMLTemplateElement>(document, "#creation-steps");
  const choice = document.createElement("div");
  choice.className = "choice";
  choice.append(...entry.children);
  entry.append(choice, template.content.cloneNode(true));
  entry.classList.add("stepped");

  const pay = required<HTMLFormElement>(entry, "#pay");
  const danake = required<HTMLInputElement>(pay, 'input[name="danake"]');
  const payFailure = required<HTMLElement>(pay, '[role="alert"]');

  function showStep(stepShown: boolean): void {
    choice.inert = stepShown;
    pay.inert = !stepShown;
    payFailure.hidden = true;
  }

  function swap(stepShown: boolean): void {
    showStep(stepShown);
    (stepShown ? danake : required<HTMLElement>(createForm, "button")).focus();
  }

  showStep(false);

  pay.addEventListener("submit", (event) => {
    event.preventDefault();
    payFailure.hidden = true;

    create(generateChamberName(), danake.value, payFailure).catch(() => showFailure(GENERIC_CREATE_FAILURE, payFailure));
  });

  required<HTMLElement>(pay, "[data-back]").addEventListener("click", () => swap(false));

  pay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      swap(false);
    }
  });

  return { open: () => swap(true) };
}
