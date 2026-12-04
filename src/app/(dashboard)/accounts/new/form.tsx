"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { LimitFields, limitValues, PasswordField } from "@/components/accounts/fields";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { api } from "@/lib/api";

export function CreateForm({ today }: { today: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError("");
    const result = await api("/api/accounts", "POST", {
      username: String(data.get("username")), password: String(data.get("password")),
      expiryDate: String(data.get("expiryDate")), ...limitValues(data),
    });
    if (result.ok) { router.push("/accounts"); router.refresh(); return; }
    if (result.status === 401) { router.push("/login"); return; }
    setError(result.error); setBusy(false);
  }

  return (
    <form onSubmit={onSubmit} method="post" className="max-w-md space-y-4">
      <div>
        <Label htmlFor="username">Username</Label>
        <Input id="username" name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={32} required />
      </div>
      <PasswordField />
      <div>
        <Label htmlFor="expiryDate">Expiry date</Label>
        <Input id="expiryDate" name="expiryDate" type="date" min={today} required />
        <p className="mt-1 text-xs text-muted-foreground">Valid through the end of this day (UTC).</p>
      </div>
      <LimitFields />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Creating…" : "Create account"}</Button>
        <Button asChild variant="outline"><Link href="/accounts">Cancel</Link></Button>
      </div>
    </form>
  );
}
