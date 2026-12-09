import Link from "next/link";
import { Container } from "@/components/ui/container";
import { assetUrl } from "@/lib/api";
import {
  localizedSetting,
  publicContactLinks,
  telegramSupportHref,
  type SiteConfig,
} from "@/lib/settings";
import { sitePolicies, sitePolicy } from "@/lib/site-policies";
import type { Locale } from "@/lib/i18n";
import { Wordmark } from "@/components/wordmark";
import styles from "./site-chrome.module.css";

type FooterDict = {
  rights: string;
  aboutDefault: string;
  shopTitle: string;
  supportTitle: string;
  contactTitle: string;
  trustTitle: string;
};

type NavDict = { home: string; products: string; blog: string; support: string; dashboard: string };

// PayStar merchant trust mark for oostaai.store (issued by the PayStar panel).
const PAYSTAR_NAMAD = {
  href: "https://my.paystar.ir/namad/re0vo",
  image:
    "https://panel.paystar.ir/storage/namad/namadStar2.png?expires=2112351190&signature=38e437aac113d5df1e505b221e620292",
};

export function Footer({
  locale,
  dict,
  nav,
  config,
}: {
  locale: Locale;
  dict: FooterDict;
  nav: NavDict;
  config: SiteConfig;
}) {
  const fa = locale === "fa";
  const base = `/${locale}`;
  const { settings, enamadBadge, enamadImageUrl } = config;
  const about = localizedSetting(settings, "footerAbout", locale) ?? dict.aboutDefault;
  const telegramHref = telegramSupportHref(settings);
  const contact = publicContactLinks(settings);
  const badgeSrc = enamadImageUrl ?? (enamadBadge ? assetUrl("/site-assets/enamad") : null);
  const badge = badgeSrc ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={badgeSrc}
      referrerPolicy={enamadImageUrl ? "origin" : undefined}
      alt={fa ? "نماد اعتماد الکترونیکی" : "Electronic trust mark"}
      className={styles.trustMark}
      width={76}
      height={76}
      loading="lazy"
    />
  ) : null;

  return (
    <footer className={`oosta-footer ${styles.footer}`}>
      <Container className={styles.footerGrid}>
        <div className={styles.footerBrand}>
          <Link prefetch={false} href={base} aria-label={fa ? "اوستا، صفحهٔ اصلی" : "Oosta home"}>
            <Wordmark />
          </Link>
          <p>{about}</p>
        </div>
        <nav className={styles.footerColumn} aria-label={dict.shopTitle}>
          <h2>{dict.shopTitle}</h2>
          <Link prefetch={false} href={`${base}/products`}>
            {nav.products}
          </Link>
          <Link prefetch={false} href={`${base}/blog`}>
            {nav.blog}
          </Link>
          <Link prefetch={false} href={`${base}/p/about`}>
            {sitePolicy("about", locale)?.title}
          </Link>
          <a href="https://t.me/oostaAi" target="_blank" rel="noopener noreferrer">
            {fa ? "کانال اوستا" : "Oosta Telegram channel"}
          </a>
        </nav>
        <section className={styles.footerColumn} aria-labelledby="footer-support">
          <h2 id="footer-support">{dict.supportTitle}</h2>
          <Link prefetch={false} href={`${base}/dashboard`}>
            {fa ? "پیگیری سفارش‌ها" : "Track orders"}
          </Link>
          <Link prefetch={false} href={`${base}/support`}>
            {fa ? "ثبت و پیگیری تیکت" : "Open or track a ticket"}
          </Link>
          {sitePolicies
            .filter(({ slug }) => slug !== "about" && slug !== "contact")
            .map(({ slug, ...translations }) => (
              <Link prefetch={false} href={`${base}/p/${slug}`} key={slug}>
                {translations[locale].title}
              </Link>
            ))}
        </section>
        <section className={styles.footerColumn} aria-labelledby="footer-contact">
          <h2 id="footer-contact">{dict.contactTitle}</h2>
          <Link prefetch={false} href={`${base}/p/contact`}>
            {sitePolicy("contact", locale)?.title}
          </Link>
          <a
            href={telegramHref}
            target="_blank"
            rel="noopener noreferrer"
            className={`oosta-button ${styles.contactAction}`}
            data-button-variant="outline"
          >
            {fa ? "پشتیبانی تلگرام" : "Telegram support"}
            <span aria-hidden="true">↗</span>
          </a>
          {contact.map(({ href, label }) => (
            <a
              key={href}
              href={href}
              dir="ltr"
              target={href.startsWith("http") ? "_blank" : undefined}
              rel={href.startsWith("http") ? "noopener noreferrer" : undefined}
            >
              {label}
            </a>
          ))}
          <p className={styles.supportHours}>
            {fa ? "پاسخگویی: همه‌روزه ۹ تا ۲۱" : "Support hours: Daily 09:00–21:00"}
          </p>
          <div className={styles.badge}>
            <span>{dict.trustTitle}</span>
            <div className={styles.trustMarks}>
              {badge && settings.enamadLink && /^https?:\/\//i.test(settings.enamadLink) ? (
                <a
                  href={settings.enamadLink}
                  target="_blank"
                  rel={enamadImageUrl ? "noopener" : "noopener noreferrer"}
                  referrerPolicy={enamadImageUrl ? "origin" : undefined}
                  className="inline-grid gap-1"
                >
                  {badge}
                  {enamadImageUrl && <span>{fa ? "استعلام اینماد" : "Verify Enamad"}</span>}
                </a>
              ) : (
                badge
              )}
              <a
                href={PAYSTAR_NAMAD.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-grid gap-1"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={PAYSTAR_NAMAD.image}
                  alt={fa ? "نماد اعتماد پی‌استار" : "PayStar trust mark"}
                  className={styles.trustMark}
                  width={58}
                  height={76}
                  loading="lazy"
                />
                <span>{fa ? "استعلام پی‌استار" : "Verify PayStar"}</span>
              </a>
            </div>
          </div>
        </section>
      </Container>
      <div className={styles.footerBase}>
        <Container className={styles.footerBaseRow}>
          <p>
            <bdi>© {new Date().getFullYear()} oostaAI</bdi>{" "}
            <span className={styles.rights}>{dict.rights}</span>
          </p>
          <a href="#oosta-page-top" className={styles.backToTop}>
            {fa ? "بازگشت به بالا" : "Back to top"} <span aria-hidden="true">↑</span>
          </a>
        </Container>
      </div>
    </footer>
  );
}
