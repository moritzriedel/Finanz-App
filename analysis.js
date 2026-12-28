"use strict";

// Zeitreihen aus den gespeicherten Monaten. Geld in Cent, Rendite als Anteil.
function buildSeries(data) {
  return Object.keys(data.months).sort().map((month) => {
    const result = evaluate(data, month, data.months[month]);
    const comparable = !result.unknown && Object.values(result.rows).some((row) => !row.first);
    return {
      month,
      note: data.months[month].note || "",
      total: result.total,
      savings: comparable ? result.savings : null,
      gain: comparable ? result.gain : null,
      percent: result.percent,
      balances: Object.fromEntries(Object.entries(data.months[month].entries).map(([id, e]) => [id, e.balance])),
    };
  });
}

// Durchschnitt der letzten n gespeicherten Monate; erst wenn n Werte vorhanden sind.
function rolling(values, n) {
  return values.map((_, i) => {
    const window = values.slice(Math.max(0, i - n + 1), i + 1);
    return window.length === n && window.every((v) => v !== null) ? window.reduce((a, b) => a + b, 0) / n : null;
  });
}

const Analysis = (() => {
  let range = "12";
  let showAll = false;
  let current = null;

  const percentText = (v) => v.toLocaleString("de-DE", { style: "percent", maximumFractionDigits: 2 });
  const shortEuro = (cents) => {
    const euro = cents / 100;
    return Math.abs(euro) >= 1000
      ? (euro / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 }).replace(/\./g, "\u202f") + " T€"
      : euro.toLocaleString("de-DE", { maximumFractionDigits: 0 }) + " €";
  };

  const node = (tag, className, textContent) => Object.assign(document.createElement(tag), { className: className || "", textContent: textContent ?? "" });

  function inRange(rows) {
    if (range === "custom") {
      const from = $("rangeFrom").value || "0000-00";
      const to = $("rangeTo").value || "9999-99";
      return rows.filter((r) => r.month >= from && r.month <= to);
    }
    if (range === "all" || !rows.length) return rows;
    // YTD: ab Januar des laufenden Kalenderjahres.
    if (range === "ytd") return rows.filter((r) => r.month >= todayIso().slice(0, 4) + "-01");
    const start = monthIndex(rows[rows.length - 1].month) - Number(range) + 1;
    return rows.filter((r) => monthIndex(r.month) >= start);
  }

  function card(title, hint, extra) {
    const box = node("div", "card chart" + (extra ? " extra" : ""));
    box.append(node("h2", "", title));
    if (hint) box.append(node("p", "hint", hint));
    const plot = node("div");
    box.append(plot);
    $("charts").append(box);
    return plot;
  }

  function render(data = current) {
    current = data;
    if (!data || $("analysis").hidden) return;
    const all = buildSeries(data);
    const rows = inRange(all);
    const months = rows.map((r) => r.month);
    const pick = (values) => rows.map((r) => values[all.indexOf(r)]);
    $("customRange").hidden = range !== "custom";
    document.querySelectorAll("[data-range]").forEach((b) => b.classList.toggle("active", b.dataset.range === range));
    $("analysis").classList.toggle("show-all", showAll);
    $("moreBtn").textContent = showAll ? "Weniger anzeigen" : "Alle Auswertungen zeigen";
    $("charts").replaceChildren();
    $("tiles").replaceChildren();
    if (!rows.length) {
      $("charts").append(node("p", "", "Noch keine gespeicherten Monate in diesem Zeitraum."));
      return;
    }

    const sum = (key) => rows.reduce((a, r) => a + (r[key] || 0), 0);
    for (const [label, value] of [
      ["Gesamtvermögen " + monthLabel(months[months.length - 1]), formatEuro(rows[rows.length - 1].total)],
      ["Sparrate im Zeitraum", formatEuro(sum("savings"))],
      ["Kapitalerträge im Zeitraum", formatEuro(sum("gain"))],
    ]) {
      const tile = node("div", "card tile");
      tile.append(node("span", "hint", label), node("strong", "", value));
      $("tiles").append(tile);
    }

    const unknown = rows.filter((r) => r.savings === null).length;
    if (unknown) $("tiles").append(node("p", "hint", `Für ${unknown} Monate im Zeitraum sind Sparrate und Erträge nicht bekannt.`));

    const money = { months, notes: rows.map((r) => r.note), format: formatEuro, axisFormat: shortEuro };
    drawChart(card("Gesamtvermögen"), { ...money, series: [{ name: "Gesamtvermögen", css: "s1", type: "line", values: rows.map((r) => r.total) }] });

    const withRolling = (key, barName) => {
      const values = all.map((r) => r[key]);
      return [
        { name: barName, css: "raw", type: "bar", values: pick(values) },
        ...[[3, "Ø Quartal", "s1"], [6, "Ø Halbjahr", "s2"], [12, "Ø Jahr", "s3"]]
          .map(([n, name, css]) => ({ name, css, type: "line", values: pick(rolling(values, n)) })),
      ];
    };
    const toggle = " Ein Klick auf die Legende blendet aus.";
    drawChart(card("Sparrate", "Pro Monat, dazu rollende Durchschnitte." + toggle), { ...money, id: "savings", series: withRolling("savings", "Monat") });
    drawChart(card("Kapitalerträge", "Pro Monat, dazu rollende Durchschnitte." + toggle), { ...money, id: "gain", series: withRolling("gain", "Monat") });
    drawChart(card("Rendite in Prozent", "Depot und Tagesgeld, pro Monat." + toggle, true),
      { months, id: "percent", format: percentText, axisFormat: percentText, series: withRolling("percent", "Monat") });

    $("charts").append(node("h2", "extra section", "Kontostände"));
    const grid = node("div", "extra multiples");
    $("charts").append(grid);
    for (const account of data.accounts) {
      const values = rows.map((r) => r.balances[account.id] ?? null);
      if (values.every((v) => v === null || v === 0)) continue;
      const box = node("div", "card chart");
      const plot = node("div");
      const last = values.filter((v) => v !== null).pop();
      box.append(node("h2", "", account.name), node("p", "hint", `${TYPES[account.type]} · zuletzt ${formatEuro(last)}`), plot);
      grid.append(box);
      drawChart(plot, { ...money, height: 160, series: [{ name: account.name, css: "s1", type: "line", values }] });
    }

    table(data, rows);
  }

  // Dieselben Zahlen als Tabelle, neueste zuerst.
  function table(data, rows) {
    const details = node("details", "card extra");
    details.append(node("summary", "", "Zahlen als Tabelle"));
    const scroll = node("div", "scroll");
    const element = node("table");
    const line = (cells, tag) => {
      const tr = node("tr");
      tr.append(...cells.map((c) => node(tag, "", c)));
      tr.lastChild.className = "note";
      element.append(tr);
    };
    line(["Monat", "Vermögen", "Sparrate", "Erträge", "Rendite", ...data.accounts.map((a) => a.name), "Notiz"], "th");
    const euro = (v) => v === null || v === undefined ? "–" : formatEuro(v);
    for (const r of [...rows].reverse()) {
      line([monthLabel(r.month), euro(r.total), euro(r.savings), euro(r.gain), r.percent === null ? "–" : percentText(r.percent),
        ...data.accounts.map((a) => euro(r.balances[a.id])), r.note], "td");
    }
    scroll.append(element);
    details.append(scroll);
    $("charts").append(details);
  }

  document.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => { range = b.dataset.range; render(); }));
  $("rangeFrom").addEventListener("change", () => render());
  $("rangeTo").addEventListener("change", () => render());
  $("moreBtn").addEventListener("click", () => { showAll = !showAll; render(); });
  let width = innerWidth;
  addEventListener("resize", () => {
    // Am iPhone ändert sich beim Scrollen die Höhe; neu zeichnen nur bei neuer Breite.
    if (innerWidth !== width) { width = innerWidth; render(); }
  });

  return { render };
})();
