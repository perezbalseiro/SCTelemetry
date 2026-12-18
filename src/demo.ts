// Runs the simulated game and the bridge together, so you can try the panel without Star Citizen.
//   npm run demo
import { spawn } from "node:child_process";

const tsx = process.platform === "win32" ? "npx.cmd" : "npx";
const opts = { stdio: "inherit" as const, shell: process.platform === "win32" };

const mock = spawn(tsx, ["tsx", "src/mock-game.ts", "--port", "29420", "--passphrase", "demo"], opts);
const bridge = spawn(tsx, ["tsx", "src/bridge.ts", "--game", "127.0.0.1:29420", "--passphrase", "demo", ...process.argv.slice(2)], opts);

const stop = () => {
  mock.kill();
  bridge.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
mock.on("exit", stop);
bridge.on("exit", stop);
