// SC Telemetry Panel — touch panel in the browser. Receives telemetry frames from the PC bridge
// over a WebSocket and sends a game action only when you press a key.

// ------------------------------------------------------------------ helpers
const $ = (sel) => document.querySelector(sel);
const get = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const pct = (v) => (v == null ? "—" : `${Math.round(v * 100)}`);
const fmt = (v, digits = 0) => (v == null || Number.isNaN(v) ? "—" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: digits, minimumFractionDigits: digits }));
const enumTail = (v, prefix) => (v ? String(v).replace(prefix, "") : "");

function fmtSpeed(ms) {
  if (ms == null) return ["—", "m/s"];
  if (ms > 1e6) return [fmt(ms / 299_792_458, 2), "c"];
  return [fmt(ms), "m/s"];
}
function fmtDist(m) {
  if (m == null) return ["—", ""];
  if (Math.abs(m) >= 1e9) return [fmt(m / 1e9, 2), "Gm"];
  if (Math.abs(m) >= 1e6) return [fmt(m / 1e6, 1), "Mm"];
  if (Math.abs(m) >= 1e4) return [fmt(m / 1e3, 1), "km"];
  return [fmt(m), "m"];
}
function fmtDuration(sec) {
  if (sec == null || sec < 0) return "—";
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

// ------------------------------------------------------------------ state shortcuts
const V = (f) => get(f, "vehicle.state");
const FL = (f) => get(f, "vehicle.state.flight");
const INS = (f) => get(f, "vehicle.state.flight.instruments");
const ACT = (f) => get(f, "actor.state");
const VIT = (f) => get(f, "actor.vitals");
const deploy = (v) => enumTail(v, "VEHICLE_COMPONENT_DEPLOYMENT_STATE_");
const ifcs = (k) => (f) => get(FL(f), `settings.${k}.active`);

// ------------------------------------------------------------------ key definitions
// toggle: shows a state from telemetry and sends `action` when pressed.
// gauge:  one value 0..1 with a bar. stat: one number. action: a plain button. panel: custom view.

const deployToggle = (label, path, action) => ({
  type: "toggle", label, action,
  state(f) {
    const d = deploy(get(FL(f), path));
    if (!d) return null;
    if (d === "DEPLOYING" || d === "RETRACTING") return { busy: true, text: d === "DEPLOYING" ? "BAJANDO" : "SUBIENDO" };
    return { on: d === "DEPLOYED", text: d === "DEPLOYED" ? "ABAJO" : "ARRIBA" };
  },
});
const ifcsToggle = (label, key, action) => ({
  type: "toggle", label, action,
  state(f) { const a = ifcs(key)(f); return a == null ? null : { on: a, text: a ? "ON" : "OFF" }; },
});
const powerToggle = (label, key, action) => ({
  type: "toggle", label, action,
  state(f) { const a = get(V(f), `power.${key}`); return a == null ? null : { on: a, text: a ? "ON" : "OFF" }; },
});
const gauge = (label, fn, opts = {}) => ({ type: "gauge", label, value: fn, ...opts });

const KEYS = {
  gear: deployToggle("Tren", "state.gear", "v_toggle_landing_system"),
  vtol: deployToggle("VTOL", "state.vtol", "v_vtol_toggle"),
  lights: {
    type: "toggle", label: "Luces", action: "v_lights",
    state: (f) => (V(f) ? { on: !!V(f).lights_enabled, text: V(f).lights_enabled ? "ON" : "OFF" } : null),
  },
  doors: {
    type: "toggle", label: "Puertas", action: "v_toggle_all_doors",
    state(f) { const d = get(V(f), "doors.open_state"); return d ? { on: d.endsWith("OPENED"), text: d.endsWith("OPENED") ? "ABIERTAS" : "CERRADAS" } : null; },
  },
  locks: {
    type: "toggle", label: "Cierres", action: "v_toggle_all_doorlocks",
    state(f) { const d = get(V(f), "doors.lock_state"); return d ? { on: d.endsWith("_LOCKED"), text: d.endsWith("_LOCKED") ? "BLOQ." : "ABIERTO" } : null; },
  },
  master: {
    type: "toggle", label: "Modo", action: "v_master_mode_cycle",
    state(f) {
      const m = get(V(f), "master_mode");
      if (!m) return null;
      const name = enumTail(m.mode, "VEHICLE_MASTER_MODE_").replace("NAVIGATION", "NAV");
      return { on: true, busy: !m.spooled, text: name || "—" };
    },
  },
  quantum: {
    type: "toggle", label: "Cuántico", action: "v_toggle_qdrive_engagement",
    state(f) {
      const q = get(V(f), "quantum_travel");
      if (!q) return null;
      const s = enumTail(q.state, "QUANTUM_TRAVEL_STATE_");
      const text = { OFF: "OFF", IDLE: "LISTO", ALIGNING: "ALINEANDO", TRAVELING: "VIAJANDO", COOLDOWN: "ENFRIANDO" }[s] ?? s;
      const sub = s === "TRAVELING" ? `ETA ${fmtDuration(q.eta_seconds)}` : s === "ALIGNING" ? `${pct(q.calibration_ratio)}%` : "";
      return { on: s === "TRAVELING" || s === "ALIGNING", busy: s === "ALIGNING" || s === "COOLDOWN", text, sub };
    },
  },
  power: powerToggle("Energía", "powerplants", "v_power_toggle"),
  pWeapons: powerToggle("Armas", "weapons", "v_power_toggle_weapons"),
  pThrust: powerToggle("Motores", "engines", "v_power_toggle_thrusters"),
  pShields: powerToggle("Escudos", "shield_generators", "v_power_toggle_shields"),
  flightReady: { type: "action", label: "Flight ready", action: "v_flightready", text: "LISTO" },
  atc: { type: "action", label: "Pedir ATC", action: "v_atc_request", text: "ATC" },
  ping: { type: "action", label: "Ping radar", action: "v_invoke_ping", text: "PING", holdMs: 1200 },
  eject: { type: "action", label: "Eyectar", action: "v_eject", text: "EJECT", danger: true, confirm: true },
  resetG: { type: "action", label: "Reset G máx", action: "v_ifcs_reset_gmeter_max", text: "G ⟲" },
  starmap: { type: "action", label: "Mapa estelar", action: "v_starmap", text: "MAPA" },
  mobiglas: { type: "action", label: "mobiGlas", action: "mobiglas", text: "MOBI" },
  helmet: { type: "action", label: "Casco", action: "toggleEquipHelmet", text: "CASCO" },
  flashlight: { type: "action", label: "Linterna", action: "toggle_flashlight", text: "LUZ" },

  coupled: ifcsToggle("Acoplado", "ifcs_coupled", "v_ifcs_vector_decoupling_toggle"),
  esp: ifcsToggle("ESP", "ifcs_esp", "v_ifcs_toggle_esp"),
  gsafe: ifcsToggle("G-Safe", "ifcs_g_safe", "v_ifcs_toggle_gforce_safety"),
  gravcomp: ifcsToggle("Comp. grav.", "ifcs_gravity_compensation", "v_ifcs_gravity_compensation_toggle"),
  prox: ifcsToggle("Asist. prox.", "ifcs_proximity_assist", "v_ifcs_proximity_assist_toggle"),
  limiter: ifcsToggle("Limitador", "ifcs_speed_limiter", "v_ifcs_speed_limiter_toggle"),
  stability: ifcsToggle("Estabilidad", "ifcs_stability", "v_ifcs_stability_toggle"),
  core: ifcsToggle("IFCS core", "ifcs_core", "v_ifcs_core_toggle"),

  h2: gauge("Hidrógeno", (f) => INS(f)?.hydrogen_fuel, { warn: 0.25, crit: 0.1 }),
  qfuel: gauge("Comb. cuántico", (f) => INS(f)?.quantum_fuel, { warn: 0.25, crit: 0.1 }),
  hull: gauge("Casco", (f) => V(f)?.health, { warn: 0.5, crit: 0.25 }),
  shieldLvl: gauge("Escudo", (f) => get(V(f), "shields.level"), { warn: 0.4, crit: 0.15 }),
  boost: gauge("Boost", (f) => get(INS(f), "boost.reserves"), { warn: 0.3, crit: 0.1, sub: (f) => (get(INS(f), "boost.engaged") ? "ACTIVO" : "") }),
  gmeter: {
    type: "stat", label: "Fuerza G",
    value: (f) => fmt(get(INS(f), "g_meter.current"), 1), unit: "G",
    sub: (f) => `máx ${fmt(get(INS(f), "g_meter.max"), 1)}`,
  },
  cm: {
    type: "stat", label: "Contramed.",
    value(f) { const c = get(f, "weapons.countermeasures") ?? []; return c.length ? c.map((x) => x.amount).join(" / ") : "—"; },
    sub: () => "señuelo / ruido",
  },

  health: gauge("Salud", (f) => ratio(get(VIT(f), "health")), { warn: 0.5, crit: 0.25 }),
  oxygen: gauge("Oxígeno", (f) => ratio(get(VIT(f), "oxygen")), { warn: 0.4, crit: 0.2 }),
  hunger: gauge("Hambre", (f) => ratio(get(VIT(f), "hunger")), { warn: 0.3, crit: 0.15 }),
  thirst: gauge("Sed", (f) => ratio(get(VIT(f), "thirst")), { warn: 0.3, crit: 0.15 }),
  bpm: { type: "stat", label: "Pulso", value: (f) => fmt(get(VIT(f), "heart_rate")), unit: "BPM" },
  bodyTemp: { type: "stat", label: "Temp. corporal", value: (f) => fmt(get(VIT(f), "body_temperature.current"), 1), unit: "°C" },
  extTemp: { type: "stat", label: "Temp. exterior", value: (f) => fmt(get(f, "actor.environment.external_temperature")), unit: "°C" },
  air: {
    type: "stat", label: "Atmósfera",
    value: (f) => { const b = get(f, "actor.environment.breathable_atmosphere"); return b == null ? "—" : b ? "OK" : "NO"; },
    sub: (f) => `${fmt(get(VIT(f), "pressure"), 2)} atm · ${fmt(get(VIT(f), "gravity"), 2)} G`,
    crit: (f) => get(f, "actor.environment.breathable_atmosphere") === false,
  },
  uec: { type: "stat", label: "aUEC", value: (f) => fmt(ACT(f)?.uec_balance), wide: true },
  crime: { type: "stat", label: "CrimeStat", value: (f) => fmt(ACT(f)?.crime_stat ?? 0), crit: (f) => (ACT(f)?.crime_stat ?? 0) > 0 },

  fps: { type: "stat", label: "FPS", value: (f) => fmt(get(f, "game.debug.fps")), sub: (f) => `${fmt(get(f, "game.debug.frame_time_ms"), 1)} ms` },
  netPing: { type: "stat", label: "Ping", value: (f) => fmt(get(f, "game.debug.network.ping_ms")), unit: "ms" },
  sfps: { type: "stat", label: "FPS servidor", value: (f) => fmt(get(f, "game.debug.server.fps")) },
  shard: { type: "stat", label: "Shard", value: (f) => get(f, "game.debug.shard_name") ?? "—", small: true },
};

function ratio(g) {
  if (!g || !g.max) return undefined;
  return clamp01(g.current / g.max);
}

// ------------------------------------------------------------------ panels (wide views)
const PANELS = {
  instruments: {
    cls: "span4 row2",
    build(root) {
      root.innerHTML = `<div class="title">Instrumentos de vuelo</div>
        <div class="instruments">
          <div class="cell"><span>Velocidad</span><b data-k="spd">—</b><small data-k="spdu">m/s</small></div>
          <div class="cell"><span>Altitud</span><b data-k="alt">—</b><small data-k="altu"></small></div>
          <div class="cell"><span>Radar alt.</span><b data-k="ralt">—</b><small data-k="raltu"></small></div>
          <div class="cell"><span>Vel. vertical</span><b data-k="vsi">—</b><small>m/s</small></div>
          <div class="cell"><span>Rumbo</span><b data-k="hdg">—</b><small>grados</small></div>
          <div class="cell"><span>Atmósfera</span><b data-k="atm">—</b><small>kg/m³</small></div>
          <div class="tape"><div class="marks" data-k="tape"></div></div>
        </div>`;
    },
    update(root, f) {
      const i = INS(f) ?? {};
      const set = (k, v) => { const n = root.querySelector(`[data-k=${k}]`); if (n.textContent !== v) n.textContent = v; };
      const [s, su] = fmtSpeed(i.speed); set("spd", s); set("spdu", su);
      const [a, au] = fmtDist(i.altitude); set("alt", a); set("altu", au);
      const [r, ru] = fmtDist(i.radar_altitude); set("ralt", r); set("raltu", ru);
      set("vsi", i.vertical_speed_indicator == null ? "—" : (i.vertical_speed_indicator > 0 ? "+" : "") + fmt(i.vertical_speed_indicator));
      set("hdg", i.heading == null ? "—" : String(Math.round(i.heading) % 360).padStart(3, "0"));
      set("atm", fmt(i.atmospheric_density, 2));
      drawTape(root.querySelector("[data-k=tape]"), i.heading);
    },
  },
  shields: {
    cls: "span2 row2 shields-panel",
    build(root) {
      root.innerHTML = `<div class="title" style="align-self:flex-start">Escudos y casco</div>
      <svg viewBox="0 0 200 170">
        <path data-face="0" d="M60 30 Q100 5 140 30" />
        <path data-face="1" d="M60 140 Q100 165 140 140" />
        <path data-face="2" d="M45 45 Q25 85 45 125" />
        <path data-face="3" d="M155 45 Q175 85 155 125" />
        <path d="M100 38 L125 110 L100 98 L75 110 Z" data-hull="1" />
        <text x="100" y="132" text-anchor="middle" data-k="hulltxt" fill="#6f86a0" font-size="12"></text>
      </svg>`;
      root.querySelectorAll("path[data-face]").forEach((p) => {
        p.setAttribute("fill", "none");
        p.setAttribute("stroke-width", "9");
        p.setAttribute("stroke-linecap", "round");
      });
    },
    update(root, f) {
      const sh = get(V(f), "shields");
      const faces = sh?.faces ?? [];
      const layout = faces.length === 1 ? [0, 0, 0, 0] : faces.length === 2 ? [0, 1, null, null] : [0, 1, 2, 3];
      root.querySelectorAll("path[data-face]").forEach((p) => {
        const idx = layout[Number(p.dataset.face)];
        const v = idx == null ? null : faces[idx];
        p.setAttribute("stroke", v == null ? "#13243a" : healthColor(v));
        p.setAttribute("opacity", v == null ? "1" : String(0.35 + 0.65 * v));
      });
      const hull = V(f)?.health;
      const hp = root.querySelector("[data-hull]");
      hp.setAttribute("fill", hull == null ? "#13243a" : healthColor(hull));
      root.querySelector("[data-k=hulltxt]").textContent = hull == null ? "" : `casco ${pct(hull)}%`;
    },
  },
  annunciators: {
    cls: "span4",
    build(root) {
      const names = ["pwr", "wpn", "thr", "shld", "cool", "qdrv", "radr", "prox", "hit", "misl"];
      root.innerHTML = `<div class="ann-grid">${names.map((n) => `<div class="ann" data-a="${n}">${n.toUpperCase()}</div>`).join("")}</div>`;
    },
    update(root, f) {
      const a = get(V(f), "annunciators") ?? {};
      root.querySelectorAll("[data-a]").forEach((d) => {
        const s = enumTail(a[d.dataset.a], "ANNUNCIATOR_STATE_");
        d.className = "ann " + ({ NOMINAL: "nominal", OFF: "", MINOR_ON: "minor", MINOR_FLASHING: "minor flash", MAJOR_ON: "major", MAJOR_FLASHING: "major flash" }[s] ?? "");
      });
    },
  },
  contract: {
    cls: "span4 row2",
    build(root) { root.innerHTML = `<div class="title">Contrato seguido</div><div class="lines" data-k="body"></div>`; },
    update(root, f) {
      const c = get(ACT(f), "tracked_contract.details");
      const body = root.querySelector("[data-k=body]");
      if (!c) { setHtml(body, `<span class="dim">Ningún contrato seguido.</span>`); return; }
      const left = c.ends_at_unix_ms ? (c.ends_at_unix_ms - (get(f, "header.game_time_unix_ms") ?? Date.now())) / 1000 : null;
      const done = c.objectives_total ? c.objectives_completed / c.objectives_total : 0;
      setHtml(body, `
        <span class="big">${esc(c.title)}</span>
        <span class="dim">${esc(c.giver_name ?? "")}</span>
        <span>${esc(c.current_objective?.text ?? "")}</span>
        <div class="progress"><i style="width:${Math.round(done * 100)}%"></i></div>
        <div class="row"><span class="dim">Objetivos</span><b>${c.objectives_completed ?? 0} / ${c.objectives_total ?? 0}</b></div>
        <div class="row"><span class="dim">Tiempo restante</span><b>${left == null ? "sin límite" : fmtDuration(left)}</b></div>`);
    },
  },
  location: {
    cls: "span4",
    build(root) { root.innerHTML = `<div class="title">Ubicación</div><div class="lines" data-k="body"></div>`; },
    update(root, f) {
      const loc = get(ACT(f), "location");
      const h = (loc?.hierarchy ?? []).map((x) => x.display_name).join(" › ") || "Desconocida";
      const j = loc?.jurisdiction?.display_name;
      setHtml(root.querySelector("[data-k=body]"),
        `<span class="big">${esc(h)}</span><span class="dim">${j ? `Jurisdicción: ${esc(j)}` : "Fuera de jurisdicción"}${loc?.armistice_zone ? " · ZONA DE ARMISTICIO" : ""}</span>`);
    },
  },
  quantumInfo: {
    cls: "span2",
    build(root) { root.innerHTML = `<div class="title">Viaje cuántico</div><div class="lines" data-k="body"></div>`; },
    update(root, f) {
      const q = get(V(f), "quantum_travel");
      const body = root.querySelector("[data-k=body]");
      if (!q?.destination) { setHtml(body, `<span class="dim">Sin destino</span>`); return; }
      const [d, du] = fmtDist(q.remaining_distance_m);
      setHtml(body, `<span class="big">${esc(q.destination.display_name)}</span>
        <div class="row"><span class="dim">Distancia</span><b>${d} ${du}</b></div>
        <div class="row"><span class="dim">ETA</span><b>${fmtDuration(q.eta_seconds)}</b></div>`);
    },
  },
  weaponsList: {
    cls: "span4",
    build(root) { root.innerHTML = `<div class="title">Armas</div><div class="lines" data-k="body"></div>`; },
    update(root, f) {
      const w = get(f, "weapons");
      if (!w) { setHtml(root.querySelector("[data-k=body]"), `<span class="dim">Sin control de armas</span>`); return; }
      const rows = (w.weapons ?? []).map((x) =>
        `<div class="row"><span>${esc(x.name)}</span><b style="color:${x.ready_to_fire ? "var(--green)" : x.is_powered ? "var(--amber)" : "var(--dim)"}">${x.ready_to_fire ? "LISTA" : x.is_powered ? "ON" : "OFF"}</b></div>`).join("");
      setHtml(root.querySelector("[data-k=body]"), `<span class="dim">Grupo: ${esc(w.preset_name ?? "")}</span>${rows}`);
    },
  },
};

function healthColor(v) {
  return v > 0.6 ? "#4fd8ff" : v > 0.3 ? "#ffb648" : "#ff4d5e";
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function setHtml(node, html) {
  if (node._html !== html) { node.innerHTML = html; node._html = html; }
}
function drawTape(node, heading) {
  if (heading == null) { node.innerHTML = ""; return; }
  const pxPerDeg = 4;
  const card = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SO", 270: "O", 315: "NO" };
  let html = "";
  const start = Math.floor((heading - 90) / 15) * 15;
  for (let d = start; d <= heading + 90; d += 15) {
    const n = ((d % 360) + 360) % 360;
    const label = card[n] ?? String(n).padStart(3, "0");
    html += `<span class="${card[n] ? "cardinal" : ""}" style="left:${(d - heading) * pxPerDeg}px">${label}</span>`;
  }
  node.innerHTML = html;
}

// ------------------------------------------------------------------ pages
const PAGES = {
  pilot: { name: "PILOTO", items: ["instruments", "master", "quantum", "gear", "lights", "h2", "qfuel", "shields", "boost", "gmeter", "vtol", "doors", "locks", "flightReady", "atc", "ping", "quantumInfo", "annunciators"] },
  ship: { name: "NAVE", items: ["power", "pWeapons", "pThrust", "pShields", "coupled", "esp", "gsafe", "gravcomp", "prox", "limiter", "stability", "core", "resetG", "annunciators", "hull", "shieldLvl", "cm", "weaponsList", "eject"] },
  self: { name: "VITALES", items: ["health", "oxygen", "hunger", "thirst", "bpm", "bodyTemp", "extTemp", "air", "helmet", "flashlight", "mobiglas", "starmap", "location", "uec", "crime", "contract"] },
  game: { name: "JUEGO", items: ["fps", "netPing", "sfps", "shard", "location"] },
};

// Which page fits what the character is doing (like StarDeck's automatic switching).
function autoPage(f) {
  const a = ACT(f);
  if (!a) return null;
  const loco = enumTail(a.locomotion, "ACTOR_LOCOMOTION_STATE_");
  if (loco === "ON_FOOT" || loco === "EVA") return "self";
  if (loco === "SEATED") {
    const role = enumTail(a.crew_role, "ACTOR_CREW_ROLE_");
    return role === "PILOT" ? "pilot" : "ship";
  }
  return null;
}

// ------------------------------------------------------------------ rendering
let current = localStorage.getItem("page") || "pilot";
let autoSwitch = localStorage.getItem("auto") !== "0";
let manualFrom = null; // the situation when the player picked a page by hand
let widgets = [];
let frame = null;
let actionsKnown = null; // Set of action names the game accepts, or null if unknown

function renderTabs() {
  const tabs = $("#tabs");
  tabs.innerHTML = "";
  for (const [id, p] of Object.entries(PAGES)) {
    const b = el("button", id === current ? "active" : "", p.name);
    b.onclick = () => { manualFrom = frame ? autoPage(frame) : null; showPage(id); };
    tabs.append(b);
  }
  const auto = el("button", `auto ${autoSwitch ? "on" : ""}`, "AUTO");
  auto.title = "Cambiar de página según lo que hace tu personaje";
  auto.onclick = () => { autoSwitch = !autoSwitch; localStorage.setItem("auto", autoSwitch ? "1" : "0"); manualFrom = null; renderTabs(); };
  tabs.append(auto);
}

function showPage(id) {
  current = id;
  localStorage.setItem("page", id);
  const root = $("#page");
  root.innerHTML = "";
  widgets = PAGES[id].items.map((name) => buildWidget(name)).filter(Boolean);
  for (const w of widgets) root.append(w.node);
  renderTabs();
  if (frame) update();
}

function buildWidget(name) {
  if (PANELS[name]) {
    const p = PANELS[name];
    const node = el("div", `key panel ${p.cls}`);
    p.build(node);
    return { node, update: (f) => p.update(node, f) };
  }
  const k = KEYS[name];
  if (!k) return null;
  const pressable = !!k.action;
  const node = el(pressable ? "button" : "div", `key ${k.type}${k.danger ? " danger" : ""}${k.wide ? " span2" : ""}`);
  node.innerHTML = `<span class="label">${esc(k.label)}</span>`;

  if (k.type === "toggle") {
    node.insertAdjacentHTML("beforeend", `<span class="state">—</span><span class="sub"></span>`);
  } else if (k.type === "gauge") {
    node.insertAdjacentHTML("beforeend", `<span class="value">—</span><div class="bar"><i></i></div><span class="sub"></span>`);
  } else if (k.type === "stat") {
    node.insertAdjacentHTML("beforeend", `<span class="value"${k.small ? ' style="font-size:15px"' : ""}>—</span><span class="unit">${k.unit ?? ""}</span><span class="sub"></span>`);
  } else if (k.type === "action") {
    node.insertAdjacentHTML("beforeend", `<span class="state">${esc(k.text ?? "")}</span>`);
  }
  if (pressable) attachPress(node, k);

  const q = (s) => node.querySelector(s);
  const setText = (n, t) => { if (n && n.textContent !== t) n.textContent = t; };
  return {
    node,
    update(f) {
      if (pressable) node.classList.toggle("unavailable", actionsKnown != null && !actionsKnown.has(k.action));
      if (k.type === "toggle") {
        const s = k.state(f);
        node.classList.toggle("on", !!s?.on && !s?.busy);
        node.classList.toggle("busy", !!s?.busy);
        node.classList.toggle("off", !!s && !s.on && !s.busy);
        setText(q(".state"), s?.text ?? "—");
        q(".state").classList.toggle("long", (s?.text ?? "").length > 6);
        setText(q(".sub"), s?.sub ?? "");
      } else if (k.type === "gauge") {
        const v = k.value(f);
        setText(q(".value"), v == null ? "—" : `${pct(v)}%`);
        q(".bar > i").style.width = `${v == null ? 0 : clamp01(v) * 100}%`;
        node.classList.toggle("crit", v != null && k.crit != null && v <= k.crit);
        node.classList.toggle("warn", v != null && k.warn != null && v <= k.warn && !(k.crit != null && v <= k.crit));
        setText(q(".sub"), k.sub ? k.sub(f) : "");
      } else if (k.type === "stat") {
        const text = String(k.value(f) ?? "—");
        setText(q(".value"), text);
        if (!k.wide) q(".value").classList.toggle("long", text.length > 6);
        if (k.sub) setText(q(".sub"), k.sub(f));
        if (k.crit) node.classList.toggle("crit", !!k.crit(f));
      }
    },
  };
}

// ------------------------------------------------------------------ pressing keys
let nextId = 1;
const pending = new Map();

function attachPress(node, k) {
  let armed = 0;
  node.addEventListener("click", () => {
    if (k.confirm && Date.now() - armed > 2000) {
      armed = Date.now();
      toast(`Pulsa otra vez para confirmar: ${k.label}`, false);
      return;
    }
    armed = 0;
    navigator.vibrate?.(15);
    const id = nextId++;
    pending.set(id, node);
    sendAction(id, k.action, k.holdMs);
  });
}

function onResult(msg) {
  const node = pending.get(msg.id);
  pending.delete(msg.id);
  const ok = msg.status === "OK";
  if (node) {
    node.classList.add(ok ? "flash-ok" : "flash-err");
    setTimeout(() => node.classList.remove("flash-ok", "flash-err"), 350);
  }
  if (!ok) {
    const why = {
      RATE_LIMITED: "Demasiado rápido, espera un momento",
      FILTERED: "El juego bloquea esa acción ahora mismo",
      MAP_INACTIVE: "Esa acción no está disponible en tu situación",
      UNKNOWN_ACTION: "El juego no acepta esa acción",
      FAILED: "La acción falló",
    }[msg.status];
    toast(why ?? `${msg.status}: ${msg.message ?? ""}`);
  }
}

let toastTimer;
function toast(text, error = true) {
  const t = $("#toast");
  t.textContent = text;
  t.style.borderColor = error ? "" : "var(--cyan)";
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2500);
}

// ------------------------------------------------------------------ connection
let ws;
let wsStatus = "connecting";
let refused = 0;
let gameStatus = "connecting";

function token() {
  const fromHash = new URLSearchParams(location.hash.slice(1)).get("token");
  if (fromHash) {
    localStorage.setItem("token", fromHash);
    history.replaceState(null, "", location.pathname); // don't leave the token in the address bar
  }
  return localStorage.getItem("token");
}

function connect() {
  const tk = token();
  if (!tk) { $("#pair").hidden = false; return; }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(tk)}`);
  let opened = false;
  ws.onopen = () => { opened = true; wsStatus = "open"; showLink(); };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.t === "frame") { frame = msg.f; scheduleUpdate(); }
    else if (msg.t === "status") { gameStatus = msg.status; showLink(msg.detail); }
    else if (msg.t === "actions") { actionsKnown = msg.actions?.length ? new Set(msg.actions.map((a) => a.action_name)) : null; scheduleUpdate(); }
    else if (msg.t === "result") onResult(msg);
  };
  ws.onclose = () => {
    wsStatus = "closed";
    showLink();
    // Refused twice in a row while the page itself loads: the token is probably old.
    refused = opened ? 0 : refused + 1;
    if (refused >= 2 && navigator.onLine) {
      $("#pair").hidden = false;
      $("#pair-url").placeholder = "El PC rechazó el emparejamiento. Pega la dirección nueva.";
    }
    setTimeout(connect, 2000);
  };
}

function sendAction(id, name, holdMs) {
  if (ws?.readyState !== WebSocket.OPEN) { toast("Sin conexión con el PC"); pending.delete(id); return; }
  ws.send(JSON.stringify({ t: "action", id, name, holdMs }));
}

function showLink(detail) {
  const box = $("#link");
  let cls, text;
  if (wsStatus !== "open") { cls = "closed"; text = "PC desconectado"; }
  else {
    cls = gameStatus;
    text = { live: "En línea", stale: "Sin datos", connecting: "Buscando juego", offline: "Juego no encontrado", unauthorized: "Passphrase incorrecta" }[gameStatus] ?? gameStatus;
  }
  box.className = `link ${cls}`;
  $("#link-text").textContent = text;
  box.title = detail ?? "";
  document.body.classList.toggle("offline", cls !== "live");
}

// ------------------------------------------------------------------ frame loop
let queued = false;
function scheduleUpdate() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; update(); });
}

function update() {
  const f = frame;
  if (!f) return;
  const v = V(f);
  const loco = enumTail(ACT(f)?.locomotion, "ACTOR_LOCOMOTION_STATE_");
  $("#ship").textContent = v ? v.name : [loco === "EVA" ? "EVA" : "A pie", ACT(f)?.player_name].filter(Boolean).join(" · ");
  const loc = get(ACT(f), "location.hierarchy") ?? [];
  $("#where").textContent = loc.map((x) => x.display_name).slice(-2).join(" › ");

  // Death tint, like StarDeck.
  for (const e of get(f, "events.events") ?? []) {
    const type = enumTail(e.type, "GAME_EVENT_TYPE_");
    if (type === "ACTOR_DEAD") document.body.classList.add("dead");
    if (type === "ACTOR_SPAWN" || type === "ACTOR_RESPAWN") document.body.classList.remove("dead");
  }

  if (autoSwitch) {
    const want = autoPage(f);
    if (want && want !== manualFrom) manualFrom = null; // situation changed: automatic again
    if (want && manualFrom == null && want !== current) {
      const why = { pilot: "Sentado de piloto", ship: "Sentado de tripulante", self: "A pie" }[want];
      showPage(want);
      toast(`${why} → ${PAGES[want].name}`, false);
      return;
    }
  }
  for (const w of widgets) w.update(f);
}

// ------------------------------------------------------------------ boot
$("#fullscreen").onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
};
$("#pair-go").onclick = () => {
  const raw = $("#pair-url").value.trim();
  try {
    const u = new URL(raw);
    const tk = new URLSearchParams(u.hash.slice(1)).get("token");
    if (!tk) throw new Error();
    if (u.host !== location.host) { location.href = raw; return; }
    localStorage.setItem("token", tk);
    $("#pair").hidden = true;
    refused = 0;
    if (ws) ws.close(); else connect();
  } catch {
    toast("Esa dirección no lleva token");
  }
};
// Keep the screen on while the panel is open, where the browser allows it.
async function keepAwake() {
  try { await navigator.wakeLock?.request("screen"); } catch {}
}
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && keepAwake());
keepAwake();

if (!PAGES[current]) current = "pilot";
showPage(current);
showLink();
connect();
