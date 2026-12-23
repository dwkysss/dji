"use client";

import React, { useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ClipboardCheck,
  User,
  Package,
  Box,
  CheckCircle2,
  XCircle,
  Loader2,
  AlertTriangle,
  Clock,
  Edit3,
  Save,
  X,
  FileSpreadsheet,
} from "lucide-react";
import CompactHeaderCard from "@/components/forms/CompactHeaderCard";
import { getQCHistoryDetailById } from "@/actions/qc-actions";
import { getAllDetailsForPcs } from "@/actions/mending-actions";
import { updateQcBatchCorrection, SheetSyncOutcome } from "@/actions/greige-correction-actions";
import { formatStartDateTimeStr } from "@/lib/greige-time-utils";
import { useAuth } from "@/lib/auth-context";
import MeterHistoryTable from "./components/MeterHistoryTable";
import PanelHistoryTable from "./components/PanelHistoryTable";

const GREIGE_STAFF_LIST = ["Nurdin", "Hendra", "Taufik", "Oting", "Andri", "Atin"];

const normalizeTimeInput = (val?: string | null) => {
  if (!val) return "";
  const m = String(val).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return "";
  return `${m[1].padStart(2, "0")}:${m[2].padStart(2, "0")}:${(m[3] || "00").padStart(2, "0")}`;
};

const buildStaffOptions = (currentVal?: string) => {
  const cur = (currentVal || "").trim();
  if (cur && !GREIGE_STAFF_LIST.includes(cur)) {
    return [cur, ...GREIGE_STAFF_LIST];
  }
  return GREIGE_STAFF_LIST;
};

const cleanMeterVal = (val: any) => {
  if (val === null || val === undefined) return "";
  const str = String(val);
  const clean = str.replace(/PCS\s*\d+\s*:\s*/gi, "");
  return clean.replace(/[a-zA-Z\s]+$/g, "").trim();
};

const getActualMeter = (item: any, h: any) => {
  if (item.meter_kain !== null && item.meter_kain !== undefined && String(item.meter_kain).trim() !== "") {
    const clean = cleanMeterVal(item.meter_kain);
    const parsed = parseFloat(clean);
    if (!isNaN(parsed)) return parsed;
  }
  if (item.detail_masalah) {
    const meterMatch = item.detail_masalah.match(/\(Titik:\s*([A-Za-z0-9\s.\-]+)\)/i);
    if (meterMatch && meterMatch[1]) {
      const clean = cleanMeterVal(meterMatch[1]);
      const parsed = parseFloat(clean);
      if (!isNaN(parsed)) return parsed;
    }
  }
  const isIstirahat = (!!item.keterangan_cacat?.toUpperCase().includes("ISTIRAHAT") || 
                       !!item.kategori_masalah?.toUpperCase().includes("ISTIRAHAT")) && 
                      !item.kategori_masalah && !item.detail_masalah;
  const isFinishReport = h?.meter_akhir !== null && h?.meter_akhir !== undefined && String(h?.meter_akhir).trim() !== "";
  if ((isIstirahat || isFinishReport) && (h?.meter_akhir || h?.meter_awal)) {
    const clean = cleanMeterVal(h?.meter_akhir || h?.meter_awal);
    const parsed = parseFloat(clean);
    if (!isNaN(parsed)) return parsed;
  }
  return null;
};

const calculateDurationStr = (start?: string | null, finish?: string | null, pauseSec: number = 0, elapsedSec?: number | null) => {
  if (!start && !finish && (elapsedSec === undefined || elapsedSec === null)) {
    return "-";
  }

  let totalSec = 0;

  if (elapsedSec !== undefined && elapsedSec !== null && elapsedSec >= 0) {
    totalSec = elapsedSec;
  } else if (start && finish) {
    const parseSecs = (str: string) => {
      const match = str.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
      if (!match) return null;
      const h = parseInt(match[1], 10);
      const m = parseInt(match[2], 10);
      const s = match[3] ? parseInt(match[3], 10) : 0;
      return h * 3600 + m * 60 + s;
    };

    const sSecs = parseSecs(start);
    const fSecs = parseSecs(finish);
    if (sSecs !== null && fSecs !== null) {
      let diff = fSecs - sSecs;
      if (diff < 0) diff += 24 * 3600;
      totalSec = Math.max(0, diff - pauseSec);
    } else {
      return "-";
    }
  } else {
    return "-";
  }

  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (hours > 0) {
    return mins > 0 ? `${hours}j ${mins}m` : `${hours}j`;
  }
  if (mins > 0) {
    return secs > 0 ? `${mins}m ${secs}d` : `${mins} mnt`;
  }
  return `${secs} dtk`;
};

function QCDetailContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get("id");

  const { user } = useAuth();
  const canEdit = user?.role === "admin" || user?.role === "kepala_shift";

  const [qcData, setQcData] = useState<any>(null);
  const [allPcsDetails, setAllPcsDetails] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Inline Edit Mode states
  const [isEditMode, setIsEditMode] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [syncToSheet, setSyncToSheet] = useState(true);
  const [saveNotice, setSaveNotice] = useState<{ type: "success" | "error"; text: string; sheetSync?: SheetSyncOutcome } | null>(null);
  const [editForm, setEditForm] = useState({
    tanggal_inspeksi: "",
    petugas_inspeksi: "",
    petugas_inspeksi_2: "",
    petugas_inspeksi_3: "",
    start_inspect: "",
    finish_inspect: "",
    berat_kain: "",
  });
  const [editSelections, setEditSelections] = useState<Record<string, number>>({});

  const enterEditMode = () => {
    if (!qcData) return;
    setSaveNotice(null);
    setEditForm({
      tanggal_inspeksi: qcData.tanggal_inspeksi || "",
      petugas_inspeksi: qcData.petugas_inspeksi || "",
      petugas_inspeksi_2: qcData.petugas_inspeksi_2 || "",
      petugas_inspeksi_3: qcData.petugas_inspeksi_3 || "",
      start_inspect: normalizeTimeInput(qcData.start_inspect),
      finish_inspect: normalizeTimeInput(qcData.finish_inspect),
      berat_kain: qcData.berat_kain !== null && qcData.berat_kain !== undefined ? String(qcData.berat_kain) : "",
    });
    const sel: Record<string, number> = {};
    (qcData.items || []).forEach((it: any) => {
      const detId = it.detail?.id || it.production_detail_id;
      if (detId) sel[detId] = Number(it.final_inspection_id || 1);
    });
    setEditSelections(sel);
    setIsEditMode(true);
  };

  const handleSaveEdit = async () => {
    if (!qcData || !id) return;
    setIsSavingEdit(true);
    setSaveNotice(null);
    try {
      const itemsPayload = (qcData.items || [])
        .map((it: any) => {
          const detId = it.detail?.id || it.production_detail_id;
          return {
            itemId: it.id,
            detailId: detId,
            finalInspectionId: editSelections[detId] ?? Number(it.final_inspection_id || 1),
          };
        })
        .filter((x: any) => x.itemId && x.detailId);

      const res = await updateQcBatchCorrection({
        batchId: qcData.id,
        nomor_mc: header.nomor_mc || qcData.nomor_mc || "",
        potongan_ke: header.potongan_ke || qcData.potongan_ke || "",
        pcs_index: Number(qcData.pcs_index || 1),
        tanggal_inspeksi: editForm.tanggal_inspeksi,
        petugas_inspeksi: editForm.petugas_inspeksi,
        petugas_inspeksi_2: editForm.petugas_inspeksi_2,
        petugas_inspeksi_3: editForm.petugas_inspeksi_3,
        start_inspect: editForm.start_inspect,
        finish_inspect: editForm.finish_inspect,
        berat_kain: editForm.berat_kain,
        pause_seconds: qcData.pause_seconds || 0,
        items: itemsPayload,
        syncToSheet,
      });

      if (!res.success) {
        setSaveNotice({ type: "error", text: res.error || "Gagal menyimpan perubahan." });
      } else {
        const refreshed = await getQCHistoryDetailById(id);
        if (refreshed.success && refreshed.data) {
          setQcData(refreshed.data);
        }
        setIsEditMode(false);
        setSaveNotice({
          type: "success",
          text: "Perubahan data Inspeksi QC berhasil disimpan!",
          sheetSync: res.sheetSync,
        });
      }
    } catch (err: any) {
      setSaveNotice({ type: "error", text: err?.message || "Terjadi kesalahan saat menyimpan." });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const group = qcData || {};
  const header = group.header || {};
  const isMeteran = header.panel_no === "METERAN";
  const itemLabel = isMeteran ? "Titik Meter" : "Panel";

  useEffect(() => {
    if (!qcData) return;
    const h = qcData.header || {};
    const nomor_mc = h.nomor_mc;
    const design_id = h.design_id;
    const potongan_ke = h.potongan_ke;
    const pcs_index = qcData.pcs_index || qcData.detail?.pcs_index;

    if (!nomor_mc || !design_id || !potongan_ke || !pcs_index) return;

    getAllDetailsForPcs(nomor_mc, design_id, parseInt(potongan_ke), parseInt(pcs_index)).then((res) => {
      if (res.success && res.data) {
        setAllPcsDetails(res.data);
      }
    });
  }, [qcData]);

  const detailsToDisplay = React.useMemo(() => {
    if (!qcData) return [];

    if (allPcsDetails.length > 0) {
      return allPcsDetails.map((detail: any) => {
        const qcItem = (group.items || []).find((item: any) => item.detail?.id === detail.id || item.production_detail_id === detail.id);
        return {
          ...detail,
          final_inspection_id: qcItem?.final_inspection_id ?? detail.final_inspection_id,
          production_headers: detail.production_headers || detail.header || header,
        };
      }).sort((a: any, b: any) => {
        if (
          a.production_headers?.panel_no === "METERAN" ||
          b.production_headers?.panel_no === "METERAN"
        ) {
          const hjA = String(a.production_headers?.tanggal_jam || "");
          const hjB = String(b.production_headers?.tanggal_jam || "");
          if (hjA !== hjB) return hjA.localeCompare(hjB);

          const isSpecialA = ((!!a.keterangan_cacat?.toUpperCase().includes("ISTIRAHAT") || !!a.kategori_masalah?.toUpperCase().includes("ISTIRAHAT"))
                && !a.kategori_masalah && !a.detail_masalah)
            || (a.production_headers?.meter_akhir !== null && a.production_headers?.meter_akhir !== undefined
                && String(a.production_headers?.meter_akhir).trim() !== ""
                && (a.meter_kain === null || a.meter_kain === undefined));
          const isSpecialB = ((!!b.keterangan_cacat?.toUpperCase().includes("ISTIRAHAT") || !!b.kategori_masalah?.toUpperCase().includes("ISTIRAHAT"))
                && !b.kategori_masalah && !b.detail_masalah)
            || (b.production_headers?.meter_akhir !== null && b.production_headers?.meter_akhir !== undefined
                && String(b.production_headers?.meter_akhir).trim() !== ""
                && (b.meter_kain === null || b.meter_kain === undefined));

          if (isSpecialA && !isSpecialB) return 1;
          if (!isSpecialA && isSpecialB) return -1;
          if (isSpecialA && isSpecialB) return 0;

          const valA = getActualMeter(a, a.production_headers);
          const valB = getActualMeter(b, b.production_headers);
          const mA = valA !== null ? valA : Infinity;
          const mB = valB !== null ? valB : Infinity;
          if (mA === Infinity && mB === Infinity) return 0;
          return mA - mB;
        }
        const panelA = parseInt(a.production_headers?.panel_no || "0", 10);
        const panelB = parseInt(b.production_headers?.panel_no || "0", 10);
        return panelA - panelB;
      });
    }

    return (group.items || []).map((item: any) => ({
      ...item.detail,
      final_inspection_id: item.final_inspection_id ?? item.detail?.final_inspection_id,
      production_headers: item.detail?.header || item.header || header,
    })).sort((a: any, b: any) => {
      if (
        a.production_headers?.panel_no === "METERAN" ||
        b.production_headers?.panel_no === "METERAN"
      ) {
        // Urutkan berdasarkan header (sesi operator) via tanggal_jam
        const hjA = String(a.production_headers?.tanggal_jam || "");
        const hjB = String(b.production_headers?.tanggal_jam || "");
        if (hjA !== hjB) return hjA.localeCompare(hjB);

        // Dalam sesi operator yang sama, urutkan berdasarkan meter_kain
        // Baris ISTIRAHAT / FINISH tanpa meter_kain diletakkan di akhir grup
        const isSpecialA = ((!!a.keterangan_cacat?.toUpperCase().includes("ISTIRAHAT") || !!a.kategori_masalah?.toUpperCase().includes("ISTIRAHAT"))
              && !a.kategori_masalah && !a.detail_masalah)
          || (a.production_headers?.meter_akhir !== null && a.production_headers?.meter_akhir !== undefined
              && String(a.production_headers?.meter_akhir).trim() !== ""
              && (a.meter_kain === null || a.meter_kain === undefined));
        const isSpecialB = ((!!b.keterangan_cacat?.toUpperCase().includes("ISTIRAHAT") || !!b.kategori_masalah?.toUpperCase().includes("ISTIRAHAT"))
              && !b.kategori_masalah && !b.detail_masalah)
          || (b.production_headers?.meter_akhir !== null && b.production_headers?.meter_akhir !== undefined
              && String(b.production_headers?.meter_akhir).trim() !== ""
              && (b.meter_kain === null || b.meter_kain === undefined));

        if (isSpecialA && !isSpecialB) return 1;
        if (!isSpecialA && isSpecialB) return -1;
        if (isSpecialA && isSpecialB) return 0;

        const valA = getActualMeter(a, a.production_headers);
        const valB = getActualMeter(b, b.production_headers);
        const mA = valA !== null ? valA : Infinity;
        const mB = valB !== null ? valB : Infinity;
        if (mA === Infinity && mB === Infinity) return 0;
        return mA - mB;
      }
      const panelA = parseInt(a.production_headers?.panel_no || "0", 10);
      const panelB = parseInt(b.production_headers?.panel_no || "0", 10);
      return panelA - panelB;
    });
  }, [qcData, group.items, header, allPcsDetails]);



  useEffect(() => {
    if (!id) {
      setErrorMsg("ID Inspeksi tidak ditemukan.");
      setIsLoading(false);
      return;
    }

    const cachedData = sessionStorage.getItem("dji_qc_history_data");
    if (cachedData) {
      try {
        const parsed = JSON.parse(cachedData);
        const batch = parsed.find((b: any) => b.id.toString() === id);

        if (batch && batch.items && batch.items.length > 0 && batch.items[0]?.detail?.header) {
          setQcData(batch);
          setIsLoading(false);
          return;
        }
      } catch (e) {
        console.error("Failed to parse cached history data:", e);
      }
    }

    // Fallback: fetch directly from Supabase via server action
    getQCHistoryDetailById(id)
      .then((res) => {
        if (res.success && res.data) {
          setQcData(res.data);
        } else {
          setErrorMsg(res.error || "Data inspeksi tidak ditemukan.");
        }
        setIsLoading(false);
      })
      .catch((err) => {
        console.error("Error fetching detail:", err);
        setErrorMsg("Gagal memuat data dari server.");
        setIsLoading(false);
      });
  }, [id]);

  if (isLoading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[60vh]">
        <Loader2 className="w-10 h-10 animate-spin text-[#0070bc] mb-4" />
        <span className="text-slate-500 font-medium">Memuat Detail...</span>
      </div>
    );
  }

  if (errorMsg || !qcData) {
    return (
      <div className="flex-1 w-full max-w-4xl mx-auto py-10 px-4 animate-fadeIn">
        <div className="bg-white rounded-2xl p-8 border border-slate-200 shadow-sm flex flex-col items-center text-center">
          <AlertTriangle className="w-12 h-12 text-rose-500 mb-4" />
          <h2 className="text-lg font-bold text-slate-800 mb-2">Oops! Ada Masalah</h2>
          <p className="text-slate-600 mb-6">{errorMsg || "Data tidak ditemukan."}</p>
          <button
            onClick={() => {
              if (typeof window !== "undefined" && window.history.length > 1) {
                router.back();
              } else {
                router.push("/qc/history");
              }
            }}
            className="px-6 py-2 bg-[#0070bc] text-white rounded-xl font-bold hover:bg-[#005a96] transition-colors"
          >
            Kembali
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 w-full max-w-5xl mx-auto pb-20 animate-fadeIn">
      {/* Header Actions */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              if (typeof window !== "undefined" && window.history.length > 1) {
                router.back();
              } else {
                router.push("/qc/history");
              }
            }}
            className="w-10 h-10 shrink-0 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 flex items-center justify-center transition-colors shadow-sm cursor-pointer"
            title="Kembali ke halaman sebelumnya"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#0070bc]/10 flex items-center justify-center text-[#0070bc] shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight">
                Detail Hasil QC Inspeksi
              </h1>
              <p className="text-xs sm:text-sm font-semibold text-slate-500">
                Desain: {header.design_id || "-"} / Potongan: {header.potongan_ke || "-"}
              </p>
            </div>
          </div>
        </div>

        {canEdit && (
          <div className="flex items-center gap-2 self-end sm:self-center">
            {!isEditMode ? (
              <button
                type="button"
                onClick={enterEditMode}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs sm:text-sm font-black shadow-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
              >
                <Edit3 className="w-4 h-4" />
                <span>Ubah Data</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={() => setIsEditMode(false)}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  <span>Batal</span>
                </button>
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={handleSaveEdit}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-60"
                >
                  {isSavingEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>{isSavingEdit ? "Menyimpan..." : "Simpan"}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {saveNotice && (
        <div className={`mb-4 p-3.5 rounded-xl border text-xs sm:text-sm font-bold flex flex-col gap-1.5 ${saveNotice.type === "success" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-rose-50 border-rose-200 text-rose-800"}`}>
          <div className="flex items-center gap-2">
            {saveNotice.type === "success" ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> : <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />}
            <span>{saveNotice.text}</span>
          </div>
          {saveNotice.sheetSync?.attempted && (
            <div className="pl-6 flex flex-wrap gap-2 text-[11px] font-semibold">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-700">
                <FileSpreadsheet className="w-3 h-3" />
                Jurnal Harian: {saveNotice.sheetSync.dailyInspectMending.success ? "Tersinkron" : saveNotice.sheetSync.dailyInspectMending.skipped ? "Dilewati" : "Gagal"}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-700">
                <FileSpreadsheet className="w-3 h-3" />
                Tab Mesin: {saveNotice.sheetSync.potongKain.success ? "Tersinkron" : saveNotice.sheetSync.potongKain.skipped ? "Dilewati" : "Gagal"}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Header Info like Production Detail */}
      <CompactHeaderCard
        nomorMc={header.nomor_mc || "-"}
        shiftName="-"
        operatorName="-"
        design={header.design_id || "-"}
        pcsCount={group.items?.length || 0}
        panelPotongan={`- / ${header.potongan_ke || "-"}`}
        courseRpm={`${header.course || "-"} / ${header.rpm || "-"}`}
        noCustomer={header.no_customer || header.no_order_barang || "-"}
        tanggalPotong={(() => {
          let latest = header.tanggal_potong || "";
          let latestTs = "";
          if (group.items && Array.isArray(group.items)) {
            group.items.forEach((it: any) => {
              const ts = it.detail?.tanggal_jam || it.detail?.created_at || it.header?.tanggal_jam;
              if (ts && (!latestTs || String(ts).localeCompare(String(latestTs)) > 0)) {
                latestTs = ts;
              }
              const pot = it.header?.tanggal_potong || it.detail?.header?.tanggal_potong;
              if (pot && (!latest || String(pot).localeCompare(String(latest)) > 0)) {
                latest = pot;
              }
            });
          }
          if (latest) {
            const latestDate = latestTs ? latestTs.split("T")[0].split(" ")[0] : "";
            if (latestDate && latestDate.localeCompare(latest) > 0) {
              return latestTs || latestDate;
            }
            return latest;
          }
          return latestTs || "-";
        })()}
        noOrder={header.no_order_barang || "-"}
        statusMatching={header.status_matching || "-"}
        pick={header.pick || "-"}
        benangDasar={header.jenis_benang_dasar || "-"}
        liner={header.liner || "-"}
        heavy={header.heavy || "-"}
        shadow={header.shadow || "-"}
        pinggiran={header.pinggiran || "-"}
        tanggalProduksi={(() => {
          let oldest = header.tanggal_jam || header.created_at || header.tgl;
          if (group.items && Array.isArray(group.items)) {
            group.items.forEach((it: any) => {
              const ts = it.detail?.tanggal_jam || it.detail?.created_at || it.header?.tanggal_jam;
              if (ts && (!oldest || String(ts).localeCompare(String(oldest)) < 0)) {
                oldest = ts;
              }
            });
          }
          return oldest || "-";
        })()}
        potonganKe={header.potongan_ke?.toString() || "-"}
        rollNo={group.items?.[0]?.detail?.roll_no || "-"}
        course={header.course || "-"}
        rpm={header.rpm || "-"}
      />

      {/* QC Summary Info */}
      <div className={`mt-4 sm:mt-6 mb-4 sm:mb-6 rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3 border transition-colors ${isEditMode ? "bg-amber-50/70 border-amber-300" : "bg-sky-50 border-sky-200"}`}>
        {isEditMode ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-[10px] font-bold text-amber-800 uppercase tracking-wider mb-1">Tanggal Inspeksi</label>
                <input
                  type="date"
                  value={editForm.tanggal_inspeksi}
                  onChange={(e) => setEditForm({ ...editForm, tanggal_inspeksi: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-bold text-slate-800 outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-amber-800 uppercase tracking-wider mb-1">Petugas 1</label>
                <select
                  value={editForm.petugas_inspeksi}
                  onChange={(e) => setEditForm({ ...editForm, petugas_inspeksi: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-bold text-slate-800 outline-none cursor-pointer"
                >
                  <option value="">-- Pilih Petugas --</option>
                  {buildStaffOptions(editForm.petugas_inspeksi).map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-amber-800 uppercase tracking-wider mb-1">Petugas 2 (Opsional)</label>
                <select
                  value={editForm.petugas_inspeksi_2}
                  onChange={(e) => setEditForm({ ...editForm, petugas_inspeksi_2: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-semibold text-slate-800 outline-none cursor-pointer"
                >
                  <option value="">-- Tidak Ada --</option>
                  {buildStaffOptions(editForm.petugas_inspeksi_2).map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-amber-800 uppercase tracking-wider mb-1">Start Inspeksi (WIB)</label>
                <input
                  type="time"
                  step="1"
                  value={editForm.start_inspect}
                  onChange={(e) => setEditForm({ ...editForm, start_inspect: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-mono font-bold text-slate-800 outline-none cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-amber-800 uppercase tracking-wider mb-1">
                  Finish Inspeksi • Durasi: {calculateDurationStr(editForm.start_inspect, editForm.finish_inspect, group.pause_seconds || 0)}
                </label>
                <input
                  type="time"
                  step="1"
                  value={editForm.finish_inspect}
                  onChange={(e) => setEditForm({ ...editForm, finish_inspect: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-mono font-bold text-slate-800 outline-none cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-amber-800 uppercase tracking-wider mb-1">Berat Kain (Kg)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editForm.berat_kain}
                  onChange={(e) => setEditForm({ ...editForm, berat_kain: e.target.value })}
                  placeholder="Contoh: 16.5"
                  className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-bold text-slate-800 outline-none"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-amber-200/80 text-xs">
              <label className="inline-flex items-center gap-2 font-bold text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncToSheet}
                  onChange={(e) => setSyncToSheet(e.target.checked)}
                  className="w-4 h-4 rounded text-[#0070bc] cursor-pointer"
                />
                <span>Update otomatis ke Google Sheets</span>
              </label>
              <span className="text-[11px] font-semibold text-amber-800">
                Klik kotak ✓ / X / BS di tabel bawah untuk mengubah status per panel.
              </span>
            </div>
          </>
        ) : (
        <div className="flex-1 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
          <div>
            <h4 className="text-[10px] font-bold text-sky-600 uppercase tracking-wider mb-1">Petugas Inspeksi</h4>
            <p className="text-sm font-black text-sky-900">
              {group.petugas_inspeksi}
              {group.petugas_inspeksi_2 ? ` & ${group.petugas_inspeksi_2}` : ""}
            </p>
          </div>
          <div>
            <h4 className="text-[10px] font-bold text-sky-600 uppercase tracking-wider mb-1">Start Inspeksi</h4>
            <p className="text-sm font-bold text-sky-900 font-mono">
              {formatStartDateTimeStr(
                group.tanggal_inspeksi,
                group.start_inspect,
                group.finish_inspect,
                group.elapsed_seconds,
                group.pause_seconds
              )}
            </p>
          </div>
          <div>
            <h4 className="text-[10px] font-bold text-sky-600 uppercase tracking-wider mb-1">Finish Inspeksi</h4>
            <p className="text-sm font-bold text-sky-900 font-mono">
              {group.tanggal_inspeksi} {group.finish_inspect || "-"}
            </p>
          </div>
          <div>
            <h4 className="text-[10px] font-bold text-sky-600 uppercase tracking-wider mb-1">Durasi Inspeksi</h4>
            <p className="text-sm font-black text-amber-700 font-mono">
              {calculateDurationStr(group.start_inspect, group.finish_inspect, group.pause_seconds || 0, group.elapsed_seconds)}
            </p>
          </div>
          <div>
            <h4 className="text-[10px] font-bold text-sky-600 uppercase tracking-wider mb-1">
              {isMeteran ? "Berat Kain" : "Total Panel"}
            </h4>
            <p className="text-sm font-black text-sky-900">
              {isMeteran ? `${group.berat_kain !== null && group.berat_kain !== undefined ? group.berat_kain : "-"} Kg` : `${group.items?.length || 0} Panel`}
            </p>
          </div>
          <div>
            <h4 className="text-[10px] font-bold text-sky-600 uppercase tracking-wider mb-1">Rekap Hasil</h4>
            <p className="text-sm font-black flex items-center gap-2">
              <span className="text-emerald-600">{group.inspeksi_ceklis} Bagus</span>
              <span className="text-slate-300">|</span>
              <span className="text-rose-600">{group.inspeksi_silang} Cacat</span>
            </p>
          </div>
        </div>
        )}
      </div>

      {/* Panel List Layout */}
      <div className="pb-4">
        <h4 className="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
          Rincian per Panel
        </h4>
        <div className="flex w-full pb-4 gap-6">
          <div className="w-full bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden shadow-sm flex flex-col">
            {/* PCS Header */}
            <div className="px-4 py-3 bg-slate-100/80 border-b border-slate-200 flex items-center justify-center">
              <h5 className="font-black text-slate-700 tracking-wide text-sm flex items-center gap-2">
                PCS {group.pcs_index}
              </h5>
            </div>

            {/* PCS Table */}
            <div className="flex-1 overflow-x-auto no-scrollbar bg-white p-1.5 sm:p-2">
              {isMeteran ? (
                <MeterHistoryTable detailsToDisplay={detailsToDisplay} header={header} />
              ) : (
                <PanelHistoryTable
                  detailsToDisplay={detailsToDisplay}
                  header={header}
                  isEditMode={isEditMode}
                  editSelections={editSelections}
                  onChangeSelection={(detId, val) =>
                    setEditSelections((prev) => ({ ...prev, [detId]: val }))
                  }
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function QCDetailPage() {
  return (
    <Suspense fallback={
      <div className="flex-1 flex flex-col items-center justify-center min-h-[60vh]">
        <Loader2 className="w-10 h-10 animate-spin text-[#0070bc] mb-4" />
        <span className="text-slate-500 font-medium">Memuat Halaman...</span>
      </div>
    }>
      <QCDetailContent />
    </Suspense>
  );
}
