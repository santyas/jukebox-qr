#!/usr/bin/env node
// Falla si alguna dependencia no está fijada a una versión exacta (x.y.z o
// x.y.z-pre): sin ^, ~, rangos, "latest" ni URLs. Node va aparte, por major,
// en "engines" y en .nvmrc.
import { readFileSync } from "node:fs"

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)))

const problems = []
for (const field of [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
]) {
  for (const [name, version] of Object.entries(pkg[field] ?? {})) {
    if (!EXACT.test(version)) problems.push(`${field}.${name}: "${version}"`)
  }
}
const manager = pkg.packageManager ?? ""
if (!/^pnpm@\d+\.\d+\.\d+$/.test(manager)) {
  problems.push(`packageManager: "${manager}" (se espera pnpm@x.y.z)`)
}

if (problems.length > 0) {
  console.error("Versiones que no son exactas:")
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log("Todas las dependencias tienen versión exacta.")
