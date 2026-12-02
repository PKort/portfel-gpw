const series = [
  ["portfolioValue", "Wartość portfela", "var(--positive)", 3.5],
  ["totalDeposits", "Suma wpłat", "var(--chart-blue)", 1.5],
  ["cost", "Koszt otwartych pozycji", "var(--chart-gold)", 1.5],
  ["realized", "Wynik zrealizowany", "var(--chart-violet)", 1.5],
  ["unrealized", "Wynik niezrealizowany", "var(--negative)", 2.5],
  ["returnRate", "Wynik portfela (%)", "var(--chart-teal)", 2],
];
const date = new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeZone: "Europe/Warsaw" });
const timestamp = new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Warsaw" });
const money = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" });
const percent = new Intl.NumberFormat("pl-PL", { style: "percent", maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("pl-PL", { notation: "compact", maximumFractionDigits: 1 });

function bounds(points, keys, includeZero = true) {
  let min = includeZero ? 0 : Infinity, max = includeZero ? 0 : -Infinity;
  for (const point of points) {
    for (const key of keys) {
      if (!Number.isFinite(point[key])) continue;
      min = Math.min(min, point[key]);
      max = Math.max(max, point[key]);
    }
  }
  if (!Number.isFinite(min)) return [0, 1];
  if (min === max) {
    const padding = keys[0] === "returnRate" ? 0.01 : 1;
    return includeZero ? [min, max + padding] : [min - padding, max + padding];
  }
  return [min, max];
}

function rangeStart(period, now) {
  if (period === "all") return -Infinity;
  const count = Number.parseInt(period, 10);
  if (period.endsWith("d")) return now - count * 86_400_000;
  const start = new Date(now);
  const day = start.getUTCDate();
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() - count);
  const lastDay = new Date(start);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  start.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return start.getTime();
}

function portfolioArea(points, x, y, baseline) {
  const paths = [];
  let coordinates = [];
  function closeArea() {
    if (coordinates.length > 1) {
      const firstX = coordinates[0][0], lastX = coordinates.at(-1)[0];
      paths.push(`M${firstX},${baseline}L${coordinates.join("L")}L${lastX},${baseline}Z`);
    }
    coordinates = [];
  }
  for (const point of points) {
    if (Number.isFinite(point.portfolioValue)) coordinates.push([x(point.time), y(point.portfolioValue)]);
    else closeArea();
  }
  closeArea();
  return `<path class="valuation-area" d="${paths.join("")}"/>`;
}

export function createValuationChart(panel) {
  const plot = panel.querySelector("svg");
  const legend = panel.querySelector(".valuation-legend");
  const detail = panel.querySelector(".valuation-detail");
  const slider = panel.querySelector("input");
  const status = panel.querySelector(".valuation-status");
  const period = panel.querySelector(".valuation-period");
  let focusedKey = null;
  let allPoints = [], points = [], selectedTime = null, layout = null;
  let visibleSeries = series, startTime, endTime;

  function showRange() {
    const now = Date.now();
    const cutoff = rangeStart(period.value, now);
    points = allPoints.filter(point => point.time >= cutoff);
    if (focusedKey && !points.some(point => Number.isFinite(point[focusedKey]))) focusedKey = null;
    visibleSeries = focusedKey ? series.filter(([key]) => key === focusedKey) : series;
    startTime = period.value === "all" ? points[0]?.time : cutoff;
    endTime = period.value === "all" ? points.at(-1)?.time : now;
    const hasData = points.some(point => visibleSeries.some(([key]) => Number.isFinite(point[key])));
    plot.toggleAttribute("hidden", !hasData);
    legend.hidden = slider.parentElement.hidden = detail.hidden = !hasData;
    slider.max = Math.max(0, points.length - 1);
    slider.disabled = !hasData || points.length < 2;
    for (const button of legend.querySelectorAll("button")) {
      const key = button.dataset.series;
      button.setAttribute("aria-pressed", String(key === focusedKey));
      button.disabled = !points.some(point => Number.isFinite(point[key]));
    }
    status.textContent = !hasData ? "Brak danych w tym okresie."
      : points.some(point => point.approximate) ? "Linie przerywane pokazują przybliżoną historię." : "";
    status.hidden = !status.textContent;
    draw();
  }

  legend.innerHTML = series.map(([key, label, color, weight]) =>
    `<li><button type="button" data-series="${key}" aria-pressed="false">
      <span class="${key === "portfolioValue" ? "valuation-area-key" : ""}" style="--series-color:${color};--series-width:${weight}px"></span>${label}</button></li>`).join("");

  period.addEventListener("change", () => { selectedTime = null; showRange(); });
  function toggleSeries(event) {
    const key = event.target.closest("[data-series]")?.dataset.series;
    if (!key) return;
    if (slider.value !== "") selectedTime = points[Number(slider.value)]?.time ?? null;
    focusedKey = focusedKey === key ? null : key;
    showRange();
  }
  legend.addEventListener("click", toggleSeries);
  plot.addEventListener("click", toggleSeries);

  function select(index) {
    const point = points[index];
    if (!point) return;
    slider.value = index;
    slider.setAttribute("aria-valuetext", `${point.approximate ? date.format(point.time) + " (przybliżenie)" : timestamp.format(point.time)}`);
    detail.innerHTML = `<strong>${slider.getAttribute("aria-valuetext")}</strong><dl>${visibleSeries.map(([key, label]) => {
      const value = Number.isFinite(point[key]) ? (key === "returnRate" ? percent : money).format(point[key]) : "—";
      return `<div><dt>${label}</dt><dd class="${key === "unrealized" && point[key] < 0 ? "negative" : ""}">${value}</dd></div>`;
    }).join("")}</dl>`;
    const x = layout.x(point.time);
    const cursor = plot.querySelector(".valuation-cursor");
    cursor.setAttribute("x1", x);
    cursor.setAttribute("x2", x);
  }

  function draw() {
    if (!points.length || !plot.clientWidth) return;
    const width = plot.clientWidth, height = 265;
    const left = 61, right = width - 58, top = 23, bottom = 232;
    if (right <= left) return;
    const start = startTime, end = endTime;
    const x = time => end === start ? (left + right) / 2 : left + (time - start) / (end - start) * (right - left);
    layout = { x, left, right, width };
    const amounts = visibleSeries.filter(([key]) => key !== "returnRate").map(([key]) => key);
    const showAmount = amounts.length > 0;
    const showRate = focusedKey === null || focusedKey === "returnRate";
    const amountBounds = bounds(points, amounts, focusedKey === null || focusedKey === "unrealized");
    const rateBounds = bounds(points, ["returnRate"], focusedKey === null);
    const hasRate = points.some(point => Number.isFinite(point.returnRate));
    const y = (value, [min, max]) => bottom - (value - min) / (max - min) * (bottom - top);
    const horizontal = Array.from({ length: 5 }, (_, i) => {
      const fraction = i / 4;
      const row = bottom - fraction * (bottom - top);
      const amount = amountBounds[0] + fraction * (amountBounds[1] - amountBounds[0]);
      const rate = rateBounds[0] + fraction * (rateBounds[1] - rateBounds[0]);
      return `<line x1="${left}" y1="${row}" x2="${right}" y2="${row}" class="valuation-grid"/>
        ${showAmount ? `<text x="${left - 7}" y="${row}" text-anchor="end" dominant-baseline="middle">${compact.format(amount)}</text>` : ""}
        ${showRate ? `<text x="${right + 7}" y="${row}" dominant-baseline="middle">${hasRate ? percent.format(rate) : "—"}</text>` : ""}`;
    }).join("");
    const ticks = start === end ? 1 : Math.max(2, Math.floor((right - left) / 112));
    const shortTime = new Intl.DateTimeFormat("pl-PL", end - start <= 86_400_000 && !points[0].approximate
      ? { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw" }
      : { day: "numeric", month: "short", year: "2-digit", timeZone: "Europe/Warsaw" });
    const dates = Array.from({ length: ticks }, (_, i) => {
      const time = ticks === 1 ? start : start + (end - start) * i / (ticks - 1);
      return `<text x="${x(time)}" y="253" text-anchor="middle">${shortTime.format(time)}</text>`;
    }).join("");
    const activeBounds = showAmount ? amountBounds : rateBounds;
    const zero = y(0, activeBounds);
    const zeroLine = zero >= top && zero <= bottom
      ? `<line x1="${left}" y1="${zero}" x2="${right}" y2="${zero}" class="valuation-zero"/>` : "";
    const area = focusedKey === null || focusedKey === "portfolioValue"
      ? portfolioArea(points, x, value => y(value, amountBounds), Math.max(top, Math.min(bottom, zero))) : "";
    const hitTargets = [];
    const paths = visibleSeries.map(([key, , color, weight]) => {
      const scale = key === "returnRate" ? rateBounds : amountBounds;
      let previous = null;
      const paths = { approximate: [], recorded: [] };
      const dots = [];
      for (const point of points) {
        if (!Number.isFinite(point[key])) { previous = null; continue; }
        const coords = `${x(point.time).toFixed(2)},${y(point[key], scale).toFixed(2)}`;
        const kind = point.approximate || previous?.approximate ? "approximate" : "recorded";
        if (previous) {
          const start = previous.kind === kind && previous.connected ? "" : `M${previous.coords}`;
          paths[kind].push(`${start}L${coords}`);
        } else {
          const [cx, cy] = coords.split(",");
          hitTargets.push(`<circle data-series="${key}" cx="${cx}" cy="${cy}" r="8" fill="transparent"/>`);
          dots.push(`<circle cx="${cx}" cy="${cy}" r="${weight + 0.5}" fill="${color}" />`);
        }
        previous = { coords, approximate: point.approximate, kind, connected: previous !== null };
      }
      const approximate = paths.approximate.join("");
      const recorded = paths.recorded.join("");
      hitTargets.push(`<path data-series="${key}" d="${approximate}${recorded}" class="valuation-hit"/>`);
      return `<g data-series="${key}" class="valuation-series">
        <g fill="none" stroke="${color}" stroke-width="${weight}" stroke-linecap="round">
          <path d="${approximate}" stroke-dasharray="4 4" opacity="0.75"/>
          <path d="${recorded}"/></g>${dots.join("")}</g>`;
    }).join("");
    plot.setAttribute("viewBox", `0 0 ${width} ${height}`);
    plot.innerHTML = `${showAmount ? `<text x="${left - 7}" y="12" text-anchor="end">PLN</text>` : ""}
      ${showRate ? `<text x="${right + 7}" y="12">%</text>` : ""}${area}${horizontal}${zeroLine}${dates}${hitTargets.join("")}${paths}
      <line class="valuation-cursor" y1="${top}" y2="${bottom}" />`;
    const selected = points.findIndex(point => point.time === selectedTime);
    select(selected < 0 ? points.length - 1 : selected);
  }

  slider.addEventListener("input", () => {
    const index = Number(slider.value);
    selectedTime = points[index].time;
    select(index);
  });
  plot.addEventListener("pointermove", event => {
    if (!layout || !points.length) return;
    const rect = plot.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * layout.width;
    if (x < layout.left || x > layout.right) return;
    let low = 0, high = points.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (x > (layout.x(points[mid].time) + layout.x(points[mid + 1].time)) / 2) low = mid + 1;
      else high = mid;
    }
    select(low);
  });
  new ResizeObserver(draw).observe(plot);

  return {
    show(data) {
      allPoints = data;
      showRange();
    },
    showError() {
      status.hidden = false;
      status.textContent = "Nie udało się odczytać historii wycen.";
    },
  };
}
