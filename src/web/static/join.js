const form = document.querySelector("form");
const failure = document.querySelector('[role="alert"]');

const FAILURE_MESSAGES = {
  invalid_obol: "That obol does not open this chamber.",
  invalid_display_name: "Enter a name of 1 to 40 characters.",
};
const GENERIC_FAILURE = "Could not join the chamber. Try again.";

async function failureMessage(response) {
  const reply = await response.json().catch(() => ({}));
  return FAILURE_MESSAGES[reply.error] ?? GENERIC_FAILURE;
}

function showFailure(message) {
  failure.textContent = message;
  failure.hidden = false;
}

async function join(fields) {
  const response = await fetch(form.action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fields),
  });

  if (response.ok) {
    location.reload();
    return;
  }

  showFailure(await failureMessage(response));
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  failure.hidden = true;

  const fields = new FormData(form);
  join({ name: fields.get("name"), obol: fields.get("obol") }).catch(() => showFailure(GENERIC_FAILURE));
});
