"use client";
import { ThemeProvider as NextThemes, useTheme } from "next-themes";
import { useEffect, useRef, type ReactNode } from "react";
import type { Theme } from "@/lib/validation";

export function ThemeProvider({ children, nonce }: { children: ReactNode; nonce?: string }) {
  return (
    <NextThemes attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange nonce={nonce} storageKey="gk-theme">
      {children}
    </NextThemes>
  );
}

/** Applies the preference saved in the database once, when the dashboard first loads. */
export function ThemeSync({ preference }: { preference: Theme }) {
  const { setTheme } = useTheme();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    setTheme(preference);
  }, [preference, setTheme]);
  return null;
}
