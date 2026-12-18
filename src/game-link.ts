// Keeps one connection to the game's GameTelemetryService: streams frames, reconnects after
// failures and sends game actions.
import { EventEmitter } from "node:events";
import * as grpc from "@grpc/grpc-js";
import { GameTelemetryService } from "./proto.js";

export type LinkStatus =
  | "connecting" // trying to reach the game
  | "offline" // the game isn't running, or telemetry is off
  | "unauthorized" // wrong or missing passphrase
  | "live" // frames are arriving
  | "stale"; // connected, but no frame for STALE_MS

export interface TriggerableAction {
  action_name: string;
  category?: string;
  holdable?: boolean;
}

const STALE_MS = 5000;
const MAX_BACKOFF_MS = 10_000;

export class GameLink extends EventEmitter {
  private client: grpc.Client & Record<string, any>;
  private stream?: grpc.ClientReadableStream<any>;
  private backoff = 1000;
  private lastFrameAt = 0;
  private staleTimer?: NodeJS.Timeout;
  private retryTimer?: NodeJS.Timeout;
  private stopped = false;
  private contract: { revision?: number; details?: unknown } = {};

  status: LinkStatus = "connecting";
  detail = "";
  actions: TriggerableAction[] = [];

  constructor(
    readonly addr: string,
    private passphrase: string,
  ) {
    super();
    this.client = new GameTelemetryService(addr, grpc.credentials.createInsecure()) as any;
  }

  private meta(): grpc.Metadata {
    const m = new grpc.Metadata();
    m.set("authorization", `Bearer ${this.passphrase}`);
    return m;
  }

  setPassphrase(passphrase: string) {
    this.passphrase = passphrase;
    this.stream?.cancel();
  }

  start() {
    this.stopped = false;
    this.connect();
    this.staleTimer = setInterval(() => {
      if (this.status === "live" && Date.now() - this.lastFrameAt > STALE_MS) this.setStatus("stale");
    }, 1000);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.staleTimer);
    clearTimeout(this.retryTimer);
    this.stream?.cancel();
    this.client.close();
  }

  private setStatus(status: LinkStatus, detail = "") {
    if (status === this.status && detail === this.detail) return;
    this.status = status;
    this.detail = detail;
    this.emit("status", status, detail);
  }

  private connect() {
    if (this.stopped) return;
    this.setStatus("connecting");
    const stream = this.client.TelemetryStream({}, this.meta());
    this.stream = stream;
    let gotFrame = false;

    stream.on("data", (frame: any) => {
      if (!gotFrame) {
        gotFrame = true;
        this.backoff = 1000;
        this.refreshActions();
      }
      this.lastFrameAt = Date.now();
      this.setStatus("live");
      this.emit("frame", this.mergeContract(frame));
    });

    stream.on("error", (err: grpc.ServiceError) => {
      if (this.stream !== stream) return;
      if (err.code === grpc.status.CANCELLED && this.stopped) return;
      if (err.code === grpc.status.UNAUTHENTICATED) {
        this.setStatus("unauthorized", "La passphrase no es correcta o se ha regenerado en el juego.");
      } else if (err.code === grpc.status.RESOURCE_EXHAUSTED) {
        this.setStatus("unauthorized", "Demasiados intentos con passphrase incorrecta; reintentando.");
      } else if (err.code === grpc.status.UNAVAILABLE) {
        this.setStatus("offline", "No se encuentra el juego o la telemetría está desactivada.");
      } else {
        this.setStatus("offline", err.details || err.message);
      }
      this.scheduleRetry();
    });

    stream.on("end", () => {
      if (this.stream !== stream) return;
      this.setStatus("offline", "El juego cerró la conexión.");
      this.scheduleRetry();
    });
  }

  private scheduleRetry() {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    const wait = this.status === "unauthorized" ? Math.max(this.backoff, 5000) : this.backoff;
    this.retryTimer = setTimeout(() => this.connect(), wait);
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
  }

  /** The game sends contract details only when their revision changes; keep the last ones. */
  private mergeContract(frame: any) {
    const tracked = frame?.actor?.state?.tracked_contract;
    if (!tracked) {
      this.contract = {};
      return frame;
    }
    if (tracked.details) this.contract = { revision: tracked.revision, details: tracked.details };
    else if (this.contract.details) tracked.details = this.contract.details;
    return frame;
  }

  refreshActions() {
    this.client.ListTriggerableActions({}, this.meta(), { deadline: Date.now() + 3000 }, (err: any, res: any) => {
      if (err) return;
      this.actions = res?.actions ?? [];
      this.emit("actions", this.actions);
    });
  }

  /** Presses one game action. Only call this for a deliberate player input. */
  trigger(actionName: string, holdMs?: number): Promise<{ status: string; message: string }> {
    return new Promise((resolve) => {
      const req: any = { action_name: actionName };
      if (holdMs && holdMs > 0) req.hold_ms = Math.min(Math.round(holdMs), 10_000);
      this.client.TriggerGameAction(req, this.meta(), { deadline: Date.now() + 3000 }, (err: any, res: any) => {
        if (err) resolve({ status: "ERROR", message: err.details || err.message });
        else
          resolve({
            status: String(res?.status ?? "UNSPECIFIED").replace("TRIGGER_GAME_ACTION_STATUS_", ""),
            message: res?.message ?? "",
          });
      });
    });
  }
}
