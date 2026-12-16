import { beforeEach } from "vitest"

import { getRedis } from "@/lib/redis"

// Redis real detrás del proxy REST de compose.test.yaml (o del servicio de CI).
process.env.UPSTASH_REDIS_REST_URL ??= "http://127.0.0.1:8079"
process.env.UPSTASH_REDIS_REST_TOKEN ??= "local-test-token"
delete process.env.KV_REST_API_URL
delete process.env.KV_REST_API_TOKEN

// Cada test vacía la base: nunca contra una base que no sea local.
const { hostname } = new URL(process.env.UPSTASH_REDIS_REST_URL)
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(hostname)) {
  throw new Error(
    `Los tests de integración vacían Redis: se niegan a correr contra ${hostname}`
  )
}

beforeEach(async () => {
  try {
    await getRedis().flushdb()
  } catch (error) {
    throw new Error(
      "No hay Redis para los tests de integración. Levantalo con: docker compose -f compose.test.yaml up -d --wait",
      { cause: error }
    )
  }
})
