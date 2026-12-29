import Link from "next/link";
import { useRouter } from "next/router";
import { signOut, useSession } from "next-auth/react";
import {
  Image,
  Layers,
  Calendar,
  Ticket,
  ShoppingBag,
  Megaphone,
  Users,
  LayoutDashboard,
  LogOut,
  FileText,
  Music,
  Mail,
  ScanLine,
  RotateCcw,
  BarChart3,
  Settings,
} from "lucide-react";
import { ReactNode, useMemo } from "react";
import Assistant from "@/components/openui/Assistant";

const NAV = [
  {
    href: "/dashboard",
    label: "Overview",
    icon: LayoutDashboard,
    exact: true as const,
  },
  { href: "/dashboard/artworks", label: "Artworks", icon: Image, permission: "artworks:read" },
  { href: "/dashboard/series", label: "Series", icon: Layers, permission: "series:read" },
  {
    href: "/dashboard/media-blog",
    label: "Media & Blog",
    icon: FileText,
    permission: "artworks:read",
  },
  { href: "/dashboard/events", label: "Events", icon: Calendar, permission: "events:read" },
  { href: "/dashboard/tickets", label: "Tickets", icon: Ticket, permission: "tickets:read" },
  {
    href: "/dashboard/checkin",
    label: "Check-in",
    icon: ScanLine,
    permission: "tickets:check-in",
  },
  {
    href: "/dashboard/reports",
    label: "Reports",
    icon: BarChart3,
    permission: "reporting:read",
  },
  {
    href: "/dashboard/refunds",
    label: "Refunds",
    icon: RotateCcw,
    permission: "orders:read",
  },
  { href: "/dashboard/orders", label: "Orders", icon: ShoppingBag, permission: "orders:read" },
  { href: "/dashboard/merch", label: "Merch", icon: ShoppingBag, permission: "merch:read" },
  { href: "/dashboard/music", label: "Music", icon: Music, permission: "music:read" },
  {
    href: "/dashboard/announcements",
    label: "Announcements",
    icon: Megaphone,
    permission: "announcements:read",
  },
  {
    href: "/dashboard/audience",
    label: "Audience",
    icon: Mail,
    permission: "announcements:read",
  },
  { href: "/dashboard/staff", label: "Staff", icon: Users, permission: "staff:read" },
  { href: "/dashboard/settings", label: "Settings", icon: Settings, permission: "settings:write" },
] as const;

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { data: session } = useSession();
  const permissions = session?.user?.permissions ?? [];

  const visibleNav = useMemo(
    () =>
      NAV.filter((item) => {
        if (!("permission" in item)) return true;
        return permissions.includes(item.permission);
      }),
    [permissions]
  );

  return (
    <div className="flex h-screen overflow-hidden bg-ink-50 text-ink-950">
      <aside className="flex h-full w-56 shrink-0 flex-col border-r border-ink-200 bg-white">
        <div className="shrink-0 border-b border-ink-200 px-5 py-6">
          <p className="text-[11px] uppercase tracking-[0.18em] text-ink-500">
            Jojjy Gallery
          </p>
          <h1 className="mt-1 text-lg font-semibold tracking-tight">CRM</h1>
        </div>
        <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-3">
          {visibleNav.map(({ href, label, icon: Icon, ...rest }) => {
            const exact = "exact" in rest && rest.exact;
            const active = exact
              ? router.pathname === href
              : router.pathname === href ||
                router.pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-2.5 rounded-full px-3.5 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "bg-blue-50 text-blue-700"
                    : "text-ink-600 hover:bg-ink-100 hover:text-ink-900"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0 opacity-80" />
                {label}
              </Link>
            );
          })}
        </nav>
        <div className="shrink-0 border-t border-ink-200 px-4 py-4">
          <p className="truncate text-xs text-ink-500">
            {session?.user?.email}
          </p>
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: "/login" })}
            className="mt-2 flex items-center gap-2 text-sm text-ink-700 hover:text-ink-950"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </aside>
      <main className="h-full min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-7xl px-8 py-10">{children}</div>
      </main>
      <Assistant />
    </div>
  );
}
