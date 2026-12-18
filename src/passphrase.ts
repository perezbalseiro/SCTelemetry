// Finds the telemetry passphrase the game saved in the player profile, like StarDeck does:
// <install>\<CHANNEL>\USER\Client\<id>\Profiles\default\attributes.xml, attribute GameTelemetryPassphrase.
import fs from "node:fs";
import path from "node:path";

const DEFAULT_ROOTS = [
  "C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE",
  "C:\\Program Files\\Roberts Space Industries\\StarCitizen\\PTU",
  "C:\\Program Files\\Roberts Space Industries\\StarCitizen\\EPTU",
];

function readAttribute(file: string): string | undefined {
  try {
    const xml = fs.readFileSync(file, "utf8");
    for (const tag of xml.match(/<Attr\b[^>]*>/g) ?? []) {
      if (!/\bname="GameTelemetryPassphrase"/.test(tag)) continue;
      const value = tag.match(/\bvalue="([^"]*)"/)?.[1];
      return value ? decodeXml(value).trim() || undefined : undefined;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function decodeXml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Returns the newest passphrase found under the given channel roots, or undefined. */
export function findGamePassphrase(extraRoots: string[] = []): { passphrase: string; file: string } | undefined {
  const found: { passphrase: string; file: string; mtime: number }[] = [];
  for (const root of [...extraRoots, ...DEFAULT_ROOTS]) {
    const clients = path.join(root, "USER", "Client");
    let ids: string[];
    try {
      ids = fs.readdirSync(clients);
    } catch {
      continue;
    }
    for (const id of ids) {
      const file = path.join(clients, id, "Profiles", "default", "attributes.xml");
      const passphrase = readAttribute(file);
      if (passphrase) found.push({ passphrase, file, mtime: fs.statSync(file).mtimeMs });
    }
  }
  found.sort((a, b) => b.mtime - a.mtime);
  return found[0];
}
