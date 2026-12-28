"use strict";

const FILE = "/sync-test.json";
const $ = (id) => document.getElementById(id);

let accessToken = null;
let expiresAt = 0;
let rev = null; // Version der zuletzt geladenen Datei, schützt vor Überschreiben

const status = (text) => { $("status").textContent = text; };

function show(connected) {
  $("connect").hidden = connected;
  $("data").hidden = !connected;
}

const base64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// Anmeldung mit PKCE ohne Rücksprung-Adresse: Dropbox zeigt einen Code an.
// Das funktioniert auch in der App auf dem iPhone-Startbildschirm.
async function prepareLogin() {
  show(false);
  let verifier = localStorage.getItem("verifier");
  if (!verifier) {
    verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
    localStorage.setItem("verifier", verifier);
  }
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  $("authLink").href = "https://www.dropbox.com/oauth2/authorize?" + new URLSearchParams({
    client_id: APP_KEY,
    response_type: "code",
    token_access_type: "offline",
    code_challenge: base64url(new Uint8Array(hash)),
    code_challenge_method: "S256",
  });
}

async function tokenRequest(params) {
  const res = await fetch("https://api.dropboxapi.com/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: APP_KEY, ...params }),
  });
  const body = await res.json();
  if (!res.ok) {
    const error = new Error(body.error_description || body.error || "Anmeldung fehlgeschlagen");
    error.code = body.error;
    throw error;
  }
  accessToken = body.access_token;
  expiresAt = Date.now() + (body.expires_in - 60) * 1000;
  return body;
}

async function connect() {
  const body = await tokenRequest({
    grant_type: "authorization_code",
    code: $("code").value.trim(),
    code_verifier: localStorage.getItem("verifier"),
  });
  localStorage.setItem("refreshToken", body.refresh_token);
  localStorage.setItem("since", new Date().toISOString());
  localStorage.removeItem("verifier");
  $("code").value = "";
  await load();
}

async function logout() {
  localStorage.clear();
  accessToken = null;
  rev = null;
  $("value").value = "";
  status("Abgemeldet.");
  await prepareLogin();
}

async function token() {
  if (accessToken && Date.now() < expiresAt) return accessToken;
  await tokenRequest({ grant_type: "refresh_token", refresh_token: localStorage.getItem("refreshToken") });
  return accessToken;
}

async function content(endpoint, arg, body) {
  const headers = { Authorization: "Bearer " + await token(), "Dropbox-API-Arg": JSON.stringify(arg) };
  if (body !== undefined) headers["Content-Type"] = "application/octet-stream";
  return fetch("https://content.dropboxapi.com/2/files/" + endpoint, { method: "POST", headers, body });
}

async function load() {
  status("Lade …");
  const res = await content("download", { path: FILE });
  if (res.status === 409 && (await res.clone().text()).includes("not_found")) {
    rev = null;
    $("value").value = "";
    $("saved").textContent = "Noch nichts gespeichert.";
  } else {
    if (!res.ok) throw new Error("Laden fehlgeschlagen (" + res.status + ")");
    rev = JSON.parse(res.headers.get("dropbox-api-result")).rev;
    const data = await res.json();
    $("value").value = data.value;
    $("saved").textContent = "Gespeichert am " + new Date(data.savedAt).toLocaleString("de-DE") + " (" + data.device + ")";
  }
  $("since").textContent = "Angemeldet seit " + new Date(localStorage.getItem("since")).toLocaleString("de-DE");
  show(true);
  status("Aktuell.");
}

async function save() {
  status("Speichere …");
  const device = /iPhone|iPad/.test(navigator.userAgent) ? "iPhone" : "PC";
  const res = await content(
    "upload",
    { path: FILE, mode: rev ? { ".tag": "update", update: rev } : "add", autorename: false, strict_conflict: true },
    JSON.stringify({ value: $("value").value, savedAt: new Date().toISOString(), device }),
  );
  if (res.status === 409) {
    status("Nicht gespeichert: Die Datei wurde inzwischen auf einem anderen Gerät geändert. Bitte „Neu laden“.");
    return;
  }
  if (!res.ok) throw new Error("Speichern fehlgeschlagen (" + res.status + ")");
  await load();
  status("Gespeichert.");
}

async function run(action) {
  const buttons = document.querySelectorAll("button");
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await action();
  } catch (error) {
    // invalid_grant: Zugriff entzogen oder Code falsch/abgelaufen
    if (error.code === "invalid_grant") {
      localStorage.removeItem("refreshToken");
      await prepareLogin();
    }
    status("Fehler: " + error.message);
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

$("connectBtn").addEventListener("click", () => run(connect));
$("saveBtn").addEventListener("click", () => run(save));
$("loadBtn").addEventListener("click", () => run(load));
$("logoutBtn").addEventListener("click", () => run(logout));

// Beim Zurückkehren zur App den neuesten Stand holen, aber keine Eingabe überschreiben.
let dirty = false;
$("value").addEventListener("input", () => { dirty = true; });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !dirty && localStorage.getItem("refreshToken")) run(load);
});
for (const id of ["saveBtn", "loadBtn"]) $(id).addEventListener("click", () => { dirty = false; });

if (!APP_KEY) status("Es fehlt noch der App key in config.js.");
else if (localStorage.getItem("refreshToken")) { show(true); run(load); }
else run(prepareLogin);
