import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Input = ({ className, ...p }: ComponentProps<"input">) => (
  <input className={cn("h-10 w-full rounded-md border bg-background px-3 text-base sm:text-sm disabled:opacity-60 read-only:text-muted-foreground", className)} {...p} />
);
export const Label = ({ className, ...p }: ComponentProps<"label">) =>
  <label className={cn("mb-1.5 block text-sm font-medium", className)} {...p} />;
