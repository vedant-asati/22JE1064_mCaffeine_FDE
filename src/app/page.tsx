import { redirect } from "next/navigation";
import { DashboardClient } from "@/components/DashboardClient";
import { getAuthenticatedUser } from "@/lib/auth";
import { listPurchaseOrdersForUser } from "@/lib/po-service";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect("/login");
  }

  const orders = await listPurchaseOrdersForUser(user);
  return <DashboardClient user={user} initialOrders={orders} />;
}
