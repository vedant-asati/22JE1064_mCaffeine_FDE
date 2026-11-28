import { notFound, redirect } from "next/navigation";
import { PoDetailClient } from "@/components/PoDetailClient";
import { getAuthenticatedUser } from "@/lib/auth";
import { getPurchaseOrderDetailForUser } from "@/lib/po-service";

export const dynamic = "force-dynamic";

export default async function PoDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect("/login");
  }

  const { id } = await params;
  const result = await getPurchaseOrderDetailForUser(id, user);
  if (!result.ok) {
    notFound();
  }

  const serialized = {
    ...result.data,
    po: {
      ...result.data.po,
      createdAt: result.data.po.createdAt.toISOString(),
      updatedAt: result.data.po.updatedAt.toISOString(),
    },
    documentVersions: result.data.documentVersions.map((v) => ({
      ...v,
      createdAt: v.createdAt.toISOString(),
    })),
    history: result.data.history.map((h) => ({
      ...h,
      createdAt: h.createdAt.toISOString(),
    })),
  };

  return (
    <PoDetailClient
      key={serialized.po.updatedAt}
      user={user}
      detail={serialized}
    />
  );
}
