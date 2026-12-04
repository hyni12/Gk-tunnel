"use client";
import type { FormEvent } from "react";
import { Message } from "@/components/accounts/actions";
import { LimitFields, limitValues, PasswordField } from "@/components/accounts/fields";
import { useAction } from "@/components/accounts/use-action";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { AccountView } from "@/lib/accounts";

function useForm(path: string, success: string, values: (data: FormData) => object, after?: (form: HTMLFormElement) => void) {
  const action = useAction();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await action.run(path, "PUT", values(new FormData(form)), success)) after?.(form);
  }
  return { ...action, onSubmit };
}

export function LimitsForm({ account }: { account: AccountView }) {
  const f = useForm(`/api/accounts/${account.id}`, "Settings saved.", limitValues);
  return (
    <form onSubmit={f.onSubmit} method="post" className="space-y-4">
      <LimitFields bandwidthLimitGb={account.bandwidthLimitGb} maxConnections={account.maxConnections} description={account.description} />
      <Button type="submit" disabled={f.busy}>Save settings</Button>
      <Message status={f.status} />
    </form>
  );
}

export function ExpiryForm({ id, min }: { id: number; min: string }) {
  const f = useForm(`/api/accounts/${id}/expiry`, "Expiry extended.", (d) => ({ expiryDate: String(d.get("expiryDate")) }), (form) => form.reset());
  return (
    <form onSubmit={f.onSubmit} method="post" className="space-y-4">
      <div><Label htmlFor="expiryDate">New expiry date</Label><Input id="expiryDate" name="expiryDate" type="date" min={min} required /></div>
      <Button type="submit" disabled={f.busy}>Extend expiry</Button>
      <Message status={f.status} />
    </form>
  );
}

export function ResetPasswordForm({ id }: { id: number }) {
  const f = useForm(`/api/accounts/${id}/password`, "Password reset. Copy it now if you have not already.", (d) => ({ password: String(d.get("password")) }));
  // The field keeps its value after success so a generated password can still be copied.
  return (
    <form onSubmit={f.onSubmit} method="post" className="space-y-4">
      <PasswordField label="New password" />
      <Button type="submit" disabled={f.busy}>Reset password</Button>
      <Message status={f.status} />
    </form>
  );
}
