"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  LayoutDashboard,
  ClipboardList,
  ClipboardCheck,
  MessageSquare,
  MessageSquareWarning,
  Scissors,
  LogOut,
  Menu,
  X,
  User,
  Settings,
  HelpCircle,
  History,
  ChevronDown,
  ChevronLeft,
  Pin,
  Factory,
  Wrench,
  MoreHorizontal,
  QrCode,
  PowerOff,
  FileSpreadsheet,
  Calendar,
  ShieldCheck,
  Users,
  Megaphone,
  ListFilter,
  SlidersHorizontal,
  FlaskConical,
  Tag,
  Trophy,
  UserCheck,
  Package,
  TableProperties,
  Loader2,
  DownloadCloud,
  WifiOff,
  BellRing,
  Truck,
} from "lucide-react";

const MACHINE_INPUT_TYPES: Record<string, string> = {
  "MC-01": "METER",
  "MC-02": "METER",
};

function isNavItemActive(
  itemHref: string,
  currentPathname: string,
  allItems: any[],
): boolean {
  if (currentPathname === itemHref) return true;

  if (itemHref === "/input" || itemHref === "/input-meter") {
    if (currentPathname === "/input" || currentPathname === "/input-meter")
      return true;
  }

  if (itemHref === "/") {
    return currentPathname === "/";
  }

  if (currentPathname.startsWith(itemHref + "/")) {
    const hasMoreSpecificMatch = allItems.some(
      (other: any) =>
        other.href !== itemHref &&
        other.href.length > itemHref.length &&
        (currentPathname === other.href ||
          currentPathname.startsWith(other.href + "/")),
    );
    return !hasMoreSpecificMatch;
  }

  return false;
}

export default function Sidebar() {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [inputRoute, setInputRoute] = useState<string>("/input");

  useEffect(() => {
    const checkInputRoute = () => {
      try {
        const lastRoute = localStorage.getItem("last_input_route");
        if (lastRoute && (lastRoute === "/input-meter" || lastRoute === "/input")) {
          setInputRoute(lastRoute);
          return;
        }
        const saved = localStorage.getItem("dji_form_header");
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.nomorMc) {
            const isMeter = MACHINE_INPUT_TYPES[parsed.nomorMc.toUpperCase()] === "METER" || parsed.isMeter || parsed.inputType === "METER" || parsed.nomorMc.toUpperCase() === "T2A";
            setInputRoute(isMeter ? "/input-meter" : "/input");
            return;
          }
        }
      } catch (e) { }
      setInputRoute("/input");
    };

    checkInputRoute();
    window.addEventListener("storage", checkInputRoute);
    window.addEventListener("focus", checkInputRoute);
    return () => {
      window.removeEventListener("storage", checkInputRoute);
      window.removeEventListener("focus", checkInputRoute);
    };
  }, [pathname]);

  if (!user) return null;

  const menuGroups = [
    {
      label: "Dashboard",
      groupIcon: LayoutDashboard,
      items: [
        {
          name: "Dashboard Umum",
          href: "/",
          icon: LayoutDashboard,
          roles: ["admin", "manager", "kepala_shift"],
        },
        {
          name: "Monitoring Mesin",
          href: "/machines",
          icon: Factory,
          roles: ["admin", "manager", "kepala_shift"],
        },
        {
          name: "Dashboard Pegawai",
          href: "/dashboard",
          icon: LayoutDashboard,
          roles: ["admin", "manager", "operator", "kepala_shift"],
        },
      ],
    },
    {
      label: "Kepala Shift",
      groupIcon: UserCheck,
      items: [
        {
          name: "Kinerja Shift",
          href: "/shift-performance",
          icon: Trophy,
          roles: ["admin", "manager", "kepala_shift"],
        },
        {
          name: "Rekap Mesin",
          href: "/shift-performance/machine-matrix",
          icon: TableProperties,
          roles: ["admin", "manager", "kepala_shift"],
        },
        {
          name: "Master Masalah",
          href: "/problem-details",
          icon: ListFilter,
          roles: ["admin", "manager", "kepala_shift"],
        },
        {
          name: "Koreksi Riwayat",
          href: "/shift-history",
          icon: ClipboardCheck,
          roles: ["admin", "manager", "kepala_shift"],
        },
      ],
    },
    {
      label: "Produksi",
      groupIcon: Factory,
      items: [
        {
          name: "Input Produksi",
          href: inputRoute,
          icon: ClipboardList,
          roles: ["admin", "operator", "kepala_shift"],
        },
        {
          name: "Riwayat Input",
          href: "/history",
          icon: History,
          roles: ["admin", "operator", "kepala_shift"],
        },
        {
          name: "Lapor Mesin Off",
          href: "/status-mesin",
          icon: PowerOff,
          roles: ["admin", "operator", "kepala_shift"],
        },
        {
          name: "Riwayat Kendala",
          href: "/kendala",
          icon: MessageSquareWarning,
          roles: ["admin", "operator", "kepala_shift", "employee", "inspeksi", "mending"],
        },
      ],
    },
    {
      label: "QC Inspection",
      groupIcon: ClipboardCheck,
      items: [
        {
          name: "QC Inspection",
          href: "/qc",
          icon: ClipboardCheck,
          roles: ["admin", "inspeksi", "mending"],
        },
        {
          name: "Riwayat QC",
          href: "/qc/history",
          icon: History,
          roles: ["admin", "inspeksi", "mending"],
        },
        {
          name: "Surat Jalan",
          href: "/qc/surat-jalan",
          icon: ClipboardList,
          roles: ["admin"],
        },
        {
          name: "Master Cacat QC",
          href: "/qc-defects",
          icon: Tag,
          roles: ["admin", "manager", "inspeksi", "mending"],
        },
      ],
    },
    {
      label: "Mending",
      groupIcon: Wrench,
      items: [
        {
          name: "Mending",
          href: "/mending",
          icon: Scissors,
          roles: ["admin", "mending", "inspeksi"],
        },
        {
          name: "Riwayat Mending",
          href: "/mending/history",
          icon: History,
          roles: ["admin", "mending", "inspeksi"],
        },
        {
          name: "Cetak Barcode",
          href: "/mending/barcode",
          icon: QrCode,
          roles: ["admin", "mending", "inspeksi"],
        },
      ],
    },
    {
      label: "Final Inspek",
      groupIcon: ClipboardCheck,
      items: [
        {
          name: "Final Inspek",
          href: "/final-inspection",
          icon: ClipboardCheck,
          roles: ["admin", "mending", "inspeksi", "manager"],
        },
        {
          name: "Riwayat Final",
          href: "/final-inspection/history",
          icon: History,
          roles: ["admin", "mending", "inspeksi", "manager"],
        },
      ],
    },
    {
      label: "Packing",
      groupIcon: Package,
      items: [
        {
          name: "Antrian Packing",
          href: "/packing",
          icon: Package,
          roles: ["admin", "mending", "inspeksi", "manager"],
        },
        {
          name: "Siap Kirim",
          href: "/packing/shipping",
          icon: Truck,
          roles: ["admin", "mending", "inspeksi", "manager"],
        },
      ],
    },
    {
      label: "Laporan",
      groupIcon: FileSpreadsheet,
      items: [
        {
          name: "Laporan Bulanan",
          href: "/reports/monthly-machine",
          icon: FileSpreadsheet,
          roles: ["admin", "manager", "kepala_shift"],
        },
        {
          name: "Laporan Produksi",
          href: "/reports/mending-production",
          icon: FileSpreadsheet,
          roles: ["admin", "manager", "inspeksi", "mending", "kepala_shift"],
        },
        {
          name: "Laporan Potong Kain",
          href: "/reports/mending-potong",
          icon: FileSpreadsheet,
          roles: ["admin", "manager", "inspeksi", "mending"],
        },
        {
          name: "Laporan Per Design",
          href: "/reports/design-report",
          icon: FileSpreadsheet,
          roles: ["admin", "manager", "inspeksi", "mending", "kepala_shift"],
        },
        {
          name: "Harian Inspect",
          href: "/reports/daily-inspect-mending",
          icon: FileSpreadsheet,
          roles: ["admin", "manager", "inspeksi", "mending", "kepala_shift"],
        },
        {
          name: "Kinerja Tim Greige",
          href: "/greige-performance",
          icon: Trophy,
          roles: ["admin", "manager", "kepala_shift", "inspeksi", "mending"],
        },
      ],
    },
    {
      label: "Admin",
      groupIcon: ShieldCheck,
      items: [
        {
          name: "Jadwal Produksi",
          href: "/production-plans",
          icon: Calendar,
          roles: ["admin", "manager"],
        },
        {
          name: "Master Masalah",
          href: "/problem-details",
          icon: ListFilter,
          roles: ["admin", "manager", "kepala_shift", "inspeksi", "mending"],
        },
        {
          name: "Parameter Mesin",
          href: "/machine-config",
          icon: SlidersHorizontal,
          roles: ["admin", "manager", "kepala_shift"],
        },
        {
          name: "Sync Google Sheets",
          href: "/google-sheets-config",
          icon: FileSpreadsheet,
          roles: ["admin", "manager"],
        },
        {
          name: "Monitor Anomali",
          href: "/anomaly-monitor",
          icon: BellRing,
          roles: ["admin", "manager", "kepala_shift"],
        },
        {
          name: "DJI AI",
          href: "/chatbot",
          icon: MessageSquare,
          roles: ["admin", "manager"],
          comingSoon: true,
        },
        {
          name: "Manajemen Akun",
          href: "/users",
          icon: Users,
          roles: ["admin"],
        },
        {
          name: "Set Pengumuman",
          href: "/announcements",
          icon: Megaphone,
          roles: ["admin", "manager"],
        },
        {
          name: "Uji Skenario",
          href: "/test-scenarios",
          icon: FlaskConical,
          roles: ["admin", "manager"],
        },
      ],
    },
    {
      label: "Lainnya",
      groupIcon: MoreHorizontal,
      items: [
        {
          name: "Master Data",
          href: "/master-data",
          icon: FileSpreadsheet,
          roles: ["admin", "manager"],
        },
      ],
    },
  ];

  const generalItems = [
    { name: "Unduh APK", href: "/download", icon: DownloadCloud, roles: ["admin", "manager", "employee", "qc", "operator", "inspeksi", "mending", "kepala_shift"] },
    { name: "Settings", href: "#", icon: Settings, roles: ["admin"] },
    { name: "Help", href: "#", icon: HelpCircle, roles: ["admin", "operator", "kepala_shift"] },
  ];

  const filteredGeneralItems = generalItems.filter((item) =>
    item.roles.includes(user.role),
  );

  const allNavItems = [
    ...menuGroups.flatMap((g) => g.items),
    ...generalItems,
  ];

  const getInitialOpenGroups = () => {
    const open: Record<string, boolean> = {};
    menuGroups.forEach((group) => {
      const hasActive = group.items.some((item) =>
        isNavItemActive(item.href, pathname, allNavItems),
      );
      open[group.label] = hasActive;
    });
    const anyOpen = Object.values(open).some(Boolean);
    if (!anyOpen && menuGroups.length > 0) {
      open[menuGroups[0].label] = true;
    }
    return open;
  };

  return (
    <SidebarInner
      user={user}
      pathname={pathname}
      logout={logout}
      isMobileOpen={isMobileOpen}
      setIsMobileOpen={setIsMobileOpen}
      menuGroups={menuGroups}
      generalItems={generalItems}
      filteredGeneralItems={filteredGeneralItems}
      getInitialOpenGroups={getInitialOpenGroups}
      allNavItems={allNavItems}
    />
  );
}

function SidebarInner({
  user,
  pathname,
  logout,
  isMobileOpen,
  setIsMobileOpen,
  menuGroups,
  generalItems,
  filteredGeneralItems,
  getInitialOpenGroups,
  allNavItems,
}: any) {
  const [openGroups, setOpenGroups] =
    useState<Record<string, boolean>>(getInitialOpenGroups);
  const [isHovered, setIsHovered] = useState(false);
  const [isTouchOpen, setIsTouchOpen] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  // Load pinned preference from localStorage
  useEffect(() => {
    try {
      const savedPin = localStorage.getItem("dji_sidebar_pinned");
      if (savedPin === "true") {
        setIsPinned(true);
      }
    } catch (e) {}
  }, []);

  // Automatically close unpinned touch sidebar and mobile drawer upon navigation, and reset pending link
  useEffect(() => {
    if (!isPinned) {
      setIsTouchOpen(false);
    }
    setIsMobileOpen(false);
    setPendingHref(null);
  }, [pathname, isPinned, setIsMobileOpen]);

  const togglePin = () => {
    setIsPinned((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("dji_sidebar_pinned", String(next));
        window.dispatchEvent(new CustomEvent("dji:sidebar-pin-change", { detail: next }));
      } catch (e) {}
      return next;
    });
  };

  const isDesktopExpanded = isPinned || isHovered || isTouchOpen;

  const toggleGroup = (label: string) => {
    setOpenGroups((prev) => ({ ...prev, [label]: !prev[label] }));
  };

  const handleGroupClick = (groupLabel: string, isExpandedContext: boolean) => {
    if (!isExpandedContext) {
      // If sidebar was collapsed (touch or unhovered), tap expands the sidebar and opens that group
      setIsTouchOpen(true);
      setOpenGroups((prev) => ({ ...prev, [groupLabel]: true }));
    } else {
      toggleGroup(groupLabel);
    }
  };

  const renderSidebarContent = (isDrawer = false) => {
    const isExpanded = isDrawer || isDesktopExpanded;

    return (
      <div className="flex flex-col h-full bg-[#f0f2f5] text-slate-800 md:border md:border-[#dbe1eb] md:rounded-[32px] md:shadow-[0_8px_30px_rgba(0,0,0,0.02)] overflow-hidden">
        {/* HEADER */}
        <div className="h-16 md:h-20 flex items-center justify-between px-3.5 md:px-4 border-b border-[#dbe1eb] transition-all duration-300 gap-2 shrink-0">
          <div
            onClick={() => {
              if (!isDrawer && !isPinned) {
                setIsTouchOpen((prev) => !prev);
              }
            }}
            className={`flex items-center gap-3 min-w-0 ${!isDrawer && !isPinned ? "cursor-pointer" : ""}`}
            title={!isDrawer ? (isExpanded ? "Perkecil Menu" : "Buka Menu") : undefined}
          >
            <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0 transition-all duration-300 hover:scale-105 overflow-hidden shadow-xs">
              <img
                src="/assets/dji-logo.png"
                alt="DJI Logo"
                className="w-6 h-6 object-contain"
              />
            </div>
            <div
              className={`flex flex-col whitespace-nowrap transition-all duration-300 overflow-hidden ${
                isExpanded
                  ? "opacity-100 w-auto"
                  : "md:opacity-0 md:w-0 md:group-hover:opacity-100 md:group-hover:w-auto"
              }`}
            >
              <span className="font-extrabold tracking-tight text-slate-900 leading-tight text-base">
                DJI
              </span>
              <span className="text-[8px] text-slate-400 font-extrabold tracking-widest uppercase mt-0.5">
                Portal & Dashboard
              </span>
            </div>
          </div>

          {/* Desktop/Tablet Controls (Pin & Collapse) */}
          {!isDrawer && (
            <div
              className={`flex items-center gap-1 transition-all duration-300 shrink-0 ${
                isExpanded
                  ? "opacity-100"
                  : "md:opacity-0 md:w-0 md:group-hover:opacity-100 md:group-hover:w-auto overflow-hidden pointer-events-none md:group-hover:pointer-events-auto"
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePin();
                }}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  isPinned
                    ? "bg-sky-100 text-[#0070bc]"
                    : "text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
                }`}
                title={isPinned ? "Lepas Pin (Auto-Collapse)" : "Pin Sidebar (Tetap Terbuka)"}
              >
                <Pin className={`w-4 h-4 ${isPinned ? "fill-current" : ""}`} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsTouchOpen(false);
                  setIsPinned(false);
                  try {
                    localStorage.setItem("dji_sidebar_pinned", "false");
                    window.dispatchEvent(new CustomEvent("dji:sidebar-pin-change", { detail: false }));
                  } catch (err) {}
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
                title="Tutup Menu"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Mobile Drawer Close Button */}
          {isDrawer && (
            <button
              type="button"
              onClick={() => setIsMobileOpen(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
              title="Tutup Menu"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* MENU ITEMS */}
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {menuGroups.map((group: any) => {
            const visibleItems = group.items.filter((item: any) =>
              item.roles.includes(user.role),
            );
            if (visibleItems.length === 0) return null;

            const isGroupOpen = openGroups[group.label] ?? false;
            const hasActiveChild = visibleItems.some((item: any) =>
              isNavItemActive(item.href, pathname, allNavItems),
            );

            return (
              <div key={group.label} className="overflow-hidden">
                <button
                  type="button"
                  onClick={() => handleGroupClick(group.label, isExpanded)}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 h-10 rounded-2xl text-xs font-bold transition-all duration-200 cursor-pointer ${
                    hasActiveChild
                      ? "text-[#0070bc] bg-sky-50/80"
                      : "text-slate-500 hover:text-slate-800 hover:bg-slate-200/50"
                  }`}
                  title={group.label}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {(() => {
                      const GIcon = group.groupIcon;
                      return (
                        <GIcon
                          className={`w-5 h-5 shrink-0 transition-colors ${
                            hasActiveChild ? "text-[#0070bc]" : "text-slate-400"
                          }`}
                        />
                      );
                    })()}
                    <span
                      className={`whitespace-nowrap text-[11px] font-extrabold tracking-wider uppercase transition-all duration-300 overflow-hidden ${
                        isExpanded
                          ? "opacity-100 w-auto"
                          : "md:opacity-0 md:w-0 md:group-hover:opacity-100 md:group-hover:w-auto"
                      } ${hasActiveChild ? "text-[#0070bc]" : ""}`}
                    >
                      {group.label}
                    </span>
                  </div>
                  <ChevronDown
                    className={`w-3.5 h-3.5 shrink-0 transition-all duration-300 ${
                      isExpanded
                        ? "opacity-100"
                        : "md:opacity-0 md:group-hover:opacity-100"
                    } ${isGroupOpen ? "rotate-180" : "rotate-0"}`}
                  />
                </button>

                <div
                  className={`overflow-hidden transition-all duration-300 ease-in-out ${
                    isExpanded
                      ? isGroupOpen
                        ? "max-h-96 opacity-100 mt-0.5 block"
                        : "max-h-0 opacity-0 hidden"
                      : `md:hidden md:group-hover:block ${
                          isGroupOpen ? "max-h-96 opacity-100 mt-0.5" : "max-h-0 opacity-0"
                        }`
                  }`}
                >
                  <nav className="space-y-0.5 pl-3 border-l-2 border-slate-200/80 ml-4 mb-1">
                    {visibleItems.map((item: any) => {
                      const Icon = item.icon;
                      if (item.comingSoon) {
                        return (
                          <div
                            key={item.href}
                            aria-disabled="true"
                            className="flex items-center justify-between gap-2 px-3 h-9 rounded-xl text-xs font-semibold text-slate-400 cursor-not-allowed select-none"
                            title={`${item.name} (Coming Soon)`}
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <Icon className="w-4 h-4 shrink-0 text-slate-300" />
                              <span
                                className={`truncate transition-all duration-300 ${
                                  isExpanded
                                    ? "opacity-100 w-auto"
                                    : "md:opacity-0 md:w-0 md:group-hover:opacity-100 md:group-hover:w-auto"
                                }`}
                              >
                                {item.name}
                              </span>
                            </div>
                            <span
                              className={`text-[9px] font-extrabold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200/80 shrink-0 transition-all duration-300 ${
                                isExpanded
                                  ? "opacity-100"
                                  : "md:opacity-0 md:hidden md:group-hover:opacity-100 md:group-hover:inline-flex"
                              }`}
                            >
                              Coming Soon
                            </span>
                          </div>
                        );
                      }
                      const isActive = isNavItemActive(item.href, pathname, allNavItems);
                      const isPending = pendingHref === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          prefetch={true}
                          onClick={() => {
                            if (item.href !== pathname && !item.href.startsWith("#")) {
                              setPendingHref(item.href);
                            }
                            setIsMobileOpen(false);
                            if (!isPinned) setIsTouchOpen(false);
                          }}
                          className={`flex items-center justify-between gap-2 px-3 h-9 rounded-xl text-xs font-semibold transition-all duration-200 group/item cursor-pointer
                            ${
                              isPending
                                ? "bg-sky-100/90 text-[#0070bc] shadow-xs ring-1 ring-[#0070bc]/30"
                                : isActive
                                ? "bg-white shadow-sm text-[#0070bc]"
                                : "text-slate-500 hover:text-slate-800 hover:bg-slate-200/60"
                            }`}
                          title={item.name}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            {isPending ? (
                              <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[#0070bc]" />
                            ) : (
                              <Icon
                                className={`w-4 h-4 shrink-0 transition-transform group-hover/item:scale-105 ${
                                  isActive ? "text-[#0070bc]" : "text-slate-400"
                                }`}
                              />
                            )}
                            <span
                              className={`truncate transition-all duration-300 ${
                                isExpanded
                                  ? "opacity-100 w-auto"
                                  : "md:opacity-0 md:w-0 md:group-hover:opacity-100 md:group-hover:w-auto"
                              }`}
                            >
                              {item.name}
                            </span>
                          </div>
                          {isPending && isExpanded && (
                            <span className="text-[10px] font-bold text-[#0070bc] animate-pulse shrink-0">
                              Memuat...
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </nav>
                </div>
              </div>
            );
          })}

          {filteredGeneralItems.length > 0 && (
            <div
              className={`h-px bg-slate-200/80 mx-2 my-2 transition-all duration-300 ${
                isExpanded
                  ? "opacity-100"
                  : "md:opacity-0 md:group-hover:opacity-100"
              }`}
            />
          )}

          <div className="space-y-0.5">
            {filteredGeneralItems.map((item: any) => {
              const Icon = item.icon;
              const isActive = isNavItemActive(item.href, pathname, allNavItems);
              const isPending = pendingHref === item.href;
              return (
                <Link
                  key={item.name}
                  href={item.href}
                  prefetch={true}
                  onClick={() => {
                    if (item.href !== pathname && !item.href.startsWith("#")) {
                      setPendingHref(item.href);
                    }
                    setIsMobileOpen(false);
                    if (!isPinned) setIsTouchOpen(false);
                  }}
                  className={`flex items-center justify-between gap-2 px-3.5 h-10 rounded-2xl text-xs sm:text-sm font-semibold transition-all duration-200 group/item cursor-pointer
                    ${
                      isPending
                        ? "bg-sky-100/90 text-[#0070bc] shadow-xs ring-1 ring-[#0070bc]/30"
                        : isActive
                        ? "bg-white shadow-sm text-[#0070bc]"
                        : "text-slate-500 hover:text-slate-800 hover:bg-slate-200/50"
                    }`}
                  title={item.name}
                >
                  <div className="flex items-center gap-4 min-w-0">
                    {isPending ? (
                      <Loader2 className="w-5 h-5 shrink-0 animate-spin text-[#0070bc]" />
                    ) : (
                      <Icon
                        className={`w-5 h-5 shrink-0 transition-transform group-hover/item:scale-105 ${
                          isActive ? "text-[#0070bc]" : "text-slate-400"
                        }`}
                      />
                    )}
                    <span
                      className={`whitespace-nowrap transition-all duration-300 overflow-hidden ${
                        isExpanded
                          ? "opacity-100 w-auto"
                          : "md:opacity-0 md:w-0 md:group-hover:opacity-100 md:group-hover:w-auto"
                      }`}
                    >
                      {item.name}
                    </span>
                  </div>
                  {isPending && isExpanded && (
                    <span className="text-[10px] font-bold text-[#0070bc] animate-pulse shrink-0">
                      Memuat...
                    </span>
                  )}
                </Link>
              );
            })}

            <button
              type="button"
              onClick={logout}
              className="w-full flex items-center gap-4 px-3.5 h-10 rounded-2xl text-xs sm:text-sm font-semibold text-slate-500 hover:text-red-600 hover:bg-red-50/80 transition-all duration-200 cursor-pointer group/logout"
              title="Logout"
            >
              <LogOut className="w-5 h-5 text-slate-400 group-hover/logout:text-red-500 shrink-0 transition-transform duration-200 group-hover/logout:translate-x-0.5" />
              <span
                className={`whitespace-nowrap transition-all duration-300 overflow-hidden ${
                  isExpanded
                    ? "opacity-100 w-auto"
                    : "md:opacity-0 md:w-0 md:group-hover:opacity-100 md:group-hover:w-auto"
                }`}
              >
                Logout
              </span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* DESKTOP / TABLET BACKDROP (Tap outside to close when opened on touch) */}
      {isTouchOpen && !isPinned && (
        <div
          onClick={() => setIsTouchOpen(false)}
          className="print:hidden no-print hidden md:block fixed inset-0 bg-black/10 backdrop-blur-[1px] z-30 animate-fadeIn"
        />
      )}

      {/* DESKTOP / TABLET SIDEBAR */}
      <aside
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className={`print:hidden no-print hidden md:flex flex-col h-[calc(100vh-2rem)] fixed top-4 left-4 z-40 transition-all duration-300 ease-in-out group ${
          isDesktopExpanded ? "w-64 shadow-2xl" : "w-20 hover:w-64"
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* MOBILE HEADER */}
      <header className="print:hidden no-print md:hidden h-16 w-full fixed top-0 left-0 bg-white border-b border-[#e9ecef] shadow-xs z-30 flex items-center justify-between px-4">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 shadow-xs overflow-hidden">
            <img
              src="/assets/dji-logo.png"
              alt="DJI Logo"
              className="w-5 h-5 object-contain"
            />
          </div>
          <span className="font-extrabold text-slate-900 tracking-tight text-sm leading-none">
            DJI
          </span>
        </div>

        <button
          onClick={() => setIsMobileOpen(!isMobileOpen)}
          className="text-slate-500 hover:text-slate-900 focus:outline-none p-1 cursor-pointer"
          aria-label="Toggle Menu"
        >
          {isMobileOpen ? (
            <X className="w-6 h-6" />
          ) : (
            <Menu className="w-6 h-6" />
          )}
        </button>
      </header>

      {/* MOBILE DRAWER OVERLAY */}
      {isMobileOpen && (
        <div
          onClick={() => setIsMobileOpen(false)}
          className="print:hidden no-print md:hidden fixed inset-0 bg-black/40 backdrop-blur-xs z-30 animate-fadeIn"
        />
      )}

      {/* MOBILE DRAWER SIDEBAR */}
      <div
        className={`print:hidden no-print md:hidden fixed inset-y-0 left-0 w-72 max-w-[85vw] h-full z-40 transform transition-transform duration-300 ease-out bg-[#f0f2f5] ${
          isMobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {renderSidebarContent(true)}
      </div>
    </>
  );
}

