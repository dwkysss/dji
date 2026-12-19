"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import * as xlsx from "xlsx";
import {
  Users,
  ClipboardCheck,
  Scissors,
  CheckCircle2,
  Package,
  Truck,
  Calendar,
  Cpu,
  Search,
  RefreshCw,
  Loader2,
  Download,
  Clock,
  ChevronDown,
  Trophy,
  ListChecks,
  X,
  AlertTriangle,
  Check,
} from "lucide-react";
import {
  getGreigePerformanceReport,
  GreigePerformanceReport,
  GreigeStageKey,
  GreigeWorkerPerformance,
} from "@/actions/greige-performance-actions";
import { REGISTERED_MACHINES } from "@/lib/constants";
import { getShiftDate } from "@/lib/shift-utils";

function formatDurationHuman(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec || 0));
  if (s === 0) return "-";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}j ${m}m`;
  if (m > 0) return `${m}m ${sec}d`;
  return `${sec}d`;
}

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

const STAGE_META: Record<
  GreigeStageKey,
  { label: string; badgeClass: string; activeBg: string }
> = {
  inspek: {
    label: "Inspek",
    badgeClass: "bg-sky-50 text-[#0070bc] border-sky-200",
    activeBg: "bg-[#0070bc] text-white",
  },
  mending: {
    label: "Mending",
    badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
    activeBg: "bg-amber-600 text-white",
  },
  final: {
    label: "Final Inspek",
    badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
    activeBg: "bg-indigo-600 text-white",
  },
  packing: {
    label: "Packing",
    badgeClass: "bg-teal-50 text-teal-700 border-teal-200",
    activeBg: "bg-teal-600 text-white",
  },
  muat: {
    label: "Muat Barang",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    activeBg: "bg-emerald-600 text-white",
  },
};

export default function GreigePerformancePage() {
  const todayOp = useMemo(() => getShiftDate(new Date()), []);
  const monthStart = useMemo(() => `${todayOp.slice(0, 7)}-01`, [todayOp]);

  const [startDate, setStartDate] = useState<string>(monthStart);
  const [endDate, setEndDate] = useState<string>(todayOp);
  const [machineFilter, setMachineFilter] = useState<string>("ALL");
  const [searchWorker, setSearchWorker] = useState<string>("ALL");
  const [workerDropdownOpen, setWorkerDropdownOpen] = useState<boolean>(false);
  const [workerDropdownQuery, setWorkerDropdownQuery] = useState<string>("");
  const workerDropdownRef = useRef<HTMLDivElement | null>(null);
  const workerSearchInputRef = useRef<HTMLInputElement | null>(null);

  const [report, setReport] = useState<GreigePerformanceReport | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedWorker, setSelectedWorker] = useState<string>("ALL");
  const [activityStageFilter, setActivityStageFilter] = useState<"ALL" | GreigeStageKey>("ALL");
  const [activitySearch, setActivitySearch] = useState<string>("");
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(15);

  const fetchReport = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await getGreigePerformanceReport({
        startDate,
        endDate: endDate >= startDate ? endDate : startDate,
        machine: machineFilter,
      });
      if (res.success && res.data) {
        setReport(res.data);
      } else {
        setErrorMsg(res.error || "Gagal memuat data kinerja Greige.");
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Terjadi kesalahan saat mengambil data.");
    } finally {
      setIsLoading(false);
    }
  }, [startDate, endDate, machineFilter]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        workerDropdownRef.current &&
        !workerDropdownRef.current.contains(e.target as Node)
      ) {
        setWorkerDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setWorkerDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (workerDropdownOpen) {
      setTimeout(() => workerSearchInputRef.current?.focus(), 0);
    } else {
      setWorkerDropdownQuery("");
    }
  }, [workerDropdownOpen]);

  // Preset tanggal cepat
  const applyPreset = (preset: "today" | "7d" | "month" | "prev_month") => {
    if (preset === "today") {
      setStartDate(todayOp);
      setEndDate(todayOp);
      return;
    }
    if (preset === "7d") {
      setStartDate(addDaysYmd(todayOp, -6));
      setEndDate(todayOp);
      return;
    }
    if (preset === "month") {
      setStartDate(`${todayOp.slice(0, 7)}-01`);
      setEndDate(todayOp);
      return;
    }
    // prev_month
    const [y, m] = todayOp.split("-").map(Number);
    const firstPrev = new Date(Date.UTC(y, m - 2, 1));
    const lastPrev = new Date(Date.UTC(y, m - 1, 0));
    setStartDate(firstPrev.toISOString().slice(0, 10));
    setEndDate(lastPrev.toISOString().slice(0, 10));
  };

  const workerDropdownOptions = useMemo(() => {
    if (!report) return [];
    const q = workerDropdownQuery.trim().toLowerCase();
    if (!q) return report.workers;
    return report.workers.filter((w) => w.name.toLowerCase().includes(q));
  }, [report, workerDropdownQuery]);

  const filteredWorkers = useMemo(() => {
    if (!report) return [];
    if (searchWorker === "ALL") return report.workers;
    return report.workers.filter((w) => w.name === searchWorker);
  }, [report, searchWorker]);

  const handleSelectWorkerFromDropdown = (name: string) => {
    setSearchWorker(name);
    setSelectedWorker(name);
    setWorkerDropdownOpen(false);
    setWorkerDropdownQuery("");
  };

  const filteredActivities = useMemo(() => {
    if (!report) return [];
    return report.activities.filter((act) => {
      if (selectedWorker !== "ALL" && act.workerName !== selectedWorker) {
        return false;
      }
      if (activityStageFilter !== "ALL" && act.stage !== activityStageFilter) {
        return false;
      }
      if (activitySearch.trim()) {
        const q = activitySearch.toLowerCase();
        const hay = [
          act.workerName,
          act.nomorMc,
          act.designId,
          String(act.potonganKe),
          act.noSuratJalan || "",
          act.note || "",
          act.stageLabel,
        ];
        if (!hay.some((v) => v.toLowerCase().includes(q))) return false;
      }
      return true;
    });
  }, [report, selectedWorker, activityStageFilter, activitySearch]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedWorker, activityStageFilter, activitySearch, startDate, endDate, machineFilter, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredActivities.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const pageStartIdx = (safeCurrentPage - 1) * pageSize;
  const pageEndIdx = Math.min(pageStartIdx + pageSize, filteredActivities.length);
  const paginatedActivities = useMemo(
    () => filteredActivities.slice(pageStartIdx, pageStartIdx + pageSize),
    [filteredActivities, pageStartIdx, pageSize]
  );

  const maxWorkerBatches = useMemo(() => {
    if (!filteredWorkers.length) return 1;
    return Math.max(1, ...filteredWorkers.map((w) => w.totalBatches));
  }, [filteredWorkers]);

  const handleExportExcel = () => {
    if (!report) return;

    const summaryRows = report.workers.map((w, idx) => ({
      No: idx + 1,
      "Nama Petugas": w.name,
      "Inspek (Potongan)": w.inspek.batches,
      "Inspek (Panel/Mtr)": w.inspek.panels,
      "Inspek (Kg)": Number(w.inspek.beratKg.toFixed(2)),
      "Inspek (Durasi)": formatDurationHuman(w.inspek.durationSec),
      "Mending (Potongan)": w.mending.batches,
      "Mending (Panel/Mtr)": w.mending.panels,
      "Mending (Durasi)": formatDurationHuman(w.mending.durationSec),
      "Final Inspek (Potongan)": w.final.batches,
      "Final Inspek (Panel/Mtr)": w.final.panels,
      "Final Inspek (Kg)": Number(w.final.beratKg.toFixed(2)),
      "Final Inspek (Durasi)": formatDurationHuman(w.final.durationSec),
      "Packing (Potongan)": w.packing.batches,
      "Packing (Sesi)": w.packing.sessions,
      "Packing (Kg)": Number(w.packing.beratKg.toFixed(2)),
      "Packing (Durasi)": formatDurationHuman(w.packing.durationSec),
      "Muat Barang (Potongan)": w.muat.batches,
      "Muat Barang (Surat Jalan)": w.muat.sessions,
      "Muat Barang (Kg)": Number(w.muat.beratKg.toFixed(2)),
      "Total Aktivitas (Potongan)": w.totalBatches,
      "Total Durasi Kerja": formatDurationHuman(w.totalDurationSec),
    }));

    const detailRows = filteredActivities.map((a, idx) => ({
      No: idx + 1,
      Tanggal: a.tanggal,
      Tahap: a.stageLabel,
      Petugas: a.workerName,
      Rekan: a.coWorkers.join(", ") || "-",
      Mesin: a.nomorMc,
      "Potongan Ke": a.potonganKe,
      PCS: a.pcsIndex,
      Desain: a.designId,
      "Panel/Mtr": a.panels,
      "Berat (Kg)": a.beratKg ? Number(a.beratKg.toFixed(2)) : 0,
      Jam: a.startTime && a.finishTime ? `${a.startTime} - ${a.finishTime}` : "-",
      Durasi: formatDurationHuman(a.durationSec),
      "No. Surat Jalan": a.noSuratJalan || "-",
      Keterangan: a.note || "-",
    }));

    const wb = xlsx.utils.book_new();
    const wsSummary = xlsx.utils.json_to_sheet(summaryRows);
    const wsDetail = xlsx.utils.json_to_sheet(detailRows);
    xlsx.utils.book_append_sheet(wb, wsSummary, "Rekap Per Petugas");
    xlsx.utils.book_append_sheet(wb, wsDetail, "Rincian Aktivitas");
    xlsx.writeFile(wb, `Kinerja_Tim_Greige_${startDate}_sd_${endDate}.xlsx`);
  };

  const renderStageCell = (
    stats: GreigeWorkerPerformance["inspek"],
    unitMode: "kg" | "session" | "panel",
    accentClass: string
  ) => {
    return (
      <div className="space-y-0.5">
        <div className={`text-xs font-black ${stats.batches > 0 ? accentClass : "text-slate-300"}`}>
          {stats.batches} <span className="text-[10px] font-bold">Pot</span>
        </div>
        {stats.batches > 0 && (
          <div className="text-[10px] font-semibold text-slate-500 leading-tight">
            {stats.panels > 0 && <span>{stats.panels} Pnl</span>}
            {unitMode === "kg" && stats.beratKg > 0 && (
              <span>{stats.panels > 0 ? " • " : ""}{stats.beratKg.toFixed(1)} Kg</span>
            )}
            {unitMode === "session" && stats.sessions > 0 && (
              <span>{stats.panels > 0 ? " • " : ""}{stats.sessions} Sesi</span>
            )}
            {stats.durationSec > 0 && (
              <div className="text-[10px] text-slate-400">{formatDurationHuman(stats.durationSec)}</div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto pb-20 animate-fadeIn px-2.5 sm:px-4 md:px-6 space-y-5">
      {/* Header & Filter Card */}
      <div className="bg-white/95 backdrop-blur-sm rounded-2xl p-4 sm:p-5 lg:p-6 shadow-sm border border-slate-200/80 relative overflow-visible z-20">
        <div className="absolute top-0 left-6 right-6 h-[3px] bg-gradient-to-r from-[#0070bc] via-indigo-500 to-emerald-500 rounded-full opacity-80 pointer-events-none" />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-[#0070bc] via-blue-600 to-indigo-700 text-white flex items-center justify-center shadow-lg shadow-[#0070bc]/25 shrink-0 ring-4 ring-sky-50">
              <Trophy className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.2]" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-2xl font-black text-slate-800 tracking-tight">
                  Tracking Kinerja Tim Greige
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-sky-50 text-[#0070bc] border border-sky-200 uppercase tracking-wide">
                  5 Tahap Pekerjaan
                </span>
              </div>
              <p className="text-xs sm:text-sm font-semibold text-slate-500 mt-0.5">
                Rekap hasil kerja petugas Greige: Inspek, Mending, Final Inspek, Packing, dan Muat Barang.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={fetchReport}
              disabled={isLoading}
              className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={!report || isLoading}
              className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-sm shadow-emerald-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
        </div>

        {/* Preset Tanggal & Filter Grid */}
        <div className="pt-4 space-y-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider mr-1">
              Rentang Cepat:
            </span>
            {[
              { id: "today", label: "Hari Ini" },
              { id: "7d", label: "7 Hari Terakhir" },
              { id: "month", label: "Bulan Ini" },
              { id: "prev_month", label: "Bulan Lalu" },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id as any)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 text-xs font-bold text-slate-700 hover:text-[#0070bc] transition-all cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end">
            <div className="space-y-1.5">
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#0070bc]" />
                <span>Dari Tanggal</span>
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#0070bc] outline-none text-xs font-bold text-slate-800 w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-indigo-500" />
                <span>Sampai Tanggal</span>
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#0070bc] outline-none text-xs font-bold text-slate-800 w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-indigo-500" />
                <span>Mesin</span>
              </label>
              <div className="relative">
                <select
                  value={machineFilter}
                  onChange={(e) => setMachineFilter(e.target.value)}
                  className="h-10 pl-3.5 pr-8 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#0070bc] outline-none text-xs font-bold text-slate-800 w-full cursor-pointer appearance-none"
                >
                  <option value="ALL">-- Semua Mesin --</option>
                  {REGISTERED_MACHINES.map((mc) => (
                    <option key={mc} value={mc}>
                      Mesin {mc}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              </div>
            </div>

            <div className="space-y-1.5 relative" ref={workerDropdownRef}>
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#0070bc]" />
                <span>Cari Petugas</span>
              </label>
              <button
                type="button"
                onClick={() => setWorkerDropdownOpen((prev) => !prev)}
                className={`h-10 px-3.5 rounded-xl border bg-slate-50/70 hover:bg-white text-xs font-bold w-full flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  workerDropdownOpen
                    ? "border-[#0070bc] bg-white ring-2 ring-[#0070bc]/10"
                    : "border-slate-200"
                }`}
              >
                <span
                  className={`truncate ${
                    searchWorker === "ALL" ? "text-slate-600" : "text-slate-900"
                  }`}
                >
                  {searchWorker === "ALL" ? "-- Semua Petugas --" : searchWorker}
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  {searchWorker !== "ALL" && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectWorkerFromDropdown("ALL");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.stopPropagation();
                          handleSelectWorkerFromDropdown("ALL");
                        }
                      }}
                      className="p-0.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                      title="Reset petugas"
                    >
                      <X className="w-3.5 h-3.5" />
                    </span>
                  )}
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 transition-transform ${
                      workerDropdownOpen ? "rotate-180 text-[#0070bc]" : ""
                    }`}
                  />
                </span>
              </button>

              {workerDropdownOpen && (
                <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 bg-white rounded-xl border border-slate-200 shadow-xl shadow-slate-900/10 overflow-hidden">
                  <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        ref={workerSearchInputRef}
                        type="text"
                        value={workerDropdownQuery}
                        onChange={(e) => setWorkerDropdownQuery(e.target.value)}
                        placeholder="Ketik nama petugas..."
                        className="h-9 w-full pl-8 pr-7 rounded-lg border border-slate-200 bg-white focus:border-[#0070bc] outline-none text-xs font-bold text-slate-800"
                      />
                      {workerDropdownQuery && (
                        <button
                          type="button"
                          onClick={() => setWorkerDropdownQuery("")}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-60 overflow-y-auto py-1">
                    {!workerDropdownQuery.trim() && (
                      <button
                        type="button"
                        onClick={() => handleSelectWorkerFromDropdown("ALL")}
                        className={`w-full px-3 py-2 text-left text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          searchWorker === "ALL"
                            ? "bg-sky-50 text-[#0070bc]"
                            : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Check
                            className={`w-3.5 h-3.5 ${
                              searchWorker === "ALL" ? "opacity-100" : "opacity-0"
                            }`}
                          />
                          <span>-- Semua Petugas --</span>
                        </span>
                        <span className="text-[10px] font-bold text-slate-400">
                          {report?.workers.length || 0} org
                        </span>
                      </button>
                    )}

                    {workerDropdownOptions.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs font-semibold text-slate-400">
                        Petugas tidak ditemukan.
                      </div>
                    ) : (
                      workerDropdownOptions.map((w) => {
                        const isSelected = searchWorker === w.name;
                        return (
                          <button
                            key={w.name}
                            type="button"
                            onClick={() => handleSelectWorkerFromDropdown(w.name)}
                            className={`w-full px-3 py-2 text-left text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-sky-50 text-[#0070bc]"
                                : "text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <Check
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  isSelected ? "opacity-100" : "opacity-0"
                                }`}
                              />
                              <span className="truncate">{w.name}</span>
                              {!w.isStandardTeam && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[9px] font-bold shrink-0">
                                  Tambahan
                                </span>
                              )}
                            </span>
                            <span className="text-[10px] font-extrabold text-slate-400 shrink-0">
                              {w.totalBatches} akt
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 5 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white/95 p-4 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-[#0070bc] shrink-0">
            <ClipboardCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">
              1. Total Inspek
            </p>
            <h3 className="text-xl font-black text-slate-800">
              {report ? report.totals.inspek.batches : 0}{" "}
              <span className="text-xs font-semibold text-slate-400">Pot</span>
            </h3>
            <p className="text-[10.5px] font-semibold text-slate-500 truncate">
              {report ? `${report.totals.inspek.panels} Pnl • ${report.totals.inspek.beratKg.toFixed(1)} Kg` : "-"}
            </p>
          </div>
        </div>

        <div className="bg-white/95 p-4 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600 shrink-0">
            <Scissors className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">
              2. Total Mending
            </p>
            <h3 className="text-xl font-black text-slate-800">
              {report ? report.totals.mending.batches : 0}{" "}
              <span className="text-xs font-semibold text-slate-400">Pot</span>
            </h3>
            <p className="text-[10.5px] font-semibold text-slate-500 truncate">
              {report
                ? `${report.totals.mending.panels} Pnl • ${formatDurationHuman(report.totals.mending.durationSec)}`
                : "-"}
            </p>
          </div>
        </div>

        <div className="bg-white/95 p-4 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">
              3. Total Final Inspek
            </p>
            <h3 className="text-xl font-black text-slate-800">
              {report ? report.totals.final.batches : 0}{" "}
              <span className="text-xs font-semibold text-slate-400">Pot</span>
            </h3>
            <p className="text-[10.5px] font-semibold text-slate-500 truncate">
              {report ? `${report.totals.final.panels} Pnl • ${report.totals.final.beratKg.toFixed(1)} Kg` : "-"}
            </p>
          </div>
        </div>

        <div className="bg-white/95 p-4 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-teal-50 border border-teal-100 flex items-center justify-center text-teal-600 shrink-0">
            <Package className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">
              4. Total Packing
            </p>
            <h3 className="text-xl font-black text-slate-800">
              {report ? report.totals.packing.batches : 0}{" "}
              <span className="text-xs font-semibold text-slate-400">
                Pot ({report?.totals.packing.sessions || 0} Sesi)
              </span>
            </h3>
            <p className="text-[10.5px] font-semibold text-slate-500 truncate">
              {report
                ? `${report.totals.packing.beratKg.toFixed(1)} Kg • ${formatDurationHuman(report.totals.packing.durationSec)}`
                : "-"}
            </p>
          </div>
        </div>

        <div className="bg-white/95 p-4 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
            <Truck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">
              5. Total Muat Barang
            </p>
            <h3 className="text-xl font-black text-slate-800">
              {report ? report.totals.muat.batches : 0}{" "}
              <span className="text-xs font-semibold text-slate-400">
                Pot ({report?.totals.muat.sessions || 0} Kirim)
              </span>
            </h3>
            <p className="text-[10.5px] font-semibold text-slate-500 truncate">
              {report ? `${report.totals.muat.panels} Pnl • ${report.totals.muat.beratKg.toFixed(1)} Kg` : "-"}
            </p>
          </div>
        </div>
      </div>

      {/* Tabel Rekap Kinerja Per Petugas */}
      <div className="bg-white/95 backdrop-blur-sm p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 mb-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0070bc]" />
            <h2 className="text-sm sm:text-base font-black text-slate-800">
              Rekap Pengerjaan Per Petugas Greige
            </h2>
          </div>
          <p className="text-[11px] font-medium text-slate-500">
            Klik baris petugas untuk memfilter rincian pekerjaan di bawah.
          </p>
        </div>

        {isLoading ? (
          <div className="py-14 flex flex-col items-center justify-center gap-3 text-slate-400">
            <Loader2 className="w-7 h-7 animate-spin text-[#0070bc]" />
            <p className="text-xs font-bold">Menghitung hasil pengerjaan Tim Greige...</p>
          </div>
        ) : filteredWorkers.length === 0 ? (
          <div className="py-12 text-center text-xs font-bold text-slate-400">
            Tidak ada nama petugas yang cocok dengan pencarian.
          </div>
        ) : (
          <div className="overflow-x-auto no-scrollbar rounded-xl border border-slate-200">
            <table className="w-full min-w-[860px] text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider w-10 text-center">
                    #
                  </th>
                  <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider">
                    Nama Petugas
                  </th>
                  <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider text-[#0070bc]">
                    Inspek
                  </th>
                  <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider text-amber-700">
                    Mending
                  </th>
                  <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider text-indigo-700">
                    Final Inspek
                  </th>
                  <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider text-teal-700">
                    Packing
                  </th>
                  <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider text-emerald-700">
                    Muat Barang
                  </th>
                  <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider text-right">
                    Total Aktivitas
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredWorkers.map((w, idx) => {
                  const isActiveWorker = selectedWorker === w.name;
                  const pct = Math.round((w.totalBatches / maxWorkerBatches) * 100);
                  return (
                    <tr
                      key={w.name}
                      onClick={() =>
                        setSelectedWorker((prev) => (prev === w.name ? "ALL" : w.name))
                      }
                      className={`cursor-pointer transition-colors ${
                        isActiveWorker
                          ? "bg-sky-50/90 hover:bg-sky-50"
                          : "hover:bg-slate-50/80"
                      }`}
                    >
                      <td className="py-3 px-3.5 text-center font-black text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-3.5">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-8 h-8 rounded-xl font-black text-xs flex items-center justify-center shrink-0 ${
                              isActiveWorker
                                ? "bg-[#0070bc] text-white"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {w.name.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="font-black text-slate-800 text-xs sm:text-sm flex items-center gap-1.5">
                              <span>{w.name}</span>
                              {!w.isStandardTeam && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[9.5px] font-bold">
                                  Tambahan
                                </span>
                              )}
                            </div>
                            <div className="w-24 h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1">
                              <div
                                className="h-full bg-gradient-to-r from-[#0070bc] to-emerald-500 rounded-full"
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3.5">
                        {renderStageCell(w.inspek, "kg", "text-[#0070bc]")}
                      </td>
                      <td className="py-3 px-3.5">
                        {renderStageCell(w.mending, "panel", "text-amber-700")}
                      </td>
                      <td className="py-3 px-3.5">
                        {renderStageCell(w.final, "kg", "text-indigo-700")}
                      </td>
                      <td className="py-3 px-3.5">
                        {renderStageCell(w.packing, "session", "text-teal-700")}
                      </td>
                      <td className="py-3 px-3.5">
                        {renderStageCell(w.muat, "kg", "text-emerald-700")}
                      </td>
                      <td className="py-3 px-3.5 text-right">
                        <div className="inline-flex flex-col items-end">
                          <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-black text-xs">
                            {w.totalBatches} Pengerjaan
                          </span>
                          {w.totalDurationSec > 0 && (
                            <span className="text-[10.5px] font-semibold text-slate-500 mt-1 inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {formatDurationHuman(w.totalDurationSec)}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rincian Pekerjaan Per Tahap */}
      <div className="bg-white/95 backdrop-blur-sm p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2 flex-wrap">
            <ListChecks className="w-4 h-4 text-[#0070bc]" />
            <h2 className="text-sm sm:text-base font-black text-slate-800">
              Rincian Log Pengerjaan
            </h2>
            {selectedWorker !== "ALL" && (
              <span className="px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200 text-[#0070bc] text-xs font-black inline-flex items-center gap-1.5">
                <span>Petugas: {selectedWorker}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedWorker("ALL");
                    setSearchWorker("ALL");
                  }}
                  className="hover:text-rose-600 cursor-pointer"
                  title="Tampilkan semua petugas"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            )}
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-bold">
              {filteredActivities.length} Aktivitas
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sub-tab Stage Filter */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/80 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setActivityStageFilter("ALL")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black cursor-pointer whitespace-nowrap transition-all ${
                  activityStageFilter === "ALL"
                    ? "bg-white text-slate-800 shadow-xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                Semua
              </button>
              {(["inspek", "mending", "final", "packing", "muat"] as GreigeStageKey[]).map(
                (st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setActivityStageFilter(st)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black cursor-pointer whitespace-nowrap transition-all ${
                      activityStageFilter === st
                        ? STAGE_META[st].activeBg
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {STAGE_META[st].label}
                  </button>
                )
              )}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={activitySearch}
                onChange={(e) => setActivitySearch(e.target.value)}
                placeholder="Cari desain, pot, mesin, SJ..."
                className="h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#0070bc] outline-none text-xs font-bold text-slate-800 w-full"
              />
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="py-10 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#0070bc]" />
          </div>
        ) : filteredActivities.length === 0 ? (
          <div className="py-12 text-center bg-slate-50/60 rounded-2xl border border-dashed border-slate-200 text-xs font-bold text-slate-500">
            Belum ada aktivitas pengerjaan pada filter yang dipilih.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto no-scrollbar rounded-xl border border-slate-200">
              <table className="w-full min-w-[820px] text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                      Tanggal
                    </th>
                    <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                      Tahap
                    </th>
                    <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                      Petugas
                    </th>
                    <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                      Mesin / Potongan
                    </th>
                    <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                      Desain
                    </th>
                    <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                      Ukuran / Berat
                    </th>
                    <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                      Waktu / Keterangan
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 font-semibold">
                  {paginatedActivities.map((act) => (
                  <tr key={act.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {act.tanggal || "-"}
                    </td>
                    <td className="py-2.5 px-3.5">
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10.5px] font-black whitespace-nowrap ${STAGE_META[act.stage].badgeClass}`}
                      >
                        {act.stageLabel}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <div className="font-extrabold text-slate-800">{act.workerName}</div>
                      {act.coWorkers.length > 0 && (
                        <div className="text-[10px] text-slate-400">
                          + {act.coWorkers.join(", ")}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 bg-slate-900 text-sky-300 font-black rounded-md text-[11px]">
                          {act.nomorMc}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-black text-[11px]">
                          Ke-{act.potonganKe}
                        </span>
                        {act.pcsIndex > 1 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-black text-[10px]">
                            #{act.pcsIndex}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3.5 font-extrabold text-slate-800">
                      {act.designId}
                    </td>
                    <td className="py-2.5 px-3.5 whitespace-nowrap">
                      {act.panels > 0 ? `${act.panels} Pnl` : "-"}
                      {act.beratKg > 0 ? ` • ${act.beratKg.toFixed(1)} Kg` : ""}
                    </td>
                    <td className="py-2.5 px-3.5 text-[11px] text-slate-500">
                      {act.stage === "muat" ? (
                        <div>
                          <span className="font-bold text-emerald-700">
                            {act.noSuratJalan ? `SJ: ${act.noSuratJalan}` : "Muat / Kirim"}
                          </span>
                          {act.note && <span className="ml-1.5">• {act.note}</span>}
                        </div>
                      ) : (
                        <div>
                          {act.startTime && act.finishTime
                            ? `${act.startTime} - ${act.finishTime}`
                            : ""}
                          {act.durationSec > 0 && (
                            <span className="ml-1.5 font-bold text-slate-700">
                              ({formatDurationHuman(act.durationSec)})
                            </span>
                          )}
                          {act.note && <span className="ml-1.5 italic">• {act.note}</span>}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>

            {/* Pagination Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <p className="text-xs font-semibold text-slate-500">
                Menampilkan{" "}
                <strong className="text-slate-800">
                  {pageStartIdx + 1} - {pageEndIdx}
                </strong>{" "}
                dari{" "}
                <strong className="text-slate-800">{filteredActivities.length}</strong>{" "}
                aktivitas
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <select
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    className="h-9 pl-3 pr-7 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 cursor-pointer appearance-none focus:border-[#0070bc] outline-none"
                  >
                    {[10, 15, 25, 50, 100].map((size) => (
                      <option key={size} value={size}>
                        {size} / hal
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 w-3.5 h-3.5" />
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={safeCurrentPage <= 1}
                    className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-extrabold text-slate-700 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    Prev
                  </button>

                  <span className="h-9 px-3 rounded-xl bg-slate-100 text-xs font-black text-slate-700 flex items-center whitespace-nowrap">
                    {safeCurrentPage} / {totalPages}
                  </span>

                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    disabled={safeCurrentPage >= totalPages}
                    className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-extrabold text-slate-700 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
