// A fake Star Citizen telemetry service, to develop and demo the panel without the game.
// It speaks the real gRPC API (sc.game.telemetry.v1) and reacts to the actions you press.
//
//   npm run mock -- [--port 2942] [--passphrase demo]
import { parseArgs } from "node:util";
import * as grpc from "@grpc/grpc-js";
import { GameTelemetryService } from "./proto.js";

const { values: args } = parseArgs({
  options: {
    port: { type: "string", default: "2942" },
    passphrase: { type: "string", default: "demo" },
    "interval-ms": { type: "string", default: "50" },
    // Cycle through sitting as pilot, walking, sitting as crew… so the panel's pages switch.
    "no-cycle": { type: "boolean", default: false },
  },
});

type Scene = "pilot" | "crew" | "foot" | "eva";
const SCENE_NAMES: Record<Scene, string> = { pilot: "sentado de piloto", crew: "sentado de tripulante", foot: "a pie", eva: "en EVA" };
// Demo timeline: seconds in each situation, repeated.
const TIMELINE: [Scene, number][] = [["pilot", 30], ["foot", 20], ["crew", 20], ["foot", 15]];

const NAV = "VEHICLE_MASTER_MODE_NAVIGATION";
const SCM = "VEHICLE_MASTER_MODE_SCM";
const ANN_OK = "ANNUNCIATOR_STATE_NOMINAL";

// ---------------------------------------------------------------- simulated world
const sim = {
  seq: 0,
  t0: Date.now(),
  scene: "pilot" as Scene,
  sceneSince: Date.now(),
  autoCycle: true,
  gear: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED",
  gearTimer: 0,
  landed: false, // the demo starts in flight, just after take-off
  lights: false,
  doorsOpen: false,
  doorsLocked: true,
  masterMode: SCM,
  spoolUntil: 0,
  power: true,
  powerGroups: { weapons: true, engines: true, shield_generators: true },
  ifcs: {
    ifcs_coupled: true,
    ifcs_esp: true,
    ifcs_gravity_compensation: true,
    ifcs_g_safe: true,
    ifcs_cruise_mode: false,
    ifcs_speed_limiter: true,
    ifcs_proximity_assist: true,
    ifcs_stability: true,
    ifcs_core: true,
  } as Record<string, boolean>,
  vtol: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED",
  qt: "QUANTUM_TRAVEL_STATE_IDLE",
  qtStart: 0,
  hydrogen: 0.92,
  quantum: 0.81,
  shields: [1, 1, 1, 1],
  hull: 1,
  boostReserve: 1,
  gMax: 1,
  uec: 1_254_300,
  crime: 0,
  contractRev: 1,
  contractSentRev: 0,
  contractEnds: Date.now() + 42 * 60_000,
  objectivesDone: 1,
  pendingEvents: [] as string[],
  lastShot: 0,
};

const ACTIONS: { action_name: string; category: string; holdable?: boolean }[] = [
  ["v_lights", "lights_controller"],
  ["v_toggle_landing_system", "spaceship_movement"],
  ["v_deploy_landing_system", "spaceship_movement"],
  ["v_retract_landing_system", "spaceship_movement"],
  ["v_vtol_toggle", "spaceship_movement"],
  ["v_master_mode_cycle", "spaceship_general"],
  ["v_master_mode_set_nav", "spaceship_general"],
  ["v_master_mode_set_scm", "spaceship_general"],
  ["v_power_toggle", "spaceship_power"],
  ["v_power_toggle_weapons", "spaceship_power"],
  ["v_power_toggle_thrusters", "spaceship_power"],
  ["v_power_toggle_shields", "spaceship_power"],
  ["v_toggle_all_doors", "spaceship_general"],
  ["v_toggle_all_doorlocks", "spaceship_general"],
  ["v_flightready", "spaceship_general"],
  ["v_atc_request", "spaceship_general"],
  ["v_toggle_qdrive_engagement", "spaceship_quantum"],
  ["v_ifcs_toggle_gforce_safety", "spaceship_movement"],
  ["v_ifcs_toggle_esp", "spaceship_movement"],
  ["v_ifcs_gravity_compensation_toggle", "spaceship_movement"],
  ["v_ifcs_proximity_assist_toggle", "spaceship_movement"],
  ["v_ifcs_speed_limiter_toggle", "spaceship_movement"],
  ["v_ifcs_stability_toggle", "spaceship_movement"],
  ["v_ifcs_vector_decoupling_toggle", "spaceship_movement"],
  ["v_ifcs_core_toggle", "spaceship_movement"],
  ["v_ifcs_reset_gmeter_max", "spaceship_movement"],
  ["v_invoke_ping", "spaceship_radar", true],
  ["v_starmap", "player"],
  ["mobiglas", "player"],
  ["toggleEquipHelmet", "player"],
  ["toggle_flashlight", "player"],
  ["v_eject", "spaceship_general"],
].map(([action_name, category, holdable]) => ({ action_name, category, holdable: !!holdable }) as any);

const lastPress = new Map<string, number>();

function applyAction(name: string): string {
  const s = sim;
  const toggleIfcs = (k: string) => (s.ifcs[k] = !s.ifcs[k]);
  switch (name) {
    case "v_lights": s.lights = !s.lights; break;
    case "v_toggle_landing_system":
    case "v_deploy_landing_system":
    case "v_retract_landing_system": {
      const deploy = name === "v_deploy_landing_system" || (name === "v_toggle_landing_system" && s.gear.endsWith("RETRACTED"));
      if (!deploy && s.landed) return "FILTERED";
      s.gear = deploy ? "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING" : "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING";
      s.gearTimer = Date.now() + 2500;
      break;
    }
    case "v_vtol_toggle":
      s.vtol = s.vtol.endsWith("DEPLOYED") ? "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED" : "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED";
      break;
    case "v_master_mode_cycle": s.masterMode = s.masterMode === NAV ? SCM : NAV; s.spoolUntil = Date.now() + 2000; break;
    case "v_master_mode_set_nav": s.masterMode = NAV; s.spoolUntil = Date.now() + 2000; break;
    case "v_master_mode_set_scm": s.masterMode = SCM; s.spoolUntil = Date.now() + 2000; break;
    case "v_power_toggle": s.power = !s.power; break;
    case "v_power_toggle_weapons": s.powerGroups.weapons = !s.powerGroups.weapons; break;
    case "v_power_toggle_thrusters": s.powerGroups.engines = !s.powerGroups.engines; break;
    case "v_power_toggle_shields": s.powerGroups.shield_generators = !s.powerGroups.shield_generators; break;
    case "v_toggle_all_doors": s.doorsOpen = !s.doorsOpen; break;
    case "v_toggle_all_doorlocks": s.doorsLocked = !s.doorsLocked; break;
    case "v_flightready": s.power = true; break;
    case "v_toggle_qdrive_engagement":
      if (s.masterMode !== NAV) return "FILTERED";
      if (s.qt.endsWith("IDLE")) { s.qt = "QUANTUM_TRAVEL_STATE_ALIGNING"; s.qtStart = Date.now(); }
      else s.qt = "QUANTUM_TRAVEL_STATE_IDLE";
      break;
    case "v_ifcs_toggle_gforce_safety": toggleIfcs("ifcs_g_safe"); break;
    case "v_ifcs_toggle_esp": toggleIfcs("ifcs_esp"); break;
    case "v_ifcs_gravity_compensation_toggle": toggleIfcs("ifcs_gravity_compensation"); break;
    case "v_ifcs_proximity_assist_toggle": toggleIfcs("ifcs_proximity_assist"); break;
    case "v_ifcs_speed_limiter_toggle": toggleIfcs("ifcs_speed_limiter"); break;
    case "v_ifcs_stability_toggle": toggleIfcs("ifcs_stability"); break;
    case "v_ifcs_vector_decoupling_toggle": toggleIfcs("ifcs_coupled"); break;
    case "v_ifcs_core_toggle": toggleIfcs("ifcs_core"); break;
    case "v_ifcs_reset_gmeter_max": s.gMax = 1; break;
    case "v_eject": setScene("eva"); break;
    default: break; // accepted, no visible effect in the simulation
  }
  return "OK";
}

// ---------------------------------------------------------------- frame builder
function buildFrame() {
  const s = sim;
  const now = Date.now();
  const t = (now - s.t0) / 1000;

  if (s.gearTimer && now > s.gearTimer) {
    s.gear = s.gear.endsWith("DEPLOYING") ? "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED" : "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED";
    s.gearTimer = 0;
  }
  // Take off once the gear goes up; land again if it comes down for a while.
  if (s.landed && s.gear.endsWith("RETRACTED")) s.landed = false;

  // Quantum travel: align 4 s, travel 25 s, cool down 5 s.
  let quantum: any = { state: s.qt, spool_ratio: 1, calibration_ratio: 1 };
  if (s.qt.endsWith("ALIGNING") || s.qt.endsWith("TRAVELING") || s.qt.endsWith("COOLDOWN")) {
    const e = (now - s.qtStart) / 1000;
    const dest = { id: "Stanton2_ArcCorp", display_name: "ArcCorp" };
    if (e < 4) quantum = { state: "QUANTUM_TRAVEL_STATE_ALIGNING", spool_ratio: Math.min(1, e / 2), calibration_ratio: Math.min(1, e / 4), destination: dest };
    else if (e < 29) {
      s.qt = "QUANTUM_TRAVEL_STATE_TRAVELING";
      s.quantum = Math.max(0, s.quantum - 0.0004);
      quantum = { state: s.qt, spool_ratio: 1, calibration_ratio: 1, destination: dest, eta_seconds: 29 - e, remaining_distance_m: (29 - e) * 1.2e9 };
    } else if (e < 34) { s.qt = "QUANTUM_TRAVEL_STATE_COOLDOWN"; quantum = { state: s.qt, spool_ratio: 0, calibration_ratio: 0 }; }
    else s.qt = "QUANTUM_TRAVEL_STATE_IDLE";
  }

  const seated = s.scene === "pilot" || s.scene === "crew";
  const flying = !s.landed && s.power && s.powerGroups.engines;
  const inQt = s.qt.endsWith("TRAVELING");
  const speed = inQt ? 0.2 * 299_792_458 : flying ? 140 + 80 * Math.sin(t / 6) + 20 * Math.sin(t * 1.7) : 0;
  const altitude = s.landed ? 312 : 312 + Math.max(0, 1800 * (1 - Math.cos(t / 20)));
  const vsi = s.landed ? 0 : (1800 * Math.sin(t / 20)) / 20;
  const g = flying ? 1 + 2.5 * Math.abs(Math.sin(t / 3)) : 1;
  s.gMax = Math.max(s.gMax, g);
  if (flying) s.hydrogen = Math.max(0.03, s.hydrogen - 0.00002);
  const boostEngaged = flying && Math.sin(t / 4) > 0.85;
  s.boostReserve = Math.max(0, Math.min(1, s.boostReserve + (boostEngaged ? -0.01 : 0.004)));

  // Now and then something shoots at you.
  let hitAnn = ANN_OK;
  if (flying && s.masterMode === SCM && now - s.lastShot > 30_000 && Math.random() < 0.004) s.lastShot = now;
  if (now - s.lastShot < 3000) {
    hitAnn = "ANNUNCIATOR_STATE_MAJOR_FLASHING";
    s.shields = s.shields.map((v, i) => Math.max(0, v - (i === 1 ? 0.012 : 0.003)));
    if (s.shields[1] < 0.2) s.hull = Math.max(0.4, s.hull - 0.002);
  } else if (s.powerGroups.shield_generators && s.power) s.shields = s.shields.map((v) => Math.min(1, v + 0.002));

  const shieldsOn = s.power && s.powerGroups.shield_generators;
  const ann = (on: boolean) => (on ? ANN_OK : "ANNUNCIATOR_STATE_OFF");

  const frame: any = {
    header: { sequence: ++s.seq, game_time_unix_ms: now },
    game: {
      state: "GAME_STATE_IN_GAME",
      menu_open: false,
      game_mode: "SC_Default",
      debug: {
        fps: 58 + 6 * Math.sin(t / 2),
        frame_time_ms: 1000 / (58 + 6 * Math.sin(t / 2)),
        network: { ping_ms: 42 + 8 * Math.sin(t), packet_loss_percent: 0, bits_per_second_in: 900_000, bits_per_second_out: 80_000 },
        server: { fps: 28 + 3 * Math.sin(t / 5), min_frame_time_ms: 30, max_frame_time_ms: 45, hitch_count: 0 },
        universe_time_unix_ms: now,
        shard_name: "EUW-DEMO-01",
      },
    },
    actor: {
      vitals: {
        health: { current: 100, max: 100 },
        oxygen: { current: 98, max: 100 },
        hunger: { current: 71, max: 100 },
        thirst: { current: 64, max: 100 },
        body_temperature: { current: 36.8, max: 45 },
        heart_rate: 72 + (g - 1) * 25,
        gravity: s.landed ? 0.92 : 0,
        pressure: 1,
        intoxication_level: 0,
      },
      state: {
        locomotion: seated ? "ACTOR_LOCOMOTION_STATE_SEATED" : s.scene === "eva" ? "ACTOR_LOCOMOTION_STATE_EVA" : "ACTOR_LOCOMOTION_STATE_ON_FOOT",
        crew_role: seated ? (s.scene === "pilot" ? "ACTOR_CREW_ROLE_PILOT" : "ACTOR_CREW_ROLE_CREW") : undefined,
        seat_name: s.scene === "pilot" ? "Pilot Seat" : s.scene === "crew" ? "Copilot Seat" : "",
        uec_balance: s.uec,
        operator_mode: seated ? (inQt || s.qt.endsWith("ALIGNING") ? "ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION" : "ACTOR_OPERATOR_MODE_FLIGHT") : undefined,
        location: {
          hierarchy: [
            { id: "Stanton", display_name: "Stanton" },
            { id: "Stanton1", display_name: "Hurston" },
            { id: "Stanton1_Lorville", display_name: "Lorville" },
          ],
          jurisdiction: { id: "Hurston", display_name: "Hurston Dynamics" },
          armistice_zone: s.landed,
        },
        tracked_contract: {
          revision: s.contractRev,
          details:
            s.contractSentRev !== s.contractRev
              ? {
                  contract_id: "demo-cargo-1",
                  title: "Entrega de carga: Lorville → Area18",
                  giver_name: "Covalex",
                  current_objective: { text: `Entrega ${s.objectivesDone + 1}/4 cajas en Area18` },
                  objectives_completed: s.objectivesDone,
                  objectives_total: 4,
                  ends_at_unix_ms: s.contractEnds,
                }
              : undefined,
        },
        crime_stat: s.crime,
        player_name: "Demo_Pilot",
      },
      environment: { external_temperature: 24, ambient_radiation_rate: 0.01, breathable_atmosphere: true },
    },
  };
  s.contractSentRev = s.contractRev;

  if (seated) {
    frame.vehicle = {
      state: {
        name: "Drake Cutlass Black",
        class_name: "DRAK_Cutlass_Black",
        manufacturer: "Drake Interplanetary",
        type: "VEHICLE_TYPE_SPACESHIP",
        lights_enabled: s.lights,
        doors: {
          open_state: s.doorsOpen ? "DOOR_OPEN_STATE_OPENED" : "DOOR_OPEN_STATE_CLOSED",
          lock_state: s.doorsLocked ? "DOOR_LOCK_STATE_LOCKED" : "DOOR_LOCK_STATE_UNLOCKED",
        },
        annunciators: {
          pwr: ann(s.power),
          wpn: ann(s.power && s.powerGroups.weapons),
          thr: ann(s.power && s.powerGroups.engines),
          shld: shieldsOn ? (Math.min(...s.shields) < 0.3 ? "ANNUNCIATOR_STATE_MINOR_FLASHING" : ANN_OK) : "ANNUNCIATOR_STATE_OFF",
          cool: ann(s.power),
          qdrv: s.quantum < 0.15 ? "ANNUNCIATOR_STATE_MINOR_ON" : ann(s.power),
          radr: ann(s.power),
          prox: altitude < 400 && !s.landed ? "ANNUNCIATOR_STATE_MINOR_FLASHING" : ANN_OK,
          hit: hitAnn,
          misl: ANN_OK,
        },
        flight: {
          state: { is_landed: s.landed, gear: s.gear, vtol: s.vtol },
          settings: Object.fromEntries(
            Object.entries(s.ifcs).map(([k, v]) => [k, { enabled: true, active: v && (k === "ifcs_core" || s.ifcs.ifcs_core) }]),
          ),
          instruments: {
            speed,
            hydrogen_fuel: s.hydrogen,
            quantum_fuel: s.quantum,
            g_meter: { current: g, max: s.gMax },
            boost: { engaged: boostEngaged, output: boostEngaged ? 1 : 0, reserves: s.boostReserve, critical: s.boostReserve < 0.1 },
            altitude,
            radar_altitude: s.landed ? 0 : altitude - 280,
            vertical_speed_indicator: vsi,
            atmospheric_density: altitude < 9000 ? 1.1 * Math.exp(-altitude / 8000) : 0,
            heading: (t * 6) % 360,
          },
        },
        power: {
          powerplants: s.power,
          engines: s.power && s.powerGroups.engines,
          weapons: s.power && s.powerGroups.weapons,
          coolers: s.power,
          life_support: s.power,
          gravity_generators: s.power,
          sensors: s.power,
          shield_generators: shieldsOn,
          shield_emitters: shieldsOn,
        },
        shields: { level: shieldsOn ? s.shields.reduce((a, b) => a + b) / 4 : 0, faces: shieldsOn ? s.shields : [0, 0, 0, 0] },
        health: s.hull,
        master_mode: { mode: s.masterMode, spooled: now > s.spoolUntil },
        quantum_travel: quantum,
      },
    };
    frame.weapons = {
      settings: { gimbals_locked: false, staggered_fire: false },
      preset_index: 0,
      preset_name: "All Weapons",
      weapons: [
        { name: "CF-337 Panther Repeater", is_powered: s.power && s.powerGroups.weapons, ready_to_fire: s.masterMode === SCM, contained_in_preset: true },
        { name: "CF-337 Panther Repeater", is_powered: s.power && s.powerGroups.weapons, ready_to_fire: s.masterMode === SCM, contained_in_preset: true },
      ],
      countermeasures: [
        { type: "COUNTERMEASURE_TYPE_DECOY", amount: 24 },
        { type: "COUNTERMEASURE_TYPE_NOISE", amount: 12 },
      ],
    };
  }

  if (s.pendingEvents.length) {
    frame.events = { events: s.pendingEvents.map((type) => ({ type })) };
    s.pendingEvents = [];
  }
  return frame;
}

// ---------------------------------------------------------------- gRPC service
function authorized(call: { metadata: grpc.Metadata }): boolean {
  return call.metadata.get("authorization")[0] === `Bearer ${args.passphrase}`;
}
const unauth = { code: grpc.status.UNAUTHENTICATED, details: "wrong passphrase" };

const server = new grpc.Server();
server.addService(GameTelemetryService.service, {
  TelemetryStream(call: grpc.ServerWritableStream<any, any>) {
    if (!authorized(call)) return call.destroy(Object.assign(new Error("unauthenticated"), unauth));
    sim.contractSentRev = 0; // a new client gets the contract details again
    const timer = setInterval(() => call.write(buildFrame()), Number(args["interval-ms"]));
    call.on("cancelled", () => clearInterval(timer));
    call.on("close", () => clearInterval(timer));
  },
  ListTriggerableActions(call: grpc.ServerUnaryCall<any, any>, cb: grpc.sendUnaryData<any>) {
    if (!authorized(call)) return cb(unauth);
    cb(null, { actions: ACTIONS });
  },
  TriggerGameAction(call: grpc.ServerUnaryCall<any, any>, cb: grpc.sendUnaryData<any>) {
    if (!authorized(call)) return cb(unauth);
    const name: string = call.request.action_name;
    const def = ACTIONS.find((a) => a.action_name === name);
    const reply = (status: string, message = "") => cb(null, { status: `TRIGGER_GAME_ACTION_STATUS_${status}`, message });
    if (!def) return reply("UNKNOWN_ACTION", name);
    if (call.request.hold_ms && !def.holdable) return reply("HOLD_NOT_ALLOWED");
    const now = Date.now();
    if (now - (lastPress.get(name) ?? 0) < 200) return reply("RATE_LIMITED");
    lastPress.set(name, now);
    if (!(sim.scene === "pilot" || sim.scene === "crew") && name.startsWith("v_")) return reply("MAP_INACTIVE");
    const status = applyAction(name);
    console.log(`[mock] ${name} -> ${status}`);
    reply(status);
  },
});

function setScene(scene: Scene) {
  sim.sceneSince = Date.now();
  if (scene === sim.scene) return;
  const wasSeated = sim.scene === "pilot" || sim.scene === "crew";
  const seated = scene === "pilot" || scene === "crew";
  if (wasSeated) sim.pendingEvents.push("GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT");
  if (seated) sim.pendingEvents.push("GAME_EVENT_TYPE_ACTOR_ENTER_SEAT");
  sim.scene = scene;
  sim.sceneSince = Date.now();
  console.log(`[mock] ahora estás ${SCENE_NAMES[scene]}`);
}

// The demo timeline: move to the next situation when this one has lasted long enough.
sim.autoCycle = !args["no-cycle"];
let cycleStep = 0;
setInterval(() => {
  if (!sim.autoCycle) return;
  if (Date.now() - sim.sceneSince < TIMELINE[cycleStep][1] * 1000) return;
  cycleStep = (cycleStep + 1) % TIMELINE.length;
  setScene(TIMELINE[cycleStep][0]);
}, 500);

// Keys in the console to change the situation by hand.
if (process.stdin.isTTY) {
  try {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", (buf) => {
      const k = buf.toString().toLowerCase();
      if (k === "\u0003") process.exit(0); // Ctrl+C
      const map: Record<string, Scene> = { p: "pilot", c: "crew", a: "foot", e: "eva" };
      if (map[k]) {
        sim.autoCycle = false;
        setScene(map[k]);
      } else if (k === " ") {
        sim.autoCycle = !sim.autoCycle;
        console.log(`[mock] ciclo automático ${sim.autoCycle ? "activado" : "desactivado"}`);
      }
    });
  } catch {}
}

server.bindAsync(`127.0.0.1:${args.port}`, grpc.ServerCredentials.createInsecure(), (err, port) => {
  if (err) throw err;
  console.log(`Juego simulado escuchando en 127.0.0.1:${port} (passphrase: "${args.passphrase}")`);
  console.log(
    sim.autoCycle
      ? `La demo va cambiando sola: ${TIMELINE.map(([sc, t]) => `${SCENE_NAMES[sc]} ${t}s`).join(" → ")}.`
      : "Ciclo automático desactivado.",
  );
  console.log("Teclas: P = sentarse de piloto, C = de tripulante, A = a pie, E = EVA, espacio = ciclo automático on/off.");
});
