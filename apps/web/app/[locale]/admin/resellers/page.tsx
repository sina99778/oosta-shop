import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { AdminResellers } from "@/components/admin/admin-resellers";

export default async function AdminResellersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <AdminResellers locale={locale} />;
}
