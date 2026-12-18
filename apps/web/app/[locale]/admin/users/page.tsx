import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { AdminUsers } from "@/components/admin/admin-users";

export default async function UsersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <AdminUsers locale={locale} />;
}
