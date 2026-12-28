"use strict";

const empty = () => ({ version: 1, accounts: [], months: {} });

let data = empty();
let rev = null;
let draft = { entries: {}, transfers: [], skipped: [], amounts: {} };// Eingaben des gewählten Monats als Text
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
  for (const id of ["connect", "entry", "analysis", "settings"]) $(id).hidden = id !== view;
  $("tabs").hidden = view === "connect";
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === view));
  Analysis.render(data);
}

/* ---------- Monatseingabe ---------- */

function todayIso() {
  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
const selectedMonth =() => $("date").value.slice(0, 7);
const germanDate = (iso) => iso.split("-").reverse().join(".");

const shownAccounts =() => data.accounts.filter((a) => a.active || data.months[selectedMonth()]?.entries[a.id]);

// Ergänzt draft um fehlende Konten, ohne schon Getipptes zu überschreiben.
function syncDraft() {
  const month = selectedMonth();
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
  const stored = data.months[selectedMonth()];
  draft = { entries: {}, transfers: (stored?.transfers || []).map((t) => ({ ...t })), skipped: [...(stored?.skipped || [])], amounts: {} };
  $("note").value = stored?.note || "";
  dirty = false;
  syncDraft();
}

// Formatiert beim Tippen und hält die Schreibmarke hinter derselben Ziffer.
function liveFormat(input) {
  input.addEventListener("input", () => {
    const count = (text) => text.replace(/[\s€]/g, "").length;
    const before = count(input.value.slice(0, input.selectionStart));
    const formatted = groupDigits(input.value);
    if (formatted === input.value) return;
    input.value = formatted;
    let position = 0;
    while (position < formatted.length && count(formatted.slice(0, position)) < before) position++;
    input.setSelectionRange(position, position);
  });
}

function moneyField(label, values, key, signed) {
  const input = el("input", { value: values[key], inputMode: "decimal", autocomplete: "off" });
  liveFormat(input);
  const changed = () => { values[key] = input.value; dirty = true; updateSummary(); };
  input.addEventListener("input", changed);
  const row = el("div", { className: "field" }, el("span", { className: "money" }, input));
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
  return el("div", { className: "f-" + key }, el("span", { textContent: label }), row);
}

/* ---------- Standardumbuchungen ---------- */

const templates = () => data.templates || [];
const templateLabel = (t) => `${accountName(t.from)} → ${accountName(t.to)}`;

// Vorgemerkt: gilt für diesen Monat und wurde weder bestätigt noch ausgesetzt.
function pendingTemplates() {
  const usable = (id) => draft.entries[id] && data.accounts.find((a) => a.id === id)?.active;
  return templates().filter((t) => selectedMonth() >= t.since && usable(t.from) && usable(t.to)
    && !draft.skipped.includes(t.id) && !draft.transfers.some((x) => x.templateId === t.id));
}

function renderPending() {
  $("pending").replaceChildren(...pendingTemplates().map((t) => {
    const amount = el("input", { value: draft.amounts[t.id] ?? formatInput(t.amount), inputMode: "decimal", autocomplete: "off", ariaLabel: "Betrag " + templateLabel(t) });
    liveFormat(amount);
    amount.addEventListener("input", () => { draft.amounts[t.id] = amount.value; dirty = true; });
    const confirmButton = el("button", { type: "button", textContent: "Bestätigen" });
    confirmButton.addEventListener("click", () => run(async () => {
      const cents = parseMoney(amount.value);
      if (!(cents > 0)) throw new Error("Bitte einen Betrag größer als 0 eingeben.");
      draft.transfers.push({ from: t.from, to: t.to, amount: cents, templateId: t.id });
      dirty = true;
      renderEntry();
      status("Bestätigt, noch nicht gespeichert.");
    }));
    const skip = el("button", { type: "button", className: "secondary", textContent: "Diesen Monat aussetzen" });
    skip.addEventListener("click", () => { draft.skipped.push(t.id); dirty = true; renderEntry(); });
    return el("div", { className: "pending" },
      el("p", {}, el("strong", { textContent: "Vorgemerkt: " }), templateLabel(t)),
      el("span", { className: "money" }, amount),
      el("div", { className: "field" }, confirmButton, skip));
  }));
}

function removeButton(label, action) {
  const button = el("button", { type: "button", className: "secondary sign", textContent: "✕", ariaLabel: label });
  button.addEventListener("click", () => { action(); dirty = true; renderEntry(); });
  return button;
}

function renderEntry() {
  const month = selectedMonth();
  const stored = data.months[month];
  $("monthState").textContent = !stored ? "Dieser Monat ist noch nicht gespeichert."
    : `Für diesen Monat gibt es schon einen Stand${stored.date ? " vom " + germanDate(stored.date) : ""}. Speichern überschreibt ihn.`;
  const accounts = shownAccounts();
  $("accounts").replaceChildren(...accounts.map((account) => {
    const values = draft.entries[account.id];
    const auto = AUTO_MOVED.includes(account.type);
    const card = el("div", { className: "card account" },
      el("h2", { textContent: account.name }),
      el("p", { className: "hint", textContent: TYPES[account.type] }),
      moneyField("Kontostand", values, "balance", true),
      moneyField("Bewegt ohne Umbuchungen", values, "moved", true));
    if (auto) card.querySelector(".f-moved input").placeholder = "automatisch";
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
  renderPending();
  const skipped = templates().filter((t) => draft.skipped.includes(t.id));
  $("transfers").replaceChildren(
    ...draft.transfers.map((t, index) => el("li", {},
      el("span", { textContent: `${templateLabel(t)}: ${formatEuro(t.amount)}` }),
      removeButton("Umbuchung entfernen", () => draft.transfers.splice(index, 1)))),
    ...skipped.map((t) => el("li", {},
      el("span", { className: "hint", textContent: `Ausgesetzt: ${templateLabel(t)}` }),
      removeButton("Wieder vormerken", () => { draft.skipped = draft.skipped.filter((id) => id !== t.id); }))));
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
    const untouched = balance === null && !previousEntry(data, selectedMonth(), id)
      && !draft.transfers.some((t) => t.from === id || t.to === id);
    if (untouched) continue;
    if (balance === null) throw new Error(`Bei „${accountName(id)}“ fehlt der Kontostand.`);
    if ([balance, moved, cash].some(Number.isNaN)) throw new Error(`Bei „${accountName(id)}“ ist eine Zahl ungültig.`);
    if (depot && (cash < 0 || cash > Math.max(balance, 0))) throw new Error(`„Nicht investiert“ bei „${accountName(id)}“ muss zwischen 0 und dem Kontostand liegen.`);
    entries[id] = depot ? { balance, moved, cash } : { balance, moved };
  }
  const monthData = { entries, transfers: draft.transfers };
  if (draft.skipped.length) monthData.skipped = draft.skipped;
  if (data.months[selectedMonth()]?.balancesOnly) monthData.balancesOnly = true;
  const note = $("note").value.trim();
  if (note) monthData.note = note;
  return monthData;
}

function updateSummary() {
  document.querySelectorAll("[data-info]").forEach((p) => { p.textContent = ""; });
  let monthData;
  try { monthData = parseDraft(); } catch (error) {
    $("summary").replaceChildren(el("dt", { textContent: error.message }));
    return;
  }
  const result = evaluate(data, selectedMonth(), monthData);
  for (const [id, row] of Object.entries(result.rows)) {
    document.querySelector(`[data-info="${CSS.escape(id)}"]`).textContent = result.unknown
      ? "Einzahlungen und Ertrag für diesen Monat unbekannt."
      : row.first
      ? "Erster Stand: zählt als Anfangsbestand."
      : `Bewegt gesamt ${formatEuro(row.moved)} · Ertrag ${formatEuro(row.gain)}`;
  }
  const lines = [["Gesamtvermögen", formatEuro(result.total)]];
  if (!result.unknown && (result.previousTotal || result.savings || result.gain)) {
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
  const month = selectedMonth();
  if (pendingTemplates().length) throw new Error("Bitte die vorgemerkten Umbuchungen erst bestätigen oder aussetzen.");
  const monthData = { date:$("date").value, ...parseDraft() };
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
        await changeAccounts((next) => {
          next.accounts = next.accounts.filter((a) => a.id !== account.id);
          next.templates = (next.templates || []).filter((t) => t.from !== account.id && t.to !== account.id);
        }, "Konto gelöscht.");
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
  renderTemplates();
  const since = localStorage.getItem("since");
  $("since").textContent = "Version 2" + (since ? " · Angemeldet seit " + new Date(since).toLocaleString("de-DE") : "");
}

function positiveAmount(text) {
  const cents = parseMoney(text);
  if (!(cents > 0)) throw new Error("Bitte einen Betrag größer als 0 eingeben.");
  return cents;
}

function renderTemplates() {
  $("templateList").replaceChildren(...templates().map((t) => {
    const amount = el("input", { value: formatInput(t.amount), inputMode: "decimal", autocomplete: "off", ariaLabel: "Betrag " + templateLabel(t) });
    liveFormat(amount);
    const save = el("button", { type: "button", className: "secondary", textContent: "Betrag speichern" });
    save.addEventListener("click", () => run(async () => {
      const cents = positiveAmount(amount.value);
      await changeAccounts((next) => { next.templates.find((x) => x.id === t.id).amount = cents; }, "Betrag gespeichert.");
    }));
    const remove = el("button", { type: "button", className: "secondary", textContent: "Löschen" });
    remove.addEventListener("click", () => run(() =>
      changeAccounts((next) => { next.templates = next.templates.filter((x) => x.id !== t.id); }, "Standardumbuchung gelöscht.")));
    return el("div", { className: "card" }, el("p", { textContent: templateLabel(t) }),
      el("span", { className: "money" }, amount), el("div", { className: "field" }, save, remove));
  }));
  const active = data.accounts.filter((a) => a.active);
  for (const select of [$("tplFrom"), $("tplTo")]) {
    const chosen = select.value;
    select.replaceChildren(...active.map((a) => el("option", { value: a.id, textContent: a.name })));
    if (active.some((a) => a.id === chosen)) select.value = chosen;
    else if (select.id === "tplTo" && active[1]) select.value = active[1].id;
  }
}

async function addTemplate() {
  const from = $("tplFrom").value;
  const to = $("tplTo").value;
  if (!from || from === to) throw new Error("„Von“ und „Nach“ müssen verschiedene Konten sein.");
  const template = { id: crypto.randomUUID(), from, to, amount: positiveAmount($("tplAmount").value), since: todayIso().slice(0, 7) };
  await changeAccounts((next) => { (next.templates ||= []).push(template); }, "Standardumbuchung angelegt.");
  $("tplAmount").value = "";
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
$("note").addEventListener("input", () => { dirty = true; });
$("saveBtn").addEventListener("click",() => run(saveMonth));
$("reloadBtn").addEventListener("click", () => run(load));
$("addAccount").addEventListener("click", () => run(addAccount));
liveFormat($("amount"));
$("addTransfer").addEventListener("click",() => run(async () => addTransfer()));

let shownDate;
$("date").addEventListener("change", () => {
  const value = $("date").value;
  // Gespeichert wird je Monat: ein anderer Tag im selben Monat behält die Eingaben.
  if (value && value.slice(0, 7) === shownDate.slice(0, 7)) {
    shownDate = value;
    return;
  }
  if (!value || (dirty && !confirm("Ungespeicherte Eingaben verwerfen?"))) {
    $("date").value = shownDate;
    return;
  }
  shownDate = value;
  resetDraft();
  renderEntry();
  status("");
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !dirty && Dropbox.isConnected()) run(load);
});

liveFormat($("tplAmount"));
$("addTemplate").addEventListener("click", () => run(addTemplate));
$("date").value = shownDate = todayIso();
$("newType").replaceChildren(...Object.entries(TYPES).map(([value, textContent]) => el("option", { value, textContent })));

// Testdaten gibt es nur lokal: testdata.js liegt in "lokal" und wird nie hochgeladen.
if (location.hostname === "localhost") {
  const fill = el("button", { type: "button", className: "secondary", textContent: "Testdaten laden (ersetzt die Testdatei)" });
  fill.addEventListener("click", () => run(async () => {
    if (!Dropbox.isConnected()) throw new Error("Bitte zuerst mit Dropbox verbinden.");
    if (data.accounts.length && !confirm("Die lokale Testdatei mit erfundenen Daten überschreiben?")) return;
    const test = createTestData();
    await persist((next) => Object.assign(next, test));
    resetDraft();
    renderEntry();
    renderSettings();
    tab = "analysis";
    show(tab);
    status("Testdaten geladen.");
  }));
  document.querySelector("main").prepend(el("div", { className: "card" },
    el("p", { className: "hint", textContent: "Lokaler Test: Es wird finanzen-test.json verwendet." }), fill));
  document.body.append(el("script", { src: "testdata.js" }), el("script", { src: "import.js" }));
}

if (!APP_KEY) status("Es fehlt der App key in config.js.");
else if (Dropbox.isConnected()) run(load);
else run(prepareLogin);
