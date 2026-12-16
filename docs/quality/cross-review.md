# Revisión cruzada con Codex por Herdr

Cómo Claude le pide a Codex una revisión adversarial o una auditoría. Qué se revisa y cuándo está en
[`policy.md`](policy.md). Protocolo completo y sus motivos: `growalty-api/docs/quality/cross-review.md`.

## Reglas

- Codex corre **interactivo** en un espacio de Herdr, para que Santiago pueda mirarlo o frenarlo.
- Modelo y esfuerzo explícitos: `-m gpt-6.2-sol -c model_reasoning_effort=high`.
- Codex trabaja en una **worktree aparte** (`~/.herdr/worktrees/jukebox-qr/<slug>`), sin `.env.local`: no tiene
  credenciales de producción y no ve los cambios en curso de Claude.
- Escribe solo su informe en `.quality/reviews/` (git-ignorado). Después de cada ronda, `git status` en la worktree:
  si tocó algo más, se revierte y se avisa.
- **Vocabulario defensivo.** El filtro de OpenAI rechaza a los ~20 s un pedido con vocabulario ofensivo. Una revisión
  de seguridad se pide como "defecto de validación de entrada", "acceso sin permiso", conservando las restricciones.

## Lanzar

```sh
REPO=~/Projects/jukebox-qr
WT=~/.herdr/worktrees/jukebox-qr/<slug>
git -C "$REPO" worktree add -b review/<slug> "$WT" <base>
pnpm -C "$WT" install --frozen-lockfile
mkdir -p "$WT/.quality/reviews"
# escribir "$WT/.quality/reviews/<slug>-r1.task.md": prompt a usar, sha revisado, alcance, fuera de alcance, informe
herdr-app do space.new --folder "$WT" --argv '["zsh","-ic","exec codex --no-daemon -m gpt-6.2-sol -c model_reasoning_effort=high -s workspace-write -a never \"Leé .quality/reviews/<slug>-r1.task.md y hacé lo que dice.\""]'
```

- `zsh -ic`: Codex está instalado con nvm, que se carga en `.zshrc`.
- `-s workspace-write -a never`: escribe solo dentro de la worktree y no frena a pedir permisos.
- La primera vez en una carpeta, Codex pregunta si confía en ella: lo confirma Santiago.

## Esperar y leer

```sh
hc wait --timeout 1500 <terminal>      # sin --timeout vuelve a los 180 s aunque siga trabajando
cat "$WT/.quality/reviews/<slug>-r1.md"
git -C "$WT" status --short
```

## Procesar

Cada hallazgo se verifica (`superpowers:receiving-code-review`) y se decide: aceptado, rechazado con evidencia o para
Santiago. Las rondas siguientes van a la misma terminal (`hc send <terminal> "Ronda 2: …"`). Máximo 3.

## Formato del informe

```markdown
# <slug> · <etapa> · ronda N

Veredicto: listo | listo con cambios | no listo
Estado revisado: <sha> (<con o sin cambios sin commitear>)

## Hallazgos
### H1 · bloqueante | importante | menor · nivel A|B|C · <título corto>
- Dónde: <archivo:línea>
- Escenario: <entrada, estado o secuencia concreta que lo rompe>
- Por qué es un problema: <consecuencia para el pasajero, el dueño o los datos>
- Propuesta: <cambio mínimo concreto>
- Confianza: alta | media | baja

## Ejes revisados que salen limpios
## Comportamiento sin ningún test que se ponga rojo si se rompe
## Tests que afirman de menos
## Preguntas para Santiago
```
