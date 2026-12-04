import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Card = ({ className, ...p }: ComponentProps<"div">) =>
  <div className={cn("rounded-lg border bg-card", className)} {...p} />;
export const CardHeader = ({ className, ...p }: ComponentProps<"div">) =>
  <div className={cn("border-b px-5 py-4", className)} {...p} />;
export const CardTitle = ({ className, ...p }: ComponentProps<"h2">) =>
  <h2 className={cn("text-sm font-semibold", className)} {...p} />;
export const CardDescription = ({ className, ...p }: ComponentProps<"p">) =>
  <p className={cn("mt-1 text-sm text-muted-foreground", className)} {...p} />;
export const CardContent = ({ className, ...p }: ComponentProps<"div">) =>
  <div className={cn("p-5", className)} {...p} />;
