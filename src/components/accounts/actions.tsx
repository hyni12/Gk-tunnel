"use client";
import { Ban, CircleCheck, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { useAction, type Status } from "./use-action";

export function Message({ status }: { status: Status }) {
  if (!status) return null;
  return <p role={status.ok ? "status" : "alert"} className={`text-sm ${status.ok ? "text-success" : "text-destructive"}`}>{status.text}</p>;
}

export function AccountActions({ id, username, suspended, afterDelete }:
  { id: number; username: string; suspended: boolean; afterDelete?: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const fieldId = useId();
  const [confirm, setConfirm] = useState("");
  const toggle = useAction();
  const remove = useAction();

  async function onDelete(event: FormEvent) {
    event.preventDefault();
    if (!(await remove.run(`/api/accounts/${id}`, "DELETE", { confirmUsername: confirm }, "Deleted."))) return;
    dialog.current?.close();
    if (afterDelete) router.push(afterDelete);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" disabled={toggle.busy} aria-label={`${suspended ? "Reactivate" : "Suspend"} ${username}`}
        onClick={() => toggle.run(`/api/accounts/${id}/${suspended ? "reactivate" : "suspend"}`, "POST", {}, suspended ? "Reactivated." : "Suspended.")}>
        {suspended ? <CircleCheck /> : <Ban />}{suspended ? "Reactivate" : "Suspend"}
      </Button>
      <Button variant="outline" size="sm" className="text-destructive" aria-label={`Delete ${username}`} onClick={() => { setConfirm(""); dialog.current?.showModal(); }}>
        <Trash2 />Delete
      </Button>
      {toggle.status && !toggle.status.ok && <Message status={toggle.status} />}
      <dialog ref={dialog} aria-label={`Delete ${username}`} className="m-auto w-[min(26rem,calc(100vw-2rem))] whitespace-normal rounded-lg border bg-card p-5 text-left text-foreground backdrop:bg-black/50">
        <form onSubmit={onDelete} method="post" className="space-y-4">
          <h2 className="font-semibold">Delete {username}?</h2>
          <p className="text-sm text-muted-foreground">This permanently removes the account. It cannot be undone.</p>
          <div>
            <Label htmlFor={fieldId}>Type <span className="font-mono">{username}</span> to confirm</Label>
            <Input id={fieldId} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          </div>
          <Message status={remove.status} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>Cancel</Button>
            <Button type="submit" className="bg-destructive text-background hover:bg-destructive/90" disabled={confirm !== username || remove.busy}>Delete account</Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
