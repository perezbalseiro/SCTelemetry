// Loads the Star Citizen telemetry schema (sc.game.telemetry.v1) from the .proto files in /proto.
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "proto");

const definition = protoLoader.loadSync("sc/game/telemetry/v1/api.proto", {
  includeDirs: [root],
  keepCase: true, // field names as in the .proto (snake_case)
  longs: Number,
  enums: String,
  defaults: false, // unset fields stay undefined, so "not present" is visible
  oneofs: true,
});

const loaded = grpc.loadPackageDefinition(definition) as any;

/** The generated service constructor for GameTelemetryService. */
export const GameTelemetryService: grpc.ServiceClientConstructor =
  loaded.sc.game.telemetry.v1.GameTelemetryService;

export const DEFAULT_GAME_ADDR = "127.0.0.1:2942";
