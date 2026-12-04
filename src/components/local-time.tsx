"use client";
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** Shows a timestamp in the viewer's time zone; UTC until the page is interactive. */
export function LocalTime({ iso }: { iso: string }) {
  const local = useSyncExternalStore(subscribe, () => true, () => false);
  const text = local
    ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : `${iso.slice(0, 16).replace("T", " ")} UTC`;
  return <time dateTime={iso}>{text}</time>;
}
