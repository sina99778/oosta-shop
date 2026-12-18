import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { PRIVATE_PAGE_METADATA } from "@/lib/page-metadata";
import { RequireAuth } from "@/components/require-auth";
import { Spinner } from "@/components/ui/spinner";
import { ResellerDashboard } from "@/components/reseller-dashboard";

export const metadata: Metadata = PRIVATE_PAGE_METADATA;

export default async function DashboardResellerPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  return (
    <RequireAuth locale={locale}>
      <Suspense
        fallback={
          <div className="py-20 text-center">
            <Spinner className="size-6" />
          </div>
        }
      >
        <ResellerDashboard locale={locale} />
      </Suspense>
    </RequireAuth>
  );
}
