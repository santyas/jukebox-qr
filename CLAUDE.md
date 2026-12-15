@AGENTS.md

## Calidad: testing y revisión (obligatorio)

Política completa: `docs/quality/policy.md`. Revisión con Codex: `docs/quality/cross-review.md`. Lo que no se negocia:

- **Nivel de riesgo.** Todo cambio declara su nivel: **A** (PIN, rate limit y bloqueo, sesión y lock, cookies y
  admin, OAuth y tokens de Spotify, entrada de `app/api/**`, garantías de Redis), **B** (forma de la API, relojes,
  polling, caché, config) o **C** (copy, estilos, docs). Manda el más alto.
- **Quien escribe no se aprueba.** Claude escribe; Codex (`gpt-6.2-sol`, esfuerzo alto) revisa en un espacio de Herdr,
  en una worktree aparte sin `.env.local`. En nivel A la revisión de Codex es obligatoria antes de mergear.
- **Lo que garantiza Redis se prueba contra Redis real** (`*.integration.test.ts`, `compose.test.yaml`), y cada
  mecanismo nuevo de nivel A se muta a mano hasta ver un test en rojo por el motivo correcto.
- **Hallazgos:** se verifican antes de aceptarlos o rechazarlos y se registran en el pull request. Máximo 3 rondas.
  Un input que rompe un test queda como test de regresión.
- **Gates** con exit code y sha: `pnpm check:deps && pnpm format:check && pnpm lint && pnpm typecheck && pnpm test &&
  pnpm build`, más `pnpm test:integration` con Docker. CI (`.github/workflows/ci.yml`) corre todo en cada PR.
- **Se le pregunta a Santiago** antes de: mergear o pushear a `main`, tocar producción (Upstash, Vercel, Spotify),
  agregar una dependencia, cambiar una regla de producto o arreglar un hallazgo de auditoría.
- Commits en Conventional Commits, sin firmas de IA. Dependencias con versión exacta (`pnpm check:deps`).
