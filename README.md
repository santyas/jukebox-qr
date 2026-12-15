# Jukebox QR

[![CI](https://github.com/santyas/jukebox-qr/actions/workflows/ci.yml/badge.svg)](https://github.com/santyas/jukebox-qr/actions/workflows/ci.yml)

Web app para que los pasajeros elijan la música de tu cuenta de Spotify
escaneando un **código QR impreso**, protegido con un **PIN de 3 dígitos** anotado
junto al QR. Un solo pasajero tiene el control a la vez, con límite de cambios y
de tiempo. Vos manejás todo desde `/admin`.

- **Stack:** Next.js 16 (App Router, runtime Node) · React 19 · TypeScript ·
  Tailwind 4 · shadcn (UI SDK, preset `b5wPKn4oy`) · Upstash Redis · `jose` · Zod · Vitest.
- **Despliegue:** Vercel. No guarda estado en memoria ni en disco: todo vive en Redis.
- **Versiones exactas:** todas las dependencias están fijadas sin `^` ni `~`
  (`saveExact: true` en `pnpm-workspace.yaml`). Usá `pnpm add` normalmente y se
  guardan exactas.

## Requisitos

- **Spotify Premium** en la cuenta que reproduce. La Web API solo permite
  controlar la reproducción con Premium y, desde marzo de 2026, el modo
  Development exige que el dueño de la app tenga Premium.
- Node 22 (`.nvmrc` fija `22.20.0`; en Vercel se usa la última 22.x) y pnpm 10.
- Una cuenta de Vercel y una base Upstash Redis.

## Cómo funciona

| Quién | Qué ve |
| --- | --- |
| Pasajero sin sesión | Teclado numérico para el PIN. |
| Pasajero con sesión | Tiempo restante, cambios disponibles, lo que está sonando (se actualiza cada 15 s) y un botón por playlist (solo las que tienen URI real). |
| Jukebox apagado o bloqueado | Un mensaje de "no disponible". |
| Dueño (`/admin`) | PIN actual y botón para generar uno nuevo, encendido/apagado, sesión actual y botón para expulsarla, vinculación con Spotify, elección del dispositivo y lo que está sonando. |

**Reglas:**

- **Turno único.** Quien ingresa el PIN correcto desplaza al pasajero anterior.
  La sesión dura `GUEST_SESSION_MINUTES` (TTL en Redis, no se reinicia con los cambios).
- **Límites.** Hasta `MAX_CHANGES_PER_SESSION` cambios de playlist por sesión,
  con `CHANGE_COOLDOWN_SECONDS` de espera entre acciones. Pasar al tema
  siguiente o anterior no descuenta cambios (sigue disponible aunque se agoten)
  pero respeta la misma espera, que se cuenta desde que Spotify confirma la
  acción. Si Spotify falla, no se descuenta nada. Al terminar el turno se puede
  volver a ingresar el PIN.
- **Rate-limit por IP.** `PIN_MAX_FAILURES_PER_IP` intentos fallidos cada
  `PIN_FAILURE_WINDOW_MINUTES` minutos. Cada intento reserva su lugar antes de
  comparar, así que mandar PINs en paralelo no permite probar más.
- **Bloqueo global.** Con `GLOBAL_LOCKOUT_THRESHOLD` fallos de cualquier IP
  dentro de la ventana, el jukebox se bloquea y expulsa la sesión. **Solo se
  desbloquea generando un PIN nuevo** desde `/admin`, porque el anterior quedó expuesto.
- **PIN nuevo.** Generarlo expulsa al pasajero actual, levanta el bloqueo y
  libera las IPs que agotaron sus intentos.
- **Apagar o expulsar.** Lo que ya estaba en curso termina; lo que todavía
  esperaba su turno se cancela.
- **Reproducción.** Siempre desde la primera canción de la playlist
  (`position_ms: 0`). Usa el dispositivo elegido en `/admin`; si ese
  dispositivo no responde, reintenta en el dispositivo activo de la cuenta.

### Keys en Redis

| Key | Contenido |
| --- | --- |
| `jukebox:pin` | PIN actual (3 dígitos). |
| `jukebox:enabled` | `true` / `false` (si no existe, el jukebox está encendido). |
| `jukebox:active_session` | `{ sessionId, changesCount, lastChangeAt }` con TTL. |
| `jukebox:session_lock` | Lock corto que serializa logins y cambios. |
| `jukebox:locked` | `{ lockedAt, failures }` cuando salta el bloqueo global. |
| `jukebox:pin_failures` | Contador global de fallos (ventana con TTL). |
| `ratelimit:pin:{ip}` / `ratelimit:admin:{ip}` | Fallos por IP (ventana con TTL). |
| `spotify:tokens` | `{ access_token, refresh_token, expires_at }`. |
| `spotify:refresh_lock` | Lock para que solo un request renueve el token. |
| `spotify:device` | `{ id, name }` del dispositivo elegido. |
| `spotify:now_playing` | Caché de 10 s de lo que está sonando. |

## Configuración paso a paso

### 1. App de Spotify

1. Entrá a <https://developer.spotify.com/dashboard> con la cuenta Premium que
   va a reproducir y creá una app (**Create app**). Marcá **Web API**.
2. En **Redirect URIs** agregá las dos URIs exactas (sin barra final):
   - Producción: `https://TU_DOMINIO/api/admin/spotify/callback`
   - Desarrollo: `http://127.0.0.1:3000/api/admin/spotify/callback`

   Spotify **no acepta `localhost`**: en desarrollo abrí la app siempre en
   `http://127.0.0.1:3000`, no en `localhost:3000`. El script `pnpm dev` ya
   levanta el servidor en `127.0.0.1`.
3. Copiá el **Client ID** y el **Client secret**.

En el modo Personal de la Web API, el **refresh token dura 180 días** (se ve
en el dashboard como "Refresh token lifetime"). Pasado ese plazo, la app ya no
puede renovar el acceso y el admin muestra Spotify como sin vincular: entrá a
`/admin` y tocá **Volver a vincular**. Conviene agendarlo cada ~6 meses.

Los deploys de *preview* de Vercel tienen una URL distinta en cada deploy, así
que ahí no vas a poder vincular Spotify. Vinculá desde producción o desde local:
los tokens quedan en Redis y sirven para todos los entornos que usen esa misma base.

### 2. Proyecto en Vercel y Upstash Redis

1. Subí el repo a GitHub e importalo en Vercel (**Add New → Project**). No hace
   falta tocar el comando de build ni el framework.
2. En el proyecto: **Storage → Create Database → Upstash (Redis)**, o desde el
   [Marketplace](https://vercel.com/marketplace?category=storage&search=upstash).
   Elegí la misma región que las funciones (`vercel.json` las fija en
   `gru1`, São Paulo, la más cercana a Argentina) y conectala a los entornos
   **Production**, **Preview** y **Development**.
   Vercel inyecta `KV_REST_API_URL` y `KV_REST_API_TOKEN` (o `UPSTASH_REDIS_REST_*`).
   La app acepta cualquiera de los dos pares.
3. En **Settings → Environment Variables** cargá el resto de `.env.example`:
   - `SESSION_SECRET`: `openssl rand -base64 48`
   - `ADMIN_SECRET`: una contraseña larga.
   - `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`.
   - `SPOTIFY_REDIRECT_URI` = `https://TU_DOMINIO/api/admin/spotify/callback`
     (en Production).
   - Opcional: las reglas (`GUEST_SESSION_MINUTES`, etc.).
4. **Settings → Domains**: agregá tu dominio y seguí las instrucciones de DNS.
5. Hacé deploy (o un push a `main`).

### 3. Primer uso

1. Entrá a `https://TU_DOMINIO/admin` e ingresá el `ADMIN_SECRET`.
2. **Vincular Spotify** → aceptá los permisos. Volvés al panel con "Vinculado".
3. Abrí Spotify en el celular que va a reproducir, tocá **Elegir dispositivo** y
   seleccionalo.
4. Anotá el **PIN** junto al QR (conviene un soporte borrable). Cuando quieras
   rotarlo, tocá **Generar PIN nuevo**.
5. Generá el QR apuntando a `https://TU_DOMINIO/` con cualquier generador.
6. Cargá tus playlists en [`config/playlists.ts`](config/playlists.ts) y hacé
   push. Las que siguen con `REEMPLAZAR` en el URI no se muestran.

## Desarrollo local

```bash
pnpm install
cp .env.example .env.local     # completá los valores
pnpm dev                        # http://127.0.0.1:3000
```

Para usar la misma base que Vercel: `vercel link` y después
`vercel env pull .env.local`.

**Una base, tres espacios de claves.** El plan gratis de Upstash da una sola
base, así que Production, Preview y desarrollo la comparten con prefijos
distintos ([`lib/key-prefix.ts`](lib/key-prefix.ts)): producción usa las claves
sin prefijo, los deploys de Preview usan `preview:` y `pnpm dev` y los tests
usan `dev:`. Cada espacio tiene su propio PIN, sesión y vinculación con
Spotify: en un preview hay que vincular Spotify de nuevo desde `/admin`. Los
datos quedan separados; las credenciales no (un preview puede leer cualquier
clave). Para separarlas, hace falta una base aparte.

| Script | Qué hace |
| --- | --- |
| `pnpm dev` | Servidor de desarrollo en `127.0.0.1:3000`. |
| `pnpm build` / `pnpm start` | Build y servidor de producción. |
| `pnpm test` | Tests unitarios de Vitest (sesión, cooldown, límites, rate-limit, bloqueo global, tokens, fallback de dispositivo, guard de todas las rutas de admin y cuentas regresivas). Usan un Redis en memoria y `fetch` simulado. |
| `pnpm test:integration` | Las garantías que ejecuta Redis (locks, `NX`, `KEEPTTL`, ventanas de fallos, serialización del PIN, renovación del token) contra un Redis real. Necesita `docker compose -f compose.test.yaml up -d --wait`. |
| `pnpm typecheck` / `pnpm lint` / `pnpm format` / `pnpm format:check` | TypeScript, ESLint y Prettier. |
| `pnpm check:deps` | Falla si alguna dependencia no tiene versión exacta. |

## Calidad y CI

Cada push a `main` y cada pull request corren en GitHub Actions
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): versiones exactas, formato, lint, tipos, tests unitarios,
build, y los tests de integración contra Redis real (servicio de Redis + el proxy REST compatible con Upstash). Las
acciones y las imágenes están fijadas por SHA y digest.

El proceso de revisión está en [`docs/quality/policy.md`](docs/quality/policy.md): cada cambio declara un nivel de
riesgo, lo que garantiza Redis se prueba contra Redis real, cada mecanismo crítico se muta a mano hasta ver un test en
rojo, y el código lo revisa un modelo distinto del que lo escribió (Codex revisa lo que escribe Claude,
[`docs/quality/cross-review.md`](docs/quality/cross-review.md)).

### Estructura

```
app/
  page.tsx                     Pantalla del pasajero
  admin/page.tsx               Panel del dueño
  api/auth-pin                 POST: valida el PIN y abre la sesión
  api/status                   GET: estado del pasajero + lo que está sonando
  api/play                     POST: cambia la playlist
  api/skip                     POST: tema siguiente o anterior
  api/admin/*                  login, logout, state, pin, enabled, session,
                               devices, device, spotify/{login,callback,unlink}
components/jukebox, components/admin, components/ui (shadcn)
config/playlists.ts            Botones de playlist (id, name, color, uri)
lib/
  jukebox.ts                   PIN, sesión única, bloqueo, encendido
  play.ts                      Orquesta un cambio (lock + límites + Spotify)
  spotify.ts                   OAuth, getValidSpotifyToken(), play, dispositivos
  auth.ts                      Cookies firmadas con jose (invitado y admin)
  rate-limit.ts, redis.ts (claves y scripts Lua atómicos), config.ts (Zod),
  http.ts, log.ts, notify.ts, request-order.ts
test/                          Setup de Vitest, Redis en memoria y setup de integración
docs/quality/                  Política de testing y revisión, prompts para Codex
scripts/                       Chequeo de versiones exactas
```

## Seguridad: qué cubre y qué no

- Las cookies son `HttpOnly`, `SameSite=Lax` y `Secure` en producción, firmadas
  con HS256. La de invitado dura lo mismo que la sesión; la de admin, 30 días.
- Un PIN de 3 dígitos es débil por naturaleza. Lo complementan el límite por
  IP, el bloqueo global y la rotación manual. Si alguien guarda la URL y el
  PIN, puede volver a entrar hasta que generes uno nuevo.
- El login de admin tiene rate-limit (5 intentos cada 15 minutos por IP, con
  reserva previa) y compara la contraseña en tiempo constante.
- La cookie de admin lleva una huella de `ADMIN_SECRET`: cambiar el secreto
  cierra todas las sesiones de admin abiertas.
- Los logs pasan por `lib/log.ts`, que recorta el comando que Upstash agrega a
  sus errores (podría incluir el PIN o los tokens de Spotify).

## Próximos pasos

- **Aviso fuera del panel cuando salta el bloqueo global.** El punto de
  extensión es `onGlobalLockout()` en [`lib/notify.ts`](lib/notify.ts), que hoy
  solo deja un log. Opciones:
  - **Telegram:** crear un bot con @BotFather, agregar `TELEGRAM_BOT_TOKEN` y
    `TELEGRAM_CHAT_ID`, y hacer un `fetch` a `sendMessage`.
  - **Email:** un proveedor transaccional del Marketplace de Vercel.
- Cargar las playlists que faltan en `config/playlists.ts` (Cachengue, Electrónica,
  Chill y Pop están ocultas hasta tener URI).
