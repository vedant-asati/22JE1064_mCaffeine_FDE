import { LoginClient } from "@/components/LoginClient";
import { getOptionalEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  const demoPassword = getOptionalEnv("SEED_USER_PASSWORD");
  return <LoginClient demoPassword={demoPassword || undefined} />;
}
