"use client";

import React, { useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { searchEmployeeHistory, markPotonganAsCut } from "@/actions/employee-actions";
import { cancelMechanicDowntime } from "@/actions/mechanic-actions";
import { deleteProductionBatch } from "@/actions/shift-performance-actions";
import { updateMachineStopDuration } from "@/actions/status-actions";
import CompactHeaderCard from "@/components/forms/CompactHeaderCard";
import { Loader2, ArrowLeft, Clock, AlertCircle, Timer, Wrench, ChevronRight, Printer, Scissors, CheckCircle, X, Trash2, RefreshCw, AlertOctagon } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { parseAsWibDate, getShiftName, getRemainingShiftSeconds, formatDurationSmart } from "@/lib/shift-utils";
import PanelHistoryTable from "./components/PanelHistoryTable";
import MeterHistoryTable from "./components/MeterHistoryTable";
import PrintableProductionReport from "@/components/reports/PrintableProductionReport";
import {
  findLocalSimulatedBatch,
  readFinalizedSimulatedBatches,
  LOCAL_SIM_ACTIVE_KEY,
  LOCAL_SIM_FINALIZED_KEY,
} from "@/lib/local-sim-block";

function HistoryDetailContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const nomor_mc = searchParams.get("mc");
  const design_id = searchParams.get("design");
  const potongan_ke = searchParams.get("potongan");
  const tgl = searchParams.get("tgl");
  const batchId = searchParams.get("batchId");

  const [detailData, setDetailData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [deletingHeaderId, setDeletingHeaderId] = useState<string | null>(null);

  const isKepalaShiftOrAdmin = Boolean(
    user && ["kepala_shift", "admin", "superadmin", "manager"].includes(user.role)
  );

  const handleDeleteSpecialDowntime = async (headerId: string, timeStr: string, pj: string) => {
    if (detailData?.is_simulated_local) {
      alert("Baris ini adalah data Simulasi Lokal. Gunakan tombol 'Hapus Laporan' di atas atau 'Hapus Simulasi' di halaman Riwayat.");
      return;
    }
    if (!isKepalaShiftOrAdmin) {
      alert("Hanya Kepala Shift atau Admin yang berhak menghapus Laporan Downtime Khusus.");
      return;
    }
    const confirmMsg = `Apakah Kepala Shift yakin ingin menghapus Laporan Downtime Khusus (${timeStr} - ${pj})?\n\nData downtime ini akan dihapus permanen dan total waktu operasional mesin akan disesuaikan otomatis.`;
    if (!window.confirm(confirmMsg)) return;

    try {
      setDeletingHeaderId(headerId);
      const res = await cancelMechanicDowntime(headerId);
      if (res && res.success) {
        await fetchDetail();
      } else {
        alert("Gagal menghapus: " + (res?.error || "Terjadi kesalahan saat menghapus data."));
      }
    } catch (err: any) {
      alert("Terjadi kesalahan saat menghapus: " + (err?.message || err));
    } finally {
      setDeletingHeaderId(null);
    }
  };

  const [isDeletingBatch, setIsDeletingBatch] = useState(false);

  const handleDeleteWholeBatch = async () => {
    if (!detailData) return;
    if (detailData.is_simulated_local) {
      if (!window.confirm("Hapus data simulasi lokal ini dari preview browser?")) return;
      try {
        if (String(detailData.batch_id || "").startsWith("sim_active_")) {
          localStorage.removeItem(LOCAL_SIM_ACTIVE_KEY);
        } else {
          const remaining = readFinalizedSimulatedBatches().filter(
            (b: any) => b?.batch_id !== detailData.batch_id
          );
          localStorage.setItem(LOCAL_SIM_FINALIZED_KEY, JSON.stringify(remaining));
        }
      } catch {}
      router.push("/history");
      return;
    }

    const isStop = Boolean(detailData.has_machine_stop || (detailData.total_panels === 0 && detailData.total_meter === 0));
    const potText = detailData.potongan_ke ? `Potongan Ke-${detailData.potongan_ke}` : `(Tanpa Nomor Potongan)`;
    const confirmMsg = isStop
      ? `Apakah Anda yakin ingin menghapus Laporan Mesin Mati pada Mesin ${detailData.nomor_mc} ${potText}?\n\nData laporan ini akan dihapus permanen dari riwayat.`
      : `Apakah Anda yakin ingin menghapus seluruh data produksi Mesin ${detailData.nomor_mc} ${potText}?`;

    if (!window.confirm(confirmMsg)) return;

    try {
      setIsDeletingBatch(true);
      const res = await deleteProductionBatch({
        nomor_mc: detailData.nomor_mc,
        design_id: detailData.design_id,
        potongan_ke: detailData.potongan_ke,
        headerIds: (detailData.panels || []).map((p: any) => p.id || p.header_id).filter(Boolean),
      });

      if (res && res.success) {
        alert("Laporan berhasil dihapus.");
        router.push("/history");
      } else {
        alert("Gagal menghapus: " + (res?.error || "Terjadi kesalahan saat menghapus data."));
      }
    } catch (err: any) {
      alert("Terjadi kesalahan: " + (err?.message || err));
    } finally {
      setIsDeletingBatch(false);
    }
  };

  // Tandai Potong Kain Modal State
  const [isMarkCutModalOpen, setIsMarkCutModalOpen] = useState(false);
  const [markCutDate, setMarkCutDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [isSubmittingMarkCut, setIsSubmittingMarkCut] = useState(false);
  const [markCutError, setMarkCutError] = useState<string | null>(null);

  // Edit Durasi Mesin Mati Modal State
  const [isEditDurationModalOpen, setIsEditDurationModalOpen] = useState(false);
  const [editDurationHours, setEditDurationHours] = useState(8);
  const [editDurationMinutes, setEditDurationMinutes] = useState(0);
  const [isUpdatingDuration, setIsUpdatingDuration] = useState(false);

  const handleUpdateDuration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailData?.panels || detailData.panels.length === 0) return;
    const headerIds = detailData.panels.map((p: any) => p.id || p.header_id).filter(Boolean);
    const durasiDetik = Math.max(60, (Math.max(0, editDurationHours) * 3600) + (Math.max(0, editDurationMinutes) * 60));

    try {
      setIsUpdatingDuration(true);
      const res = await updateMachineStopDuration({
        headerIds,
        durasiDetik,
      });

      if (res && res.success) {
        setIsEditDurationModalOpen(false);
        await fetchDetail();
      } else {
        alert("Gagal memperbarui durasi: " + (res?.error || "Terjadi kesalahan"));
      }
    } catch (err: any) {
      alert("Terjadi kesalahan: " + (err?.message || err));
    } finally {
      setIsUpdatingDuration(false);
    }
  };

  const fetchDetail = React.useCallback(async () => {
    const cleanPotongan = potongan_ke ? potongan_ke.trim() : "";
    if (!nomor_mc || (!cleanPotongan && !tgl && !batchId)) {
      setErrorMsg("Parameter tidak lengkap.");
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      // Cek data simulasi lokal terlebih dahulu jika batchId berawalan sim_
      if (batchId?.startsWith("sim_")) {
        const simBatch = findLocalSimulatedBatch(batchId, nomor_mc, cleanPotongan);
        if (simBatch) {
          setDetailData(simBatch);
          setIsLoading(false);
          return;
        }
      }

      const res = await searchEmployeeHistory({
        nomor_mc: nomor_mc,
        design_id: design_id || undefined,
        potongan_ke: cleanPotongan || undefined,
        date: !cleanPotongan && tgl ? tgl : undefined,
        includeDetails: true,
      });

      if (res.success && res.data && res.data.length > 0) {
        let batch = null;
        if (batchId) {
          batch = res.data.find((b: any) => b.batch_id === batchId);
        }
        if (!batch && cleanPotongan) {
          batch = res.data.find(
            (b: any) =>
              String(b.nomor_mc || "").trim().toUpperCase() === String(nomor_mc || "").trim().toUpperCase() &&
              b.potongan_ke == cleanPotongan
          );
        }
        if (!batch && !cleanPotongan) {
          batch = res.data.find(
            (b: any) =>
              String(b.nomor_mc || "").trim().toUpperCase() === String(nomor_mc || "").trim().toUpperCase() &&
              !b.potongan_ke &&
              (!design_id || String(b.design_id || "").trim().toUpperCase() === String(design_id).trim().toUpperCase())
          );
        }

        if (batch) {
          setDetailData(batch);
        } else {
          setDetailData(res.data[0]);
        }
      } else {
        const fallbackSim = findLocalSimulatedBatch(batchId, nomor_mc, cleanPotongan);
        if (fallbackSim) {
          setDetailData(fallbackSim);
        } else {
          setErrorMsg("Data tidak ditemukan.");
        }
      }
    } catch (err: any) {
      setErrorMsg("Terjadi kesalahan jaringan.");
    } finally {
      setIsLoading(false);
    }
  }, [nomor_mc, design_id, potongan_ke, tgl, batchId]);

  useEffect(() => {
    fetchDetail();
  }, [fetchDetail, tgl]);

  const formatDurationNice = (totalSec: number | string) =>
    formatDurationSmart(totalSec, { zeroText: "0 Dtk" });

  // Kalkulasi Waktu Jalan Mesin (Net Running Time):
  // (Waktu Input Terakhir - Waktu Input Awal) - Total Downtime
  const operationalStats = React.useMemo(() => {
    if (!detailData?.panels || detailData.panels.length === 0) return null;

    const validPanels = detailData.panels.filter(
      (p: any) => p.tanggal_jam || p.created_at || p.tgl
    );
    if (validPanels.length === 0) return null;

    const sorted = [...validPanels].sort((a: any, b: any) => {
      const tA = new Date(a.tanggal_jam || a.created_at || a.tgl).getTime();
      const tB = new Date(b.tanggal_jam || b.created_at || b.tgl).getTime();
      return tA - tB;
    });

    const firstPanel = sorted[0];
    const lastPanel = sorted[sorted.length - 1];

    const startTime = new Date(firstPanel.tanggal_jam || firstPanel.created_at || firstPanel.tgl);
    const endTime = new Date(lastPanel.tanggal_jam || lastPanel.created_at || lastPanel.tgl);
    const grossSeconds = Math.max(0, Math.floor((endTime.getTime() - startTime.getTime()) / 1000));

    let downtimeSeconds = Math.max(0, Number(detailData.total_downtime_detik) || 0);
    if (downtimeSeconds === 0) {
      const seenHeaders = new Set<string>();
      sorted.forEach((p: any) => {
        const hId = String(p.id || p.header_id || "");
        if (hId && seenHeaders.has(hId)) return;
        if (hId) seenHeaders.add(hId);

        let dtEvts = [];
        try {
          dtEvts = typeof p.downtime_events === "string" ? JSON.parse(p.downtime_events) : (p.downtime_events || []);
        } catch (e) {
          dtEvts = [];
        }
        if (Array.isArray(dtEvts)) {
          dtEvts.forEach((ev: any) => {
            downtimeSeconds += (Number(ev.duration || ev.durasiDetik || ev.durasi_detik) || 0);
          });
        }
        if (p.total_downtime_detik && Number(p.total_downtime_detik) > 0) {
          downtimeSeconds += Number(p.total_downtime_detik);
        }
      });
    }

    const isStopBatch = Boolean(
      detailData.has_machine_stop ||
      (detailData.total_panels === 0 && detailData.total_meter === 0 && detailData.machine_stop_reason)
    );

    const formatTimeOnly = (d: Date) => {
      try {
        return new Intl.DateTimeFormat("id-ID", {
          timeZone: "Asia/Jakarta",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(d).replace(".", ":");
      } catch (e) {
        return "-";
      }
    };

    if (isStopBatch) {
      // Mesin mati / berhenti total: Waktu jalan mesin 0 dtk, downtime adalah durasi berhentinya
      if (downtimeSeconds === 0) {
        const remSec = getRemainingShiftSeconds(startTime);
        downtimeSeconds = remSec > 0 ? remSec : 28800;
      }
      return {
        grossSeconds: downtimeSeconds,
        startTimeStr: formatTimeOnly(startTime),
        downtimeSeconds,
        runningSeconds: 0,
        hasMultiplePanels: true,
        isStopBatch: true,
      };
    }

    const runningSeconds = Math.max(0, grossSeconds - downtimeSeconds);

    return {
      grossSeconds,
      startTimeStr: formatTimeOnly(startTime),
      downtimeSeconds,
      runningSeconds,
      hasMultiplePanels: sorted.length > 1 && grossSeconds > 0,
      isStopBatch: false,
    };
  }, [detailData]);

  if (isLoading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[60vh]">
        <Loader2 className="w-10 h-10 animate-spin text-[#0070bc] mb-4" />
        <span className="text-slate-500 font-medium">Memuat Detail...</span>
      </div>
    );
  }

  if (errorMsg || !detailData) {
    return (
      <div className="flex-1 p-6 sm:p-10 flex flex-col items-center justify-center min-h-[60vh]">
        <AlertCircle className="w-12 h-12 text-red-400 mb-4" />
        <h3 className="text-lg font-bold text-slate-800">{errorMsg || "Data tidak ditemukan."}</h3>
        <button
          onClick={() => router.back()}
          className="mt-6 flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-sm font-bold text-slate-600 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Kembali
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 w-full min-w-0 animate-fadeIn">
      {/* Header Nav */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 sm:mb-6 no-print">
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              if (typeof window !== "undefined" && window.history.length > 1) {
                router.back();
              } else {
                router.push("/history");
              }
            }}
            className="h-9 w-9 shrink-0 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-500 flex items-center justify-center transition-colors shadow-sm cursor-pointer"
            title="Kembali ke halaman sebelumnya"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-1.5 text-xs text-slate-400 font-semibold truncate">
            <span
              className="hover:text-[#0070bc] cursor-pointer transition-colors"
              onClick={() => {
                if (typeof window !== "undefined" && window.history.length > 1) {
                  router.back();
                } else {
                  router.push("/history");
                }
              }}
            >Riwayat</span>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span className="text-slate-700 font-black truncate">Detail Laporan</span>
          </div>
        </div>

        {/* Action Buttons: 2 equal columns on mobile for perfect balance */}
        <div className="grid grid-cols-2 gap-2 w-full sm:flex sm:w-auto sm:items-center">
          {(!detailData?.panels?.some((p: any) =>
            String(p.panel_no || "").toUpperCase().includes("BS AKHIR") ||
            String(p.panel_no || "").toUpperCase() === "BS AKHIR"
          )) && (
              <button
                type="button"
                onClick={() => {
                  setMarkCutDate(detailData?.tgl || new Date().toISOString().split("T")[0]);
                  setMarkCutError(null);
                  setIsMarkCutModalOpen(true);
                }}
                className="h-9 sm:h-9.5 px-3 sm:px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-all shadow-xs flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95 whitespace-nowrap"
                title="Tandai Selesai Potong & Buat BS Akhir"
              >
                <Scissors className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span>Tandai Potong Kain</span>
              </button>
            )}

          <button
            type="button"
            onClick={() => setIsPrintModalOpen(true)}
            className={`h-9 sm:h-9.5 px-3 sm:px-3.5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs transition-all shadow-xs flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95 whitespace-nowrap ${detailData?.panels?.some(
              (p: any) =>
                String(p.panel_no || "").toUpperCase().includes("BS AKHIR") ||
                String(p.panel_no || "").toUpperCase() === "BS AKHIR"
            )
              ? "col-span-2 sm:col-span-1"
              : ""
              }`}
            title="Cetak Laporan / Simpan PDF"
          >
            <Printer className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>Cetak Laporan</span>
          </button>

          {!(detailData?.has_machine_stop || (detailData?.total_panels === 0 && detailData?.total_meter === 0 && detailData?.machine_stop_reason)) &&
            ((detailData?.total_panels === 0 && detailData?.total_meter === 0) || isKepalaShiftOrAdmin) && (
              <button
                type="button"
                disabled={isDeletingBatch}
                onClick={handleDeleteWholeBatch}
                className="h-9 sm:h-9.5 px-3 sm:px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition-all shadow-xs flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95 whitespace-nowrap disabled:opacity-50"
                title="Hapus Laporan Ini"
              >
                {isDeletingBatch ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                )}
                <span>Hapus Laporan</span>
              </button>
            )}
        </div>
      </div>


      {detailData.is_simulated_local && (
        <div className="mb-4 px-4 py-2.5 rounded-2xl bg-violet-50 border border-violet-200 flex flex-wrap items-center justify-between gap-2 text-xs text-violet-900">
          <div className="flex items-center gap-2 font-bold">
            <span className="px-2 py-0.5 rounded-md bg-violet-600 text-white text-[10px] font-black uppercase">
              Simulasi Lokal
            </span>
            <span>
              {detailData.is_active_block
                ? "Status: Masih Diblok (Aktif). Klik UNBLOCK MESIN di /input untuk melihat hasil finalisasi."
                : "Status: Selesai (Hasil Unblock Simulasi) — Aman, hanya tersimpan di browser lokal."}
            </span>
          </div>
          <Link
            href="/input"
            className="px-3 py-1 rounded-xl bg-white hover:bg-violet-100 border border-violet-300 text-violet-800 font-extrabold text-[11px]"
          >
            Kembali ke /input
          </Link>
        </div>
      )}

      <CompactHeaderCard
        nomorMc={detailData.nomor_mc}
        shiftName={
          detailData.panels?.[0]?.groups?.nama_grup ||
          (detailData.panels?.[0]?.group_id === 1
            ? "A"
            : detailData.panels?.[0]?.group_id === 2
              ? "B"
              : detailData.panels?.[0]?.group_id === 3
                ? "C"
                : "-")
        }
        operatorName={detailData.operators_list}
        design={detailData.design_id}
        pcsCount={detailData.total_panels}
        panelPotongan={`- / ${detailData.potongan_ke || "-"}`}
        courseRpm={`${detailData.course || "-"} / ${detailData.rpm || "-"}`}
        noCustomer={detailData.no_customer || "-"}
        noOrder={detailData.no_order_barang || "-"}
        tanggalPotong={detailData.tanggal_potong || "-"}
        statusMatching={detailData.status_matching || "-"}
        pick={detailData.pick || "-"}
        benangDasar={detailData.jenis_benang_dasar || "-"}
        liner={detailData.liner || "-"}
        heavy={detailData.heavy || "-"}
        shadow={detailData.shadow || "-"}
        pinggiran={detailData.pinggiran || "-"}
        tanggalProduksi={(() => {
          let oldest = detailData.tanggal_jam || detailData.created_at || detailData.tgl;
          if (detailData.panels && Array.isArray(detailData.panels)) {
            detailData.panels.forEach((p: any) => {
              const ts = p.tanggal_jam || p.created_at || p.tgl;
              if (ts && (!oldest || String(ts).localeCompare(String(oldest)) < 0)) {
                oldest = ts;
              }
            });
          }
          return oldest || "-";
        })()}
        course={detailData.course}
        rpm={detailData.rpm}
        potonganKe={detailData.potongan_ke}
      />


      {/* Ringkasan Waktu Operasional Mesin (Sembunyikan jika murni Laporan Mesin Mati agar tidak duplikat) */}
      {operationalStats && !operationalStats.isStopBatch && (
        <div className="mb-4 grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-2.5">
          {/* 1. Waktu Jalan Mesin */}
          <div className="bg-emerald-50/80 border border-emerald-200/90 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 flex flex-col justify-center gap-0.5 min-w-0 shadow-2xs">
            <span className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-emerald-800 flex items-center gap-1.5 truncate">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
              <span className="truncate">Waktu Jalan Mesin</span>
            </span>
            <span className="text-sm sm:text-base font-black text-emerald-700 font-mono tracking-tight truncate">
              {operationalStats.isStopBatch
                ? "0 dtk (Mesin Berhenti)"
                : operationalStats.hasMultiplePanels
                  ? formatDurationNice(operationalStats.runningSeconds)
                  : "0 dtk"}
            </span>
          </div>

          {/* 2. Total Downtime */}
          <div className="bg-amber-50/80 border border-amber-200/90 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 flex flex-col justify-center gap-0.5 min-w-0 shadow-2xs">
            <span className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-amber-800 flex items-center gap-1.5 truncate">
              <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0"></span>
              <span className="truncate">Total Downtime</span>
            </span>
            <span className="text-sm sm:text-base font-black text-amber-700 font-mono tracking-tight truncate">
              {formatDurationNice(operationalStats.downtimeSeconds)}
            </span>
          </div>

          {/* 3. Total Rentang Waktu */}
          <div className="bg-slate-50 border border-slate-200/90 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 flex flex-col justify-center gap-0.5 min-w-0 shadow-2xs">
            <span className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-slate-600 flex items-center gap-1.5 truncate">
              <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="truncate">Total Rentang Waktu</span>
            </span>
            <span className="text-sm sm:text-base font-black text-slate-800 font-mono tracking-tight truncate">
              {operationalStats.isStopBatch
                ? formatDurationNice(operationalStats.grossSeconds)
                : operationalStats.hasMultiplePanels
                  ? formatDurationNice(operationalStats.grossSeconds)
                  : `0 Mnt (Mulai ${operationalStats.startTimeStr})`}
            </span>
          </div>
        </div>
      )}

      {/* Card Detail Laporan Mesin Berhenti — hanya tampil jika ada laporan BERHENTI eksplisit atau belum ada section Downtime Khusus */}
      {(() => {
        const allPanels = detailData.panels || [];
        const hasExplicitStopPanel = allPanels.some(
          (p: any) =>
            p.panel_no === "BERHENTI" ||
            (p.production_details && p.production_details.some((d: any) => d.indikator_stop))
        );
        const hasMechanicPanels = allPanels.some(
          (p: any) => p.panel_no === "Downtime Mekanik (Direct)"
        );
        const shouldShowStopCard =
          (hasExplicitStopPanel || !hasMechanicPanels) &&
          (detailData.has_machine_stop ||
            (detailData.total_panels === 0 && detailData.total_meter === 0 && detailData.machine_stop_reason));
        if (!shouldShowStopCard) return null;

        const stopPanels = allPanels.filter(
          (p: any) =>
            p.panel_no === "BERHENTI" ||
            (p.production_details && p.production_details.some((d: any) => d.indikator_stop))
        );
        const refStopPanels = stopPanels.length > 0 ? stopPanels : allPanels;

        const stopGroups = Array.from(
          new Set(
            refStopPanels
              .map((p: any) =>
                p.groups?.nama_grup ||
                (p.group_id === 1 ? "A" : p.group_id === 2 ? "B" : p.group_id === 3 ? "C" : null)
              )
              .filter(Boolean)
          )
        );
        const groupLabel =
          stopGroups.length >= 3
            ? "A, B, & C (Semua Shift)"
            : stopGroups.length > 0
              ? `Grup ${stopGroups.join(", ")}`
              : "-";

        const stopOperators = Array.from(
          new Set(
            refStopPanels
              .map((p: any) => p.operators?.nama_operator || (p.pic && String(p.pic).trim() !== "-" ? p.pic : null))
              .filter(Boolean)
          )
        );
        const operatorLabel =
          stopOperators.length > 0
            ? stopOperators.join(", ")
            : stopGroups.length >= 3
              ? "Semua Shift"
              : detailData.operators_list || "-";

        const rawWaktu = detailData.waktu_input_terakhir || "";
        let formattedWaktu = "-";
        if (rawWaktu) {
          try {
            const dt = parseAsWibDate(rawWaktu);
            if (!isNaN(dt.getTime())) {
              formattedWaktu =
                new Intl.DateTimeFormat("id-ID", {
                  timeZone: "Asia/Jakarta",
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                })
                  .format(dt)
                  .replace(".", ":") + " WIB";
            } else {
              formattedWaktu = String(rawWaktu).replace("T", " ").slice(0, 16) + " WIB";
            }
          } catch {
            formattedWaktu = String(rawWaktu).replace("T", " ").slice(0, 16) + " WIB";
          }
        }

        const cleanReason = String(detailData.machine_stop_reason || "Mesin Berhenti")
          .replace(/^[\s\-–—:]+/, "")
          .trim() || "Mesin Berhenti";

        const durasiLabel = formatDurationNice(operationalStats?.downtimeSeconds || 28800);

        return (
          <div className="mb-5 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden animate-fadeIn">
            {/* Header Bar */}
            <div className="px-4 sm:px-5 py-3.5 bg-rose-50/70 border-b border-rose-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-rose-100 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                  <AlertOctagon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-xs sm:text-sm font-black text-slate-800 tracking-tight">
                      Laporan Mesin Berhenti
                    </h3>
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold">
                      {detailData.total_panels === 0 && detailData.total_meter === 0
                        ? "0 Produksi Kain"
                        : "Catatan Mesin Berhenti"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons (Quiet & Clear) */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const curSec = operationalStats?.downtimeSeconds || 28800;
                    setEditDurationHours(Math.floor(curSec / 3600));
                    setEditDurationMinutes(Math.floor((curSec % 3600) / 60));
                    setIsEditDurationModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white hover:bg-amber-50 text-slate-700 hover:text-amber-700 border border-slate-200 hover:border-amber-300 font-bold text-xs transition-colors cursor-pointer"
                  title="Ubah Durasi Berhenti Mesin"
                >
                  <Clock className="w-3.5 h-3.5 text-amber-500" />
                  <span>Ubah Durasi</span>
                </button>
                <button
                  type="button"
                  disabled={isDeletingBatch}
                  onClick={handleDeleteWholeBatch}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 hover:border-rose-600 font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
                  title="Hapus Laporan Mesin Mati Ini"
                >
                  {isDeletingBatch ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>Hapus</span>
                </button>
              </div>
            </div>

            {/* Body: Alasan Berhenti */}
            <div className="px-4 sm:px-5 py-4 border-b border-slate-100">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Alasan / Kendala Berhenti
                </span>
                {detailData.machine_stop_category && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold">
                    Kategori Kode {detailData.machine_stop_category}
                  </span>
                )}
              </div>
              <p className="text-sm sm:text-base font-bold text-slate-800 leading-snug">
                {cleanReason}
              </p>
            </div>

            {/* Footer: 4-Column Structured Metadata Grid (2x2 mobile, 4-col tablet/desktop) */}
            <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-100 bg-slate-50/50">
              <div className="px-4 sm:px-5 py-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Waktu Lapor
                </div>
                <div className="text-xs sm:text-sm font-bold text-slate-800 mt-0.5">
                  {formattedWaktu}
                </div>
              </div>
              <div className="px-4 sm:px-5 py-3 border-l border-slate-100 md:border-l-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Group / Shift
                </div>
                <div className="text-xs sm:text-sm font-bold text-slate-800 mt-0.5">
                  {groupLabel}
                </div>
              </div>
              <div className="px-4 sm:px-5 py-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Operator
                </div>
                <div className="text-xs sm:text-sm font-bold text-slate-800 mt-0.5">
                  {operatorLabel}
                </div>
              </div>
              <div className="px-4 sm:px-5 py-3 border-l border-slate-100 md:border-l-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Durasi Berhenti
                </div>
                <div className="text-xs sm:text-sm font-black text-amber-600 mt-0.5">
                  {durasiLabel}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Laporan Produksi Table */}
      <div className="pb-4">
        {(() => {
          // Group panels by pcs
          const pcsGroups: { [key: string]: any[] } = {};

          // Deduplicate by panel.id
          const uniqueById = new Map();
          (detailData.panels || []).forEach((panel: any) => {
            if (!uniqueById.has(panel.id)) {
              uniqueById.set(panel.id, { ...panel, production_details: [...(panel.production_details || [])] });
            }
          });

          // Deduplicate by panel_no for non-METERAN
          const deduplicatedPanels = Array.from(uniqueById.values());
          const finalPanels: any[] = [];
          const seenPanelNo = new Map<string, any>();

          deduplicatedPanels.forEach((panel: any) => {
            if (
              panel.panel_no === "METERAN" ||
              panel.panel_no === "Downtime Mekanik (Direct)" ||
              panel.panel_no === "BERHENTI" ||
              panel.pcs === 0 ||
              panel.pcs === "0"
            ) {
              finalPanels.push(panel);
            } else {
              const key = panel.panel_no;
              const existing = seenPanelNo.get(key);
              if (existing) {
                // Merge production details
                existing.production_details.push(...(panel.production_details || []));

                // Merge downtime events
                let existingDt: any[] = [];
                try {
                  const parsed = typeof existing.downtime_events === 'string' ? JSON.parse(existing.downtime_events) : existing.downtime_events;
                  existingDt = Array.isArray(parsed) ? parsed : [];
                } catch (e) {
                  existingDt = [];
                }
                let newDt: any[] = [];
                try {
                  const parsed = typeof panel.downtime_events === 'string' ? JSON.parse(panel.downtime_events) : panel.downtime_events;
                  newDt = Array.isArray(parsed) ? parsed : [];
                } catch (e) {
                  newDt = [];
                }
                existing.downtime_events = [...existingDt, ...newDt];

                // Update total PCS if the new one has more PCS
                const existingPcs = parseInt(existing.pcs || "1");
                const newPcs = parseInt(panel.pcs || "1");
                if (newPcs > existingPcs) existing.pcs = newPcs.toString();
              } else {
                seenPanelNo.set(key, panel);
              }
            }
          });

          finalPanels.push(...Array.from(seenPanelNo.values()));

          // Group finalPanels by operator to find the oldest panel ID for each operator
          const oldestPanelIdByOperator = new Map<string, string>();
          const sortedByTime = [...finalPanels].sort((a, b) => String(a.tanggal_jam || "").localeCompare(String(b.tanggal_jam || "")));
          sortedByTime.forEach((p: any) => {
            const opr = p.operators?.nama_operator || p.pic || p.created_by_name || "";
            const grp = p.groups?.nama_grup || "";
            const operatorStr = (grp ? `(${grp}) ` : '') + opr;
            if (!oldestPanelIdByOperator.has(operatorStr)) {
              oldestPanelIdByOperator.set(operatorStr, p.id);
            }
          });

          // Dapatkan jumlah max PCS pada potongan ini agar counter meter mesin didistribusikan ke seluruh PCS
          let maxBatchPcs = 1;
          finalPanels.forEach((p: any) => {
            const pPcs = parseInt(p.pcs || "1");
            if (pPcs > maxBatchPcs) maxBatchPcs = pPcs;
            if (p.production_details && Array.isArray(p.production_details)) {
              p.production_details.forEach((d: any) => {
                const dPcs = d.pcs_index ? parseInt(d.pcs_index) : 1;
                if (dPcs > maxBatchPcs) maxBatchPcs = dPcs;
              });
            }
          });

          finalPanels.forEach((panel: any) => {
            if (panel.panel_no === "Downtime Mekanik (Direct)" || panel.panel_no === "BERHENTI" || panel.pcs === 0 || panel.pcs === "0") {
              return;
            }
            const isMeterInput = panel.panel_no === "METERAN";
            const totalPcs = isMeterInput ? Math.max(maxBatchPcs, parseInt(panel.pcs ?? "1")) : parseInt(panel.pcs ?? "1");
            for (let i = 1; i <= totalPcs; i++) {
              const pcsKey = i.toString();
              if (!pcsGroups[pcsKey]) pcsGroups[pcsKey] = [];

              const panelClone = { ...panel };

              let dtEvents: any[] = [];
              try {
                if (typeof panelClone.downtime_events === 'string') {
                  const parsed = JSON.parse(panelClone.downtime_events);
                  dtEvents = Array.isArray(parsed) ? parsed : [];
                } else if (Array.isArray(panelClone.downtime_events)) {
                  dtEvents = panelClone.downtime_events;
                }
              } catch (e) {
                dtEvents = [];
              }

              const matchedEvents = dtEvents.filter(
                (e: any) =>
                  !e.pcsKe ||
                  e.pcsKe === "Semua" ||
                  e.pcsKe.split(",").map((x: any) => x.trim()).includes(pcsKey)
              );

              let hasDetails = false;
              if (panelClone.production_details) {
                const filteredDetails = panelClone.production_details.filter((d: any) => {
                  const pIndex = d.pcs_index ? parseInt(d.pcs_index) : 1;
                  return pIndex === i;
                });
                const hasErrors = filteredDetails.some((d: any) => d.kategori_masalah || d.keterangan_cacat);
                if (hasErrors) {
                  hasDetails = true;
                  panelClone.production_details = filteredDetails;
                } else {
                  panelClone.production_details = [];
                }
              }

              const isIstirahat = panelClone.production_details?.some((d: any) => d.keterangan_cacat?.toUpperCase().includes("ISTIRAHAT")) ||
                dtEvents.some((e: any) => e.kategori?.toUpperCase().includes("ISTIRAHAT"));

              const isMeterInput = panelClone.panel_no === "METERAN";
              const opr = panelClone.operators?.nama_operator || panelClone.pic || panelClone.created_by_name || "";
              const grp = panelClone.groups?.nama_grup || "";
              const operatorStr = (grp ? `(${grp}) ` : '') + opr;
              const isOldest = oldestPanelIdByOperator.get(operatorStr) === panelClone.id;
              const isFinishReport = isMeterInput && panelClone.meter_akhir !== null && panelClone.meter_akhir !== undefined && String(panelClone.meter_akhir).trim() !== "";

              if (isMeterInput) {
                if (isOldest || isFinishReport || matchedEvents.length > 0 || hasDetails || isIstirahat) {
                  pcsGroups[pcsKey].push(panelClone);
                }
              } else {
                if (panelClone.production_details.length === 0) {
                  panelClone.production_details = panel.production_details?.filter((d: any) => {
                    const pIndex = d.pcs_index ? parseInt(d.pcs_index) : 1;
                    return pIndex === i;
                  }) || [];
                }
                pcsGroups[pcsKey].push(panelClone);
              }
            }
          });

          // Sort keys numerically
          const sortedPcsKeys = Object.keys(pcsGroups).sort((a, b) => parseInt(a) - parseInt(b));
          if (sortedPcsKeys.length === 0) return null;

          const isMeterReport = detailData.panels?.some((p: any) => p.panel_no === "METERAN");
          const isSinglePcs = sortedPcsKeys.length === 1;

          return (
            <div className="mb-6">
              {!isMeterReport && (
                <h4 className="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
                  Rincian per Panel
                </h4>
              )}
              {isMeterReport && isSinglePcs && (
                <h4 className="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
                  Rincian Produksi Meteran
                </h4>
              )}
              <div className={`w-full ${isSinglePcs ? "" : "overflow-x-auto"} pb-4 no-scrollbar bg-white p-3 sm:p-6 rounded-xl border border-slate-200 shadow-sm`}>
                <div className={isSinglePcs ? "w-full" : "flex w-max min-w-full gap-4 sm:gap-8"}>
                  {sortedPcsKeys.map((pcsKey) => {
                    const pcsLabel = `PCS ${pcsKey}`;
                    const panels = pcsGroups[pcsKey].sort((a, b) => {
                      if (a.panel_no === "METERAN" && b.panel_no === "METERAN") {
                        return String(a.tanggal_jam || "").localeCompare(String(b.tanggal_jam || ""));
                      }
                      if (a.panel_no === "METERAN") return 1;
                      if (b.panel_no === "METERAN") return -1;

                      const pA = parseInt(a.panel_no || "0");
                      const pB = parseInt(b.panel_no || "0");
                      if (pA === pB) {
                        const isABs = String(a.panel_no || "").includes("(BS)") || String(a.panel_no || "").includes("(GAGAL)");
                        const isBBs = String(b.panel_no || "").includes("(BS)") || String(b.panel_no || "").includes("(GAGAL)");
                        if (isABs && !isBBs) return -1;
                        if (!isABs && isBBs) return 1;
                        return String(a.tanggal_jam || "").localeCompare(String(b.tanggal_jam || ""));
                      }
                      return pA - pB;
                    });

                    const isMeter = detailData.is_meter || panels.some((p: any) => p.panel_no === "METERAN");

                    return (
                      <div
                        key={pcsKey}
                        className={
                          isSinglePcs
                            ? "w-full bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm"
                            : "w-min flex-none bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm"
                        }
                      >
                        {!isSinglePcs && (
                          <div className="bg-slate-100/80 px-4 py-3 border-b border-slate-200 text-center">
                            <span className="font-black text-slate-800 text-sm tracking-wider uppercase">{pcsLabel}</span>
                          </div>
                        )}
                        <div className="w-full overflow-x-auto no-scrollbar">
                          {isMeter ? (
                            <MeterHistoryTable
                              panels={panels}
                              pcsKey={pcsKey}
                              hasNextPotongan={Boolean(detailData?.has_next_potongan || detailData?.tanggal_potong)}
                              onDataUpdated={fetchDetail}
                              onRefresh={fetchDetail}
                            />
                          ) : (
                            <PanelHistoryTable panels={panels} pcsKey={pcsKey} onRefresh={fetchDetail} />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}

        {/* Render Mechanic / Special Downtimes explicitly in Table format */}
        {(() => {
          const mechanicPanels = detailData.panels?.filter((p: any) => {
            return p.panel_no === "Downtime Mekanik (Direct)";
          });

          const cleanPenanggungJawab = (raw: string | undefined | null) => {
            if (!raw) return "Operator";
            const pkMatch = raw.match(/^Perbaikan Khusus\s*\((.*)\)$/i);
            if (pkMatch && pkMatch[1]) return pkMatch[1].trim();
            const opMatch = raw.match(/^Operator\s*\((.*)\)$/i);
            if (opMatch && opMatch[1]) return opMatch[1].trim();
            return raw.replace(/^Perbaikan Khusus\s*/i, "").replace(/^Operator\s*/i, "").trim() || raw;
          };

          const formatWibDate = (dateVal?: string): string => {
            if (!dateVal || dateVal === "-" || dateVal === "—") return "-";
            try {
              const dt = parseAsWibDate(dateVal);
              if (isNaN(dt.getTime())) return "-";
              return new Intl.DateTimeFormat("id-ID", {
                timeZone: "Asia/Jakarta",
                weekday: "long",
                day: "2-digit",
                month: "short",
                year: "numeric",
              }).format(dt);
            } catch {
              return "-";
            }
          };

          const formatWibTime = (dateVal?: string): string => {
            if (!dateVal || dateVal === "-" || dateVal === "—") return "-";
            try {
              let str = String(dateVal).trim();
              if (!str) return "-";
              // Jam mentah tanpa tanggal (misal: "09:32" atau "09:32:15")
              if (/^\d{2}:\d{2}(:\d{2})?$/.test(str)) {
                return str.substring(0, 5);
              }

              // Tanggal dan jam lokal tanpa info offset timezone (misal: "2026-10-26 09:32:00")
              if (str.includes(" ") && !str.includes("Z") && !str.includes("+") && !str.includes("-", 10)) {
                const timePart = str.split(" ")[1];
                if (timePart && timePart.includes(":")) {
                  return timePart.substring(0, 5);
                }
              }

              // Timestamp ISO (dengan T, Z, atau +00:00 dari database Supabase): konversi presisi ke Asia/Jakarta (WIB)
              const dt = parseAsWibDate(str);
              if (isNaN(dt.getTime())) return "-";

              return new Intl.DateTimeFormat("id-ID", {
                timeZone: "Asia/Jakarta",
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              }).format(dt).replace(".", ":");
            } catch (e) {
              return "-";
            }
          };

          const CATEGORY_SHORT_LABELS: Record<string, string> = {
            A: "Masalah Benang",
            B: "Jarum & Rajutan",
            C: "Setting & Desain",
            D: "Ganti Benang / Bahan",
            E: "Kelistrikan / Servo",
            F: "Mekanik / Servis",
            G: "Lainnya / Non-Teknis",
          };

          const formatTimeRange = (startIsoOrMs: string | number | undefined, durSec?: number, explicitEndMs?: number): string => {
            const startStr =
              typeof startIsoOrMs === "number"
                ? formatWibTime(new Date(startIsoOrMs).toISOString())
                : formatWibTime(startIsoOrMs);
            if (!startStr || startStr === "-") return "-";
            let endStr = "";
            if (typeof explicitEndMs === "number" && explicitEndMs > 0) {
              endStr = formatWibTime(new Date(explicitEndMs).toISOString());
            } else if (typeof startIsoOrMs === "number" && durSec && durSec > 0) {
              endStr = formatWibTime(new Date(startIsoOrMs + durSec * 1000).toISOString());
            }
            if (endStr && endStr !== "-" && endStr !== startStr) {
              return `${startStr} – ${endStr}`;
            }
            return startStr;
          };

          const renderSection = (sourcePanels: any[], title: string, subtitle: string, variant: "blue" | "amber") => {
            if (!sourcePanels || sourcePanels.length === 0) return null;
            const rows: any[] = [];
            sourcePanels.forEach((mp: any) => {
              const rawDate = mp.tgl || mp.tanggal_jam || mp.created_at;
              const dateStr = formatWibDate(rawDate);
              let dtEvents: any[] = [];
              try { dtEvents = typeof mp.downtime_events === 'string' ? JSON.parse(mp.downtime_events) : (mp.downtime_events || []); } catch (e) { }
              const panelLabel =
                mp.panel_no && mp.panel_no !== "Downtime Mekanik (Direct)" && mp.panel_no !== "BERHENTI"
                  ? `Panel ${mp.panel_no}`
                  : "";
              if (dtEvents && dtEvents.length > 0) {
                dtEvents.forEach((ev: any, idx: number) => {
                  const rawTime = ev.waktu || ev.timestamp || mp.tanggal_jam || mp.created_at;
                  const evDurSec = Number(ev.durasiDetik || mp.total_downtime_detik || 0);
                  let effectiveStartMs = typeof ev.startTime === "number" && ev.startTime > 0 ? ev.startTime : 0;
                  // Jika draft auto-block sudah di-split melewati cut-off 07:10, gunakan tanggal_jam segmen terbaru
                  if (ev.isAutoBlocked && ev.isDraft && mp.tanggal_jam) {
                    const hdrTs = Date.parse(
                      /[Z+\-]\d{2}:?\d{2}$/.test(String(mp.tanggal_jam))
                        ? String(mp.tanggal_jam)
                        : `${String(mp.tanggal_jam).replace(" ", "T")}+07:00`
                    );
                    if (Number.isFinite(hdrTs) && hdrTs > effectiveStartMs) {
                      effectiveStartMs = hdrTs;
                    }
                  }
                  const timeStr =
                    effectiveStartMs > 0
                      ? formatTimeRange(effectiveStartMs, evDurSec)
                      : formatWibTime(rawTime);
                  const pjName = cleanPenanggungJawab(ev.dikerjakanOleh || mp.pic || mp.operators?.nama_operator);
                  const isUnfilled = Boolean(ev.isUnfilledShift) || pjName.toLowerCase().includes("belum lapor");

                  if (Array.isArray(ev.activities) && ev.activities.length > 0) {
                    ev.activities.forEach((act: any, aIdx: number) => {
                      const actTimeStr = act.startTimeMs
                        ? formatTimeRange(act.startTimeMs, act.durasiDetik, act.endTimeMs)
                        : timeStr;
                      rows.push({
                        id: `${mp.id}-${idx}-act-${aIdx}`,
                        headerId: mp.id,
                        panelNo: panelLabel,
                        timeStr: actTimeStr,
                        dateStr,
                        penanggungJawab: pjName,
                        isUnfilled,
                        shift: mp.grup || mp.groups?.nama_grup || ev.activeSegmentShift || ev.shift || "-",
                        durasiDisplay: formatDurationNice(act.durasiDetik || 0),
                        kategori: act.kategori || ev.kategori || "-",
                        detailMasalah: act.detail || ev.detail || "-",
                      });
                    });
                  } else if (ev.problems && ev.problems.length > 0) {
                    ev.problems.forEach((p: any, pIdx: number) => {
                      const detailText = (p.details && Array.isArray(p.details)) ? p.details.join(", ") : (p.details || ev.detail || "-");
                      const blokText = p.blok ? ` (Blok: ${p.blok})` : (ev.blok ? ` (Blok: ${ev.blok})` : "");
                      rows.push({
                        id: `${mp.id}-${idx}-${pIdx}`,
                        headerId: mp.id,
                        panelNo: panelLabel,
                        timeStr,
                        dateStr,
                        penanggungJawab: pjName,
                        isUnfilled,
                        shift: mp.grup || mp.groups?.nama_grup || ev.activeSegmentShift || ev.shift || "-",
                        durasiDisplay: formatDurationNice(evDurSec),
                        kategori: p.kategori || ev.kategori || "-",
                        detailMasalah: `${detailText}${blokText}`,
                      });
                    });
                  } else {
                    const detailText = ev.detail || "-";
                    const blokText = ev.blok ? ` (Blok: ${ev.blok})` : "";
                    rows.push({
                      id: `${mp.id}-${idx}`,
                      headerId: mp.id,
                      panelNo: panelLabel,
                      timeStr,
                      dateStr,
                      penanggungJawab: pjName,
                      isUnfilled,
                      shift: mp.grup || mp.groups?.nama_grup || ev.activeSegmentShift || ev.shift || "-",
                      durasiDisplay: formatDurationNice(evDurSec),
                      kategori: ev.kategori || "-",
                      detailMasalah: `${detailText}${blokText}`,
                    });
                  }
                });
              } else if (mp.downtime_records && mp.downtime_records.length > 0) {
                mp.downtime_records.forEach((dr: any, dIdx: number) => {
                  const rawTime = dr.waktu || dr.created_at || dr.tanggal_jam || mp.tanggal_jam;
                  const timeStr = formatWibTime(rawTime);
                  const detailText = dr.detail || "-";
                  const blokText = dr.blok ? ` (Blok: ${dr.blok})` : "";
                  rows.push({
                    id: `${mp.id}-dr-${dIdx}`,
                    headerId: mp.id,
                    panelNo: panelLabel,
                    timeStr,
                    dateStr,
                    penanggungJawab: cleanPenanggungJawab(dr.dikerjakan_oleh || mp.pic || mp.operators?.nama_operator),
                    shift: mp.grup || mp.groups?.nama_grup || "-",
                    durasiDisplay: formatDurationNice(dr.durasi_detik || mp.total_downtime_detik || 0),
                    kategori: dr.kategori || "-",
                    detailMasalah: `${detailText}${blokText}`,
                  });
                });
              } else if (mp.total_downtime_detik > 0) {
                const rawTime = mp.tanggal_jam || mp.created_at;
                const timeStr = formatWibTime(rawTime);
                rows.push({
                  id: `${mp.id}-fallback`,
                  headerId: mp.id,
                  panelNo: panelLabel,
                  timeStr,
                  dateStr,
                  penanggungJawab: cleanPenanggungJawab(mp.pic || mp.operators?.nama_operator),
                  shift: mp.grup || mp.groups?.nama_grup || (mp.group_id === 1 ? "A" : mp.group_id === 2 ? "B" : mp.group_id === 3 ? "C" : "-"),
                  durasiDisplay: formatDurationNice(mp.total_downtime_detik || 0),
                  isMachineStop: false,
                  kategori: mp.kategori_masalah || "-",
                  detailMasalah: mp.detail_masalah || "-",
                });
              } else if (mp.panel_no === "BERHENTI" || (mp.production_details && mp.production_details.some((d: any) => d.indikator_stop))) {
                const rawTime = mp.tanggal_jam || mp.created_at;
                const timeStr = formatWibTime(rawTime);
                const derivedShift = rawTime ? (getShiftName(rawTime) === "Shift 1" ? "A" : (getShiftName(rawTime) === "Shift 2" ? "B" : "C")) : "-";
                const shiftStr = mp.grup || mp.groups?.nama_grup || (mp.group_id === 1 ? "A" : mp.group_id === 2 ? "B" : mp.group_id === 3 ? "C" : derivedShift);
                const details = (mp.production_details && mp.production_details.length > 0)
                  ? mp.production_details
                  : [{ kategori_masalah: mp.kategori_masalah, detail_masalah: mp.detail_masalah }];

                const stopDurasi = mp.total_downtime_detik || operationalStats?.downtimeSeconds || 28800;

                details.forEach((d: any, dIdx: number) => {
                  const kat = d.kategori_masalah || mp.kategori_masalah || "G";
                  const detailTxt = d.detail_masalah || mp.detail_masalah || "Mesin Berhenti / Tidak Beroperasi";
                  rows.push({
                    id: `${mp.id}-stop-${dIdx}`,
                    headerId: mp.id,
                    panelNo: panelLabel || "Mesin Mati",
                    timeStr,
                    dateStr,
                    penanggungJawab: cleanPenanggungJawab(mp.pic || mp.operators?.nama_operator),
                    shift: shiftStr,
                    durasiDisplay: formatDurationNice(stopDurasi),
                    isMachineStop: true,
                    kategori: kat,
                    detailMasalah: detailTxt,
                  });
                });
              }
            });

            if (rows.length === 0) return null;

            const totalSectionSeconds = sourcePanels.reduce((acc: number, mp: any) => {
              const directSec = Number(mp.total_downtime_detik || 0);
              if (directSec > 0) return acc + directSec;
              let evts: any[] = [];
              try {
                evts = typeof mp.downtime_events === "string"
                  ? JSON.parse(mp.downtime_events)
                  : (mp.downtime_events || []);
              } catch {}
              if (Array.isArray(evts) && evts.length > 0) {
                return acc + evts.reduce((s: number, e: any) => s + Number(e?.durasiDetik || e?.durasi_detik || 0), 0);
              }
              if (Array.isArray(mp.downtime_records) && mp.downtime_records.length > 0) {
                return acc + mp.downtime_records.reduce((s: number, d: any) => s + Number(d?.durasi_detik || 0), 0);
              }
              return acc;
            }, 0);

            const bgHeader = variant === "blue"
              ? "linear-gradient(135deg, #0a1628 0%, #0b3068 60%, #0070bc 100%)"
              : "linear-gradient(135deg, #451a03 0%, #9a3412 60%, #f59e0b 100%)";
            const iconBg = variant === "blue" ? "bg-white/15 border-white/20" : "bg-white/15 border-white/20";
            const titleColor = "text-white";
            const subtitleColor = variant === "blue" ? "text-sky-200" : "text-amber-100";
            const dotColor = variant === "blue" ? "bg-[#0070bc]" : "bg-amber-500";

            return (
              <div className="mt-8 rounded-2xl overflow-hidden shadow-md border border-slate-200">
                {/* Section Header */}
                <div className="px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3" style={{ background: bgHeader }}>
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${iconBg}`}>
                      <Wrench className="w-4.5 h-4.5 text-white" />
                    </div>
                    <div>
                      <h3 className={`text-sm font-black tracking-tight ${titleColor}`}>
                        {title}
                      </h3>
                      <p className={`text-[10px] font-semibold ${subtitleColor}`}>
                        {subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 ml-auto flex-wrap">
                    {totalSectionSeconds > 0 && (
                      <div className="bg-white/20 border border-white/30 rounded-full px-3 py-1 text-[10.5px] font-black text-white inline-flex items-center gap-1.5 tabular-nums">
                        <Clock className="w-3 h-3" />
                        <span>Total Berhenti: {formatDurationNice(totalSectionSeconds)}</span>
                      </div>
                    )}
                    <div className="bg-white/20 border border-white/30 rounded-full px-3 py-1 text-[10.5px] font-black text-white">
                      {rows.length} laporan
                    </div>
                  </div>
                </div>

                {/* Cards */}
                <div className="bg-white divide-y divide-slate-100">
                  {rows.map((row) => {
                    const katCode = String(row.kategori || "-").replace(/^Kategori\s+/i, "").trim().toUpperCase();
                    const katShort = CATEGORY_SHORT_LABELS[katCode];
                    const katBadgeLabel =
                      row.kategori === "-"
                        ? "Kendala"
                        : katShort
                        ? `Kode ${katCode} • ${katShort}`
                        : row.kategori.startsWith("Kategori")
                        ? row.kategori
                        : `Kategori ${row.kategori}`;

                    return (
                      <div
                        key={row.id}
                        className={`px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center gap-3 lg:gap-5 transition-colors ${
                          row.isUnfilled ? "bg-amber-50/50 hover:bg-amber-50/80" : "hover:bg-slate-50/80"
                        }`}
                      >
                        {/* 1. Waktu & Grup */}
                        <div className="flex items-start gap-2.5 lg:w-52 shrink-0">
                          <div className={`w-2 h-2 rounded-full shrink-0 mt-1.5 ${row.isUnfilled ? "bg-amber-500" : dotColor}`} />
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#0070bc] text-white text-[10px] font-black tracking-wide">
                                Grup {row.shift}
                              </span>
                              {row.dateStr && row.dateStr !== "-" && (
                                <span className="text-[11px] font-bold text-slate-500">
                                  {row.dateStr}
                                </span>
                              )}
                            </div>
                            <span className="text-xs font-black text-slate-800 font-mono tabular-nums">
                              {row.timeStr} WIB
                            </span>
                          </div>
                        </div>

                        {/* 2. Penanggung Jawab */}
                        <div className="flex items-center gap-2 lg:w-40 shrink-0">
                          <div
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                              row.isUnfilled
                                ? "bg-amber-100 text-amber-700 border border-amber-300"
                                : "bg-slate-100 text-slate-600 border border-slate-200"
                            }`}
                          >
                            {row.penanggungJawab.charAt(0).toUpperCase()}
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span
                              className={`text-xs font-bold leading-tight truncate ${
                                row.isUnfilled ? "text-amber-700" : "text-slate-800"
                              }`}
                            >
                              {row.penanggungJawab}
                            </span>
                            {row.isUnfilled && (
                              <span className="text-[10px] font-semibold text-amber-600">
                                Belum Lapor
                              </span>
                            )}
                          </div>
                        </div>

                        {/* 3. Masalah / Kegiatan (Area Utama — Jelas & Rata Kiri) */}
                        <div className="flex-1 min-w-0 flex flex-col items-start gap-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10.5px] font-extrabold ${
                                row.isUnfilled
                                  ? "bg-amber-100 border-amber-300 text-amber-800"
                                  : row.isMachineStop
                                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                                  : "bg-sky-50 border-sky-200 text-[#0070bc]"
                              }`}
                            >
                              {katBadgeLabel}
                            </span>
                            {row.panelNo && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                                {row.panelNo}
                              </span>
                            )}
                          </div>
                          <p className="text-xs sm:text-[13px] text-slate-800 font-bold leading-snug break-words">
                            {row.detailMasalah}
                          </p>
                        </div>

                        {/* 4. Durasi & Tombol Hapus */}
                        <div className="flex items-center justify-between lg:justify-end gap-2.5 shrink-0 pt-1 lg:pt-0">
                          <div
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border shrink-0 ${
                              row.isMachineStop
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : "bg-red-50 text-red-600 border-red-100"
                            }`}
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span className="text-xs font-black tabular-nums">{row.durasiDisplay}</span>
                            {row.isMachineStop && (
                              <span className="text-[10px] font-bold text-rose-600 uppercase tracking-tight ml-0.5">
                                (Mesin Berhenti)
                              </span>
                            )}
                          </div>

                          {/* Tombol Hapus Khusus Kepala Shift / Admin */}
                          {isKepalaShiftOrAdmin && row.headerId && (
                            <button
                              type="button"
                              disabled={deletingHeaderId === row.headerId}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteSpecialDowntime(row.headerId, row.timeStr, row.penanggungJawab);
                              }}
                              className="p-2 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-xl transition-all cursor-pointer shrink-0 disabled:opacity-50 border border-rose-200/80 shadow-2xs"
                              title="Hapus Laporan Downtime Khusus (Khusus Kepala Shift / Admin)"
                            >
                              {deletingHeaderId === row.headerId ? (
                                <RefreshCw className="w-4 h-4 animate-spin text-rose-500" />
                              ) : (
                                <Trash2 className="w-4 h-4 text-rose-500 hover:scale-110 transition-transform" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          };

          return (
            <>
              {renderSection(mechanicPanels, "Laporan Downtime Khusus", "Riwayat perbaikan mekanik / blok mesin", "blue")}
            </>
          );
        })()}

      </div>

      {isMarkCutModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-3 sm:p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto no-scrollbar border border-slate-100 flex flex-col">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <Scissors className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-800 text-sm">Tandai Selesai Potong Kain</h3>
                  <p className="text-[11px] font-semibold text-slate-500">Mesin {nomor_mc} - Potongan Ke-{potongan_ke}</p>
                </div>
              </div>
              <button
                onClick={() => setIsMarkCutModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {markCutError && (
                <div className="p-3 rounded-xl bg-red-50 text-red-600 border border-red-200 font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{markCutError}</span>
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-100 text-emerald-900 leading-relaxed text-xs">
                Tindakan ini akan <strong>menandai potongan kain telah selesai</strong> dan otomatis menambahkan baris <strong>BS AKHIR (Sisa Akhir Potongan)</strong> ke dalam database & riwayat.
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase tracking-wider text-[10px]">Tanggal Potong Kain</label>
                <input
                  type="date"
                  value={markCutDate}
                  onChange={(e) => setMarkCutDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white font-bold text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsMarkCutModalOpen(false)}
                disabled={isSubmittingMarkCut}
                className="h-9 px-4 rounded-xl text-slate-600 font-bold text-xs hover:bg-slate-200/60 transition-colors disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSubmittingMarkCut || !markCutDate}
                onClick={async () => {
                  if (!nomor_mc || !potongan_ke) return;
                  setIsSubmittingMarkCut(true);
                  setMarkCutError(null);
                  const res = await markPotonganAsCut(nomor_mc, potongan_ke, markCutDate);
                  if (res.success) {
                    setIsMarkCutModalOpen(false);
                    // Refetch detail
                    const refreshRes = await searchEmployeeHistory({
                      nomor_mc: nomor_mc,
                      design_id: design_id || undefined,
                      potongan_ke: potongan_ke,
                      includeDetails: true,
                    });
                    if (refreshRes.success && refreshRes.data && refreshRes.data.length > 0) {
                      const batch = refreshRes.data.find(
                        (b: any) =>
                          String(b.nomor_mc || "").trim().toUpperCase() === String(nomor_mc || "").trim().toUpperCase() &&
                          b.potongan_ke == potongan_ke
                      );
                      setDetailData(batch || refreshRes.data[0]);
                    }
                  } else {
                    setMarkCutError(res.error || "Gagal menandai potong kain.");
                  }
                  setIsSubmittingMarkCut(false);
                }}
                className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-all shadow-sm flex items-center gap-1.5 disabled:opacity-50 active:scale-95 cursor-pointer"
              >
                {isSubmittingMarkCut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                <span>Simpan & Buat BS Akhir</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Ubah Durasi Mesin Mati */}
      {isEditDurationModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-100 overflow-hidden my-auto animate-scaleUp">
            <div className="p-4 bg-gradient-to-r from-amber-500 to-amber-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-black text-sm">Ubah Durasi Mesin Mati</h3>
                  <p className="text-[11px] text-amber-100">Mesin {detailData?.nomor_mc} - Potongan Ke-{detailData?.potongan_ke}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEditDurationModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-white/20 hover:bg-white/30 flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateDuration} className="p-4 sm:p-5 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-900 leading-relaxed text-[11px]">
                Atur durasi downtime mesin mati untuk laporan ini. Data waktu operasional dan kartu ringkasan KPI akan diperbarui otomatis.
              </div>

              {/* Pilihan Cepat */}
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase tracking-wider text-[10px]">
                  Pilihan Durasi Cepat
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => { setEditDurationHours(8); setEditDurationMinutes(0); }}
                    className={`py-2 px-1 rounded-xl border text-center font-bold text-xs transition-all cursor-pointer ${editDurationHours === 8 && editDurationMinutes === 0
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                  >
                    1 Shift (8 Jam)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const startTime = detailData?.tanggal_jam ? new Date(detailData.tanggal_jam) : new Date();
                      const remSec = getRemainingShiftSeconds(startTime);
                      const h = Math.floor(remSec / 3600);
                      const m = Math.floor((remSec % 3600) / 60);
                      setEditDurationHours(h);
                      setEditDurationMinutes(m);
                    }}
                    className="py-2 px-1 rounded-xl border text-center font-bold text-xs bg-white text-slate-700 border-slate-200 hover:bg-slate-50 transition-all cursor-pointer"
                  >
                    Sisa Shift
                  </button>
                  <button
                    type="button"
                    onClick={() => { setEditDurationHours(24); setEditDurationMinutes(0); }}
                    className={`py-2 px-1 rounded-xl border text-center font-bold text-xs transition-all cursor-pointer ${editDurationHours === 24 && editDurationMinutes === 0
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                  >
                    24 Jam (1 Hari)
                  </button>
                </div>
              </div>

              {/* Input Jam & Menit */}
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase tracking-wider text-[10px]">
                  Atur Waktu Bebas
                </label>
                <div className="flex items-center gap-3">
                  <div className="flex-1 flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                    <span className="text-[11px] font-bold text-slate-500">Jam:</span>
                    <input
                      type="number"
                      min="0"
                      max="72"
                      value={editDurationHours}
                      onChange={(e) => setEditDurationHours(Math.max(0, parseInt(e.target.value) || 0))}
                      className="w-full text-xs font-black text-slate-800 outline-none text-right"
                    />
                  </div>
                  <div className="flex-1 flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                    <span className="text-[11px] font-bold text-slate-500">Menit:</span>
                    <input
                      type="number"
                      min="0"
                      max="59"
                      value={editDurationMinutes}
                      onChange={(e) => setEditDurationMinutes(Math.max(0, Math.min(59, parseInt(e.target.value) || 0)))}
                      className="w-full text-xs font-black text-slate-800 outline-none text-right"
                    />
                  </div>
                </div>
              </div>

              <div className="p-4 border-t border-slate-100 bg-slate-50 -mx-4 -mb-4 sm:-mx-5 sm:-mb-5 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsEditDurationModalOpen(false)}
                  disabled={isUpdatingDuration}
                  className="h-9 px-4 rounded-xl text-slate-600 font-bold text-xs hover:bg-slate-200/60 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingDuration || (editDurationHours === 0 && editDurationMinutes === 0)}
                  className="h-9 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs transition-all shadow-sm flex items-center gap-1.5 disabled:opacity-50 active:scale-95 cursor-pointer"
                >
                  {isUpdatingDuration ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                  <span>Simpan Durasi</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <PrintableProductionReport
        detailData={detailData}
        isOpen={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
      />
    </div>
  );
}

export default function HistoryDetailPage() {
  return (
    <Suspense fallback={
      <div className="flex-1 flex flex-col items-center justify-center min-h-[60vh]">
        <Loader2 className="w-10 h-10 animate-spin text-[#0070bc] mb-4" />
        <span className="text-slate-500 font-medium">Memuat Halaman...</span>
      </div>
    }>
      <HistoryDetailContent />
    </Suspense>
  );
}

