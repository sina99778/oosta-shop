import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getDictionary } from "../dictionaries";
import { isLocale } from "@/lib/i18n";
import { AuthForm } from "@/components/auth-form";
import { AUTH_PAGE_METADATA } from "@/lib/page-metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return {
    ...AUTH_PAGE_METADATA,
    title: locale === "fa" ? "ورود به حساب" : "Sign in",
  };
}

export default async function LoginPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = await getDictionary(locale);

  return (
    <Suspense>
      <AuthForm mode="login" locale={locale} dict={dict} />
    </Suspense>
  );
}
