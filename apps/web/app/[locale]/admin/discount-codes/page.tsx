import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { AdminDiscountCodes } from "@/components/admin/admin-discount-codes";

export default async function AdminDiscountCodesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <AdminDiscountCodes locale={locale} />;
}
