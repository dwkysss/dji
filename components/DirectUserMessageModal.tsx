"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ShieldAlert,
  X,
  User,
  Clock,
  MessageSquare,
  MessageSquareWarning,
  ArrowRight,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  fetchUnreadDirectUserMessage,
  markDirectUserMessageRead,
  DirectUserMessage,
} from "@/actions/announcement-actions";
import { createClient } from "@/lib/supabase/client";

interface ParsedIssueReport {
  category: string;
  nomorMc: string;
  potonganKe?: number | string | null;
  groupName?: string | null;
  panelOrMeter?: string | null;
  keterangan: string;
  senderName?: string;
}

const DISMISSED_ISSUES_KEY = "dji_dismissed_issue_popups";

function getDismissedIssueIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(DISMISSED_ISSUES_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function addDismissedIssueId(id: string) {
  if (typeof window === "undefined" || !id) return;
  try {
    const existing = Array.from(getDismissedIssueIds());
    if (!existing.includes(id)) {
      existing.unshift(id);
    }
    localStorage.setItem(DISMISSED_ISSUES_KEY, JSON.stringify(existing.slice(0, 100)));
  } catch {}
}

function parseIssueReportPayload(dm: DirectUserMessage | null): ParsedIssueReport | null {
  if (!dm) return null;
  const raw = (dm.message || "").trim();
  const isSystemIssue = dm.target_user_id === "SYSTEM_ISSUE_REPORT";
  if (!isSystemIssue && !raw.startsWith("{")) return null;

  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && (parsed.keterangan || parsed.nomorMc)) {
      return {
        category: String(parsed.category || "KESALAHAN_INPUT"),
        nomorMc: String(parsed.nomorMc || "-").toUpperCase(),
        potonganKe: parsed.potonganKe ?? null,
        groupName: parsed.groupName || null,
        panelOrMeter: parsed.panelOrMeter || null,
        keterangan: String(parsed.keterangan || "").trim(),
        senderName: parsed.senderName || dm.sender_name || "Operator",
      };
    }
  } catch {
    if (isSystemIssue) {
      return {
        category: "KESALAHAN_INPUT",
        nomorMc: "-",
        keterangan: raw,
        senderName: dm.sender_name || "Operator",
      };
    }
  }
  return null;
}

function formatCategoryLabel(category: string): string {
  switch (category.toUpperCase()) {
    case "KESALAHAN_INPUT":
      return "Kesalahan Input";
    case "KENDALA_MESIN":
      return "Kendala Mesin";
    case "KOREKSI_CACAT":
      return "Koreksi Cacat";
    default:
      return "Laporan Kendala";
  }
}

export default function DirectUserMessageModal() {
  const { user } = useAuth();
  const router = useRouter();
  const [activeMessage, setActiveMessage] = useState<DirectUserMessage | null>(null);
  const [isOpen, setIsOpen] = useState<boolean>(false);

  const checkUnreadMessages = async () => {
    if (!user) return;

    const userId = user.id || "";
    const userName = user.fullName || "";
    const employeeId = user.employeeId || "";
    const dismissedIssues = getDismissedIssueIds();

    try {
      const localDm =
        localStorage.getItem(`dji_dm_${userId}`) ||
        localStorage.getItem(`dji_dm_${userName}`) ||
        localStorage.getItem(`dji_dm_${employeeId}`);
      if (localDm) {
        const parsed: DirectUserMessage = JSON.parse(localDm);
        const isIssue = Boolean(parseIssueReportPayload(parsed));
        if (!parsed.is_read && !(isIssue && dismissedIssues.has(parsed.id))) {
          setActiveMessage(parsed);
          setIsOpen(true);
          return;
        }
      }
    } catch (e) {}

    if (typeof window !== "undefined" && !navigator.onLine) return;
    try {
      const res = await fetchUnreadDirectUserMessage(userId, userName, employeeId);
      if (res?.success && res?.data) {
        const isIssue = Boolean(parseIssueReportPayload(res.data));
        if (isIssue && dismissedIssues.has(res.data.id)) {
          return;
        }
        setActiveMessage(res.data);
        setIsOpen(true);
      }
    } catch (e) {
      console.warn("[DirectUserMessageModal] Offline / defer check:", e);
    }
  };

  useEffect(() => {
    if (!user) return;

    checkUnreadMessages();

    const interval = setInterval(() => {
      checkUnreadMessages();
    }, 60000); // Diubah dari 5 detik menjadi 60 detik sebagai fallback (Realtime sudah aktif)

    const handleSync = () => checkUnreadMessages();
    window.addEventListener("storage", handleSync);
    window.addEventListener("dji_direct_message_sent", handleSync);

    let channel: any = null;
    try {
      const supabase = createClient();
      if (
        process.env.NEXT_PUBLIC_SUPABASE_URL &&
        !process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder")
      ) {
        channel = supabase
          .channel("realtime:app_direct_messages")
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "app_direct_messages" },
            (payload: any) => {
              if (payload.new) {
                const dm: DirectUserMessage = payload.new;
                const matchId = user.id && dm.target_user_id === user.id;
                const matchEmpId = user.employeeId && (dm.target_user_id === user.employeeId || dm.target_user_name === user.employeeId);
                const matchName =
                  user.fullName &&
                  dm.target_user_name
                    ?.toLowerCase()
                    .includes(user.fullName.toLowerCase());
                const isIssue = Boolean(parseIssueReportPayload(dm));
                if (isIssue && getDismissedIssueIds().has(dm.id)) {
                  return;
                }
                if ((matchId || matchEmpId || matchName) && !dm.is_read) {
                  setActiveMessage(dm);
                  setIsOpen(true);
                }
              }
            }
          )
          .subscribe();
      }
    } catch (e) {}

    return () => {
      clearInterval(interval);
      window.removeEventListener("storage", handleSync);
      window.removeEventListener("dji_direct_message_sent", handleSync);
      if (channel) {
        try {
          const supabase = createClient();
          supabase.removeChannel(channel);
        } catch (e) {}
      }
    };
  }, [user]);

  const parsedIssue = useMemo(() => parseIssueReportPayload(activeMessage), [activeMessage]);

  const handleDismiss = async () => {
    if (!activeMessage || !user) {
      setIsOpen(false);
      return;
    }

    const msgId = activeMessage.id;

    // Jika ini Laporan Kendala (SYSTEM_ISSUE_REPORT), tutup popup di browser ini saja
    // JANGAN ubah is_read=true di DB agar status laporan tetap "Menunggu Perbaikan" di /kendala!
    if (parsedIssue) {
      addDismissedIssueId(msgId);
      setIsOpen(false);
      setActiveMessage(null);
      return;
    }

    try {
      const userId = user.id || "";
      const userName = user.fullName || "";
      const readPayload = { ...activeMessage, is_read: true };
      localStorage.setItem(`dji_dm_${userId}`, JSON.stringify(readPayload));
      localStorage.setItem(`dji_dm_${userName}`, JSON.stringify(readPayload));
    } catch (e) {}

    setIsOpen(false);
    setActiveMessage(null);

    await markDirectUserMessageRead(msgId);
  };

  const handleOpenIssuePage = () => {
    if (activeMessage) {
      addDismissedIssueId(activeMessage.id);
    }
    setIsOpen(false);
    setActiveMessage(null);
    router.push("/kendala");
  };

  if (!isOpen || !activeMessage) return null;

  const formattedTime = activeMessage.created_at
    ? new Date(activeMessage.created_at).toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Baru saja";

  // Tampilan khusus yang rapi untuk Laporan Kendala Operator di Admin
  if (parsedIssue) {
    return (
      <div className="fixed inset-0 z-[99999] flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-fadeIn">
        <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col animate-scaleIn max-h-[90vh]">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 p-4 sm:p-5 bg-amber-50/70 border-b border-amber-200/80 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-300/70 flex items-center justify-center text-amber-700 shrink-0">
                <MessageSquareWarning className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm sm:text-base font-black text-slate-900 leading-tight">
                    Laporan Kendala Operator
                  </h3>
                  <span className="text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-full uppercase tracking-wide shrink-0">
                    {formatCategoryLabel(parsedIssue.category)}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span className="font-semibold text-slate-700">
                    {parsedIssue.senderName || activeMessage.sender_name || "Operator"}
                  </span>
                  <span>•</span>
                  <span className="font-mono text-[11px]">{formattedTime}</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDismiss}
              className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-amber-100/80 rounded-lg transition-colors cursor-pointer shrink-0"
              title="Tutup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body */}
          <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
            {/* Info Ringkas Mesin, Potongan, Group */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Mesin
                </span>
                <span className="text-sm font-black text-slate-800">{parsedIssue.nomorMc}</span>
              </div>
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Potongan Ke
                </span>
                <span className="text-sm font-black text-[#0070bc]">
                  {parsedIssue.potonganKe ? `#${parsedIssue.potonganKe}` : "-"}
                </span>
              </div>
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 col-span-2 sm:col-span-1">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Group
                </span>
                <span className="text-sm font-black text-amber-700">
                  {parsedIssue.groupName ? `Group ${parsedIssue.groupName}` : "-"}
                </span>
              </div>
            </div>

            {parsedIssue.panelOrMeter && (
              <div className="flex items-center justify-between text-xs bg-sky-50 border border-sky-200/70 rounded-xl px-3 py-2">
                <span className="font-semibold text-sky-800">Panel / Meter Terkait</span>
                <span className="font-black text-[#0070bc]">{parsedIssue.panelOrMeter}</span>
              </div>
            )}

            {/* Isi Laporan Kendala */}
            <div>
              <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Keterangan Kendala
              </span>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 sm:p-4">
                <p className="text-sm font-medium text-slate-800 leading-relaxed whitespace-pre-wrap break-words">
                  {parsedIssue.keterangan || "(Tidak ada keterangan)"}
                </p>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-2 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDismiss}
              className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-bold transition-colors cursor-pointer"
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={handleOpenIssuePage}
              className="px-4 py-2.5 rounded-xl bg-[#0070bc] hover:bg-[#005a96] active:scale-[0.98] text-white text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs"
            >
              <span>Buka Riwayat Kendala</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-fadeIn select-none">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden flex flex-col animate-scaleIn">

        {/* Header */}
        <div className="flex items-start justify-between gap-4 p-5 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600 shrink-0">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-800">Pesan dari Admin</h3>
                <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full uppercase tracking-wide">
                  Penting
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {activeMessage.sender_name || "Admin / Supervisor"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Recipient & time row */}
          <div className="flex items-center justify-between text-xs text-slate-500">
            <div className="flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-slate-400" />
              <span>
                Untuk:{" "}
                <span className="font-semibold text-slate-700">
                  {activeMessage.target_user_name || "Anda"}
                </span>
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-400">
              <Clock className="w-3.5 h-3.5" />
              <span className="font-mono text-xs">
                {activeMessage.created_at
                  ? new Date(activeMessage.created_at).toLocaleTimeString("id-ID", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "Baru saja"}
              </span>
            </div>
          </div>

          {/* Message content */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
            <p className="text-sm font-medium text-slate-800 leading-relaxed whitespace-pre-line break-words">
              {activeMessage.message}
            </p>
          </div>

          {/* Info notice */}
          <div className="flex items-start gap-2.5 text-xs text-slate-500 bg-amber-50 border border-amber-100 rounded-xl p-3">
            <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>Harap baca dan tindak lanjuti pesan ini jika diperlukan.</span>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 pb-5">
          <button
            type="button"
            onClick={handleDismiss}
            className="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] text-white text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4 text-slate-300" />
            <span>Saya Mengerti &amp; Tutup</span>
          </button>
        </div>
      </div>
    </div>
  );
}
