import Link from "next/link";
import { redirect } from "next/navigation";
import { NewPoClient } from "@/components/NewPoClient";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function NewPoPage() {
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect("/login");
  }

  if (!hasRole(user, "CREATOR")) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="max-w-md rounded-xl border border-rose-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-base font-bold text-slate-900">Access Denied (403)</h1>
          <p className="mt-1 text-xs text-slate-600">
            Only users with the CREATOR role can upload and create Purchase Orders.
          </p>
          <Link
            href="/"
            className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
          >
            Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  return <NewPoClient />;
}
