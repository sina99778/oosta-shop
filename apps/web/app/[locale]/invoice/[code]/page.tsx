import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { PRIVATE_PAGE_METADATA } from "@/lib/page-metadata";
import { Container } from "@/components/ui/container";
import { Spinner } from "@/components/ui/spinner";
import { CustomInvoicePay } from "@/components/custom-invoice-pay";

export const metadata: Metadata = PRIVATE_PAGE_METADATA;

export default async function CustomInvoicePage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code } = await params;
  if (!isLocale(locale)) notFound();

  return (
    <Suspense
      fallback={
        <Container className="py-24 text-center">
          <Spinner className="size-6" />
        </Container>
      }
    >
      <CustomInvoicePay locale={locale} code={code} />
    </Suspense>
  );
}
