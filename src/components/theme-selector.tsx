"use client";
import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useState, useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Theme } from "@/lib/validation";

const OPTIONS = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

const subscribe = () => () => {};

export function ThemeSelector({ labelled = false }: { labelled?: boolean }) {
  const { theme, setTheme } = useTheme();
  // The theme is unknown during server rendering.
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const [error, setError] = useState("");

  async function choose(value: Theme) {
    setTheme(value);
    setError("");
    const result = await api("/api/settings/theme", "PUT", { theme: value });
    if (!result.ok) setError(`Theme not saved: ${result.error}`);
  }

  return (
    <div>
      <div role="group" aria-label="Theme" className="inline-flex rounded-md border bg-card p-0.5">
        {OPTIONS.map(({ value, label, icon: Icon }) => (
          <button key={value} type="button" onClick={() => choose(value)} aria-pressed={mounted && theme === value}
            aria-label={`${label} theme`} title={`${label} theme`}
            className={cn("flex h-8 min-w-8 cursor-pointer items-center justify-center gap-2 rounded px-2 text-sm text-muted-foreground transition-colors hover:text-foreground",
              mounted && theme === value && "bg-muted text-foreground")}>
            <Icon className="size-4" />{labelled && <span>{label}</span>}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}
