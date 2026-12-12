"use client";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { MAX_CONNECTIONS, SSH_PASSWORD_MIN } from "@/lib/accounts";

// 64 symbols without look-alikes problems for modulo bias: 256 % 64 == 0.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#%^*-_";

export function PasswordField({ label = "Password" }: { label?: string }) {
  const [value, setValue] = useState("");
  const [visible, setVisible] = useState(false);
  function generate() {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    setValue(Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join(""));
    setVisible(true);
  }
  return (
    <div>
      <Label htmlFor="password">{label}</Label>
      <div className="flex gap-2">
        <Input id="password" name="password" type={visible ? "text" : "password"} value={value} onChange={(e) => setValue(e.target.value)}
          autoComplete="new-password" autoCapitalize="none" spellCheck={false} minLength={SSH_PASSWORD_MIN} maxLength={128} required />
        <Button type="button" variant="outline" onClick={generate}><KeyRound />Generate</Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Copy it now. It is not stored in readable form and cannot be shown again.</p>
    </div>
  );
}

export function LimitFields({ bandwidthLimitGb, maxConnections = 1, description = "" }:
  { /** null = unlimited; omitted = new account, which must choose */ bandwidthLimitGb?: number | null; maxConnections?: number; description?: string }) {
  const [unlimited, setUnlimited] = useState(bandwidthLimitGb === null);
  return (
    <>
      <div>
        <Label htmlFor="bandwidthLimitGb">Bandwidth allowance (GB)</Label>
        <Input id="bandwidthLimitGb" name="bandwidthLimitGb" type="number" inputMode="decimal" min={0.1} step="any"
          defaultValue={bandwidthLimitGb ?? ""} disabled={unlimited} required={!unlimited} />
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" name="unlimited" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} className="size-4 accent-(--primary)" />
          Unlimited
        </label>
        <p className="mt-1 text-xs text-muted-foreground">Counted on the server for this account. At the limit the connection is closed and the account cannot connect until you raise the limit or reset its usage. A few MB can pass before the server notices.</p>
      </div>
      <div>
        <Label htmlFor="maxConnections">Maximum simultaneous connections</Label>
        <Input id="maxConnections" name="maxConnections" type="number" inputMode="numeric" min={1} max={MAX_CONNECTIONS} defaultValue={maxConnections} required />
      </div>
      <div>
        <Label htmlFor="description">Notes (optional)</Label>
        <textarea id="description" name="description" maxLength={500} rows={3} defaultValue={description}
          className="w-full rounded-md border bg-background px-3 py-2 text-base sm:text-sm" />
      </div>
    </>
  );
}

export function limitValues(data: FormData) {
  return {
    bandwidthLimitGb: data.get("unlimited") ? null : Number(data.get("bandwidthLimitGb")),
    maxConnections: Number(data.get("maxConnections")),
    description: String(data.get("description") ?? ""),
  };
}
