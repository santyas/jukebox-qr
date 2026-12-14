"use client"

import { Loader2, LockKeyhole } from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"

import { Brand } from "@/components/jukebox/brand"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function AdminLogin() {
  const router = useRouter()
  const [secret, setSecret] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setPending(true)
    setError(null)
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      })
      if (response.ok) {
        router.refresh()
        return
      }
      const data = await response.json().catch(() => ({}))
      setError(data.error ?? "No se pudo ingresar")
    } catch {
      setError("Sin conexión")
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-svh max-w-sm flex-col justify-center gap-8 px-6">
      <Brand />
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <LockKeyhole className="size-6 text-chart-1" aria-hidden />
            Panel del dueño
          </h1>
          <p className="text-sm text-muted-foreground">
            Ingresá la contraseña de administración.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="secret">Contraseña</Label>
          <Input
            id="secret"
            type="password"
            autoComplete="current-password"
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
            className="h-12 text-base"
            autoFocus
          />
        </div>
        {error && (
          <p className="text-sm font-medium text-destructive" role="alert">
            {error}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          className="h-12 w-full"
          disabled={pending || !secret}
        >
          {pending && <Loader2 className="animate-spin" />}
          Ingresar
        </Button>
      </form>
    </main>
  )
}
