import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { AdminVisits } from "@/components/admin/admin-visits";

export default async function VisitsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <AdminVisits locale={locale} />;
}
