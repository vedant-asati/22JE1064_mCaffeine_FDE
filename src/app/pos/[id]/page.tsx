import { notFound, redirect } from "next/navigation";
import { PoDetailClient } from "@/components/PoDetailClient";
import { getAuthenticatedUser } from "@/lib/auth";
import { getPurchaseOrderDetailForUser } from "@/lib/po-service";

export const dynamic = "force-dynamic";

export default async function PoDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ submitError?: string }>;
}) {
  const { id } = await params;
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/pos/${id}`)}`);
  }

  const resolvedSearch = searchParams ? await searchParams : {};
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
      key={serialized.po.id}
      user={user}
      detail={serialized}
      initialError={resolvedSearch.submitError}
    />
  );
}
