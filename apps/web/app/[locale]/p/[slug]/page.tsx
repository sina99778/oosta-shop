import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { Container } from "@/components/ui/container";
import { Markdown, markdownOutline } from "@/components/markdown";
import styles from "@/components/static-page.module.css";
import { fetchJson } from "@/lib/seo";
import { organizationJsonLd, safeJsonLd, absoluteUrl, contentAlternates, DEFAULT_SHARE_IMAGE, metadataExcerpt } from "@/lib/page-metadata";
import { sitePolicy } from "@/lib/site-policies";
import {
  getSiteSettings,
  mailtoHref,
  publicContactLinks,
  supportEmail,
  telegramSupportHref,
} from "@/lib/settings";

export const revalidate = 300;

type PublicPage = {
  id: string;
  slug: string;
  title: string;
  content: string;
  updatedAt: string;
};

const load = cache(async (slug: string): Promise<PublicPage | null> => {
  const data = await fetchJson<{ page: PublicPage }>(`/pages/${encodeURIComponent(slug)}`);
  return data?.page ?? null;
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const page = (await load(slug)) ?? sitePolicy(slug, locale);
  if (!page) return { title: "Not found" };
  const description = metadataExcerpt(page.content);
  const alternates = contentAlternates(`/p/${encodeURIComponent(page.slug)}`);
  const url = alternates.canonical as string;
  return {
    title: page.title,
    description,
    alternates,
    openGraph: {
      title: page.title,
      description,
      url,
      type: "website",
      images: [DEFAULT_SHARE_IMAGE],
    },
  };
}

export default async function CmsPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const page = (await load(slug)) ?? sitePolicy(slug, locale);
  if (!page) notFound();

  const fa = locale === "fa";
  const settings = slug === "contact" ? await getSiteSettings() : null;
  const email = settings ? supportEmail(settings) : null;
  const extraContacts = settings
    ? publicContactLinks(settings).filter((item) => !item.href.startsWith("mailto:"))
    : [];

  const outline = markdownOutline(page.content);
  const updatedAt = "updatedAt" in page ? page.updatedAt : null;

  return (
    <>
      {slug === "about" && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd({
          "@context": "https://schema.org",
          "@type": "AboutPage",
          "@id": absoluteUrl("/fa/p/about#page"),
          url: absoluteUrl("/fa/p/about"),
          name: page.title,
          mainEntity: organizationJsonLd(),
        }) }} />
      )}
      <div className={styles.band}>
        <Container className={styles.bandInner}>
          <nav aria-label={fa ? "مسیر صفحه" : "Breadcrumb"} className={styles.crumbs}>
            <Link href={`/${locale}`}>{fa ? "خانه" : "Home"}</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{page.title}</span>
          </nav>
          <h1 className={styles.title}>{page.title}</h1>
          {updatedAt && (
            <p className={styles.updated}>
              {fa ? "آخرین به‌روزرسانی: " : "Last updated: "}
              <time dateTime={updatedAt}>
                {new Intl.DateTimeFormat(fa ? "fa-IR" : "en-US", {
                  dateStyle: "medium",
                  timeZone: "Asia/Tehran",
                }).format(new Date(updatedAt))}
              </time>
            </p>
          )}
        </Container>
      </div>
      <Container className={styles.body}>
        {outline.length > 1 && (
          <nav
            className={styles.toc}
            aria-label={fa ? "بخش‌های این صفحه" : "Sections on this page"}
          >
            <ol>
              {outline.map((item) => (
                <li key={item.id}>
                  <a href={`#${item.id}`}>{item.title}</a>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className={styles.article}>
          <article className="text-foreground/90">
            <Markdown text={page.content} headingOffset={0} />
          </article>
          {fa && slug === "about" && (
            <section className="mt-6 border-t border-border pt-5">
              <h2 className="font-bold">خرید از فروشگاه هوش مصنوعی اوستا</h2>
              <p className="mt-2 leading-8">
                در اوستا ای‌آی (Oosta AI) می‌توانید
                {" "}<Link className="text-primary underline" href="/fa/ai-prices">قیمت اشتراک‌ها</Link>{" "}
                را بر اساس هزینهٔ کل و معادل ۳۰ روز مقایسه کنید. اگر اولین بار است خرید می‌کنید،
                {" "}<Link className="text-primary underline" href="/fa/blog/oosta-order-delivery">راهنمای تحویل سفارش</Link>{" "}
                توضیح می‌دهد بعد از پرداخت از کجا وضعیت سفارش را پیگیری کنید.
              </p>
            </section>
          )}
          {slug === "about" && (
            <Link
              href={`/${locale}/p/contact`}
              className="mt-6 inline-flex text-sm font-semibold text-primary underline underline-offset-4"
            >
              {fa ? "تماس با ما" : "Contact us"}
            </Link>
          )}
          {settings && email && (
            <section
              className="mt-8 rounded-2xl border border-border bg-surface p-5 sm:p-6"
              aria-labelledby="contact-channels"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="contact-channels" className="text-lg font-bold">
                  {fa ? "راه‌های ارتباطی" : "Contact options"}
                </h2>
                <p className="text-xs font-medium text-muted">
                  {fa ? "پاسخگویی: همه‌روزه ۹ تا ۲۱ به وقت تهران" : "Support hours: Daily 09:00–21:00 Tehran time"}
                </p>
              </div>
              <p className="mt-2 text-sm text-muted">
                {fa
                  ? "برای ارسال ایمیل، ثبت تیکت یا پیام در تلگرام نیازی به ثبت‌نام نیست."
                  : "Email us, send a ticket, or message us on Telegram without signing up."}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
                <span className="font-medium text-muted">
                  {fa ? "ایمیل پشتیبانی" : "Support email"}
                </span>
                <a
                  href={mailtoHref(email)}
                  dir="ltr"
                  className="max-w-full wrap-anywhere font-semibold text-primary underline underline-offset-4"
                >
                  {email}
                </a>
              </div>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link
                  href={`/${locale}/support`}
                  className="oosta-button inline-flex min-h-11 items-center px-4 text-sm"
                  data-button-variant="primary"
                >
                  {fa ? "ثبت تیکت آنلاین" : "Send an online ticket"}
                </Link>
                <a
                  href={telegramSupportHref(settings)}
                  className="oosta-button inline-flex min-h-11 items-center px-4 text-sm"
                  data-button-variant="outline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {fa ? "پشتیبانی تلگرام" : "Telegram support"}
                </a>
              </div>
              {extraContacts.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-border pt-3">
                  {extraContacts.map(({ href, label }) => (
                    <a
                      key={href}
                      href={href}
                      className="block w-fit max-w-full wrap-anywhere text-sm underline underline-offset-4"
                      dir="ltr"
                      target={href.startsWith("https:") ? "_blank" : undefined}
                      rel={href.startsWith("https:") ? "noopener noreferrer" : undefined}
                    >
                      {label}
                    </a>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </Container>
    </>
  );
}
