import { redirect } from "next/navigation";
import { LoginCodeForm } from "@/components/login-code-form";
import { LoginForm } from "@/components/login-form";
import { hasOwner } from "@/lib/setup/owner";
import { createClient } from "@/lib/supabase/server";

export default async function LoginPage() {
  // Nobody to sign in as yet: go and create the first account. If the database
  // can't say, stay here, so a hiccup never shows setup on a working install.
  const isSetUp = await hasOwner().catch((err) => {
    console.error("[login]", err);
    return true;
  });
  if (!isSetUp) redirect("/setup");
  // The proxy only lets someone who's signed in get here when their code is
  // still missing.
  const { data } = await (await createClient()).auth.getClaims();
  return data?.claims ? <LoginCodeForm /> : <LoginForm />;
}
