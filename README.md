# SC Telemetry Panel

Panel táctil para Star Citizen en tu móvil o tablet, al estilo de StarDeck: instrumentos de vuelo,
estado de la nave y botones que mandan acciones al juego (tren, luces, modo, cuántico, energía, IFCS…).

> Proyecto no oficial e independiente. No está respaldado ni soportado por Roberts Space Industries
> ni por Cloud Imperium Games. Star Citizen es una marca de Cloud Imperium Games.

<p>
  <img src="docs/phone-pilot.png" width="260" alt="Página PILOTO en un móvil" />
  <img src="docs/tablet-pilot.png" width="520" alt="Página PILOTO en una tablet" />
</p>

## Cómo funciona

```
Star Citizen ──gRPC (127.0.0.1:2942)──▶ puente en el PC (Node.js) ──WebSocket (Wi-Fi)──▶ navegador del móvil/tablet
```

- El **puente** corre en tu PC, se conecta al servicio de telemetría del juego solo por `localhost`
  y sirve la web app a tu red local.
- El **móvil o tablet** abre una página web; no hay que instalar nada de ninguna tienda.
  Puedes añadirla a la pantalla de inicio para que se abra a pantalla completa.
- Para que nadie más en tu Wi-Fi pueda pulsar botones, el móvil se **empareja** con un token que el
  puente muestra como código QR. Con `--new-token` se invalidan los dispositivos emparejados.
- La telemetría no sale de tu red ni se guarda en disco.

## Requisitos

- Windows 10 o posterior, con una versión de Star Citizen que incluya el servicio de telemetría (Alpha 5.0 o posterior).
- [Node.js](https://nodejs.org) 20 o posterior.
- El móvil o tablet en la misma red Wi-Fi que el PC.

## Activar la telemetría en el juego

En **Opciones > Comms, FOIP, VR & Head Tracking**, al final de la lista:

1. **Game Telemetry** = **Yes**.
2. **Game Telemetry Actions** = **Yes** (para que los botones manden acciones).
3. Opcional: **Game Telemetry Debug Info** = **Yes** (FPS, ping y shard en la página JUEGO).

O añade esto a `user.cfg` en la carpeta del juego (por ejemplo `...\StarCitizen\LIVE\user.cfg`):

```
server.game.telemetry.enabled = 1
server.game.telemetry.trigger.actions.enabled = 1
server.game.telemetry.debug.displayinfo = 1
```

## Uso

```bash
npm install
npm start
```

El puente busca la passphrase en tu perfil del juego (`USER\Client\...\attributes.xml`). Si no la
encuentra, cópiala en el juego con el botón **Game Telemetry Passphrase** y pásala tú:

```bash
npm start -- --passphrase "TU_PASSPHRASE"
```

Escanea el código QR que aparece en la consola con el móvil. La primera vez, Windows puede pedir
permiso de firewall para Node.js en redes privadas: acéptalo.

Opciones:

| Opción | Por defecto | Para qué |
|---|---|---|
| `--passphrase` | perfil del juego, o `SC_TELEMETRY_PASSPHRASE` | Passphrase de la telemetría |
| `--game` | `127.0.0.1:2942` | Dirección del servicio del juego |
| `--port` | `8420` | Puerto de la web en tu red local |
| `--game-dir` | carpetas por defecto de RSI | Carpeta del canal (`...\StarCitizen\LIVE`) si instalaste el juego en otro sitio |
| `--new-token` | | Genera un token nuevo y desempareja los dispositivos |

### Probar sin el juego

```bash
npm run demo
```

Arranca un juego simulado que habla la misma API gRPC y reacciona a los botones (el tren sube y
baja, cambian los modos, el viaje cuántico cuenta atrás…), y el puente conectado a él.

La demo va cambiando sola de situación para que veas el cambio automático de página:
sentado de piloto 30 s → a pie 20 s → sentado de tripulante 20 s → a pie 15 s, y vuelta a empezar.
También puedes cambiarla tú con el teclado en la consola de la demo:

| Tecla | Situación | Página del panel |
|---|---|---|
| `P` | Sentado de piloto | PILOTO |
| `C` | Sentado de tripulante | NAVE |
| `A` | A pie | VITALES |
| `E` | EVA | VITALES |
| `Espacio` | Activa o para el ciclo automático | |

## Páginas

| Página | Qué muestra | Cuándo se abre sola (AUTO) |
|---|---|---|
| PILOTO | Velocidad, altitud, rumbo, combustible, escudos, boost, G, luces de aviso; botones de modo, cuántico, tren, luces, VTOL, puertas, ATC… | Sentado como piloto |
| NAVE | Energía por sistema, IFCS, armas, contramedidas, casco, eyectar (pide confirmación) | En otro asiento de tripulación |
| VITALES | Salud, oxígeno, hambre, sed, pulso, temperatura, ubicación, aUEC, CrimeStat, contrato seguido | A pie o en EVA |
| JUEGO | FPS, ping, FPS del servidor, shard | — |

Si eliges una página a mano, se queda hasta que cambie tu situación. El botón AUTO activa o
desactiva el cambio automático. Los botones de acciones que el juego no acepta en ese momento se
muestran apagados.

## Reglas que respeta

Según los términos de desarrollador de Star Citizen (ver `LICENSES/`):

- Una acción solo se manda cuando **tú** pulsas un botón. La telemetría nunca dispara acciones sola.
- La telemetría se queda en tu PC y tus dispositivos; no se envía a ningún servidor.
- Gratis y no comercial.

## Estructura

- `src/bridge.ts`: el puente (gRPC ⇄ WebSocket, servidor web, emparejamiento).
- `src/game-link.ts`: conexión con el juego, reconexión y acciones.
- `src/passphrase.ts`: lee la passphrase del perfil del juego.
- `src/mock-game.ts`: juego simulado para desarrollar sin Star Citizen.
- `web/`: la web app (HTML, CSS y JavaScript sin compilación).
- `proto/`: esquemas `sc.game.telemetry.v1` del SDK de Star Citizen 5.0.4. Cuando salga un parche
  nuevo, copia los `.proto` del SDK que corresponda.
