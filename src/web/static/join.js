const form = document.querySelector("form");
const failure = document.querySelector('[role="alert"]');

const FAILURE_MESSAGES = {
  invalid_obol: "That obol does not open this chamber.",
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

async function join(obol) {
  const response = await fetch(form.action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ obol }),
  });

  if (response.ok) {
    location.assign((await response.json()).url);
    return;
  }

  showFailure(await failureMessage(response));
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  failure.hidden = true;

  join(new FormData(form).get("obol")).catch(() => showFailure(GENERIC_FAILURE));
});
