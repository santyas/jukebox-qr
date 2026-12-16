# Política de testing y revisión

Vale para todo cambio en jukebox-qr. Es la adaptación a un proyecto chico de la política de growalty-api
(`growalty-api/docs/quality/policy.md`): los principios son los mismos, cambian los niveles y los ejemplos.

- Cómo pedirle a Codex una revisión o una auditoría: [`cross-review.md`](cross-review.md)
- Prompts para Codex: [`prompts/`](prompts/)

## 1. Principios

1. **Quien escribe algo no lo aprueba.** Claude escribe; Codex (otra familia de modelos) revisa. Un subagente de
   Claude revisando a Claude es una primera pasada, no una revisión adversarial.
2. **El esfuerzo va según el riesgo** (sección 2).
3. **Un hallazgo no es una orden.** Se verifica (leyendo el código, con un test que falla, contra Redis real) antes
   de aceptarlo o rechazarlo, y se registra la decisión con su motivo.
4. **Un input que rompe un test se queda como test de regresión.** Nunca se re-corre "a ver si ahora pasa".
5. **Las decisiones son de Santiago.** Lo que cambia lo que ve el pasajero o el dueño, o el alcance, se pregunta.
6. **Se hace lo pedido, y nada más.** Un hallazgo fuera del alcance se anota y se menciona una vez, con su
   severidad. No abre un arreglo ni una rama por su cuenta.

## 2. Niveles de riesgo

Cada cambio declara su nivel. Si toca varias zonas, manda el más alto.

| Nivel | Qué entra en jukebox-qr |
|---|---|
| **A: crítico** | PIN, rate limit por IP y bloqueo global. Sesión del invitado, lock de sesión y límites del turno. Cookies firmadas (`jose`), login y guard del admin. OAuth de Spotify, tokens y su renovación. Entrada de toda ruta de `app/api/**`. Cualquier garantía que ejecute Redis (`SET NX`, `XX KEEPTTL`, `INCR`, TTL). |
| **B: medio** | Forma de las respuestas de la API, relojes y cuentas regresivas, polling, caché de "sonando ahora", configuración por variables de entorno, accesibilidad. |
| **C: bajo** | Copy, estilos sin cambio de comportamiento, docs, tests nuevos sobre código que no cambia. |

## 3. Qué se exige

| | A | B | C |
|---|---|---|---|
| Tests de ejemplo (unitarios con `test/fake-redis.ts`) | obligatorio | obligatorio | si hay lógica |
| Test de integración contra Redis real si la garantía la ejecuta Redis | obligatorio | si aplica | — |
| Mutación a mano: desactivar cada mecanismo nuevo y ver un test en rojo por el motivo correcto | obligatorio | recomendado | — |
| Revisión adversarial de Codex antes de mergear (`prompts/code-review.md`) | obligatorio | si cambia la API | — |
| Gates de la sección 5 | obligatorio | obligatorio | obligatorio |

**Auditoría de código existente:** Codex audita (`prompts/audit.md`), Claude verifica cada hallazgo, y **antes de
arreglar** se le presenta a Santiago la lista: qué se arregla, qué se deja y por qué. Si la zona no tenía tests, primero
se escriben tests que fijan el comportamiento actual.

## 4. Técnicas

- **Redis real.** Los unitarios usan `test/fake-redis.ts`, que codifica nuestro modelo de Upstash. Lo que garantiza
  Redis (atomicidad, `NX`, `KEEPTTL`, TTL, serialización) se prueba además en `*.integration.test.ts` contra Redis
  real detrás de [serverless-redis-http](https://github.com/hiett/serverless-redis-http), el mismo protocolo REST que
  Upstash. Un mock confirma el modelo del autor; si el modelo está mal, solo la integración lo ve.
- **Concurrencia.** Lanzar N pedidos a la vez con `Promise.all` y afirmar el estado final en Redis y cuántas veces se
  llamó a Spotify. Un test que depende de que dos cosas caigan en milisegundos distintos pasa aunque falte el lock.
- **Guards por descubrimiento.** `app/api/admin/admin-guard.test.ts` encuentra solo las rutas de admin y llama a cada
  handler sin cookie, con basura y con una cookie de invitado: una ruta nueva sin guard lo pone en rojo.
- **Lógica de UI pura.** Los cálculos de la interfaz (cuentas regresivas, formatos) viven en funciones puras con test;
  el componente solo las usa.
- **Aserciones exactas.** `toEqual`/`toBe` antes que `toBeTruthy`/`toContain`: un test no puede pasar con un valor que
  refuta su nombre.
- **Fallas conocidas.** Un bug verificado que todavía no se arregla queda como `it.fails` con el número de hallazgo:
  CI sigue verde y el test se pone rojo el día que se arregla, para acordarse de sacar el `.fails`.

## 5. Gates

Un gate verde certifica el árbol **en el instante en que corrió**: se reporta con el sha, y cualquier edición posterior
lo vence.

```sh
pnpm check:deps && pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
docker compose -f compose.test.yaml up -d --wait && pnpm test:integration
```

GitHub Actions (`.github/workflows/ci.yml`) corre lo mismo en cada push a `main` y en cada pull request, con Redis
real como servicio. Siempre con exit code real: nunca `gate | tail && commit`.

## 6. Cuándo preguntarle a Santiago

**Siempre antes de:** mergear a `main` o pushear a `main` (el trabajo va en una rama con pull request y CI); tocar
producción (Redis de Upstash, variables de Vercel, la cuenta de Spotify); agregar una dependencia; cambiar una regla
de producto; arreglar un hallazgo de auditoría; seguir después de 3 rondas de revisión con hallazgos que bloquean.

**No hace falta preguntar:** nombres y ubicación de tests, arreglar nits que marcó el revisor dentro de los archivos
del cambio, abrir y cerrar la terminal de Codex de la revisión.

## 7. Registro

Cada revisión deja una tabla en la descripción del pull request:

| Ronda | Revisor | Hallazgo | Decisión | Motivo o evidencia |
|---|---|---|---|---|

Decisión: **aceptado**, **rechazado** (con evidencia) o **para Santiago**.

## 8. Límites conocidos

- No hay tests de interfaz (render) ni end-to-end; la lógica de UI testeable vive en funciones puras.
- Spotify no tiene entorno de pruebas: su API se mockea con `fetch`. La prueba real es manual, en producción, con el
  dispositivo del dueño.
- `test:integration` necesita Docker en local; en CI corre siempre.
