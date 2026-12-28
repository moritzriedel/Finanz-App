"use strict";

// Kleines SVG-Diagramm ohne fremde Bibliotheken: Balken und Linien über Monate, eine y-Achse.
const $ = (id) => document.getElementById(id);
const monthIndex =(key) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const monthLabel = (key) => MONTHS[Number(key.slice(5, 7)) - 1] + " " + key.slice(0, 4);

function svg(tag, attributes = {}, parent) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  if (parent) parent.append(node);
  return node;
}

function niceTicks(min, max) {
  if (min === max) max = min + 1;
  const raw = (max - min) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * power).find((s) => s >= raw);
  const ticks = [];
  for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) ticks.push(v);
  return ticks;
}

// series: [{ name, css: "s1", type: "line"|"bar", values: [...] }]; values passen zu months, null = Lücke.
// Ausgeblendete Reihen merkt sich jedes Gerät, als "Diagramm:Reihe".
function hiddenSeries() {
  try { return new Set(JSON.parse(localStorage.getItem("hiddenSeries")) || []); } catch { return new Set(); }
}

function drawChart(box, options) {
  const { months, series: all, format, axisFormat, notes = [], height = 220, id = "" } = options;
  box.replaceChildren();
  const hint = (text) => box.append(Object.assign(document.createElement("p"), { className: "hint", textContent: text }));
  if (!all.some((s) => s.values.some((v) => v !== null))) {
    hint("Für diesen Zeitraum gibt es noch nicht genug Monate.");
    return;
  }
  const hidden = hiddenSeries();
  if (all.length > 1) {
    const legend = Object.assign(document.createElement("div"), { className: "legend" });
    for (const s of all) {
      const name = id + ":" + s.name;
      const key = Object.assign(document.createElement("i"), { className: s.css + (s.type === "bar" ? " square" : "") });
      const item = Object.assign(document.createElement("button"), { type: "button", className: hidden.has(name) ? "off" : "" });
      item.setAttribute("aria-pressed", String(!hidden.has(name)));
      item.append(key, s.name);
      item.addEventListener("click", () => {
        const next = hiddenSeries();
        if (!next.delete(name)) next.add(name);
        localStorage.setItem("hiddenSeries", JSON.stringify([...next]));
        drawChart(box, options);
      });
      legend.append(item);
    }
    box.append(legend);
  }
  const series = all.length > 1 ? all.filter((s) => !hidden.has(id + ":" + s.name)) : all;
  const values = series.flatMap((s) => s.values).filter((v) => v !== null);
  if (!values.length) {
    hint(series.length ? "Für die gewählten Reihen gibt es in diesem Zeitraum noch keine Werte." : "Alle Reihen sind ausgeblendet.");
    return;
  }

  const width = Math.max(box.clientWidth, 260);
  const left = 58, right = 10, top = 8, bottom = 36;
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const low = ticks[0], high = ticks[ticks.length - 1];
  const first = monthIndex(months[0]);
  const slots = monthIndex(months[months.length - 1]) - first + 1;
  const slot = (width - left - right) / slots;
  const x = (i) => left + (monthIndex(months[i]) - first + 0.5) * slot;
  const y = (v) => top + (high - v) / (high - low) * (height - top - bottom);

  const root = svg("svg", { width, height, role: "img", "aria-label": series.map((s) => s.name).join(", ") });
  for (const t of ticks) {
    svg("line", { x1: left, x2: width - right, y1: y(t), y2: y(t), class: Math.abs(t) < 1e-9 ? "axis" : "grid" }, root);
    svg("text", { x: left - 6, y: y(t) + 4, "text-anchor": "end" }, root).textContent = axisFormat(t);
  }
  // Achse: Monatsname, darunter das Jahr nur beim ersten Eintrag und beim Jahreswechsel.
  const step = [1, 2, 3, 6, 12, 24].find((n) => n * slot >= 34) || 60;
  let shownYear = null;
  for (let n = first; n < first + slots; n++) {
    if (n % step !== 0) continue;
    const at = left + (n - first + 0.5) * slot;
    const year = Math.floor(n / 12);
    const label = (text, line) => { svg("text", { x: at, y: height - bottom + line, "text-anchor": "middle" }, root).textContent = text; };
    if (step >= 12) label(year, 14);
    else {
      label(MONTHS[n % 12], 14);
      if (year !== shownYear) label(year, 28);
      shownYear = year;
    }
  }

  for (const s of series.filter((s) => s.type === "bar")) {
    const w = Math.max(1, Math.min(24, slot - 2));
    s.values.forEach((v, i) => {
      if (v === null || v === 0) return;
      const h = Math.abs(y(v) - y(0));
      const r = Math.min(4, w / 2, h);
      const base = y(0), end = y(v), dir = v > 0 ? 1 : -1;
      svg("path", { class: "bar " + s.css, d: `M${x(i) - w / 2},${base}V${end + dir * r}q0,${-dir * r} ${r},${-dir * r}h${w - 2 * r}q${r},0 ${r},${dir * r}V${base}Z` }, root);
    });
  }
  for (const s of series.filter((s) => s.type === "line")) {
    let path = "", open = false;
    s.values.forEach((v, i) => {
      if (v === null) { open = false; return; }
      path += `${open ? "L" : "M"}${x(i)},${y(v)}`;
      open = true;
      // Einzelne Punkte ohne Nachbarn wären sonst unsichtbar.
      if ((s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null) svg("circle", { cx: x(i), cy: y(v), r: 4, class: "dot " + s.css }, root);
    });
    svg("path", { d: path, class: "line " + s.css }, root);
  }

  const cross = svg("line", { y1: top, y2: height - bottom, class: "cross", visibility: "hidden" }, root);
  const tip = Object.assign(document.createElement("div"), { className: "tip", hidden: true });
  const hover = (event) => {
    const px = event.clientX - root.getBoundingClientRect().left;
    let index = 0;
    months.forEach((m, i) => { if (Math.abs(x(i) - px) < Math.abs(x(index) - px)) index = i; });
    cross.setAttribute("x1", x(index));
    cross.setAttribute("x2", x(index));
    cross.setAttribute("visibility", "visible");
    tip.replaceChildren(Object.assign(document.createElement("b"), { textContent: monthLabel(months[index]) }),
      ...series.map((s) => Object.assign(document.createElement("div"), { textContent: `${s.name}: ${s.values[index] === null ? "–" : format(s.values[index])}` })),
      Object.assign(document.createElement("div"), { className: "note", textContent: notes[index] || "" }));
    tip.hidden = false;
    tip.style.left = Math.max(0, x(index) > width / 2 ? x(index) - tip.offsetWidth - 8 : x(index) + 8) + "px";
  };
  root.addEventListener("pointermove", hover);
  root.addEventListener("pointerdown", hover);
  root.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse") return;
    tip.hidden = true;
    cross.setAttribute("visibility", "hidden");
  });
  const plot = Object.assign(document.createElement("div"), { className: "plot" });
  plot.append(root, tip);
  box.append(plot);
}
