import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3">
      <p className="font-mono text-sm">404 · Page not found</p>
      <Link href="/" className="text-sm text-primary underline">Back to overview</Link>
    </main>
  );
}
