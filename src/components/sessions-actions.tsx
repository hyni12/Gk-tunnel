"use client";
import { Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/accounts/use-action";
import { Message } from "@/components/accounts/actions";

export function DisconnectButton({ username }: { username: string }) {
  const a = useAction();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button variant="outline" size="sm" disabled={a.busy} aria-label={`Disconnect ${username}`}
        onClick={() => a.run("/api/sessions", "POST", { username }, "Disconnected.")}><Unplug />Disconnect</Button>
      {a.status && !a.status.ok && <Message status={a.status} />}
    </span>
  );
}

export function RepairButton({ username, action, label, danger }: { username: string; action: "push" | "forget" | "remove-from-server"; label: string; danger?: boolean }) {
  const a = useAction();
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button variant="outline" size="sm" className={danger ? "text-destructive" : undefined} disabled={a.busy} aria-label={`${label} ${username}`}
        onClick={() => { if (!danger || window.confirm(`${label}: ${username}. This cannot be undone. Continue?`)) a.run("/api/sync", "POST", { username, action }, "Done."); }}>{label}</Button>
      {a.status && !a.status.ok && <Message status={a.status} />}
    </span>
  );
}
