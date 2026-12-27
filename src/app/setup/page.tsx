import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasOwner, setupMode } from "@/lib/setup/owner";
import { SetupForm } from "@/components/setup-form";

// The first screen on a new install. Once the owner's account exists it only
// ever sends people to sign in.
export default async function SetupPage() {
  if (await hasOwner()) redirect("/login");
  const { data } = await (await createClient()).auth.getClaims();
  return <SetupForm mode={setupMode()} inDemo={data?.claims.app_metadata?.is_demo === true} />;
}
