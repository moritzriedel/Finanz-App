"use strict";

// Anmeldung (PKCE ohne Rücksprung-Adresse) und Zugriff auf die eine Datendatei.
const Dropbox = (() => {
  // Lokales Testen schreibt in eine eigene Datei und berührt die echten Daten nicht.
  const FILE = location.hostname === "localhost" ? "/finanzen-test.json" : "/finanzen.json";
  let accessToken = null;
  let expiresAt = 0;

  const base64url = (bytes) =>
    btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  async function authUrl() {
    let verifier = localStorage.getItem("verifier");
    if (!verifier) {
      verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
      localStorage.setItem("verifier", verifier);
    }
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return "https://www.dropbox.com/oauth2/authorize?" + new URLSearchParams({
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

  async function connect(code) {
    const body = await tokenRequest({
      grant_type: "authorization_code",
      code: code.trim(),
      code_verifier: localStorage.getItem("verifier"),
    });
    localStorage.setItem("refreshToken", body.refresh_token);
    localStorage.setItem("since", new Date().toISOString());
    localStorage.removeItem("verifier");
  }

  async function content(endpoint, arg, body) {
    if (!accessToken || Date.now() >= expiresAt) {
      await tokenRequest({ grant_type: "refresh_token", refresh_token: localStorage.getItem("refreshToken") });
    }
    const headers = { Authorization: "Bearer " + accessToken, "Dropbox-API-Arg": JSON.stringify(arg) };
    if (body !== undefined) headers["Content-Type"] = "application/octet-stream";
    return fetch("https://content.dropboxapi.com/2/files/" + endpoint, { method: "POST", headers, body });
  }

  // Liefert { data, rev }; data ist null, wenn es noch keine Datei gibt.
  async function read(path = FILE) {
    const res = await content("download", { path });
    if (res.status === 409 && (await res.clone().text()).includes("not_found")) return { data: null, rev: null };
    if (!res.ok) throw new Error("Laden fehlgeschlagen (" + res.status + ")");
    const rev = JSON.parse(res.headers.get("dropbox-api-result")).rev;
    return { data: await res.json(), rev };
  }

  // rev schützt davor, eine inzwischen geänderte Datei zu überschreiben.
  async function write(data, rev, path = FILE) {
    const mode = rev ? { ".tag": "update", update: rev } : "add";
    const res = await content("upload", { path,mode, autorename: false, strict_conflict: true }, JSON.stringify(data));
    if (res.status === 409) {
      throw new Error("Nicht gespeichert: Die Daten wurden inzwischen auf einem anderen Gerät geändert. Bitte „Neu laden“.");
    }
    if (!res.ok) throw new Error("Speichern fehlgeschlagen (" + res.status + ")");
    return (await res.json()).rev;
  }

  return {
    authUrl, connect, read, write,
    isConnected: () => !!localStorage.getItem("refreshToken"),
    forget: () => { localStorage.removeItem("refreshToken"); accessToken = null; },
    logout: () => { localStorage.clear(); accessToken = null; },
  };
})();
