"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { api } from "@/lib/api";
import { PASSWORD_MIN } from "@/lib/validation";

type Status = { ok: boolean; text: string } | null;

function Message({ status }: { status: Status }) {
  if (!status) return null;
  return <p role={status.ok ? "status" : "alert"} className={`text-sm ${status.ok ? "text-success" : "text-destructive"}`}>{status.text}</p>;
}

function useSubmit(path: string, success: string, after: (form: HTMLFormElement) => void) {
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true); setStatus(null);
    const result = await api(path, "PUT", Object.fromEntries(new FormData(form)));
    setBusy(false);
    setStatus(result.ok ? { ok: true, text: success } : { ok: false, text: result.error });
    if (result.ok) after(form);
  }
  return { status, busy, onSubmit };
}

export function ProfileForm({ username, displayName }: { username: string; displayName: string }) {
  const router = useRouter();
  const { status, busy, onSubmit } = useSubmit("/api/settings/profile", "Profile saved.", () => router.refresh());
  return (
    <form onSubmit={onSubmit} method="post" className="max-w-sm space-y-4">
      <div><Label htmlFor="username">Username</Label><Input id="username" value={username} readOnly /></div>
      <div><Label htmlFor="displayName">Display name</Label><Input id="displayName" name="displayName" defaultValue={displayName} maxLength={64} required /></div>
      <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save profile"}</Button>
      <Message status={status} />
    </form>
  );
}

export function PasswordForm() {
  const router = useRouter();
  const { status, busy, onSubmit } = useSubmit("/api/settings/password", "Password changed. Other sessions were signed out.",
    (form) => { form.reset(); router.refresh(); });
  const fields = [
    { name: "currentPassword", label: "Current password", auto: "current-password", min: 1 },
    { name: "newPassword", label: `New password (min ${PASSWORD_MIN} characters)`, auto: "new-password", min: PASSWORD_MIN },
    { name: "confirmPassword", label: "Confirm new password", auto: "new-password", min: PASSWORD_MIN },
  ];
  return (
    <form onSubmit={onSubmit} method="post" className="max-w-sm space-y-4">
      {fields.map((f) => (
        <div key={f.name}><Label htmlFor={f.name}>{f.label}</Label>
          <Input id={f.name} name={f.name} type="password" autoComplete={f.auto} minLength={f.min} maxLength={128} required /></div>
      ))}
      <Button type="submit" disabled={busy}>{busy ? "Changing…" : "Change password"}</Button>
      <Message status={status} />
    </form>
  );
}
