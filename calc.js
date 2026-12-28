"use strict";

// Reine Rechenlogik. Alle Geldbeträge sind ganze Cent.
const TYPES = { giro: "Giro", tagesgeld: "Tagesgeld", depot: "Depot", bargeld: "Bargeld", kredit: "Kredit/Schulden" };
const AUTO_MOVED = ["giro", "bargeld"]; // ohne Eingabe gilt: jede Veränderung ist "bewegt"
const RETURN_TYPES = ["depot", "tagesgeld"]; // nur diese zählen für die Rendite in Prozent

function previousEntry(data, month, id) {
  const key = Object.keys(data.months).filter((m) => m < month && data.months[m].entries[id]).sort().pop();
  return key ? data.months[key].entries[id] : null;
}

const transferNet = (transfers, id) =>
  transfers.reduce((sum, t) => sum + (t.to === id ? t.amount : 0) - (t.from === id ? t.amount : 0), 0);

function evaluate(data, month, monthData) {
  const result = { rows: {}, total: 0, previousTotal: 0, savings: 0, gain: 0, opening: 0, percent: null };
  let returnGain = 0;
  let returnBase = 0;
  for (const account of data.accounts) {
    const entry = monthData.entries[account.id];
    if (!entry) continue;
    const previous = previousEntry(data, month, account.id);
    const transfers = transferNet(monthData.transfers, account.id);
    let moved;
    let gain = 0;
    if (!previous) {
      // Erster Stand: Anfangsbestand. Nur Umbuchungen zählen als Bewegung.
      moved = transfers;
      result.opening += entry.balance - transfers;
    } else {
      if (entry.moved === null && AUTO_MOVED.includes(account.type)) moved = entry.balance - previous.balance;
      else moved = (entry.moved || 0) + transfers;
      gain = entry.balance - previous.balance - moved;
      result.previousTotal += previous.balance;
      if (RETURN_TYPES.includes(account.type)) {
        const base = previous.balance - (account.type === "depot" ? previous.cash || 0 : 0);
        if (base > 0) { returnGain += gain; returnBase += base; }
      }
    }
    result.rows[account.id] = { moved, gain, first: !previous };
    result.total += entry.balance;
    result.savings += moved;
    result.gain += gain;
  }
  if (returnBase > 0) result.percent = returnGain / returnBase;
  return result;
}

// "1.234,56", "1234,56" und "1234.56" -> Cent. Leer -> null, ungültig -> NaN.
function parseMoney(text) {
  let value = String(text).replace(/[\s€]/g, "").replace("−", "-");
  if (value === "") return null;
  if (value.includes(",")) value = value.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(value)) value = value.replace(/\./g, "");
  return /^-?(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(value) ? Math.round(Number(value) * 100) : NaN;
}

const formatInput = (cents) => cents === null || cents === undefined ? "" : (cents / 100).toFixed(2).replace(".", ",");
const formatEuro = (cents) => (cents / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
