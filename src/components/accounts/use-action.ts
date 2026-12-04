"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";

export type Status = { ok: boolean; text: string } | null;

export function useAction() {
  const router = useRouter();
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);
  async function run(path: string, method: "POST" | "PUT" | "DELETE", body: object, success: string) {
    setBusy(true); setStatus(null);
    const result = await api(path, method, body);
    setBusy(false);
    if (!result.ok && result.status === 401) { router.push("/login"); return false; }
    setStatus(result.ok ? { ok: true, text: success } : { ok: false, text: result.error });
    if (result.ok) router.refresh();
    return result.ok;
  }
  return { status, busy, run };
}
