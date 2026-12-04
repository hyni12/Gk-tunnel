"use client";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { api } from "@/lib/api";

const subscribe = () => () => {};

export function LoginForm() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = useSyncExternalStore(subscribe, () => true, () => false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    const result = await api("/api/auth/login", "POST", Object.fromEntries(new FormData(event.currentTarget)));
    // Full page load on purpose: it discards any cached dashboard data.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (result.ok) return window.location.assign("/");
    setError(result.error); setBusy(false);
  }

  // method="post" guarantees credentials never end up in the URL.
  return (
    <form onSubmit={onSubmit} method="post" className="space-y-4">
      <div><Label htmlFor="username">Username</Label><Input id="username" name="username" autoComplete="username" autoCapitalize="none" maxLength={32} required /></div>
      <div><Label htmlFor="password">Password</Label><Input id="password" name="password" type="password" autoComplete="current-password" maxLength={128} required /></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={!ready || busy}>{busy ? "Signing in…" : "Sign in"}</Button>
    </form>
  );
}
