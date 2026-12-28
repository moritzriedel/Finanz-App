// Der "App key" aus der Dropbox App Console. Er ist öffentlich und kein Passwort.
// Das "App secret" gehört NIEMALS hierher, die App braucht es nicht.
const APP_KEY = "of1c9nwd3cjxrps";

// Programmfehler sichtbar machen, statt dass ein Knopf einfach nichts tut.
addEventListener("error", (event) => {
  const line = document.getElementById("status");
  if (line && event.message) line.textContent = "Programmfehler: " + event.message + " (" + String(event.filename).split("/").pop() + ")";
});
