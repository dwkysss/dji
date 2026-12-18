"use client";

import React, { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  AlertOctagon,
  Info,
  BellRing,
  Send,
  RefreshCw,
  Save,
  CheckCircle2,
  ExternalLink,
  Clock,
  ShieldCheck,
  Filter,
  RotateCcw,
  Loader2,
  HelpCircle,
} from "lucide-react";
import {
  getAnomalyMonitorSettings,
  saveAnomalyMonitorSettings,
  runAnomalyScanAndNotify,
  sendTestTelegramAction,
  resetAnomalyCooldownAction,
  AnomalyMonitorSettings,
} from "@/actions/anomaly-actions";
import type { AnomalyScanSummary, AnomalySeverity } from "@/lib/anomaly-detector";

export default function AnomalyMonitorPage() {
  const [settings, setSettings] = useState<AnomalyMonitorSettings | null>(null);
  const [newBotToken, setNewBotToken] = useState("");
  const [chatIds, setChatIds] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState(30);
  const [cooldownHours, setCooldownHours] = useState(12);
  const [daysBack, setDaysBack] = useState(3);
  const [minSeverity, setMinSeverity] = useState<"critical" | "warning" | "info">("warning");
  const [includeSheetBacklog, setIncludeSheetBacklog] = useState(true);
  const [dailySummaryEnabled, setDailySummaryEnabled] = useState(true);
  const [dailySummaryTime, setDailySummaryTime] = useState("07:45");
  const [appBaseUrl, setAppBaseUrl] = useState("https://djiprod.tech");

  const [scanSummary, setScanSummary] = useState<AnomalyScanSummary | null>(null);
  const [severityFilter, setSeverityFilter] = useState<"ALL" | AnomalySeverity>("ALL");
  const [machineFilter, setMachineFilter] = useState<string>("ALL");

  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isSendingNow, setIsSendingNow] = useState(false);
  const [toast, setToast] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  const showToast = (type: "success" | "error" | "info", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 5000);
  };

  const applySettingsState = (cfg: AnomalyMonitorSettings) => {
    setSettings(cfg);
    setEnabled(cfg.enabled);
    setChatIds(cfg.chatIds || "");
    setIntervalMinutes(cfg.intervalMinutes);
    setCooldownHours(cfg.cooldownHours);
    setDaysBack(cfg.daysBack);
    setMinSeverity(cfg.minSeverity);
    setIncludeSheetBacklog(cfg.includeSheetBacklog);
    setDailySummaryEnabled(cfg.dailySummaryEnabled);
    setDailySummaryTime(cfg.dailySummaryTime || "07:45");
    setAppBaseUrl(cfg.appBaseUrl || "https://djiprod.tech");
  };

  const loadInitial = async () => {
    setIsLoading(true);
    try {
      const [cfgRes, scanRes] = await Promise.all([
        getAnomalyMonitorSettings(),
        runAnomalyScanAndNotify({ sendToTelegram: false }),
      ]);
      if (cfgRes.success && cfgRes.settings) {
        applySettingsState(cfgRes.settings);
      }
      if (scanRes.success && scanRes.summary) {
        setScanSummary(scanRes.summary);
      }
    } catch (err: any) {
      showToast("error", err?.message || "Gagal memuat data monitor anomali.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadInitial();
  }, []);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const res = await saveAnomalyMonitorSettings({
        enabled,
        newBotToken: newBotToken.trim() || undefined,
        chatIds,
        intervalMinutes,
        cooldownHours,
        daysBack,
        minSeverity,
        includeSheetBacklog,
        dailySummaryEnabled,
        dailySummaryTime,
        appBaseUrl,
      });
      if (res.success && res.settings) {
        applySettingsState(res.settings);
        setNewBotToken("");
        showToast("success", "Pengaturan Telegram & Deteksi Anomali berhasil disimpan. Memindai ulang data...");
        const reScan = await runAnomalyScanAndNotify({
          sendToTelegram: false,
          daysBack: res.settings.daysBack,
        });
        if (reScan.success && reScan.summary) {
          setScanSummary(reScan.summary);
        }
      } else {
        showToast("error", res.error || "Gagal menyimpan pengaturan.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleScanNow = async () => {
    setIsScanning(true);
    try {
      const res = await runAnomalyScanAndNotify({
        sendToTelegram: false,
        daysBack,
      });
      if (res.success && res.summary) {
        setScanSummary(res.summary);
        showToast(
          "info",
          `Scan selesai: ${res.summary.counts.total} anomali terdeteksi dari ${res.summary.totalRowsScanned} baris.`
        );
      } else {
        showToast("error", res.error || "Gagal memindai data.");
      }
    } finally {
      setIsScanning(false);
    }
  };

  const handleSendAlertNow = async (forceResend = false) => {
    setIsSendingNow(true);
    try {
      const res = await runAnomalyScanAndNotify({
        sendToTelegram: true,
        forceResend,
        daysBack,
      });
      if (res.summary) setScanSummary(res.summary);
      if (res.success) {
        if ((res.newlyNotifiedCount || 0) === 0) {
          showToast(
            "info",
            "Tidak ada anomali baru yang perlu dikirim (atau masih dalam masa cooldown)."
          );
        } else {
          showToast(
            "success",
            `${res.newlyNotifiedCount} anomali berhasil dikirim ke ${res.sentCount} Chat ID Telegram.`
          );
        }
      } else {
        showToast("error", res.error || "Gagal mengirim notifikasi Telegram.");
      }
    } finally {
      setIsSendingNow(false);
    }
  };

  const handleTestTelegram = async () => {
    setIsTesting(true);
    try {
      const res = await sendTestTelegramAction();
      if (res.success) {
        showToast("success", res.message || "Tes Telegram berhasil dikirim!");
      } else {
        showToast("error", res.error || "Tes Telegram gagal.");
      }
    } finally {
      setIsTesting(false);
    }
  };

  const handleResetCooldown = async () => {
    const res = await resetAnomalyCooldownAction();
    if (res.success) {
      showToast("info", "Cooldown notifikasi direset. Scan kirim berikutnya akan mengirim ulang semua anomali aktif.");
    } else {
      showToast("error", res.error || "Gagal mereset cooldown.");
    }
  };

  const machinesInSummary = useMemo(() => {
    if (!scanSummary) return [];
    return Array.from(new Set(scanSummary.anomalies.map((a) => a.machine))).sort();
  }, [scanSummary]);

  const filteredAnomalies = useMemo(() => {
    if (!scanSummary) return [];
    return scanSummary.anomalies.filter((a) => {
      if (severityFilter !== "ALL" && a.severity !== severityFilter) return false;
      if (machineFilter !== "ALL" && a.machine !== machineFilter) return false;
      return true;
    });
  }, [scanSummary, severityFilter, machineFilter]);

  return (
    <div className="max-w-7xl mx-auto p-3 sm:p-5 lg:p-6 space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#0070bc] to-sky-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <BellRing className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
              Monitor Anomali Produksi &amp; Notifikasi Telegram
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Deteksi otomatis salah input START/FINISH, counter mundur, downtime melebihi shift, cut-off 07:10 WIB, &amp; audit read-only Google Sheet.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleScanNow}
            disabled={isScanning || isLoading}
            className="h-9 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? "animate-spin" : ""}`} />
            <span>{isScanning ? "Memindai..." : "Scan Ulang"}</span>
          </button>
          <button
            type="button"
            onClick={() => handleSendAlertNow(false)}
            disabled={isSendingNow || isLoading}
            className="h-9 px-3.5 rounded-xl bg-[#0070bc] hover:bg-[#005a99] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{isSendingNow ? "Mengirim..." : "Kirim ke Telegram"}</span>
          </button>
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center gap-2.5 animate-fadeIn ${
            toast.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : toast.type === "error"
                ? "bg-rose-50 border-rose-200 text-rose-800"
                : "bg-sky-50 border-sky-200 text-sky-800"
          }`}
        >
          {toast.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : toast.type === "error" ? (
            <AlertOctagon className="w-4 h-4 text-rose-600 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-sky-600 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Main Grid: Config (left on desktop/tablet) + Results (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Konfigurasi Telegram */}
        <form
          onSubmit={handleSaveConfig}
          className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-black text-slate-900">Konfigurasi Bot Telegram</h2>
              <p className="text-[11px] text-slate-500">Jalan otomatis di scheduler VPS</p>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#0070bc] rounded cursor-pointer"
              />
              <span className={`text-xs font-extrabold ${enabled ? "text-emerald-700" : "text-slate-500"}`}>
                {enabled ? "Aktif" : "Nonaktif"}
              </span>
            </label>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center justify-between">
              <span>Bot Token (@BotFather)</span>
              {settings?.hasBotToken && (
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                  {settings.usingEnvToken ? "Dari .env" : `Tersimpan (${settings.botTokenMasked})`}
                </span>
              )}
            </label>
            <input
              type="password"
              value={newBotToken}
              onChange={(e) => setNewBotToken(e.target.value)}
              placeholder={settings?.hasBotToken ? "Biarkan kosong jika tidak ingin ganti token" : "Contoh: 7123456789:AAH..."}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0070bc]/25 focus:border-[#0070bc]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
              Chat ID Tujuan
            </label>
            <input
              type="text"
              value={chatIds}
              onChange={(e) => setChatIds(e.target.value)}
              placeholder="Contoh: 123456789 (pisah koma jika >1)"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0070bc]/25 focus:border-[#0070bc]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                Scan Tiap (Mnt)
              </label>
              <input
                type="number"
                min={5}
                max={240}
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Number(e.target.value) || 30)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-800"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                Cooldown (Jam)
              </label>
              <input
                type="number"
                min={1}
                max={72}
                value={cooldownHours}
                onChange={(e) => setCooldownHours(Number(e.target.value) || 12)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-800"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                Rentang Hari
              </label>
              <input
                type="number"
                min={1}
                max={14}
                value={daysBack}
                onChange={(e) => setDaysBack(Number(e.target.value) || 3)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-800"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                Level Minimal
              </label>
              <select
                value={minSeverity}
                onChange={(e) => setMinSeverity(e.target.value as any)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-800 bg-white"
              >
                <option value="critical">Kritis Saja</option>
                <option value="warning">Kritis + Peringatan</option>
                <option value="info">Semua (+ Info Sheet)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 items-end">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer pb-2">
              <input
                type="checkbox"
                checked={dailySummaryEnabled}
                onChange={(e) => setDailySummaryEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#0070bc] rounded"
              />
              <span>Rekap Harian</span>
            </label>
            <div className="space-y-1">
              <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                Jam Rekap (WIB)
              </label>
              <input
                type="time"
                value={dailySummaryTime}
                onChange={(e) => setDailySummaryTime(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-800"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeSheetBacklog}
              onChange={(e) => setIncludeSheetBacklog(e.target.checked)}
              className="w-4 h-4 accent-[#0070bc] rounded"
            />
            <span>Audit kesesuaian angka Aplikasi vs Google Sheet (Read-Only)</span>
          </label>

          <div className="space-y-1">
            <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
              URL Aplikasi (Untuk Link Perbaikan)
            </label>
            <input
              type="url"
              value={appBaseUrl}
              onChange={(e) => setAppBaseUrl(e.target.value)}
              placeholder="https://djiprod.tech"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800"
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 h-9 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSaving ? "Menyimpan..." : "Simpan"}</span>
            </button>
            <button
              type="button"
              onClick={handleTestTelegram}
              disabled={isTesting}
              className="h-9 px-3 rounded-xl bg-sky-50 hover:bg-sky-100 text-[#0070bc] border border-sky-200 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isTesting ? "Tes..." : "Tes Bot"}</span>
            </button>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
            <button
              type="button"
              onClick={handleResetCooldown}
              className="text-[11px] font-bold text-slate-500 hover:text-slate-800 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Cooldown Alert</span>
            </button>
            <button
              type="button"
              onClick={() => handleSendAlertNow(true)}
              disabled={isSendingNow}
              className="text-[11px] font-bold text-[#0070bc] hover:underline cursor-pointer disabled:opacity-50"
            >
              Paksa Kirim Semua
            </button>
          </div>

          {/* Panduan Singkat Setup */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1">
            <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
              <HelpCircle className="w-3.5 h-3.5 text-[#0070bc]" />
              <span>Cara Cepat Dapat Token &amp; Chat ID:</span>
            </div>
            <p>1. Buka Telegram, cari <b>@BotFather</b> → ketik <code>/newbot</code> → salin <b>Bot Token</b>.</p>
            <p>2. Buka bot baru kamu lalu klik <b>Start</b> (wajib sekali).</p>
            <p>3. Cari <b>@userinfobot</b> (atau <b>@RawDataBot</b> di grup) untuk melihat angka <b>Chat ID</b> kamu, tempel di atas, lalu klik <b>Simpan</b> &amp; <b>Tes Bot</b>.</p>
          </div>
        </form>

        {/* Daftar Temuan Anomali */}
        <div className="lg:col-span-8 space-y-4">
          {/* Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
              <div className="text-[10px] font-extrabold uppercase text-slate-400">Total Temuan</div>
              <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">
                {scanSummary?.counts.total ?? 0}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {scanSummary ? `${scanSummary.totalRowsScanned} baris dicek` : "-"}
              </div>
            </div>
            <div className="bg-rose-50/70 rounded-2xl border border-rose-200 p-3.5">
              <div className="text-[10px] font-extrabold uppercase text-rose-700">Kritis</div>
              <div className="text-2xl font-black text-rose-700 mt-1 tabular-nums">
                {scanSummary?.counts.critical ?? 0}
              </div>
              <div className="text-[10px] text-rose-600 mt-0.5">Wajib segera dicek</div>
            </div>
            <div className="bg-amber-50/70 rounded-2xl border border-amber-200 p-3.5">
              <div className="text-[10px] font-extrabold uppercase text-amber-700">Peringatan</div>
              <div className="text-2xl font-black text-amber-700 mt-1 tabular-nums">
                {scanSummary?.counts.warning ?? 0}
              </div>
              <div className="text-[10px] text-amber-600 mt-0.5">Perlu verifikasi</div>
            </div>
            <div className="bg-sky-50/70 rounded-2xl border border-sky-200 p-3.5">
              <div className="text-[10px] font-extrabold uppercase text-sky-700">Info / Sheet</div>
              <div className="text-2xl font-black text-sky-700 mt-1 tabular-nums">
                {scanSummary?.counts.info ?? 0}
              </div>
              <div className="text-[10px] text-sky-600 mt-0.5">Info / selisih minor</div>
            </div>
          </div>

          {/* Filter & List */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <Filter className="w-3.5 h-3.5 text-slate-400 mr-1" />
                {(["ALL", "critical", "warning", "info"] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setSeverityFilter(lvl)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition-colors ${
                      severityFilter === lvl
                        ? "bg-[#0070bc] text-white"
                        : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {lvl === "ALL"
                      ? "Semua"
                      : lvl === "critical"
                        ? "Kritis"
                        : lvl === "warning"
                          ? "Peringatan"
                          : "Info"}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={machineFilter}
                  onChange={(e) => setMachineFilter(e.target.value)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700"
                >
                  <option value="ALL">Semua Mesin</option>
                  {machinesInSummary.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                {scanSummary && (
                  <span className="text-[11px] font-semibold text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {scanSummary.startDate} – {scanSummary.endDate}
                  </span>
                )}
              </div>
            </div>

            {isLoading ? (
              <div className="p-12 flex flex-col items-center justify-center gap-2 text-slate-400">
                <Loader2 className="w-7 h-7 animate-spin text-[#0070bc]" />
                <span className="text-xs font-bold">Memindai anomali produksi...</span>
              </div>
            ) : filteredAnomalies.length === 0 ? (
              <div className="p-12 flex flex-col items-center justify-center text-center gap-2">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <h3 className="text-sm font-extrabold text-slate-800">Tidak Ada Anomali Ditemukan</h3>
                <p className="text-xs text-slate-500 max-w-md">
                  Semua inputan produksi, downtime, dan cut-off dalam rentang filter terlihat normal.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredAnomalies.map((a) => (
                  <div
                    key={a.key}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                            a.severity === "critical"
                              ? "bg-rose-100 text-rose-700 border border-rose-200"
                              : a.severity === "warning"
                                ? "bg-amber-100 text-amber-800 border border-amber-200"
                                : "bg-sky-100 text-sky-700 border border-sky-200"
                          }`}
                        >
                          {a.severity === "critical" ? (
                            <AlertOctagon className="w-3 h-3" />
                          ) : a.severity === "warning" ? (
                            <AlertTriangle className="w-3 h-3" />
                          ) : (
                            <Info className="w-3 h-3" />
                          )}
                          {a.severity === "critical" ? "Kritis" : a.severity === "warning" ? "Peringatan" : "Info"}
                        </span>
                        <span className="font-black text-xs text-[#0070bc]">{a.machine}</span>
                        {a.potonganKe ? (
                          <span className="text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                            Pot. {a.potonganKe}
                          </span>
                        ) : null}
                        <span className="text-xs font-extrabold text-slate-900">{a.title}</span>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{a.detail}</p>
                      <div className="flex items-center gap-2 text-[10.5px] font-semibold text-slate-400 flex-wrap">
                        <span>Tgl Op: {a.opDate}</span>
                        {a.shift && <span>• {a.shift}</span>}
                        {a.operatorName && a.operatorName !== "-" && <span>• {a.operatorName}</span>}
                        <span>• Rule: {a.ruleId}</span>
                      </div>
                    </div>

                    <Link
                      href={a.fixUrl}
                      className="shrink-0 h-8 px-3 rounded-xl bg-white hover:bg-sky-50 text-[#0070bc] border border-slate-200 hover:border-sky-300 text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors self-start sm:self-center"
                    >
                      <span>Buka &amp; Perbaiki</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
