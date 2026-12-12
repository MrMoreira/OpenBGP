"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { initials, localPart } from "@/lib/format";
import type { PanelUser } from "@/lib/panel-types";
import { useApi } from "./ui/Bits";
import { Icon, LogoMark, type IconName } from "./ui/Icon";
import { ThemeToggle } from "./ui/Theme";

type Props = {
  user: PanelUser;
  pendingCount: number;
  trafficEnabled: boolean;
  languageSwitcher: React.ReactNode;
  children: React.ReactNode;
};

type NavItem = { href: string; label: string; icon: IconName; badge?: number; exact?: boolean };

// Responsive panel shell: sticky sidebar on desktop, floating bottom nav + top bar on mobile.
export default function PanelShell({
  user,
  pendingCount,
  trafficEnabled,
  languageSwitcher,
  children,
}: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const tApp = useTranslations("app");
  const tNav = useTranslations("nav");
  const tCommon = useTranslations("common");
  const { call } = useApi();

  const items: NavItem[] = [
    { href: "/", label: tNav("overview"), icon: "overview", exact: true },
    ...(trafficEnabled
      ? [{ href: "/traffic", label: tNav("traffic"), icon: "chart" as IconName }]
      : []),
    { href: "/nodes", label: tNav("nodes"), icon: "server" },
    {
      href: "/prefixes",
      label: tNav("prefixes"),
      icon: "shield",
      badge: user.role === "admin" && pendingCount > 0 ? pendingCount : undefined,
    },
    ...(user.role === "admin"
      ? [{ href: "/users", label: tNav("users"), icon: "users" as IconName }]
      : []),
    { href: "/settings", label: tNav("settings"), icon: "settings" },
  ];

  function isActive(item: NavItem): boolean {
    if (item.exact) return pathname === item.href;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  async function signOut() {
    await call("/api/v1/auth/logout", "POST");
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="app">
      <header className="mobile-top">
        <Link href="/" className="brand" style={{ padding: 0 }}>
          <span className="brand-mark">
            <LogoMark />
          </span>
          <span>{tApp("name")}</span>
        </Link>
        <div className="row" style={{ gap: 6 }}>
          <ThemeToggle />
          {languageSwitcher}
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            onClick={signOut}
            aria-label={tCommon("logout")}
          >
            <Icon name="logout" size={16} />
          </button>
        </div>
      </header>

      <aside className="sidebar">
        <Link href="/" className="brand">
          <span className="brand-mark">
            <LogoMark />
          </span>
          <span>{tApp("name")}</span>
        </Link>

        <nav className="nav" aria-label={tApp("name")}>
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive(item) ? "page" : undefined}
            >
              <Icon name={item.icon} size={17} />
              <span>{item.label}</span>
              {item.badge !== undefined && <span className="nav-count">{item.badge}</span>}
            </Link>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="row-between" style={{ padding: "0 4px" }}>
            <ThemeToggle />
            {languageSwitcher}
          </div>
          <div className="user-chip">
            <span className="avatar" aria-hidden="true">
              {initials(user.email)}
            </span>
            <div className="user-meta">
              <strong title={user.email}>{localPart(user.email)}</strong>
              <span>{user.role === "admin" ? tCommon("role_admin") : tCommon("role_user")}</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              onClick={signOut}
              aria-label={tCommon("logout")}
              title={tCommon("logout")}
            >
              <Icon name="logout" size={15} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main">{children}</main>
    </div>
  );
}
