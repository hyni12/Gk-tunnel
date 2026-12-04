import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { Card } from "@/components/ui/card";
import { db } from "@/lib/server/db";
import { getSession } from "@/lib/server/session";
import { LoginForm } from "./form";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (await getSession()) redirect("/");
  const configured = (await db.administrator.count()) > 0;
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <Card className="w-full max-w-sm animate-rise p-6">
        <Brand />
        <h1 className="mt-6 text-lg font-semibold">Administrator sign in</h1>
        <p className="mb-5 mt-1 text-sm text-muted-foreground">Private system. Authorised access only.</p>
        {configured ? <LoginForm /> : (
          <p className="rounded-md border border-dashed p-3 text-sm">
            No administrator exists yet. On the server, run <code className="font-mono text-xs">npm run admin:init</code>, then reload this page.
          </p>
        )}
      </Card>
    </main>
  );
}
