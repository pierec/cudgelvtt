const createForm = document.querySelector("#create");
const joinForm = document.querySelector("#join");
const failure = createForm.querySelector('[role="alert"]');
const reveal = document.querySelector('[aria-label="obol"]');

const GENERIC_FAILURE = "Could not create the chamber. Try again.";
const FAILURE_MESSAGES = {
  invalid_name: "Enter a name of 1 to 120 characters.",
  chamber_limit: "This server holds no more chambers.",
};

function showFailure(message) {
  failure.textContent = message;
  failure.hidden = false;
}

function showCreated(created) {
  const link = reveal.querySelector("[data-chamber-link]");
  link.href = `/c/${encodeURIComponent(created.id)}`;
  link.textContent = created.url;
  reveal.querySelector("[data-obol]").textContent = created.obol;
  reveal.hidden = false;
}

async function create(fields) {
  const response = await fetch(createForm.action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fields),
  });

  if (response.ok) {
    showCreated(await response.json());
    return;
  }

  const reply = await response.json().catch(() => ({}));
  showFailure(FAILURE_MESSAGES[reply.error] ?? GENERIC_FAILURE);
}

createForm.addEventListener("submit", (event) => {
  event.preventDefault();
  failure.hidden = true;

  const name = new FormData(createForm).get("name").trim();
  create(name === "" ? {} : { name }).catch(() => showFailure(GENERIC_FAILURE));
});

const joinFailure = joinForm.querySelector('[role="alert"]');
const JOIN_FAILURE_MESSAGES = {
  invalid_obol: "That obol does not open this chamber.",
  invalid_display_name: "Enter a name of 1 to 40 characters.",
  unknown_chamber: "No chamber has that id.",
};
const GENERIC_JOIN_FAILURE = "Could not join the chamber. Try again.";

function showJoinFailure(message) {
  joinFailure.textContent = message;
  joinFailure.hidden = false;
}

async function join(fields) {
  const id = encodeURIComponent(fields.id.trim());
  const response = await fetch(`/c/${id}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: fields.name, obol: fields.obol }),
  });

  if (response.ok) {
    location.assign(`/c/${id}`);
    return;
  }

  const reply = await response.json().catch(() => ({}));
  showJoinFailure(JOIN_FAILURE_MESSAGES[reply.error] ?? GENERIC_JOIN_FAILURE);
}

joinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  joinFailure.hidden = true;

  const fields = new FormData(joinForm);
  join({ id: fields.get("id"), name: fields.get("name"), obol: fields.get("obol") }).catch(() => showJoinFailure(GENERIC_JOIN_FAILURE));
});
