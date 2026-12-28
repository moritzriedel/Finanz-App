"use strict";

const $ = (id) => document.getElementById(id);
const empty = () => ({ version: 1, accounts: [], months: {} });

let data = empty();
let rev = null;
let draft = { entries: {}, transfers: [] }; // Eingaben des gewählten Monats als Text
let dirty = false;
let tab = "entry";

const status = (text) => { $("status").textContent = text; };
const accountName = (id) => (data.accounts.find((a) => a.id === id) || { name: "?" }).name;

// Elemente immer über textContent füllen, nie über innerHTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function show(view) {
  for (const id of ["connect", "entry", "settings"]) $(id).hidden = id !== view;
  $("tabs").hidden = view === "connect";
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === view));
}

/* ---------- Monatseingabe ---------- */

const shownAccounts = () => data.accounts.filter((a) => a.active || data.months[$("month").value]?.entries[a.id]);

// Ergänzt draft um fehlende Konten, ohne schon Getipptes zu überschreiben.
function syncDraft() {
  const month = $("month").value;
  const stored = data.months[month];
  const entries = {};
  for (const account of shownAccounts()) {
    const saved = stored?.entries[account.id];
    const previous = previousEntry(data, month, account.id);
    entries[account.id] = draft.entries[account.id] || {
      balance: formatInput(saved ? saved.balance : previous?.balance),
      moved: formatInput(saved?.moved),
      cash: formatInput(saved ? saved.cash : previous?.cash),
    };
  }
  draft.entries = entries;
  draft.transfers = draft.transfers.filter((t) => entries[t.from] && entries[t.to]);
}

function resetDraft() {
  draft = { entries: {}, transfers: (data.months[$("month").value]?.transfers || []).map((t) => ({ ...t })) };
  dirty = false;
  syncDraft();
}

function moneyField(label, values, key, signed) {
  const input = el("input", { value: values[key], inputMode: "decimal", autocomplete: "off" });
  const changed = () => { values[key] = input.value; dirty = true; updateSummary(); };
  input.addEventListener("input", changed);
  const row = el("div", { className: "field" }, input);
  if (signed) {
    // Die Zahlentastatur am iPhone hat kein Minuszeichen.
    const sign = el("button", { type: "button", className: "secondary sign", textContent: "±", ariaLabel: label + ": Vorzeichen wechseln" });
    sign.addEventListener("click", () => {
      input.value = input.value.startsWith("-") ? input.value.slice(1) : "-" + input.value;
      changed();
    });
    row.prepend(sign);
  }
  input.ariaLabel = label;
  return el("div", {}, el("span", { textContent: label }), row);
}

function renderEntry() {
  const month = $("month").value;
  $("monthState").textContent = data.months[month] ? "Bereits gespeichert, Änderungen überschreiben den Monat." : "Noch nicht gespeichert.";
  const accounts = shownAccounts();
  $("accounts").replaceChildren(...accounts.map((account) => {
    const values = draft.entries[account.id];
    const auto = AUTO_MOVED.includes(account.type);
    const card = el("div", { className: "card" },
      el("h2", { textContent: account.name }),
      el("p", { className: "hint", textContent: TYPES[account.type] }),
      moneyField("Kontostand", values, "balance", true),
      moneyField(auto ? "Bewegt ohne Umbuchungen (leer = automatisch)" : "Bewegt ohne Umbuchungen", values, "moved", true));
    if (account.type === "depot") card.append(moneyField("davon nicht investiert", values, "cash", false));
    const info = el("p", { className: "hint" });
    info.dataset.info = account.id;
    card.append(info);
    return card;
  }));
  if (!accounts.length) $("accounts").append(el("p", { textContent: "Lege zuerst unter „Einstellungen“ deine Konten an." }));

  $("transferBox").hidden = accounts.length < 2;
  for (const select of [$("from"), $("to")]) {
    const chosen = select.value;
    select.replaceChildren(...accounts.map((a) => el("option", { value: a.id, textContent: a.name })));
    if (accounts.some((a) => a.id === chosen)) select.value = chosen;
    else if (select.id === "to" && accounts[1]) select.value = accounts[1].id;
  }
  $("transfers").replaceChildren(...draft.transfers.map((t, index) => {
    const remove = el("button", { type: "button", className: "secondary sign", textContent: "✕", ariaLabel: "Umbuchung entfernen" });
    remove.addEventListener("click", () => { draft.transfers.splice(index, 1); dirty = true; renderEntry(); });
    return el("li", {}, el("span", { textContent: `${accountName(t.from)} → ${accountName(t.to)}: ${formatEuro(t.amount)}` }), remove);
  }));
  updateSummary();
}

// Wandelt die Texte in Cent um. Wirft bei fehlenden oder ungültigen Werten.
function parseDraft() {
  const entries = {};
  for (const [id, values] of Object.entries(draft.entries)) {
    const depot = data.accounts.find((a) => a.id === id).type === "depot";
    const balance = parseMoney(values.balance);
    const moved = parseMoney(values.moved);
    const cash = depot ? parseMoney(values.cash) || 0 : null;
    // Ein noch nie erfasstes Konto darf leer bleiben, z. B. beim Nachtragen alter Monate.
    const untouched = balance === null && !previousEntry(data, $("month").value, id)
      && !draft.transfers.some((t) => t.from === id || t.to === id);
    if (untouched) continue;
    if (balance === null) throw new Error(`Bei „${accountName(id)}“ fehlt der Kontostand.`);
    if ([balance, moved, cash].some(Number.isNaN)) throw new Error(`Bei „${accountName(id)}“ ist eine Zahl ungültig.`);
    if (depot && (cash < 0 || cash > Math.max(balance, 0))) throw new Error(`„Nicht investiert“ bei „${accountName(id)}“ muss zwischen 0 und dem Kontostand liegen.`);
    entries[id] = depot ? { balance, moved, cash } : { balance, moved };
  }
  return { entries, transfers: draft.transfers };
}

function updateSummary() {
  document.querySelectorAll("[data-info]").forEach((p) => { p.textContent = ""; });
  let monthData;
  try { monthData = parseDraft(); } catch (error) {
    $("summary").replaceChildren(el("dt", { textContent: error.message }));
    return;
  }
  const result = evaluate(data, $("month").value, monthData);
  for (const [id, row] of Object.entries(result.rows)) {
    document.querySelector(`[data-info="${CSS.escape(id)}"]`).textContent = row.first
      ? "Erster Stand: zählt als Anfangsbestand."
      : `Bewegt gesamt ${formatEuro(row.moved)} · Ertrag ${formatEuro(row.gain)}`;
  }
  const lines = [["Gesamtvermögen", formatEuro(result.total)]];
  if (result.previousTotal || result.savings || result.gain) {
    lines.push(["Sparrate", formatEuro(result.savings)], ["Kapitalerträge", formatEuro(result.gain)]);
  }
  if (result.percent !== null) lines.push(["Rendite", result.percent.toLocaleString("de-DE", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 2 })]);
  if (result.opening) lines.push(["Neu erfasster Anfangsbestand", formatEuro(result.opening)]);
  $("summary").replaceChildren(...lines.flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v })]));
}

function addTransfer() {
  const from = $("from").value;
  const to = $("to").value;
  const amount = parseMoney($("amount").value);
  if (from === to) throw new Error("„Von“ und „Nach“ müssen verschieden sein.");
  if (!(amount > 0)) throw new Error("Bitte einen Betrag größer als 0 eingeben.");
  draft.transfers.push({ from, to, amount });
  $("amount").value = "";
  dirty = true;
  renderEntry();
  status("Umbuchung hinzugefügt, noch nicht gespeichert.");
}

async function saveMonth() {
  if (!shownAccounts().length) throw new Error("Es gibt noch keine Konten.");
  const month = $("month").value;
  const monthData = parseDraft();
  await persist((next) => { next.months[month] = monthData; });
  resetDraft();
  renderEntry();
  status("Gespeichert.");
}

/* ---------- Einstellungen ---------- */

// Änderung erst an einer Kopie; übernommen wird sie nur, wenn das Speichern klappt.
async function persist(change) {
  status("Speichere …");
  const next = structuredClone(data);
  change(next);
  rev = await Dropbox.write(next, rev);
  data = next;
}

const usedInMonths = (id) => Object.values(data.months).some((m) => m.entries[id]);

function latestBalance(id) {
  const key = Object.keys(data.months).filter((m) => data.months[m].entries[id]).sort().pop();
  return key ? data.months[key].entries[id].balance : 0;
}

async function changeAccounts(change, message) {
  await persist(change);
  syncDraft();
  renderEntry();
  renderSettings();
  status(message);
}

function renderSettings() {
  $("accountList").replaceChildren(...data.accounts.map((account) => {
    const name = el("input", { value: account.name, maxLength: 40, ariaLabel: "Name" });
    const rename = el("button", { type: "button", className: "secondary", textContent: "Name speichern" });
    rename.addEventListener("click", () => run(async () => {
      const value = name.value.trim();
      if (!value) throw new Error("Der Name darf nicht leer sein.");
      await changeAccounts((next) => { next.accounts.find((a) => a.id === account.id).name = value; }, "Name gespeichert.");
    }));
    const used = usedInMonths(account.id);
    const toggle = el("button", { type: "button", className: "secondary", textContent: !used ? "Löschen" : account.active ? "Stilllegen" : "Wieder aktivieren" });
    toggle.addEventListener("click", () => run(async () => {
      if (!used) {
        await changeAccounts((next) => { next.accounts = next.accounts.filter((a) => a.id !== account.id); }, "Konto gelöscht.");
        return;
      }
      if (account.active && latestBalance(account.id) !== 0) throw new Error("Stilllegen geht erst, wenn der letzte Kontostand 0 ist (z. B. per Umbuchung leeren).");
      await changeAccounts((next) => { next.accounts.find((a) => a.id === account.id).active = !account.active; }, "Gespeichert.");
    }));
    return el("div", { className: "card" },
      el("p", { className: "hint", textContent: TYPES[account.type] + (account.active ? "" : " · stillgelegt") }),
      name, rename, toggle);
  }));
  if (!data.accounts.length) $("accountList").append(el("p", { textContent: "Noch keine Konten." }));
  const since = localStorage.getItem("since");
  $("since").textContent = since ? "Angemeldet seit " + new Date(since).toLocaleString("de-DE") : "";
}

async function addAccount() {
  const name = $("newName").value.trim();
  if (!name) throw new Error("Bitte einen Namen eingeben.");
  const account = { id: crypto.randomUUID(), name, type: $("newType").value, active: true };
  await changeAccounts((next) => { next.accounts.push(account); }, "Konto angelegt.");
  $("newName").value = "";
}

/* ---------- Ablauf ---------- */

async function load() {
  status("Lade …");
  const file = await Dropbox.read();
  if (file.data && file.data.version !== 1) throw new Error("Die Datendatei hat eine neuere Version. Bitte die App neu öffnen.");
  data = file.data || empty();
  rev = file.rev;
  resetDraft();
  renderEntry();
  renderSettings();
  show(tab);
  status("");
}

async function prepareLogin() {
  show("connect");
  $("authLink").href = await Dropbox.authUrl();
}

async function run(action) {
  const buttons = document.querySelectorAll("button");
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await action();
  } catch (error) {
    // invalid_grant: Zugriff entzogen oder Code falsch/abgelaufen
    if (error.code === "invalid_grant") {
      Dropbox.forget();
      await prepareLogin();
    }
    status(error.message);
  } finally {
    document.querySelectorAll("button").forEach((b) => { b.disabled = false; });
  }
}

document.querySelectorAll("nav button").forEach((button) => button.addEventListener("click", () => {
  tab = button.dataset.tab;
  status("");
  show(tab);
}));
$("connectBtn").addEventListener("click", () => run(async () => {
  await Dropbox.connect($("code").value);
  $("code").value = "";
  await load();
}));
$("logoutBtn").addEventListener("click", () => run(async () => {
  Dropbox.logout();
  data = empty();
  rev = null;
  status("Abgemeldet.");
  await prepareLogin();
}));
$("saveBtn").addEventListener("click", () => run(saveMonth));
$("reloadBtn").addEventListener("click", () => run(load));
$("addAccount").addEventListener("click", () => run(addAccount));
$("addTransfer").addEventListener("click", () => run(async () => addTransfer()));

let shownMonth;
$("month").addEventListener("change", () => {
  if (!$("month").value || (dirty && !confirm("Ungespeicherte Eingaben verwerfen?"))) {
    $("month").value = shownMonth;
    return;
  }
  shownMonth = $("month").value;
  resetDraft();
  renderEntry();
  status("");
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !dirty && Dropbox.isConnected()) run(load);
});

const today = new Date();
$("month").value = shownMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
$("newType").replaceChildren(...Object.entries(TYPES).map(([value, textContent]) => el("option", { value, textContent })));

if (!APP_KEY) status("Es fehlt der App key in config.js.");
else if (Dropbox.isConnected()) run(load);
else run(prepareLogin);
