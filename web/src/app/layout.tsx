import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import "./globals.css";

// Builds localized HTML page metadata from the active locale messages.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");
  return { title: t("name"), description: t("tagline") };
}

// Root application layout with top navigation header and language selector.
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  const tApp = await getTranslations("app");

  return (
    <html lang={locale}>
      <body>
        <header
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 24px",
            borderBottom: "1px solid var(--border-subtle)",
            backgroundColor: "rgba(15, 23, 42, 0.78)",
            backdropFilter: "blur(8px)",
          }}
        >
          <span style={{ fontWeight: 600, letterSpacing: "-0.01em" }}>{tApp("name")}</span>
          <LanguageSwitcher />
        </header>
        <div style={{ maxWidth: 1080, margin: "0 auto", padding: "24px" }}>{children}</div>
      </body>
    </html>
  );
}
