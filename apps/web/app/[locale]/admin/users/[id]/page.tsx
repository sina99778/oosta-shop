import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { AdminUserDetail } from "@/components/admin/admin-users";

export default async function UserPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !/^[a-z0-9]{1,100}$/i.test(id)) notFound();
  return <AdminUserDetail key={id} locale={locale} id={id} />;
}
