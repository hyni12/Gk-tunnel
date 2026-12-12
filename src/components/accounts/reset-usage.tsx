"use client";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Message } from "./actions";
import { useAction } from "./use-action";

export function ResetUsageButton({ id, username }: { id: number; username: string }) {
  const a = useAction();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" disabled={a.busy} aria-label={`Reset data usage of ${username}`}
        onClick={() => { if (window.confirm(`Set the measured data usage of ${username} back to zero?`)) a.run(`/api/accounts/${id}/usage`, "POST", {}, "Usage reset."); }}>
        <RotateCcw />Reset usage
      </Button>
      <Message status={a.status} />
    </div>
  );
}
