"use client";

import React, { useState, useEffect, useMemo } from "react";
import { 
  getMendingReportOptions, 
  getMendingReportSummary,
  getMendingReportDetailByPotongan,
  getMendingReportData,
  getAllDetailsForPcs,
  getMechanicDowntimesForReport
} from "@/actions/mending-actions";
import { 
  FileSpreadsheet, 
  Search, 
  Loader2, 
  AlertTriangle, 
  Download, 
  Filter, 
  Package,
  ArrowLeft,
  Wrench,
  CheckCircle2,
  ClipboardCheck,
  Scale,
  Calendar,
  RotateCcw,
  Cpu,
  Layers,
  Scissors,
  User,
  ChevronDown,
  ChevronRight,
  Eye,
  QrCode,
  Edit3,
  Save,
  X,
} from "lucide-react";
import * as xlsx from "xlsx";
import { PROBLEM_DETAILS, REGISTERED_MACHINES } from "@/lib/constants";
import { getShiftDate } from "@/lib/shift-utils";
import { formatStartDateTimeStr } from "@/lib/greige-time-utils";
import { useAuth } from "@/lib/auth-context";
import { updateFinalBatchCorrection, SheetSyncOutcome } from "@/actions/greige-correction-actions";
import DateRangePicker from "@/components/ui/DateRangePicker";
import QrScannerModal, { ParsedDjiQr } from "@/components/modals/QrScannerModal";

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

const formatDateTimeStr = (
  date?: string | null,
  time?: string | null,
  finishTime?: string | null,
  elapsedSec?: number | null,
  pauseSec?: number | null
) => {
  if (!time || time === "-") return "-";
  if (!date || date === "-") return time;
  if (time.includes(date) || time.match(/\d{4}-\d{2}-\d{2}/)) return time;
  if (finishTime !== undefined) {
    return formatStartDateTimeStr(date, time, finishTime, elapsedSec, pauseSec);
  }
  return `${date} ${time}`;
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

import { calculateOverallGradeData, isBsAwalAkhir } from "@/lib/mending-grade-utils";

const hasOperatorProductionDefect = (det: any): boolean => {
  if (!det) return false;

  const isNonDefectToken = (raw: string) => {
    const t = raw.toUpperCase().trim();
    return (
      !t ||
      t.includes("[QC]") ||
      t.includes("[TAMBAHAN QC]") ||
      t.includes("[TAMBAHAN MENDING]") ||
      t.includes("GAGAL CACAT") ||
      t.includes("ISTIRAHAT") ||
      t === "START" ||
      t === "FINISH" ||
      t.includes("SISA AWAL") ||
      t.includes("SISA AKHIR") ||
      t.includes("SISA POTONGAN") ||
      t.includes("POTONGAN AWAL") ||
      t.includes("POTONGAN AKHIR") ||
      t.includes("OPLOS SHIFT") ||
      t.includes("GANTI OPERATOR")
    );
  };

  if (Array.isArray(det.production_defects) && det.production_defects.length > 0) {
    return det.production_defects.some((d: any) => {
      const k = String(d.kategori || "").toUpperCase().trim();
      const dt = String(d.detail || "");
      if (k === "G" || k.includes("ISTIRAHAT")) return false;
      return !isNonDefectToken(dt);
    });
  }

  const detStr = String(det.detail_masalah || "").trim();
  if (detStr) {
    const tokens = detStr
      .split(/[,|]/)
      .map((t) => t.replace(/\(Titik:\s*[A-Za-z0-9\s.\-]+\)/gi, "").trim())
      .filter((t) => !isNonDefectToken(t));
    return tokens.length > 0;
  }

  const katStr = String(det.kategori_masalah || "").toUpperCase().trim();
  if (katStr) {
    const cats = katStr
      .split(",")
      .map((c) => c.trim())
      .filter((c) => c && c !== "G" && c !== "BS" && c !== "X" && !c.includes("ISTIRAHAT") && !c.includes("GAGAL CACAT"));
    return cats.length > 0;
  }

  return false;
};

const calculatePcsSummaryMetrics = (pcs: any, items: any[], isMeter: boolean) => {
  let prodA: number | string = 0;
  let prodB: number | string = 0;
  let prodBS: number | string = 0;
  let inspectA: number | string = 0;
  let inspectB: number | string = 0;
  let inspectBS: number | string = 0;
  let totalMeterSum = 0;

  const validItems = (items || []).filter((i: any) => {
    if (!i || i.isTotalRow) return false;
    const isDel =
      !!i.is_deleted ||
      i.detail?.is_deleted ||
      i.detail?.status_inspeksi === "Dihapus" ||
      i.detail?.status_mending === "Dihapus" ||
      (i.detail?.keterangan_cacat || "").includes("[DIHAPUS]") ||
      (i.detail?.detail_masalah || "").includes("PANEL DIHAPUS");
    return !isDel;
  });

  if (isMeter) {
    pcs.displayItems?.forEach((di: any) => {
      if (di.isTotalRow && di.totalMeter) {
        const m = parseFloat(di.totalMeter);
        if (!isNaN(m)) totalMeterSum += m;
      }
    });

    const defectItemsProd = (items || []).filter((i: any) => i.detail?.kategori_masalah) || [];
    const prodBCount = defectItemsProd.length;
    const prodBSCount =
      (items || []).filter((i: any) => i.detail?.kategori_masalah && i.hasil_mending === "BS").length || 0;
    prodA = `${totalMeterSum - prodBCount} Meter`;
    prodB = prodBCount;
    prodBS = prodBSCount;

    const inspectBCount = (items || []).filter((i: any) => i.hasil_mending === "B").length || 0;
    const inspectBSCount = (items || []).filter((i: any) => i.hasil_mending === "BS").length || 0;
    inspectA = `${totalMeterSum - inspectBCount} Meter`;
    inspectB = inspectBCount;
    inspectBS = inspectBSCount;
  } else {
    let pA = 0;
    let pB = 0;
    let pBS = 0;

    validItems.forEach((i: any) => {
      const det = i.detail || {};
      const rowNo = det.header?.panel_no || i.displayNo || "";
      const isBs =
        isBsAwalAkhir(i) ||
        isBsAwalAkhir(det) ||
        String(rowNo).toUpperCase().includes("AWAL") ||
        String(rowNo).toUpperCase().includes("AKHIR") ||
        String(rowNo).toUpperCase().includes("BS") ||
        det.jml_hasil_produksi === 0 ||
        det.kategori_masalah === "BS";

      // Hanya kecualikan panel baru sisipan dari QC/Mending; panel asli yang diberi tambahan catatan [QC] tetap dihitung
      const isPanelInsertedByQc =
        !!det.is_inserted_qc ||
        !!det.keterangan_cacat?.includes("[TAMBAHAN QC]") ||
        !!det.keterangan_cacat?.includes("[TAMBAHAN MENDING]") ||
        String(rowNo || "").toUpperCase().includes("QC");

      if (isPanelInsertedByQc) {
        return;
      }

      if (isBs) {
        pBS++;
        return;
      }

      if (hasOperatorProductionDefect(det)) {
        pB++;
      } else {
        pA++;
      }
    });

    prodA = pA;
    prodB = pB;
    prodBS = pBS;

    inspectA = validItems.filter((i: any) => i.hasil_mending === "A").length;
    inspectB = validItems.filter((i: any) => i.hasil_mending === "B").length;
    inspectBS = validItems.filter((i: any) => i.hasil_mending === "BS").length;
  }

  return {
    validItems,
    totalMeterSum,
    prodA,
    prodB,
    prodBS,
    inspectA,
    inspectB,
    inspectBS,
  };
};

export interface QualityProductionReportViewProps {
  mode?: "mending" | "final";
  initialCut?: {
    nomor_mc: string;
    design_id: string;
    potongan_ke: number | string;
    tanggal?: string;
  } | null;
  onBackToList?: () => void;
}

export default function QualityProductionReportView({
  mode = "mending",
  initialCut = null,
  onBackToList,
}: QualityProductionReportViewProps) {
  const isFinalMode = mode === "final";
  const { user } = useAuth();
  const canEditFinal = user?.role === "admin" || user?.role === "kepala_shift";
  const initialCutKey = initialCut
    ? `${initialCut.nomor_mc}_${initialCut.design_id}_${initialCut.potongan_ke}`
    : null;
  const hasAutoOpenedInitialCutRef = React.useRef(false);

  // Inline Edit Final Inspek state
  const [isEditFinalMode, setIsEditFinalMode] = useState(false);
  const [isSavingFinal, setIsSavingFinal] = useState(false);
  const [syncFinalToSheet, setSyncFinalToSheet] = useState(true);
  const [finalSaveNotice, setFinalSaveNotice] = useState<{
    type: "success" | "error";
    text: string;
    sheetSync?: SheetSyncOutcome;
  } | null>(null);
  const [editFinalMetaByPcs, setEditFinalMetaByPcs] = useState<
    Record<string, { tanggal_final: string; petugas_final: string; petugas_final_2: string; start_final: string; finish_final: string }>
  >({});
  const [editFinalGrades, setEditFinalGrades] = useState<Record<string, string>>({});

  const [options, setOptions] = useState<{ mesins: string[], potongans: number[] }>({
    mesins: REGISTERED_MACHINES,
    potongans: []
  });

  const [filters, setFilters] = useState(() => {
    const today = getShiftDate(new Date());
    if (initialCut) {
      const cutDate = initialCut.tanggal || "";
      return {
        nomor_mc: initialCut.nomor_mc || "",
        potongan_ke: String(initialCut.potongan_ke || ""),
        tanggal: cutDate,
        startDate: cutDate,
        endDate: cutDate,
        jenis_kain: "all"
      };
    }
    return {
      nomor_mc: "",
      potongan_ke: "",
      tanggal: today,
      startDate: today,
      endDate: today,
      jenis_kain: "all"
    };
  });

  const [selectedPotonganKey, setSelectedPotonganKey] = useState<string | null>(initialCutKey);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const pendingAutoOpenScanRef = React.useRef<{ nomor_mc?: string; potongan_ke?: string } | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [expandedPotonganKeys, setExpandedPotonganKeys] = useState<Record<string, boolean>>({});

  const togglePotonganRow = (key: string) => {
    setExpandedPotonganKeys((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  // Lightweight summary batches for instant queue rendering
  const [summaryBatches, setSummaryBatches] = useState<any[]>([]);
  // Cached map of detailed records per potongan key: { [key]: pcsArray }
  const [detailDataMap, setDetailDataMap] = useState<Record<string, any[]>>({});
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  const [mechanicDowntimes, setMechanicDowntimes] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const checkIsMeter = (pcs: any) => {
    if (!pcs) return false;
    if (pcs.is_meteran !== undefined) return !!pcs.is_meteran;
    const items = pcs.items || [];
    if (items[0]?.detail?.header?.panel_no === "METERAN") return true;
    if (pcs.allPcsDetails?.[0]?.production_headers?.panel_no === "METERAN") return true;
    if (pcs.header?.panel_no === "METERAN") return true;
    return false;
  };

  const currentPcsData = useMemo(() => {
    if (!selectedPotonganKey) return [];
    return detailDataMap[selectedPotonganKey] || [];
  }, [detailDataMap, selectedPotonganKey]);

  const displayData = useMemo(() => {
    if (!selectedPotonganKey || currentPcsData.length === 0) return [];
    return currentPcsData.map((pcs) => {
      const items = pcs.items || [];
      const isMeter = checkIsMeter(pcs);

      if (isMeter && pcs.allPcsDetails && pcs.allPcsDetails.length > 0) {
        const detailsToDisplay = pcs.allPcsDetails.map((detail: any) => {
          const mendingItem = items.find((item: any) => item.detail?.id === detail.id);
          return {
            ...detail,
            hasil_mending_original: mendingItem?.hasil_mending || null,
            final_inspection_id: detail.final_inspection_id,
            production_headers: detail.production_headers || detail.header || pcs.header,
          };
        }).sort((a: any, b: any) => {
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
        });

        const displayItems: any[] = [];
        let globalRowCount = 0;
        let prevOperatorLastMeter: number | null = null;
        let currentOpStartMeter: number | null = null;
        let currentOpLastMeter: number | null = null;
        let lastOprString = "";

        detailsToDisplay.forEach((item: any, idx: number) => {
          const h = item.production_headers || {};
          const opr = h.operators?.nama_operator || h.pic || "";
          const grp = h.groups?.nama_grup || "";
          const operatorStr = (grp ? `(${grp}) ` : '') + opr;

          if (displayItems.length === 0) {
            lastOprString = operatorStr;
          }

          let isSameAsPrev = false;
          if (operatorStr !== lastOprString && displayItems.length > 0) {
            const totalMeter = currentOpStartMeter !== null && currentOpLastMeter !== null
              ? Math.abs(currentOpLastMeter - currentOpStartMeter)
              : null;
            const [prevGrp, prevOpr] = lastOprString.includes(") ") 
              ? [lastOprString.match(/\(([^)]+)\)/)?.[1] || "", lastOprString.replace(/^\([^)]+\)\s*/, "")]
              : ["", lastOprString];
            displayItems.push({
              id: `total-${lastOprString}-${Math.random()}`,
              isTotalRow: true,
              totalLabel: `Total Produksi${prevGrp ? ` (${prevGrp})` : ""} ${prevOpr}:`,
              totalMeter: totalMeter !== null ? `${totalMeter} Meter` : "-",
            });
            prevOperatorLastMeter = currentOpLastMeter;
            currentOpStartMeter = null;
            currentOpLastMeter = null;
            lastOprString = operatorStr;
            isSameAsPrev = false;
          } else if (displayItems.length > 0) {
            isSameAsPrev = true;
          }

          let hasRealDefects = false;
          if (item.kategori_masalah && !item.kategori_masalah.toUpperCase().includes("ISTIRAHAT")) {
            hasRealDefects = true;
          }
          const hasIstirahatRaw = (item.keterangan_cacat || "").toUpperCase().includes("ISTIRAHAT") || (item.kategori_masalah || "").toUpperCase().includes("ISTIRAHAT") || opr.toUpperCase().includes("ISTIRAHAT");
          const hasIstirahat = hasIstirahatRaw;
          const isIstirahat = hasIstirahat && !hasRealDefects && !item.kategori_masalah && !item.detail_masalah;

          let backupOpName = "";
          if (hasIstirahat) {
            let extractedBackupOp = h.operator_backup || "";
            if (!extractedBackupOp && item.keterangan_cacat) {
              const match = item.keterangan_cacat.match(/\(Backup:\s*([^)]+)\)/i);
              if (match && match[1]) {
                extractedBackupOp = match[1].trim();
              }
            }
            if (!extractedBackupOp && opr.toUpperCase().includes("ISTIRAHAT")) {
              const match = opr.match(/Istirahat\s*\(([^)]+)\)/i);
              if (match && match[1]) {
                extractedBackupOp = match[1].trim();
              } else {
                const parts = opr.split(/Istirahat/i);
                if (parts.length > 1 && parts[1].trim() !== "") {
                  extractedBackupOp = parts[1].trim();
                }
              }
            }
            if (extractedBackupOp) backupOpName = extractedBackupOp;
          }
          const isFinishReport = h.meter_akhir !== null && h.meter_akhir !== undefined && String(h.meter_akhir).trim() !== "";

          let meterDisplay = "-";
          if (item.detail_masalah) {
            const meterMatch = item.detail_masalah.match(/\(Titik:\s*([A-Za-z0-9\s.\-]+)\)/i);
            if (meterMatch && meterMatch[1] && meterMatch[1].includes("-")) {
              meterDisplay = cleanMeterVal(meterMatch[1]);
            }
          }
          if (meterDisplay === "-") {
            if (item.meter_kain !== null && item.meter_kain !== undefined && String(item.meter_kain).trim() !== "") {
              meterDisplay = cleanMeterVal(item.meter_kain);
            } else if (item.detail_masalah) {
              const meterMatch = item.detail_masalah.match(/\(Titik:\s*([A-Za-z0-9\s.\-]+)\)/i);
              if (meterMatch && meterMatch[1]) {
                meterDisplay = cleanMeterVal(meterMatch[1]);
              }
            }
          }
          
          if (meterDisplay === "-") {
            if ((isIstirahat || isFinishReport) && (h.meter_akhir || h.meter_awal)) {
              meterDisplay = cleanMeterVal(h.meter_akhir || h.meter_awal);
            }
          }

          if (!isSameAsPrev) {
            const startTglStr = h.tgl || "-";

            let opExplicitStartMeter: string | null = null;
            for (let sIdx = idx; sIdx < detailsToDisplay.length; sIdx++) {
              const sItem = detailsToDisplay[sIdx];
              const sH = sItem.production_headers || {};
              const sOpr = sH.operators?.nama_operator || sH.pic || "";
              const sGrp = sH.groups?.nama_grup || "";
              const sOperatorStr = (sGrp ? `(${sGrp}) ` : '') + sOpr;
              if (sOperatorStr !== operatorStr) break;
              if (sH.meter_awal !== undefined && sH.meter_awal !== null) {
                opExplicitStartMeter = cleanMeterVal(sH.meter_awal);
                break;
              }
            }

            const startMeter = opExplicitStartMeter !== null
              ? opExplicitStartMeter
              : (prevOperatorLastMeter !== null
                  ? String(prevOperatorLastMeter)
                  : (h.meter_awal !== undefined && h.meter_awal !== null ? cleanMeterVal(h.meter_awal) : "0"));

            displayItems.push({
              id: `start-${idx}-${Math.random()}`,
              isStartRow: true,
              isMeter: true,
              displayNo: (globalRowCount + 1).toString(),
              tglStr: startTglStr,
              grpStr: grp,
              oprStr: opr,
              meterDisplay: startMeter,
              cacatDisplay: "START",
              isGradable: false,
              showTgl: true,
              showGrp: true,
              showOpr: true,
              hasErrorDetail: false
            });
            globalRowCount += 1;
            const startMeterVal = parseFloat(cleanMeterVal(startMeter));
            if (!isNaN(startMeterVal)) {
              if (currentOpStartMeter === null) currentOpStartMeter = startMeterVal;
              currentOpLastMeter = startMeterVal;
            }
            isSameAsPrev = true;
          }

          const finalOprStr = isSameAsPrev ? "" : opr;
          const finalGrpStr = isSameAsPrev ? "" : grp;
          const finalTglStr = isSameAsPrev ? "" : h.tgl || "-";

          const showTgl = !isSameAsPrev;
          const showGrp = !isSameAsPrev;
          const showOpr = !isSameAsPrev;

          const isGradable = !isIstirahat && (!isFinishReport || item.kategori_masalah || item.detail_masalah);
          const cacatForMeter = (item.detail_masalah || item.keterangan_cacat || "")
            .split("\n")
            .map((line: string) => line.replace(/\s*\(Titik:\s*[A-Za-z0-9\s.\-]+\)/gi, "").trim())
            .filter(Boolean)
            .join("\n");
          const cacatText = isIstirahat ? "ISTIRAHAT" : (isFinishReport && !item.kategori_masalah && !item.detail_masalah ? "FINISH" : (cacatForMeter ? cacatForMeter : "-"));

          const isPlaceholder = meterDisplay === "-" && !item.kategori_masalah && !item.detail_masalah && !isIstirahat && !isFinishReport;
          if (!isPlaceholder) {
            displayItems.push({
              detail: item,
              id: item.id || `detail-${idx}-${Math.random()}`,
              hasil_mending: item.hasil_mending_original,
              hasil_mending_original: item.hasil_mending_original,
              isStartRow: false,
              isMeter: true,
              isIstirahat,
              isFinishReport,
              displayNo: (globalRowCount + 1).toString(),
              tglStr: finalTglStr,
              grpStr: finalGrpStr,
              oprStr: finalOprStr,
              meterDisplay,
              cacatDisplay: cacatText,
              isGradable,
              showTgl,
              showGrp,
              showOpr,
              hasIstirahat,
              backupOpName,
              hasErrorDetail: !!item.kategori_masalah || !!item.detail_masalah
            });
            globalRowCount += 1;

            const meterVal = parseFloat(cleanMeterVal(meterDisplay));
            if (!isNaN(meterVal)) {
              if (currentOpStartMeter === null) currentOpStartMeter = meterVal;
              currentOpLastMeter = meterVal;
            }
          }
        });

        if (displayItems.length > 0 && currentOpStartMeter !== null && currentOpLastMeter !== null) {
          const totalMeter = Math.abs(currentOpLastMeter - currentOpStartMeter);
          const [lastGrp, lastOprOnly] = lastOprString.includes(") ") 
            ? [lastOprString.match(/\(([^)]+)\)/)?.[1] || "", lastOprString.replace(/^\([^)]+\)\s*/, "")]
            : ["", lastOprString];
          displayItems.push({
            id: `total-last-${lastOprString}-${Math.random()}`,
            isTotalRow: true,
            totalLabel: `Total Produksi${lastGrp ? ` (${lastGrp})` : ""} ${lastOprOnly}:`,
            totalMeter: `${totalMeter} Meter`,
          });
        }

        return { ...pcs, displayItems };
      }

      const sortedItems = [...items].sort((a, b) => {
        const pA = String(a.detail?.header?.panel_no || "").trim().toUpperCase();
        const pB = String(b.detail?.header?.panel_no || "").trim().toUpperCase();
        if (pA === "METERAN" && pB === "METERAN") {
          return parseFloat(a.detail?.meter_kain || 0) - parseFloat(b.detail?.meter_kain || 0);
        }
        if (pA === "METERAN") return 1;
        if (pB === "METERAN") return -1;
        if (pA.includes("AWAL") && !pB.includes("AWAL")) return -1;
        if (!pA.includes("AWAL") && pB.includes("AWAL")) return 1;
        if (pA.includes("AKHIR") && !pB.includes("AKHIR")) return 1;
        if (!pA.includes("AKHIR") && pB.includes("AKHIR")) return -1;
        return parseInt(pA || "0", 10) - parseInt(pB || "0", 10);
      });

      const displayItems: any[] = [];
      let currentOpCount = 0;
      let lastOprString = "";
      let prevTgl = "";

      sortedItems.forEach((item, idx) => {
        const det = item.detail || {};
        let opr = det.header?.operators?.nama_operator || det.header?.pic || "";
        const grp = det.header?.groups?.nama_grup || "";
        const currentTgl = det.header?.tgl || "";
        const operatorStr = (grp ? `(${grp}) ` : '') + opr;
        
        if (idx === 0) {
          lastOprString = operatorStr;
          prevTgl = currentTgl;
        }

        let isOperatorChanged = false;
        if (operatorStr !== lastOprString && idx > 0) {
          displayItems.push({
            isSummaryRow: true,
            operatorName: lastOprString,
            totalCount: currentOpCount,
            id: `summary-${idx}`
          });
          currentOpCount = 0;
          lastOprString = operatorStr;
          isOperatorChanged = true;
        }

        const isFirstDataRow = idx === 0;
        const isFirstRowForOperator = isFirstDataRow || isOperatorChanged;

        // Tanggal rule (Rule 6 & 7): show on row 0 or when date changes from previous row
        let showTgl = false;
        if (isFirstDataRow || (currentTgl && currentTgl !== prevTgl)) {
          showTgl = true;
          prevTgl = currentTgl;
        }

        // Group rule (Rule 6 & 8): show on row 0 or when operator changes
        let showGrp = isFirstRowForOperator;

        const hasRealDefects = (det.kategori_masalah && !det.kategori_masalah.toUpperCase().includes("ISTIRAHAT")) || (det.detail_masalah && !det.detail_masalah.toUpperCase().includes("ISTIRAHAT"));
        const hasIstirahatRaw = (det.keterangan_cacat || "").toUpperCase().includes("ISTIRAHAT") || 
                                (det.kategori_masalah || "").toUpperCase().includes("ISTIRAHAT") || 
                                opr.toUpperCase().includes("ISTIRAHAT") ||
                                !!det.header?.operator_backup ||
                                !!det.production_headers?.operator_backup ||
                                !!item.header?.operator_backup;
        const hasIstirahat = hasIstirahatRaw;

        let backupOpName = "";
        if (hasIstirahatRaw) {
          let extractedBackupOp = det.header?.operator_backup || det.production_headers?.operator_backup || item.header?.operator_backup || "";
          if (!extractedBackupOp && det.keterangan_cacat) {
            const match = det.keterangan_cacat.match(/\(Backup:\s*([^)]+)\)/i);
            if (match && match[1]) extractedBackupOp = match[1].trim();
          }
          if (!extractedBackupOp && opr.toUpperCase().includes("ISTIRAHAT")) {
            const match = opr.match(/Istirahat\s*\(([^)]+)\)/i);
            if (match && match[1]) {
              extractedBackupOp = match[1].trim();
            } else {
              const parts = opr.split(/Istirahat/i);
              if (parts.length > 1 && parts[1].trim() !== "") extractedBackupOp = parts[1].trim();
            }
          }
          if (extractedBackupOp) backupOpName = extractedBackupOp;
        }

        // Operator column rule (Rule 6, 9, 10, 12):
        // Rule 12: If data with rest label is on the FIRST ROW of data (or first row of operator), priority is OPERATOR NAME
        // Rule 10: Exception for operator column, can contain "Istirahat" on subsequent rows if labeled rest
        let displayOperator = "";
        if (isFirstRowForOperator) {
          displayOperator = opr || "-";
        } else if (hasIstirahat) {
          displayOperator = "Istirahat";
        } else {
          displayOperator = "";
        }

        const isIstirahat = hasIstirahat;

        displayItems.push({
          ...item,
          hasIstirahat,
          isIstirahat,
          backupOpName,
          showTgl,
          showGrp,
          displayTgl: showTgl ? currentTgl : "",
          displayGrp: showGrp ? grp : "",
          displayOpr: displayOperator,
          isFirstRowForOperator
        });

        const isItemDeleted = !!item.is_deleted || !!det.is_deleted || det.status_inspeksi === "Dihapus" || det.status_mending === "Dihapus" || (det.keterangan_cacat || "").includes("[DIHAPUS]") || (det.detail_masalah || "").includes("PANEL DIHAPUS");
        if (!isItemDeleted) {
          currentOpCount += Number(det.jml_hasil_produksi !== undefined && det.jml_hasil_produksi !== null ? det.jml_hasil_produksi : 1);
        }
        
        if (idx === sortedItems.length - 1) {
          displayItems.push({
            isSummaryRow: true,
            operatorName: operatorStr,
            totalCount: currentOpCount,
            id: `summary-end`
          });
        }
      });

      return { ...pcs, displayItems };
    });
  }, [currentPcsData, selectedPotonganKey]);

  const selectedPcsData = displayData;

  const groupedPotongans = useMemo(() => {
    const map = new Map<string, any>();
    summaryBatches.forEach((batch: any) => {
      const batchDate = batch.tanggal_mending || batch.tanggal_final;
      if (filters.startDate) {
        if (filters.endDate && filters.endDate !== filters.startDate) {
          if (batchDate < filters.startDate || batchDate > filters.endDate) return;
        } else {
          if (batchDate !== filters.startDate) return;
        }
      } else if (filters.tanggal && batchDate !== filters.tanggal) {
        return;
      }
      const isMeter = !!batch.is_meteran;
      if (filters.jenis_kain && filters.jenis_kain !== "all") {
        const type = isMeter ? "meteran" : "panel";
        if (type !== filters.jenis_kain) return;
      }

      const key = `${batch.nomor_mc}_${batch.design_id}_${batch.potongan_ke}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          nomor_mc: batch.nomor_mc,
          design_id: batch.design_id,
          potongan_ke: batch.potongan_ke,
          tanggal_mending: batch.tanggal_mending,
          petugas_mending: new Set([batch.petugas_mending]),
          pcsList: [batch],
          isMeter,
          totalA: Number(batch.mending_grade_a || 0),
          totalB: Number(batch.mending_grade_b || 0),
          totalBS: Number(batch.mending_grade_bs || 0),
          totalPanel: Number(batch.total_panel || 0),
          no_order_barang: batch.no_order_barang || "",
          no_customer: batch.no_customer || "",
          tanggal_potong: batch.tanggal_potong || "",
          berat_kain: batch.berat_kain ?? null,
        });
      } else {
        const pot = map.get(key);
        if (batch.petugas_mending) pot.petugas_mending.add(batch.petugas_mending);
        pot.pcsList.push(batch);
        pot.totalA += Number(batch.mending_grade_a || 0);
        pot.totalB += Number(batch.mending_grade_b || 0);
        pot.totalBS += Number(batch.mending_grade_bs || 0);
        pot.totalPanel += Number(batch.total_panel || 0);
        if (!pot.no_order_barang && batch.no_order_barang) pot.no_order_barang = batch.no_order_barang;
        if (!pot.no_customer && batch.no_customer) pot.no_customer = batch.no_customer;
        if (!pot.tanggal_potong && batch.tanggal_potong) pot.tanggal_potong = batch.tanggal_potong;
        if (pot.berat_kain === null && batch.berat_kain !== null && batch.berat_kain !== undefined) {
          pot.berat_kain = batch.berat_kain;
        }
      }
    });

    return Array.from(map.values()).map(p => ({
      ...p,
      petugas_mending: Array.from(p.petugas_mending).filter(Boolean).join(", "),
      jumlahPanelDisplay: p.totalPanel > 0 ? p.totalPanel : (p.totalA + p.totalB + p.totalBS),
    }));
  }, [summaryBatches, filters.tanggal, filters.startDate, filters.endDate, filters.jenis_kain]);

  useEffect(() => {
    getMendingReportOptions().then(res => {
      if (res.success && res.data) {
        setOptions({
          mesins: (res.data.mesins as any[]).sort(),
          potongans: (res.data.potongans as any[]).sort((a,b) => Number(a) - Number(b))
        });
      }
    });
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      handleSearch(undefined, Boolean(initialCut && !hasAutoOpenedInitialCutRef.current));
      setCurrentPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [filters.nomor_mc, filters.potongan_ke, filters.startDate, filters.endDate, filters.tanggal]);

  useEffect(() => {
    if (initialCut && initialCutKey && !hasAutoOpenedInitialCutRef.current) {
      hasAutoOpenedInitialCutRef.current = true;
      handleSelectPotongan({
        key: initialCutKey,
        nomor_mc: initialCut.nomor_mc,
        design_id: initialCut.design_id,
        potongan_ke: initialCut.potongan_ke,
        tanggal_mending: initialCut.tanggal || "",
      });
    }
  }, [initialCut, initialCutKey]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filters.tanggal, filters.startDate, filters.endDate, filters.jenis_kain]);

  // Jika hasil scan QR menemukan tepat 1 potongan yang cocok, langsung buka detail form-nya
  useEffect(() => {
    const pending = pendingAutoOpenScanRef.current;
    if (!pending || isLoading) return;
    if (groupedPotongans.length === 1) {
      pendingAutoOpenScanRef.current = null;
      handleSelectPotongan(groupedPotongans[0]);
    } else if (groupedPotongans.length > 0 && pending.nomor_mc && pending.potongan_ke) {
      const exact = groupedPotongans.find(
        (p) =>
          String(p.nomor_mc || "").toUpperCase() === pending.nomor_mc!.toUpperCase() &&
          String(p.potongan_ke || "") === String(pending.potongan_ke)
      );
      if (exact) {
        pendingAutoOpenScanRef.current = null;
        handleSelectPotongan(exact);
      }
    }
  }, [groupedPotongans, isLoading]);

  const handleQrScan = (parsed: ParsedDjiQr) => {
    setIsScannerOpen(false);
    const mc = (parsed.nomor_mc || "").trim().toUpperCase();
    const pot = (parsed.potongan_ke || "").trim();
    if (!mc && !pot) return;

    pendingAutoOpenScanRef.current = { nomor_mc: mc || undefined, potongan_ke: pot || undefined };
    setSelectedPotonganKey(null);
    setFilters({
      nomor_mc: mc,
      potongan_ke: pot,
      tanggal: "",
      startDate: "",
      endDate: "",
      jenis_kain: "all",
    });
  };

  const handleSearch = async (e?: React.FormEvent, preserveSelected: boolean = false) => {
    if (e) e.preventDefault();
    
    setIsLoading(true);
    setErrorMsg(null);
    setHasSearched(true);
    if (!preserveSelected) {
      setSelectedPotonganKey(null);
    }
    
    try {
      const res = await getMendingReportSummary(
        filters.nomor_mc || undefined, 
        filters.potongan_ke || undefined,
        filters.tanggal || undefined,
        filters.startDate || undefined,
        filters.endDate || undefined
      );

      if (res.success && res.data) {
        setSummaryBatches(res.data);
      } else {
        setErrorMsg(res.error || "Gagal mengambil data laporan.");
        setSummaryBatches([]);
      }
    } catch (err: any) {
      setErrorMsg("Terjadi kesalahan jaringan.");
      setSummaryBatches([]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectPotongan = async (pot: any) => {
    const key = pot.key;
    setSelectedPotonganKey(key);
    
    if (!detailDataMap[key]) {
      setIsLoadingDetail(true);
      try {
        const [res, mechRes] = await Promise.all([
          getMendingReportDetailByPotongan(pot.nomor_mc, pot.design_id, parseInt(pot.potongan_ke)),
          getMechanicDowntimesForReport(pot.tanggal_mending || undefined, pot.nomor_mc || undefined)
        ]);

        if (mechRes.success && mechRes.data) {
          setMechanicDowntimes(mechRes.data);
        }

        if (res.success && res.data) {
          const sortedData = [...res.data].sort((a, b) => {
            return Number(a.detail?.pcs_index || a.pcs_index || 1) - Number(b.detail?.pcs_index || b.pcs_index || 1);
          });

          const updatedData = await Promise.all(
            sortedData.map(async (pcs: any) => {
              const isMeter = checkIsMeter(pcs);
              if (!isMeter) {
                return { ...pcs, allPcsDetails: pcs.items?.map((i: any) => i.detail) || [] };
              }
              const headerInfo = pcs.header || {};
              const nomor_mc = pcs.nomor_mc;
              const design_id = headerInfo.design_id;
              const potongan_ke = pcs.potongan_ke;
              const pcs_index = pcs.detail?.pcs_index || pcs.pcs_index;

              const detailsRes = await getAllDetailsForPcs(
                nomor_mc,
                design_id,
                parseInt(potongan_ke),
                parseInt(pcs_index)
              );

              if (detailsRes.success && detailsRes.data) {
                return { ...pcs, allPcsDetails: detailsRes.data };
              }
              return { ...pcs, allPcsDetails: [] };
            })
          );

          setDetailDataMap(prev => ({ ...prev, [key]: updatedData }));
        }
      } catch (err) {
        console.error("Error fetching potongan detail:", err);
      } finally {
        setIsLoadingDetail(false);
      }
    }
  };

  const handleExportExcel = () => {
    const exportSource = selectedPcsData;
    const exportDisplaySource = selectedPcsData;

    if (exportSource.length === 0) {
      alert("Silakan klik 'Lihat Detail' pada salah satu potongan terlebih dahulu untuk mengunduh laporan Excel.");
      return;
    }
    const headerRow = exportSource[0]?.header || {};
    const firstPcs = exportSource[0];

    const isReportMeter = checkIsMeter(firstPcs);
    const reportType = isReportMeter ? "ALL OVER" : "PANEL";

    const wb = xlsx.utils.book_new();
    const wsData: any[][] = [];

    // Header Title
    wsData.push(["", "", "", "", "", "", "", "", "", "", "", "", "", "", `FORM KUALITAS PRODUKSI KAIN ${reportType}`]);
    wsData.push([]);
    wsData.push([]);
    
    // Header Info
    wsData.push(["", "Design                    ", "", ":", headerRow.design_id || "", "", "", "", "", "", "", "Potongan ke", "", ":", headerRow.potongan_ke || ""]);
    wsData.push(["", "Nomor Mc           ", "", ":", headerRow.nomor_mc || "", "", "", "", "", "", "", "Roll no", "", ":", firstPcs.roll_no || ""]);
    wsData.push(["", "Tanggal produksi", "", ":", headerRow.tgl || "", "", "", "", "", "", "", "Jenis Benang Dsr", "", ":", headerRow.jenis_benang_dasar || ""]);
    wsData.push(["", "Tanggal potong", "", ":", headerRow.tanggal_potong || headerRow.tgl || "", "", "", "", "", "", "", "Liner", "", ":", headerRow.liner || ""]);
    wsData.push(["", "Pick", "", ":", headerRow.pick || "", "", "", "", "", "", "", "Heavy", "", ":", headerRow.heavy || ""]);
    wsData.push(["", "Course", "", ":", headerRow.course || "", "", "", "", "", "", "", "Shadow", "", ":", headerRow.shadow || ""]);
    wsData.push(["", "Rpm", "", ":", headerRow.rpm || "", "", "", "", "", "", "", "Pinggiran", "", ":", headerRow.pinggiran || ""]);
    wsData.push(["", "No. Order Barang", "", ":", headerRow.no_order_barang || "", "", "", "", "", "", "", "No. costumer", "", ":", headerRow.no_customer || ""]);
    wsData.push([]);

    // Table Headers
    const pcsRow: any[] = [""];
    const titleRow: any[] = [""];
    const gradeRow: any[] = [""];
    
    exportSource.forEach((pcs, idx) => {
      const isFirst = idx === 0;
      const spacing = isFirst ? 0 : 3;
      for (let i = 0; i < spacing; i++) {
        pcsRow.push("");
        titleRow.push("");
        gradeRow.push("");
      }

      const pcsLabel = `PCS ${pcs.detail.pcs_index}`;
      pcsRow.push(pcsLabel, "", "", "", "", "", "", "", "");
      titleRow.push("PNL NO", "TGL", "Group", "Operator", "KET ✓/X", "KETERANGAN CACAT", "INSPECTING", "", "");
      gradeRow.push("", "", "", "", "", "", "A", "B", "BS");
    });
    
    wsData.push(pcsRow);
    wsData.push(titleRow);
    wsData.push(gradeRow);

    // Find max items across all PCS
    let maxItems = 0;
    exportDisplaySource.forEach(pcs => {
      if (pcs.displayItems && pcs.displayItems.length > maxItems) {
        maxItems = pcs.displayItems.length;
      }
    });

    // Populate Items Data
    for (let i = 0; i < maxItems; i++) {
      const row: any[] = [""];
      exportDisplaySource.forEach((pcs, idx) => {
        const isFirst = idx === 0;
        const spacing = isFirst ? 0 : 3;
        for (let s = 0; s < spacing; s++) {
          row.push("");
        }

        const item = pcs.displayItems && pcs.displayItems.length > i ? pcs.displayItems[i] : null;
        if (item) {
          if (item.isSummaryRow) {
            row.push("", "", `Total Produksi ${item.operatorName}:`, item.totalCount, "", "", "", "", "");
          } else if (item.isTotalRow) {
            row.push("", "", item.totalLabel, item.totalMeter, "", "", "", "", "");
          } else if (item.isMeter) {
            const pnlNo = item.meterDisplay;
            const tgl = item.tglStr;
            const grpStr = item.grpStr;
            let oprStr = item.oprStr;
            if (item.hasIstirahat) oprStr = "Istirahat";
            
            const ket = !item.isGradable ? "" : (item.hasErrorDetail ? "X" : "✓");
            
            let cacat = item.cacatDisplay;
            if (item.backupOpName && item.hasIstirahat) {
              cacat = item.backupOpName + "\n" + cacat;
            }
            
            const grade = item.hasil_mending_original || item.hasil_mending;
            const gradeA = (item.isGradable && grade === "A") ? "A" : "";
            const gradeB = (item.isGradable && grade === "B") ? "B" : "";
            const gradeBS = (item.isGradable && grade === "BS") ? "BS" : "";
            row.push(pnlNo, tgl, grpStr, oprStr, ket, cacat, gradeA, gradeB, gradeBS);
          } else {
            const det = item.detail || {};
            const pnlNo = det.header?.panel_no === "METERAN" ? det.meter_kain : det.header?.panel_no;
            const tgl = item.hideOperatorAndDate ? "" : (det.header?.tgl || "");
            let opr = det.header?.operators?.nama_operator || det.header?.pic || "";
            const grp = det.header?.groups?.nama_grup || "";
            const grpStr = item.hideOperatorAndDate ? "" : grp;
            let oprStr = item.hasIstirahat ? "Istirahat" : (item.hideOperatorAndDate ? "" : opr);
            let displayKeterangan = det.keterangan_cacat || "";
            if (item.hasIstirahat) {
              displayKeterangan = displayKeterangan.replace(/\[?(SEBELUM|LAPORAN)?\s*ISTIRAHAT\]?/gi, "").trim();
              displayKeterangan = displayKeterangan.replace(/^,\s*|\s*,\s*$/g, "");
            }
            
            let cacatLines: string[] = [];
            const katsRaw = det.kategori_masalah;
            const kats = katsRaw ? (Array.isArray(katsRaw) ? katsRaw : katsRaw.split(",").map((s: string) => s.trim())) : [];
            const displayDetail = det.detail_masalah || "";
            
            const pushDetailsForCat = (k: string, d: string) => {
              if (!d) {
                cacatLines.push(k);
                return;
              }
              const knownDetailsForCat = PROBLEM_DETAILS[k] || [];
              const matchedDetails: string[] = [];
              let remainingD = d;
              
              const sortedKnown = [...knownDetailsForCat].sort((a, b) => b.length - a.length);
              sortedKnown.forEach(known => {
                if (remainingD.includes(known)) {
                  matchedDetails.push(known);
                  remainingD = remainingD.replace(known, "");
                }
              });
              
              if (matchedDetails.length > 0) {
                const customParts = remainingD.split(",").map((s: string) => s.trim()).filter(Boolean);
                matchedDetails.forEach(match => cacatLines.push(`${k} - ${match}`));
                customParts.forEach(custom => cacatLines.push(`${k} - ${custom}`));
              } else {
                const parts = d.split(",").map((s: string) => s.trim()).filter(Boolean);
                parts.forEach(p => cacatLines.push(`${k} - ${p}`));
              }
            };
            
            if (kats.length > 0) {
              if (displayDetail.includes(" | ")) {
                const catDetails = displayDetail.split(" | ");
                for (let i = 0; i < Math.max(kats.length, catDetails.length); i++) {
                  const k = kats[i] || "Unknown";
                  const d = catDetails[i] || "";
                  pushDetailsForCat(k, d);
                }
              } else if (displayDetail) {
                if (kats.length === 1) {
                  pushDetailsForCat(kats[0], displayDetail);
                } else {
                  const dets = displayDetail.split(", ");
                  if (kats.length === dets.length) {
                    for (let i = 0; i < kats.length; i++) {
                      pushDetailsForCat(kats[i], dets[i]);
                    }
                  } else {
                    dets.forEach((det: string) => {
                      let foundKat = "Unknown";
                      for (const [kat, detList] of Object.entries(PROBLEM_DETAILS || {})) {
                        if ((detList as string[]).some((d: string) => det.toLowerCase().includes(d.toLowerCase()))) {
                          foundKat = kat;
                          break;
                        }
                      }
                      cacatLines.push(`${foundKat !== "Unknown" ? foundKat + " - " : ""}${det}`);
                    });
                  }
                }
              } else {
                cacatLines.push(kats.join(", "));
              }
            } else if (displayDetail) {
              cacatLines.push(displayDetail);
            }
            
            let ketCacat = displayKeterangan;
            const hasTambahanQC = ketCacat.includes("[TAMBAHAN QC]");
            ketCacat = ketCacat.replace(/\[?(SEBELUM|LAPORAN)?\s*ISTIRAHAT\]?/gi, "").trim();
            ketCacat = ketCacat.replace(/\[TAMBAHAN QC\]/gi, "").trim();
            ketCacat = ketCacat.replace(/^,\s*|\s*,\s*$/g, "");

            const hasDefectsArray = item.production_defects && Array.isArray(item.production_defects) && item.production_defects.length > 0;

            if (ketCacat && !hasDefectsArray) {
              if (cacatLines.length > 0) {
                const parts = ketCacat.split(",").map((s: string) => s.trim()).filter(Boolean);
                
                cacatLines = cacatLines.map((line, i) => {
                  if (line.match(/\(Blok/i)) return line;
                  if (line.includes("[QC]") || line.includes("[TAMBAHAN QC]") || line.includes("[TAMBAHAN MENDING]")) return line;
                  const lineKat = line.includes(" - ") ? line.split(" - ")[0].trim() : "";
                  let partIndex = i;
                  
                  if (lineKat && kats.includes(lineKat)) {
                     partIndex = kats.indexOf(lineKat);
                  }
                  
                  if (partIndex < parts.length && parts[partIndex] && parts[partIndex] !== "") {
                    const cleanB = parts[partIndex].replace(/blok\s*/gi, "").trim();
                    return cleanB ? `${line} (Blok ${cleanB})` : line;
                  }
                  return line;
                });
              } else {
                const cleanB = ketCacat.replace(/blok\s*/gi, "").trim();
                if (cleanB && !cleanB.toUpperCase().includes("START") && !cleanB.toUpperCase().includes("FINISH") && !cleanB.toLowerCase().includes("backup") && !cleanB.toLowerCase().includes("istirahat") && cleanB !== "()" && cleanB !== "-") {
                  cacatLines.push(`(Blok ${cleanB})`);
                }
              }
            }

            if (hasTambahanQC) {
              if (cacatLines.length === 0) {
                cacatLines.push("[TAMBAHAN QC]");
              } else {
                for (let i = 0; i < cacatLines.length; i++) {
                  cacatLines[i] = cacatLines[i] + " [TAMBAHAN QC]";
                }
              }
            }
            if (item.backupOpName && item.hasIstirahat) {
              cacatLines.unshift(item.backupOpName);
            }
            
            const isDel = !item.isMeter && (
              !!item.is_deleted ||
              !!det.is_deleted ||
              det.status_inspeksi === "Dihapus" ||
              det.status_mending === "Dihapus" ||
              (det.keterangan_cacat || "").includes("[DIHAPUS]") ||
              (det.detail_masalah || "").includes("PANEL DIHAPUS")
            );

            if (isDel) {
              row.push(pnlNo, tgl, grpStr, oprStr, "-", "[Panel Dihapus]", "", "", "");
            } else {
              let cacat = cacatLines.join("\n");
              
              const gradeA = item.hasil_mending === "A" ? "A" : "";
              const gradeB = item.hasil_mending === "B" ? "B" : "";
              const gradeBS = item.hasil_mending === "BS" ? "BS" : "";
              const ket = det.kategori_masalah ? "X" : "✓";

              row.push(pnlNo, tgl, grpStr, oprStr, ket, cacat, gradeA, gradeB, gradeBS);
            }
          }
        } else {
          row.push("", "", "", "", "", "", "", "", "");
        }
      });
      wsData.push(row);
    }

    // Summary Tables at the bottom
    wsData.push([]); // empty row
    
    const sumTitleRow: any[] = [""];
    const sumRowA: any[] = [""];
    const sumRowB: any[] = [""];
    const sumRowBS: any[] = [""];
    const infoBlank: any[] = [""];
    const infoRow1: any[] = [""];
    const infoRow2: any[] = [""];
    const infoRow3: any[] = [""];
    const infoRow4: any[] = [""];
    const infoRow5: any[] = [""];
    const infoRow6: any[] = [""];

    exportSource.forEach((pcs, idx) => {
      const isFirst = idx === 0;
      const spacing = isFirst ? 0 : 3;
      for (let i = 0; i < spacing; i++) {
        sumTitleRow.push("");
        sumRowA.push("");
        sumRowB.push("");
        sumRowBS.push("");
        infoBlank.push("");
        infoRow1.push("");
        infoRow2.push("");
        infoRow3.push("");
        infoRow4.push("");
        infoRow5.push("");
        infoRow6.push("");
      }
      
      const items = pcs.items || [];
      const isMeter = checkIsMeter(pcs);
      const {
        totalMeterSum,
        prodA,
        prodB,
        prodBS,
        inspectA,
        inspectB,
        inspectBS,
      } = calculatePcsSummaryMetrics(pcs, items, isMeter);

      const gradeInfo = calculateOverallGradeData(items, isMeter, totalMeterSum);
      const { overallGrade, bucket, totalQty, totalCacat } = gradeInfo;

      const sortedItems = items;
      const totalSetelahInspect = isMeter ? `${totalMeterSum} Meter` : sortedItems.length;
      const beratInspect = pcs.qc_batch?.berat_kain || "";
      const tanggalInspect = pcs.qc_batch?.tanggal_inspeksi || "";
      const petugasInspect = [pcs.qc_batch?.petugas_inspeksi, pcs.qc_batch?.petugas_inspeksi_2, pcs.qc_batch?.petugas_inspeksi_3].filter(Boolean).join(", ") || "";
      const startInspect = pcs.qc_batch?.start_inspect || "";
      const finishInspect = pcs.qc_batch?.finish_inspect || "";

      const qcBatch = pcs.qc_batch || {};
      let elapsedQc = qcBatch.elapsed_seconds;
      let pauseQc = qcBatch.pause_seconds || 0;
      if (elapsedQc === undefined || elapsedQc === null) {
        const m = (qcBatch.keterangan_qc || "").match(/\[ELAPSED:(\d+)\]/);
        if (m && m[1]) elapsedQc = parseInt(m[1], 10);
      }
      if (!pauseQc) {
        const mp = (qcBatch.keterangan_qc || "").match(/\[PAUSE:(\d+)\]/);
        if (mp && mp[1]) pauseQc = parseInt(mp[1], 10);
      }
      const durasiQc = calculateDurationStr(startInspect, finishInspect, pauseQc, elapsedQc);

      const mndBatch = pcs.mending_batch || {};
      let elapsedMnd = mndBatch.elapsed_seconds;
      let pauseMnd = mndBatch.pause_seconds || 0;
      if (elapsedMnd === undefined || elapsedMnd === null) {
        const m = (mndBatch.keterangan_mending || "").match(/\[ELAPSED:(\d+)\]/);
        if (m && m[1]) elapsedMnd = parseInt(m[1], 10);
      }
      if (!pauseMnd) {
        const mp = (mndBatch.keterangan_mending || "").match(/\[PAUSE:(\d+)\]/);
        if (mp && mp[1]) pauseMnd = parseInt(mp[1], 10);
      }
      const durasiMnd = calculateDurationStr(pcs.start_mending || mndBatch.start_mending, pcs.finish_mending || mndBatch.finish_mending, pauseMnd, elapsedMnd);

      const finalBatch = pcs.final_batch || pcs || {};
      let elapsedFinal = finalBatch.elapsed_seconds;
      let pauseFinal = finalBatch.pause_seconds || 0;
      if (elapsedFinal === undefined || elapsedFinal === null) {
        const m = (finalBatch.keterangan_final || "").match(/\[ELAPSED:(\d+)\]/);
        if (m && m[1]) elapsedFinal = parseInt(m[1], 10);
      }
      if (!pauseFinal) {
        const mp = (finalBatch.keterangan_final || "").match(/\[PAUSE:(\d+)\]/);
        if (mp && mp[1]) pauseFinal = parseInt(mp[1], 10);
      }
      const durasiFinal = calculateDurationStr(pcs.start_final || finalBatch.start_final, pcs.finish_final || finalBatch.finish_final, pauseFinal, elapsedFinal);

      const unit = isMeter ? 'Meter' : 'Panel';

      sumTitleRow.push("KET", "Produksi", "Setelah Inspect", "", "GRADE KESELURUHAN", "", "", "", "");
      sumRowA.push("Total Grade A", prodA, inspectA, "", overallGrade, "", "", "", "");
      sumRowB.push("Total Grade B", prodB, inspectB, "", bucket > 0 ? `Kategori: Max ${bucket} ${unit}` : "", "", "", "", "");
      sumRowBS.push("BS", prodBS, inspectBS, "", `Total: ${totalQty} ${unit} • Cacat: ${totalCacat}`, "", "", "", "");

      infoBlank.push("", "", "", "", "", "", "", "", "");
      infoRow1.push(`Total ${unit} Setelah di Inspecting`, ":", totalSetelahInspect, "", `Petugas Inspecting`, ":", petugasInspect, "", `Petugas Final Inspek`, ":", pcs.petugas_final || pcs.final_batch?.petugas_final || "");
      infoRow2.push(`Berat Inspecting`, ":", beratInspect, "", `Start Inspect`, ":", formatDateTimeStr(tanggalInspect, startInspect, finishInspect, elapsedQc, pauseQc), "", `Start Final Inspek`, ":", formatDateTimeStr(pcs.tanggal_final || pcs.final_batch?.tanggal_final, pcs.start_final || pcs.final_batch?.start_final, pcs.finish_final || pcs.final_batch?.finish_final, elapsedFinal, pauseFinal));
      infoRow3.push(`Petugas Mending`, ":", pcs.petugas_mending || "", "", `Finish Inspect`, ":", formatDateTimeStr(tanggalInspect, finishInspect), "", `Finish Final Inspek`, ":", formatDateTimeStr(pcs.tanggal_final || pcs.final_batch?.tanggal_final, pcs.finish_final || pcs.final_batch?.finish_final));
      infoRow4.push(`Start Mending`, ":", formatDateTimeStr(pcs.tanggal_mending, pcs.start_mending, pcs.finish_mending, elapsedMnd, pauseMnd), "", `Durasi Inspect`, ":", durasiQc, "", `Durasi Final Inspek`, ":", durasiFinal);
      infoRow5.push(`Finish Mending`, ":", formatDateTimeStr(pcs.tanggal_mending, pcs.finish_mending), "", `Durasi Mending`, ":", durasiMnd, "", "", "", "");
    });

    wsData.push(sumTitleRow);
    wsData.push(sumRowA);
    wsData.push(sumRowB);
    wsData.push(sumRowBS);
    wsData.push(infoBlank);
    wsData.push(infoRow1);
    wsData.push(infoRow2);
    wsData.push(infoRow3);
    wsData.push(infoRow4);
    wsData.push(infoRow5);

    const ws = xlsx.utils.aoa_to_sheet(wsData);
    xlsx.utils.book_append_sheet(wb, ws, "Hasil Produksi");
    
    // Download
    const fileName = `Hasil_Produksi_Mending_${filters.nomor_mc}_Potongan${filters.potongan_ke}.xlsx`;
    xlsx.writeFile(wb, fileName);
  };

  const headerInfo = selectedPcsData.length > 0 ? (selectedPcsData[0]?.header || selectedPcsData[0]?.items?.[0]?.detail?.header) : null;

  const getOverallGradeInfo = (totalQty: number, totalCacat: number, isMeter: boolean) => {
    let grade = "-";
    let bucket = 0;
    
    if (totalQty === 0) return { grade, bucket };
    
    if (isMeter) {
      bucket = 300;
      if (totalQty > 450) bucket = 500;
      else if (totalQty > 400) bucket = 450;
      else if (totalQty > 350) bucket = 400;
      else if (totalQty > 300) bucket = 350;
      else bucket = 300;
      
      let limitA = 9, limitB = 15, limitC = 21;
      if (bucket === 350) { limitA = 11; limitB = 18; limitC = 25; }
      if (bucket === 400) { limitA = 12; limitB = 20; limitC = 28; }
      if (bucket === 450) { limitA = 14; limitB = 23; limitC = 32; }
      if (bucket === 500) { limitA = 15; limitB = 25; limitC = 35; }
      
      if (totalCacat <= limitA) grade = "A";
      else if (totalCacat <= limitB) grade = "B";
      else if (totalCacat <= limitC) grade = "C";
      else grade = "D";
    } else {
      bucket = 50;
      if (totalQty > 125) bucket = 150;
      else if (totalQty > 120) bucket = 125;
      else if (totalQty > 100) bucket = 120;
      else if (totalQty > 75) bucket = 100;
      else if (totalQty > 65) bucket = 75;
      else if (totalQty > 50) bucket = 65;
      else bucket = 50;

      let limitA = 5, limitB = 8, limitC = 10; 
      if (bucket === 65) { limitA = 7; limitB = 10; limitC = 13; }
      if (bucket === 75) { limitA = 8; limitB = 12; limitC = 15; }
      if (bucket === 100) { limitA = 10; limitB = 15; limitC = 19; }
      if (bucket === 120) { limitA = 12; limitB = 18; limitC = 23; }
      if (bucket === 125) { limitA = 13; limitB = 19; limitC = 25; }
      if (bucket === 150) { limitA = 15; limitB = 23; limitC = 29; }

      if (totalCacat <= limitA) grade = "A";
      else if (totalCacat <= limitB) grade = "B";
      else if (totalCacat <= limitC) grade = "C";
      else grade = "D";
    }
    
    return { grade, bucket };
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto pb-20 animate-fadeIn px-2.5 sm:px-4 md:px-6">
      {/* Integrated Header & Filter Card */}
      <div className="bg-white/95 backdrop-blur-sm rounded-2xl p-4 sm:p-6 shadow-sm hover:shadow-md transition-shadow duration-300 border border-slate-200/80 relative z-20 mb-4 sm:mb-6">
        {/* Decorative Top Accent */}
        <div className="absolute top-0 left-6 right-6 h-[3px] bg-gradient-to-r from-sky-400 via-[#0070bc] to-indigo-500 rounded-full opacity-80 z-10" />

        {/* Header Section inside Card */}
        <div className="-mx-4 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 pt-4 sm:pt-5 pb-4 mb-4 sm:mb-5 rounded-t-2xl bg-gradient-to-br from-slate-50/90 via-white to-sky-50/40 border-b border-slate-200/70 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-[#0070bc] via-sky-600 to-[#004777] text-white flex items-center justify-center shadow-md shadow-[#0070bc]/25 shrink-0 ring-4 ring-sky-100/80">
              <FileSpreadsheet className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.2]" />
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-black text-slate-800 tracking-tight leading-tight">
                  {isFinalMode ? "Riwayat Final Inspeksi" : "Laporan Kualitas Produksi Mending"}
                </h1>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-black bg-[#0070bc]/10 text-[#0070bc] border border-[#0070bc]/20 tracking-tight">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0070bc]" />
                  {groupedPotongans.length} Potongan
                </span>
              </div>
              <p className="text-xs sm:text-sm font-medium text-slate-500 mt-0.5 leading-snug">
                {isFinalMode
                  ? "Lihat dan analisis rincian hasil inspeksi, mending & final inspek per potongan kain (Panel & All Over)."
                  : "Lihat dan analisis rincian hasil inspeksi & mending per potongan kain (Panel & All Over)."}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 w-full lg:w-auto shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setIsScannerOpen(true)}
              className="h-9 sm:h-10 px-3.5 rounded-xl bg-[#0070bc] hover:bg-[#005a96] active:scale-95 text-white text-xs font-black shadow-md shadow-[#0070bc]/20 transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              title="Cari potongan dengan Scan QR / Barcode"
            >
              <QrCode className="w-4 h-4 shrink-0" />
              <span>Scan Barcode</span>
            </button>

            {(filters.nomor_mc || filters.potongan_ke || filters.tanggal || filters.startDate || filters.jenis_kain !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setFilters({ nomor_mc: "", potongan_ke: "", tanggal: "", startDate: "", endDate: "", jenis_kain: "all" });
                }}
                className="h-9 sm:h-10 px-3.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200/80 hover:border-rose-600 font-bold text-xs transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap"
                title="Reset Semua Filter"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Reset Filter</span>
              </button>
            )}

            {selectedPotonganKey !== null && selectedPcsData.length > 0 && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="h-9 sm:h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-black shadow-md shadow-emerald-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4 stroke-[2.5]" />
                <span>Export ke Excel</span>
              </button>
            )}
          </div>
        </div>

        {/* Filter Form Controls */}
        <form onSubmit={handleSearch} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-4 sm:mt-5">
          {/* TANGGAL MENDING (Modern DateRangePicker) */}
          <div className="flex flex-col gap-1.5 w-full">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#0070bc]" />
              <span>{isFinalMode ? "Pilih Tanggal Final" : "Pilih Tanggal Mending"}</span>
            </label>
            <DateRangePicker
              startDate={filters.startDate}
              endDate={filters.endDate}
              onChange={(start, end) => {
                setFilters((prev) => ({
                  ...prev,
                  startDate: start,
                  endDate: end,
                  tanggal: start,
                }));
              }}
              placeholder="Pilih Tanggal / Rentang..."
            />
          </div>

          {/* PILIH MESIN */}
          <div className="flex flex-col gap-1.5 w-full">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[#0070bc]" />
              <span>Pilih Mesin</span>
            </label>
            <div className="relative">
              <select
                value={filters.nomor_mc}
                onChange={(e) => setFilters({ ...filters, nomor_mc: e.target.value })}
                className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-sm font-semibold text-slate-700 shadow-xs w-full cursor-pointer appearance-none"
              >
                <option value="">-- Semua Mesin --</option>
                {options.mesins.map((m) => (
                  <option key={m} value={m}>Mesin {m}</option>
                ))}
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-400">
                <ChevronDown className="w-4 h-4" />
              </div>
            </div>
          </div>

          {/* PILIH POTONGAN KE */}
          <div className="flex flex-col gap-1.5 w-full">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <Scissors className="w-3.5 h-3.5 text-[#0070bc]" />
              <span>Pilih Potongan Ke</span>
            </label>
            <input
              type="text"
              value={filters.potongan_ke}
              onChange={(e) => setFilters({ ...filters, potongan_ke: e.target.value })}
              placeholder="Contoh: 332..."
              className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-sm font-semibold text-slate-700 placeholder:text-slate-400 placeholder:font-normal shadow-xs w-full"
            />
          </div>

          {/* JENIS KAIN */}
          <div className="flex flex-col gap-1.5 w-full">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#0070bc]" />
              <span>Jenis Kain</span>
            </label>
            <div className="relative">
              <select
                value={filters.jenis_kain}
                onChange={(e) => setFilters({ ...filters, jenis_kain: e.target.value })}
                className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-sm font-semibold text-slate-700 shadow-xs w-full cursor-pointer appearance-none"
              >
                <option value="all">-- Semua Jenis --</option>
                <option value="panel">Panel</option>
                <option value="meteran">All Over (Meteran)</option>
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-400">
                <ChevronDown className="w-4 h-4" />
              </div>
            </div>
          </div>
        </form>
      </div>

      {errorMsg && (
        <div className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-2.5 animate-in fade-in-50">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {isLoading && (
        <div className="bg-white rounded-[28px] p-16 shadow-sm border border-slate-200 flex flex-col items-center justify-center text-center animate-fadeIn">
          <Loader2 className="w-10 h-10 text-emerald-600 animate-spin mb-4" />
          <h3 className="text-lg font-black text-slate-800 mb-1">Memuat Data Laporan...</h3>
          <p className="text-slate-500 text-xs font-semibold">Sedang mengambil dan menyusun data produksi mending</p>
        </div>
      )}

      {hasSearched && summaryBatches.length === 0 && !isLoading && (
        <div className="bg-white rounded-[28px] p-16 shadow-sm border border-slate-200 flex flex-col items-center justify-center text-center">
          <div className="w-20 h-20 bg-slate-50 rounded-2xl flex items-center justify-center mb-4 border border-slate-100 shadow-inner">
            <Package className="w-10 h-10 text-slate-300" />
          </div>
          <h3 className="text-lg font-black text-slate-700 mb-1">Data Tidak Ditemukan</h3>
          <p className="text-slate-500 text-xs max-w-md mx-auto font-medium">
            Tidak ada data hasil produksi (mending) untuk mesin dan potongan yang dipilih. Pastikan mesin dan potongan sudah melalui proses mending.
          </p>
        </div>
      )}

      {/* List View: Grouped by Potongan */}
      {hasSearched && summaryBatches.length > 0 && selectedPotonganKey === null && (() => {
        const itemsPerPage = 10;
        const totalPages = Math.ceil(groupedPotongans.length / itemsPerPage);
        const startIndex = (currentPage - 1) * itemsPerPage;
        const endIndex = startIndex + itemsPerPage;
        const paginatedPotongans = groupedPotongans.slice(startIndex, endIndex);

        return (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden animate-fadeIn">
            {/* Polished Table Card Header */}
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200/80 bg-gradient-to-r from-slate-900 via-slate-800 to-[#004777] text-white flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
                  <ClipboardCheck className="w-4.5 h-4.5 text-sky-300" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-xs sm:text-sm font-black tracking-tight text-white uppercase">
                    Daftar Potongan Produksi
                  </h3>
                  <p className="text-[11px] text-sky-200/90 font-medium mt-0.5 truncate">
                    Pilih potongan untuk melihat rincian kualitas per PCS / Panel
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 bg-white/15 border border-white/25 text-white rounded-full text-xs font-black whitespace-nowrap ml-auto">
                {groupedPotongans.length} Potongan
              </span>
            </div>

            {/* Mobile & Tablet View (< lg): Accordion List / Expandable Row (Vertical Stack) */}
            <div className="lg:hidden">
              <div className="bg-sky-50/60 border-b border-slate-200 px-3 sm:px-4 py-2.5 grid grid-cols-12 items-center gap-2 text-[10px] font-extrabold text-[#004777]/80 uppercase tracking-wider">
                <div className="col-span-5 pl-7">Mesin & Potongan</div>
                <div className="col-span-3 text-center">PCS</div>
                <div className="col-span-4 text-right pr-1">Aksi</div>
              </div>

              <div className="divide-y divide-slate-100">
                {paginatedPotongans.map((pot) => {
                  const isExpanded = !!expandedPotonganKeys[pot.key];

                  return (
                    <div
                      key={pot.key}
                      className={`transition-colors ${
                        isExpanded ? "bg-sky-50/30" : "bg-white hover:bg-slate-50/70"
                      }`}
                    >
                      {/* Baris Utama (Collapsed Summary Row) */}
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => togglePotonganRow(pot.key)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            togglePotonganRow(pot.key);
                          }
                        }}
                        className="px-3 sm:px-4 py-3 grid grid-cols-12 items-center gap-2 cursor-pointer select-none"
                      >
                        {/* Kolom 1: Indikator Expand + Connected Split-Badge */}
                        <div className="col-span-5 flex items-center gap-2 min-w-0">
                          <span
                            className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-all duration-200 ${
                              isExpanded
                                ? "bg-[#0070bc] text-white border-[#0070bc] shadow-2xs"
                                : "bg-slate-100 text-slate-500 border-slate-200/80"
                            }`}
                            title={isExpanded ? "Tutup rincian" : "Buka rincian"}
                          >
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform duration-200 ${
                                isExpanded ? "rotate-180" : ""
                              }`}
                            />
                          </span>

                          <div className="inline-flex items-center rounded-xl border border-slate-200/90 bg-white shadow-2xs overflow-hidden shrink-0">
                            <span className="h-7 px-2.5 bg-[#0070bc] text-white font-black text-xs flex items-center justify-center">
                              {pot.nomor_mc}
                            </span>
                            <span className="h-7 px-2.5 bg-slate-50/90 text-slate-800 flex items-center gap-1 border-l border-slate-200/80">
                              <Scissors className="w-3 h-3 text-amber-500 shrink-0" />
                              <span className="text-[10px] font-bold text-slate-400 uppercase">
                                Pot.
                              </span>
                              <span className="text-xs font-black text-slate-800">
                                {pot.potongan_ke}
                              </span>
                            </span>
                          </div>
                        </div>

                        {/* Kolom 2: Jumlah PCS & Ringkasan Grade */}
                        <div className="col-span-3 flex flex-col sm:flex-row items-center justify-center gap-1 flex-wrap">
                          <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full bg-slate-100 font-extrabold text-slate-700 text-[11px] border border-slate-200/70 whitespace-nowrap">
                            {pot.pcsList.length} PCS
                          </span>
                          {pot.totalBS > 0 ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 font-black text-[9px] whitespace-nowrap">
                              BS: {pot.totalBS}
                            </span>
                          ) : pot.totalB > 0 ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 font-black text-[9px] whitespace-nowrap">
                              B: {pot.totalB}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 font-black text-[9px] whitespace-nowrap">
                              A: {pot.totalA}
                            </span>
                          )}
                        </div>

                        {/* Kolom 3: Tombol Aksi Cepat (Tactile Capsule) */}
                        <div
                          className="col-span-4 flex items-center justify-end"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectPotongan(pot)}
                            className="group/btn h-8 sm:h-9 pl-1.5 pr-2 sm:pr-2.5 rounded-xl font-extrabold text-[11px] sm:text-xs transition-all duration-200 flex items-center gap-1.5 sm:gap-2 active:scale-95 border bg-sky-50/90 hover:bg-[#0070bc] text-[#0070bc] hover:text-white border-sky-200/90 hover:border-[#0070bc] shadow-2xs hover:shadow-md hover:shadow-[#0070bc]/20 cursor-pointer whitespace-nowrap"
                          >
                            <span className="w-5 h-5 sm:w-6 sm:h-6 rounded-lg bg-[#0070bc] text-white group-hover/btn:bg-white group-hover/btn:text-[#0070bc] flex items-center justify-center transition-colors shadow-2xs shrink-0">
                              <Eye className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                            </span>
                            <span>Detail</span>
                            <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover/btn:opacity-100 group-hover/btn:translate-x-0.5 transition-all shrink-0 hidden sm:inline-block" />
                          </button>
                        </div>
                      </div>

                      {/* Panel Detail Bawah (2 Kolom Ringkas & Lengkap seperti Label Barcode) */}
                      {isExpanded && (
                        <div className="px-3 sm:px-4 pb-3.5 pt-2.5 bg-slate-50/90 border-t border-slate-200/70 animate-fadeIn">
                          <div className="grid grid-cols-1 sm:grid-cols-2 bg-white rounded-xl border border-slate-200/80 shadow-2xs overflow-hidden text-xs">
                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 sm:border-r">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                Desain
                              </span>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-extrabold text-slate-800 truncate">
                                  {pot.design_id || "-"}
                                </span>
                                {pot.isMeter ? (
                                  <span className="px-1.5 py-0.5 rounded text-[8px] font-black bg-purple-100 text-purple-700 uppercase tracking-wider shrink-0">
                                    ALL OVER
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded text-[8px] font-black bg-sky-100 text-[#0070bc] uppercase tracking-wider shrink-0">
                                    PANEL
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                No. Order
                              </span>
                              <span className="font-extrabold text-slate-800 font-mono text-[11px] truncate">
                                {pot.no_order_barang || "-"}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 sm:border-r">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                Customer
                              </span>
                              <span className="font-extrabold text-slate-800 truncate">
                                {pot.no_customer || "-"}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                Mesin / Pot
                              </span>
                              <span className="font-extrabold text-slate-800 whitespace-nowrap">
                                {pot.nomor_mc} / Pot {pot.potongan_ke}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 sm:border-r">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                PCS / Roll
                              </span>
                              <span className="font-extrabold text-slate-800 whitespace-nowrap">
                                {pot.pcsList.length} PCS
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                {pot.isMeter ? "Jml Meter" : "Jml Panel"}
                              </span>
                              <span className="font-extrabold text-slate-800 whitespace-nowrap">
                                {pot.jumlahPanelDisplay} {pot.isMeter ? "Meter" : "Panel"}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 sm:border-r">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                Berat Kain
                              </span>
                              <span className="font-extrabold text-slate-800 whitespace-nowrap">
                                {pot.berat_kain !== null && pot.berat_kain !== undefined ? `${pot.berat_kain} kg` : "-"}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                Tgl Potong
                              </span>
                              <span className="font-bold text-slate-700 whitespace-nowrap">
                                {pot.tanggal_potong || "-"}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 sm:border-r">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                {isFinalMode ? "Petugas Final" : "Petugas"}
                              </span>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="w-5 h-5 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-[9px] font-black text-slate-600 shrink-0">
                                  {(pot.petugas_mending || "P")[0]}
                                </span>
                                <span className="font-extrabold text-slate-800 truncate">
                                  {pot.petugas_mending || "-"}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                {isFinalMode ? "Tgl Final" : "Tgl Mending"}
                              </span>
                              <span className="font-bold text-slate-700 whitespace-nowrap">
                                {pot.tanggal_mending || "-"}
                              </span>
                            </div>

                            <div className="sm:col-span-2 flex items-center justify-between gap-2 px-3 py-2 bg-slate-50/50">
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider shrink-0">
                                {isFinalMode ? "Hasil Final (A / B / BS)" : "Hasil Mending (A / B / BS)"}
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-black text-[10px] whitespace-nowrap">
                                  A: {pot.totalA}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-700 font-black text-[10px] whitespace-nowrap">
                                  B: {pot.totalB}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-black text-[10px] whitespace-nowrap">
                                  BS: {pot.totalBS}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Desktop / Laptop Table View (>= lg) */}
            <div className="hidden lg:block overflow-x-auto no-scrollbar">
              <table className="w-full min-w-[750px] text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-sky-50/60 border-b border-slate-200 text-[#004777]/80">
                    <th className="py-3.5 px-4 font-black text-[11px] uppercase tracking-wider">Mesin</th>
                    <th className="py-3.5 px-4 font-black text-[11px] uppercase tracking-wider">Desain</th>
                    <th className="py-3.5 px-4 font-black text-[11px] uppercase tracking-wider">Potongan</th>
                    <th className="py-3.5 px-4 font-black text-[11px] uppercase tracking-wider">Jenis</th>
                    <th className="py-3.5 px-4 font-black text-[11px] uppercase tracking-wider">Petugas Mending</th>
                    <th className="py-3.5 px-4 font-black text-[11px] uppercase tracking-wider text-center">Jumlah PCS</th>
                    <th className="py-3.5 px-4 font-black text-[11px] uppercase tracking-wider text-center">Hasil Mending</th>
                    <th className="py-3.5 px-4 font-black text-[11px] uppercase tracking-wider text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                  {paginatedPotongans.map((pot) => (
                    <tr 
                      key={pot.key} 
                      onClick={() => handleSelectPotongan(pot)}
                      className="hover:bg-sky-50/40 transition-colors cursor-pointer group"
                    >
                      <td className="py-3.5 px-4 font-bold">
                        <span className="inline-flex items-center justify-center min-w-[3rem] h-8 px-3 bg-[#0070bc] text-white font-black rounded-lg text-xs shadow-2xs">
                          {pot.nomor_mc}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-extrabold text-slate-800 text-sm tracking-tight">
                        {pot.design_id}
                      </td>
                      <td className="py-3.5 px-4 font-bold">
                        <div className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-slate-100/90 border border-slate-200/80 text-slate-800">
                          <Scissors className="w-3 h-3 text-amber-500 shrink-0" />
                          <span className="text-[10px] font-bold text-slate-500 uppercase">
                            Pot.
                          </span>
                          <span className="text-xs font-black text-slate-800">
                            {pot.potongan_ke}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {pot.isMeter ? (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-purple-50 text-purple-700 uppercase tracking-wider whitespace-nowrap border border-purple-200">
                            All Over
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-sky-50 text-[#0070bc] uppercase tracking-wider whitespace-nowrap border border-sky-200">
                            Panel
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-bold text-slate-700">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-[10px] font-black text-slate-600 shrink-0">
                            {(pot.petugas_mending || "P")[0]}
                          </span>
                          <span>{pot.petugas_mending || "-"}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <span className="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200/80 font-extrabold text-slate-700 text-xs inline-block">
                          {pot.pcsList.length} PCS
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <div className="flex items-center justify-center gap-1.5 flex-wrap">
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-black text-xs shadow-2xs">
                            A: {pot.totalA}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 font-black text-xs shadow-2xs">
                            B: {pot.totalB}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-black text-xs shadow-2xs">
                            BS: {pot.totalBS}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectPotongan(pot);
                          }}
                          className="group/btn h-9 pl-1.5 pr-3 rounded-xl font-extrabold text-xs transition-all duration-200 flex items-center gap-2 mx-auto active:scale-95 border bg-sky-50/90 hover:bg-[#0070bc] text-[#0070bc] hover:text-white border-sky-200/90 hover:border-[#0070bc] shadow-2xs hover:shadow-md hover:shadow-[#0070bc]/20 cursor-pointer whitespace-nowrap"
                        >
                          <span className="w-6 h-6 rounded-lg bg-[#0070bc] text-white group-hover/btn:bg-white group-hover/btn:text-[#0070bc] flex items-center justify-center transition-colors shadow-2xs shrink-0">
                            <Eye className="w-3.5 h-3.5" />
                          </span>
                          <span>Lihat Detail</span>
                          <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover/btn:opacity-100 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="p-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between bg-slate-50/50 gap-3">
                <span className="text-xs font-semibold text-slate-500">
                  Menampilkan {startIndex + 1} - {Math.min(endIndex, groupedPotongans.length)} dari {groupedPotongans.length} potongan
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={currentPage === 1}
                    onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:scale-95 disabled:opacity-50 text-xs font-bold text-slate-600 transition-all flex items-center gap-1 shadow-sm cursor-pointer"
                  >
                    Sebelumnya
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
                    <button
                      key={page}
                      type="button"
                      onClick={() => setCurrentPage(page)}
                      className={`w-8 h-8 rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer ${
                        currentPage === page
                          ? "bg-[#0070bc] text-white shadow-[#0070bc]/20"
                          : "border border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
                      }`}
                    >
                      {page}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={currentPage === totalPages}
                    onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:scale-95 disabled:opacity-50 text-xs font-bold text-slate-600 transition-all flex items-center gap-1 shadow-sm cursor-pointer"
                  >
                    Berikutnya
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Loading Detail State */}
      {selectedPotonganKey !== null && isLoadingDetail && (
        <div className="bg-white rounded-2xl p-12 flex flex-col items-center justify-center border border-slate-200 shadow-sm animate-fadeIn">
          <Loader2 className="w-8 h-8 text-[#0070bc] animate-spin mb-3" />
          <p className="text-sm font-bold text-slate-700">Memuat Rincian Potongan...</p>
          <p className="text-xs text-slate-400 font-medium mt-1">Mengambil data per panel dan hasil inspeksi...</p>
        </div>
      )}

      {/* Detail View: Show side-by-side tables for the selected Potongan */}
      {selectedPotonganKey !== null && !isLoadingDetail && selectedPcsData.length > 0 && (
        <div className="flex flex-col gap-4 animate-fadeIn">
          <div className="flex justify-between items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setIsEditFinalMode(false);
                setFinalSaveNotice(null);
                if (onBackToList) {
                  onBackToList();
                } else {
                  setSelectedPotonganKey(null);
                }
              }}
              className="h-10 px-5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              {isFinalMode ? "Kembali ke Daftar Riwayat" : "Kembali ke Daftar Laporan"}
            </button>

            {canEditFinal && (
              <div className="flex items-center gap-2">
                {!isEditFinalMode ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFinalSaveNotice(null);
                      const metaMap: Record<string, { tanggal_final: string; petugas_final: string; petugas_final_2: string; start_final: string; finish_final: string }> = {};
                      const gradeMap: Record<string, string> = {};
                      selectedPcsData.forEach((pcs: any) => {
                        const fb = pcs.final_batch || pcs;
                        metaMap[pcs.id] = {
                          tanggal_final: fb.tanggal_final || "",
                          petugas_final: fb.petugas_final || "",
                          petugas_final_2: fb.petugas_final_2 || "",
                          start_final: normalizeTimeInput(fb.start_final),
                          finish_final: normalizeTimeInput(fb.finish_final),
                        };
                        (pcs.items || []).forEach((it: any) => {
                          const detId = it.detail?.id;
                          if (detId) {
                            gradeMap[detId] = String(it.hasil_final || it.hasil_mending || "A").toUpperCase();
                          }
                        });
                      });
                      setEditFinalMetaByPcs(metaMap);
                      setEditFinalGrades(gradeMap);
                      setIsEditFinalMode(true);
                    }}
                    className="h-10 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white text-xs font-black shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                    <span>Ubah Data</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={isSavingFinal}
                      onClick={() => setIsEditFinalMode(false)}
                      className="h-10 px-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                      <span>Batal</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSavingFinal}
                      onClick={async () => {
                        setIsSavingFinal(true);
                        setFinalSaveNotice(null);
                        try {
                          let lastSheetSync: SheetSyncOutcome | undefined;
                          for (const pcs of selectedPcsData) {
                            const fb = pcs.final_batch || pcs;
                            const meta = editFinalMetaByPcs[pcs.id];
                            if (!meta) continue;
                            const itemsPayload = (pcs.items || [])
                              .map((it: any) => ({
                                itemId: it.id,
                                detailId: it.detail?.id,
                                grade: editFinalGrades[it.detail?.id] || String(it.hasil_final || it.hasil_mending || "A").toUpperCase(),
                              }))
                              .filter((x: any) => x.itemId && x.detailId);

                            const res = await updateFinalBatchCorrection({
                              batchId: fb.id,
                              nomor_mc: pcs.nomor_mc || pcs.header?.nomor_mc || "",
                              potongan_ke: pcs.potongan_ke || pcs.header?.potongan_ke || "",
                              pcs_index: Number(pcs.detail?.pcs_index || pcs.pcs_index || 1),
                              tanggal_final: meta.tanggal_final,
                              petugas_final: meta.petugas_final,
                              petugas_final_2: meta.petugas_final_2,
                              petugas_final_3: fb.petugas_final_3 || "",
                              start_final: meta.start_final,
                              finish_final: meta.finish_final,
                              pause_seconds: fb.pause_seconds || 0,
                              keterangan_final: fb.keterangan_final || "",
                              items: itemsPayload,
                              syncToSheet: syncFinalToSheet,
                            });
                            if (!res.success) {
                              throw new Error(res.error || "Gagal menyimpan perubahan Final Inspek.");
                            }
                            if (res.sheetSync) lastSheetSync = res.sheetSync;
                          }

                          // Refresh data detail dari server
                          const firstPcs = selectedPcsData[0];
                          if (firstPcs && selectedPotonganKey) {
                            setDetailDataMap((prev) => {
                              const next = { ...prev };
                              delete next[selectedPotonganKey];
                              return next;
                            });
                            await handleSelectPotongan({
                              key: selectedPotonganKey,
                              nomor_mc: firstPcs.nomor_mc || firstPcs.header?.nomor_mc,
                              design_id: firstPcs.design_id || firstPcs.header?.design_id,
                              potongan_ke: firstPcs.potongan_ke || firstPcs.header?.potongan_ke,
                              tanggal_mending: firstPcs.tanggal_final || firstPcs.tanggal_mending,
                            });
                          }
                          setIsEditFinalMode(false);
                          setFinalSaveNotice({
                            type: "success",
                            text: "Perubahan data Final Inspek berhasil disimpan!",
                            sheetSync: lastSheetSync,
                          });
                        } catch (err: any) {
                          setFinalSaveNotice({
                            type: "error",
                            text: err?.message || "Terjadi kesalahan saat menyimpan.",
                          });
                        } finally {
                          setIsSavingFinal(false);
                        }
                      }}
                      className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-black shadow-sm transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {isSavingFinal ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      <span>{isSavingFinal ? "Menyimpan..." : "Simpan"}</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {finalSaveNotice && (
            <div className={`p-3.5 rounded-xl border text-xs font-bold flex flex-col gap-1.5 ${finalSaveNotice.type === "success" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-rose-50 border-rose-200 text-rose-800"}`}>
              <div className="flex items-center gap-2">
                {finalSaveNotice.type === "success" ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> : <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />}
                <span>{finalSaveNotice.text}</span>
              </div>
              {finalSaveNotice.sheetSync?.attempted && (
                <div className="pl-6 flex flex-wrap gap-2 text-[11px] font-semibold">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-700">
                    <FileSpreadsheet className="w-3 h-3" />
                    Jurnal Harian: {finalSaveNotice.sheetSync.dailyInspectMending.success ? "Tersinkron" : finalSaveNotice.sheetSync.dailyInspectMending.skipped ? "Dilewati" : "Gagal"}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-700">
                    <FileSpreadsheet className="w-3 h-3" />
                    Tab Mesin: {finalSaveNotice.sheetSync.potongKain.success ? "Tersinkron" : finalSaveNotice.sheetSync.potongKain.skipped ? "Dilewati" : "Gagal"}
                  </span>
                </div>
              )}
            </div>
          )}

          {isEditFinalMode && (
            <div className="bg-amber-50/80 border border-amber-300 rounded-2xl p-4 space-y-3 animate-fadeIn">
              {selectedPcsData.map((pcs: any) => {
                const meta = editFinalMetaByPcs[pcs.id];
                if (!meta) return null;
                return (
                  <div key={pcs.id} className="space-y-2">
                    {selectedPcsData.length > 1 && (
                      <div className="text-xs font-black text-amber-900">
                        PCS {pcs.detail?.pcs_index || pcs.pcs_index}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-bold text-amber-800 uppercase mb-1">Tanggal Final</label>
                        <input
                          type="date"
                          value={meta.tanggal_final}
                          onChange={(e) =>
                            setEditFinalMetaByPcs((prev) => ({
                              ...prev,
                              [pcs.id]: { ...prev[pcs.id], tanggal_final: e.target.value },
                            }))
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-bold text-slate-800 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-amber-800 uppercase mb-1">Petugas 1</label>
                        <select
                          value={meta.petugas_final}
                          onChange={(e) =>
                            setEditFinalMetaByPcs((prev) => ({
                              ...prev,
                              [pcs.id]: { ...prev[pcs.id], petugas_final: e.target.value },
                            }))
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-bold text-slate-800 outline-none cursor-pointer"
                        >
                          <option value="">-- Pilih Petugas --</option>
                          {buildStaffOptions(meta.petugas_final).map((name) => (
                            <option key={name} value={name}>{name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-amber-800 uppercase mb-1">Petugas 2 (Opsional)</label>
                        <select
                          value={meta.petugas_final_2}
                          onChange={(e) =>
                            setEditFinalMetaByPcs((prev) => ({
                              ...prev,
                              [pcs.id]: { ...prev[pcs.id], petugas_final_2: e.target.value },
                            }))
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-semibold text-slate-800 outline-none cursor-pointer"
                        >
                          <option value="">-- Tidak Ada --</option>
                          {buildStaffOptions(meta.petugas_final_2).map((name) => (
                            <option key={name} value={name}>{name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-amber-800 uppercase mb-1">Start Final (WIB)</label>
                        <input
                          type="time"
                          step="1"
                          value={meta.start_final}
                          onChange={(e) =>
                            setEditFinalMetaByPcs((prev) => ({
                              ...prev,
                              [pcs.id]: { ...prev[pcs.id], start_final: e.target.value },
                            }))
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-mono font-bold text-slate-800 outline-none cursor-pointer"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-amber-800 uppercase mb-1">
                          Finish • {calculateDurationStr(meta.start_final, meta.finish_final, pcs.final_batch?.pause_seconds || 0)}
                        </label>
                        <input
                          type="time"
                          step="1"
                          value={meta.finish_final}
                          onChange={(e) =>
                            setEditFinalMetaByPcs((prev) => ({
                              ...prev,
                              [pcs.id]: { ...prev[pcs.id], finish_final: e.target.value },
                            }))
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs font-mono font-bold text-slate-800 outline-none cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-amber-200/80 text-xs">
                <label className="inline-flex items-center gap-2 font-bold text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncFinalToSheet}
                    onChange={(e) => setSyncFinalToSheet(e.target.checked)}
                    className="w-4 h-4 rounded text-[#0070bc] cursor-pointer"
                  />
                  <span>Update otomatis ke Google Sheets (Jurnal Harian &amp; Tab Mesin)</span>
                </label>
                <span className="text-[11px] font-semibold text-amber-800">
                  Klik kotak A / B / BS pada tabel di bawah untuk mengubah grade per panel.
                </span>
              </div>
            </div>
          )}
          
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
            {/* Document Header Section */}
            <div className="p-3.5 sm:p-5 md:p-7 border-b border-slate-200 bg-slate-50/50">
              <div className="flex flex-col items-center justify-center text-center mb-4 md:mb-7 border-b border-slate-200 pb-3.5 md:pb-5">
                <h2 className="text-sm sm:text-base md:text-xl font-black text-slate-800 tracking-wider">
                  FORM KUALITAS PRODUKSI KAIN {selectedPcsData[0]?.items?.[0]?.detail?.header?.panel_no === "METERAN" ? "ALL OVER" : "PANEL"}
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:grid-cols-2 gap-x-3 md:gap-x-6 lg:gap-x-10 gap-y-0.5 w-full text-[10px] sm:text-[10px] md:text-xs lg:text-sm">
                <div className="space-y-0.5 sm:space-y-1">
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Design</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.design_id || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Nomor Mc</span>
                    <span className="font-black text-[#0070bc] flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.nomor_mc || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Tanggal produksi</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.tgl || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Tanggal potong</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.tanggal_potong || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Pick</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.pick || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Course</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.course || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Rpm</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.rpm || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">No. Order Barang</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.no_order_barang || "-"}</span>
                    </span>
                  </div>
                </div>
                
                <div className="space-y-0.5 sm:space-y-1">
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Potongan ke</span>
                    <span className="font-black text-rose-600 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.potongan_ke || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Roll no</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.detail?.roll_no || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Jenis Benang Dsr</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.jenis_benang_dasar || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Liner</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.liner || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Heavy</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.heavy || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Shadow</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.shadow || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">Pinggiran</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.pinggiran || "-"}</span>
                    </span>
                  </div>
                  <div className="flex items-baseline py-0.5">
                    <span className="w-24 sm:w-[88px] md:w-28 lg:w-36 font-bold text-slate-500 shrink-0 whitespace-nowrap">No. costumer</span>
                    <span className="font-black text-slate-800 flex items-baseline gap-1 min-w-0">
                      <span className="text-slate-400 select-none shrink-0">:</span>
                      <span className="whitespace-nowrap tracking-tight sm:tracking-tight md:tracking-normal">{selectedPcsData[0]?.header?.no_customer || "-"}</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* PCS Tables Grid - Side by Side Scrollable */}
            <div className="w-full overflow-x-auto no-scrollbar pb-4 custom-scrollbar bg-slate-50/50 p-3 sm:p-6 rounded-b-2xl">
              <div className="flex gap-6 w-full min-w-full">
                {selectedPcsData.map((pcs: any) => {
                  const sortedItems = [...(pcs.items || [])].sort((a: any, b: any) => {
                    const pA = a.detail?.header?.panel_no;
                    const pB = b.detail?.header?.panel_no;
                    if (pA === "METERAN" && pB === "METERAN") {
                      return parseFloat(a.detail?.meter_kain || 0) - parseFloat(b.detail?.meter_kain || 0);
                    }
                    if (pA === "METERAN") return 1;
                    if (pB === "METERAN") return -1;
                    return parseInt(pA || 0) - parseInt(pB || 0);
                  });

                  const isMeter = checkIsMeter(pcs);
                  const unit = isMeter ? 'Meter' : 'Panel';

                  const {
                    validItems,
                    totalMeterSum,
                    prodA,
                    prodB,
                    prodBS,
                    inspectA,
                    inspectB,
                    inspectBS,
                  } = calculatePcsSummaryMetrics(pcs, pcs.items || [], isMeter);

                  const gradeInfo = calculateOverallGradeData(pcs.items || [], isMeter, totalMeterSum);
                  const { overallGrade, bucket, totalQty, totalCacat } = gradeInfo;

                  const totalSetelahInspect = isMeter ? `${totalMeterSum} Meter` : validItems.length;
                  const beratInspect = (pcs.qc_batch?.berat_kain !== null && pcs.qc_batch?.berat_kain !== undefined && pcs.qc_batch?.berat_kain !== "") 
                    ? `${pcs.qc_batch.berat_kain} kg` 
                    : "-";
                  const tanggalInspect = pcs.qc_batch?.tanggal_inspeksi || "-";
                  const petugasInspect = [pcs.qc_batch?.petugas_inspeksi, pcs.qc_batch?.petugas_inspeksi_2, pcs.qc_batch?.petugas_inspeksi_3].filter(Boolean).join(", ") || "-";
                  const startInspect = pcs.qc_batch?.start_inspect || "-";
                  const finishInspect = pcs.qc_batch?.finish_inspect || "-";

                  return (
                    <div 
                      key={pcs.id} 
                      className={`flex-1 w-full ${selectedPcsData.length > 1 ? "min-w-[320px] sm:min-w-[540px]" : "min-w-0"} border border-slate-200 rounded-xl bg-white shadow-sm overflow-hidden flex flex-col`}
                    >
                      {/* PCS Title Header */}
                      <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                        <span className="font-black text-slate-800 text-sm">
                          PCS {pcs.detail?.pcs_index || pcs.pcs_index}
                        </span>
                        <span className="text-[10px] font-bold bg-[#0070bc]/10 text-[#0070bc] px-2.5 py-1 rounded-full uppercase tracking-wider">
                          {unit}
                        </span>
                      </div>

                      {/* Items Table (Scrollable horizontally on tablet/mobile) */}
                      <div className="w-full overflow-x-auto flex-1">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200">
                            <th className="sticky left-0 z-10 bg-slate-50 px-2 py-2 font-extrabold text-slate-600 w-12 text-center border-r border-slate-100 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]">NO</th>
                            <th className="px-2 py-2 font-extrabold text-slate-600 w-20 text-center whitespace-nowrap border-r border-slate-100">TGL</th>
                            <th className="px-1.5 py-2 font-extrabold text-slate-600 text-center w-12 border-r border-slate-100">Group</th>
                            <th className="px-2 py-2 font-extrabold text-slate-600 w-24 text-center border-r border-slate-100">Operator</th>
                            <th className="px-2 py-2 font-extrabold text-slate-600 text-center w-14 border-r border-slate-100">✓/X</th>
                            {isMeter && <th className="px-2 py-2 font-extrabold text-slate-600 w-16 border-r border-slate-100 text-center">Meter</th>}
                            <th className="px-2 py-2 font-extrabold text-slate-600 border-r border-slate-100 min-w-[160px] w-full">KETERANGAN CACAT</th>
                            <th className="px-1.5 py-2 font-extrabold text-emerald-600 text-center w-14 min-w-[52px] border-r border-slate-100">A</th>
                            <th className="px-1.5 py-2 font-extrabold text-amber-600 text-center w-14 min-w-[52px] border-r border-slate-100">B</th>
                            <th className="px-1.5 py-2 font-extrabold text-rose-600 text-center w-14 min-w-[52px]">BS</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                          {pcs.displayItems && pcs.displayItems.length > 0 ? (
                            pcs.displayItems.map((item: any, itemIndex: number) => {
                              if (item.isSummaryRow) {
                                return (
                                  <tr key={item.id || itemIndex} className="bg-slate-100/70 border-t border-b border-slate-200 font-bold text-slate-700">
                                    <td colSpan={4} className="px-3 py-2 text-right border-r border-slate-100 font-extrabold">
                                      Total Produksi {item.operatorName}:
                                    </td>
                                    <td className="px-2 py-2 text-center font-black border-r border-slate-100 whitespace-nowrap">
                                      {item.totalCount} {unit}
                                    </td>
                                    <td colSpan={isMeter ? 5 : 4} className="bg-slate-100/70"></td>
                                  </tr>
                                );
                              }
                              if (item.isTotalRow) {
                                return (
                                  <tr key={item.id || itemIndex} className="bg-slate-100/70 border-t border-b border-slate-200 font-bold text-slate-700">
                                    <td colSpan={isMeter ? 5 : 4} className="px-3 py-2 text-right border-r border-slate-100 font-extrabold">
                                      {item.totalLabel}
                                    </td>
                                    <td className="px-2 py-2 text-center font-black border-r border-slate-100 whitespace-nowrap">
                                      {item.totalMeter}
                                    </td>
                                    <td colSpan={4} className="bg-slate-100/70"></td>
                                  </tr>
                                );
                              }

                              const isMeterRow = item.isMeter;
                              const det = item.detail || {};
                              const rowNo = isMeterRow ? item.displayNo : (det.header?.panel_no === "METERAN" ? det.meter_kain : det.header?.panel_no);
                              const meterVal = isMeterRow ? item.meterDisplay : null;
                              const tgl = isMeterRow ? item.tglStr : item.displayTgl;
                              const grpStr = isMeterRow ? item.grpStr : item.displayGrp;
                              let oprStr = isMeterRow ? item.oprStr : item.displayOpr;
                              if (isMeterRow && item.hasIstirahat) oprStr = "Istirahat";
                              const grade = item.hasil_mending_original || item.hasil_mending;

                              let cacatLines: string[] = [];

                              // Shared cacat-building logic for both panel and meter rows
                              const buildCacatLines = (srcDet: any, stripTitik = false): string[] => {
                                const pNoStr = String(srcDet?.header?.panel_no || srcDet?.panel_no || "").trim().toUpperCase();
                                if (pNoStr.includes("AWAL")) return ["Sisa Awal Potongan"];
                                if (pNoStr.includes("AKHIR")) return ["Sisa Akhir Potongan"];

                                // 1. Prioritize production_defects if available
                                if (srcDet?.production_defects && Array.isArray(srcDet.production_defects) && srcDet.production_defects.length > 0) {
                                  const groupedMap = new Map<string, Set<string>>();
                                  const orderList: string[] = [];

                                  srcDet.production_defects.forEach((d: any) => {
                                    if ((d.kategori || "").toUpperCase().includes("ISTIRAHAT") || (d.detail || "").toUpperCase().includes("ISTIRAHAT")) return;
                                    const k = d.kategori || "";
                                    const detStr = d.detail || "";
                                    const key = k && detStr ? `${k} - ${detStr}` : (k || detStr);
                                    if (!key) return;

                                    if (!groupedMap.has(key)) {
                                      groupedMap.set(key, new Set<string>());
                                      orderList.push(key);
                                    }

                                    if (d.blok) {
                                      const cleanB = String(d.blok).replace(/blok\s*/gi, "").trim();
                                      if (cleanB) {
                                        cleanB.split(",").forEach((bStr: string) => {
                                          const trimmed = bStr.trim();
                                          if (trimmed) groupedMap.get(key)!.add(trimmed);
                                        });
                                      }
                                    }
                                  });

                                  return orderList.map((key) => {
                                    const blocks = Array.from(groupedMap.get(key) || []);
                                    if (blocks.length > 0) {
                                      return `${key} (Blok ${blocks.join(", ")})`;
                                    }
                                    return key;
                                  });
                                }

                                const lines: string[] = [];
                                const katsRaw = srcDet?.kategori_masalah;
                                const kats = katsRaw ? (Array.isArray(katsRaw) ? katsRaw : katsRaw.split(",").map((s: string) => s.trim())) : [];
                                let rawDetail = srcDet?.detail_masalah || "";

                                if (stripTitik) {
                                  rawDetail = rawDetail.replace(/\s*\(Titik:\s*[A-Za-z0-9\s.\-]+\)/gi, "").trim();
                                }

                                // Strip ISTIRAHAT from raw detail text
                                rawDetail = rawDetail.replace(/ISTIRAHAT/gi, "").replace(/\|\s*$/, "").replace(/,\s*$/, "").trim();

                                const displayDetail = rawDetail;

                                const pushDetailsForCat = (k: string, d: string) => {
                                  if (!d) {
                                    if (k.toUpperCase() !== "G" && k.toUpperCase() !== "ISTIRAHAT") {
                                      lines.push(k);
                                    }
                                    return;
                                  }
                                  const knownDetailsForCat = PROBLEM_DETAILS[k] || [];
                                  const matchedDetails: string[] = [];
                                  let remainingD = d;
                                  const sortedKnown = [...knownDetailsForCat].sort((a, b) => b.length - a.length);
                                  sortedKnown.forEach(known => {
                                    if (remainingD.includes(known)) { matchedDetails.push(known); remainingD = remainingD.replace(known, ""); }
                                  });
                                  if (matchedDetails.length > 0) {
                                    const customParts = remainingD.split(",").map((s: string) => s.trim()).filter(Boolean);
                                    matchedDetails.forEach(match => {
                                      if (!match.toUpperCase().includes("ISTIRAHAT")) lines.push(`${k} - ${match}`);
                                    });
                                    customParts.forEach(custom => {
                                      if (!custom.toUpperCase().includes("ISTIRAHAT")) lines.push(`${k} - ${custom}`);
                                    });
                                  } else {
                                    const parts = d.split(",").map((s: string) => s.trim()).filter(Boolean);
                                    parts.forEach(p => {
                                      if (!p.toUpperCase().includes("ISTIRAHAT")) lines.push(`${k} - ${p}`);
                                    });
                                  }
                                };

                                if (kats.length > 0) {
                                  if (displayDetail.includes(" | ")) {
                                    const catDetails = displayDetail.split(" | ");
                                    for (let i = 0; i < Math.max(kats.length, catDetails.length); i++) {
                                      pushDetailsForCat(kats[i] || "Unknown", catDetails[i] || "");
                                    }
                                  } else if (displayDetail) {
                                    if (kats.length === 1) {
                                      pushDetailsForCat(kats[0], displayDetail);
                                    } else {
                                      const dets = displayDetail.split(", ");
                                      if (kats.length === dets.length) {
                                        for (let i = 0; i < kats.length; i++) pushDetailsForCat(kats[i], dets[i]);
                                      } else {
                                        dets.forEach((d: string) => {
                                          if (!d.toUpperCase().includes("ISTIRAHAT")) {
                                            let foundKat = "Unknown";
                                            for (const [kat, detList] of Object.entries(PROBLEM_DETAILS || {})) {
                                              if ((detList as string[]).some((dd: string) => d.toLowerCase().includes(dd.toLowerCase()))) { foundKat = kat; break; }
                                            }
                                            lines.push(`${foundKat !== "Unknown" ? foundKat + " - " : ""}${d}`);
                                          }
                                        });
                                      }
                                    }
                                  } else {
                                    const validKats = kats.filter((k: string) => k.toUpperCase() !== "G" && k.toUpperCase() !== "ISTIRAHAT");
                                    if (validKats.length > 0) lines.push(validKats.join(", "));
                                  }
                                } else if (displayDetail && !displayDetail.toUpperCase().includes("ISTIRAHAT")) {
                                  lines.push(displayDetail);
                                }

                                let ketCacat = srcDet?.keterangan_cacat || "";
                                ketCacat = ketCacat.replace(/\[?(SEBELUM|LAPORAN)?\s*ISTIRAHAT\]?/gi, "").trim();
                                ketCacat = ketCacat.replace(/\[TAMBAHAN QC\]/gi, "").trim();
                                ketCacat = ketCacat.replace(/\(Backup:\s*[^)]+\)/gi, "").trim();
                                ketCacat = ketCacat.replace(/^,\s*|\s*,\s*$/g, "");
                                const hasDefectsArray = srcDet?.production_defects && Array.isArray(srcDet.production_defects) && srcDet.production_defects.length > 0;

                                if (ketCacat && !hasDefectsArray) {
                                  if (lines.length > 0) {
                                    const parts = ketCacat.split(",").map((s: string) => s.trim()).filter(Boolean);
                                    for (let i = 0; i < lines.length; i++) {
                                      if (lines[i].match(/\(Blok/i) || lines[i].includes("[QC]") || lines[i].includes("[TAMBAHAN QC]") || lines[i].includes("[TAMBAHAN MENDING]")) continue;
                                      const lineKat = lines[i].includes(" - ") ? lines[i].split(" - ")[0].trim() : "";
                                      let partIndex = i;
                                      if (lineKat && kats.includes(lineKat)) partIndex = kats.indexOf(lineKat);
                                      if (partIndex < parts.length && parts[partIndex] && parts[partIndex] !== "") {
                                        const cleanB = parts[partIndex].replace(/blok\s*/gi, "").trim();
                                        if (cleanB) lines[i] = `${lines[i]} (Blok ${cleanB})`;
                                      }
                                    }
                                  } else {
                                    const cleanB = ketCacat.replace(/blok\s*/gi, "").trim();
                                    if (cleanB && !cleanB.toUpperCase().includes("START") && !cleanB.toUpperCase().includes("FINISH") && !cleanB.toLowerCase().includes("backup") && !cleanB.toLowerCase().includes("istirahat") && cleanB !== "()" && cleanB !== "-") {
                                      lines.push(`(Blok ${cleanB})`);
                                    }
                                  }
                                }

                                return lines.filter(l => l && !l.toUpperCase().includes("ISTIRAHAT"));
                              };

                              const isDeletedRow = !isMeterRow && (
                                !!item.is_deleted ||
                                !!det.is_deleted ||
                                det.status_inspeksi === "Dihapus" ||
                                det.status_mending === "Dihapus" ||
                                (det.keterangan_cacat || "").includes("[DIHAPUS]") ||
                                (det.detail_masalah || "").includes("PANEL DIHAPUS")
                              );

                              if (isMeterRow) {
                                if (item.isFinishReport && !item.detail?.kategori_masalah && !item.detail?.detail_masalah && !item.hasIstirahat) {
                                  cacatLines = ["FINISH"];
                                } else if (item.isStartRow) {
                                  cacatLines = ["START"];
                                } else {
                                  cacatLines = buildCacatLines(item.detail, true);
                                }
                              } else if (isDeletedRow) {
                                cacatLines = ["[Panel Dihapus]"];
                              } else {
                                cacatLines = buildCacatLines(det);
                              }

                              const isGradable = !isDeletedRow && (isMeterRow ? item.isGradable : true);
                              const isBsRow = !isDeletedRow && (
                                String(rowNo).toUpperCase().includes("AWAL") || 
                                String(rowNo).toUpperCase().includes("AKHIR") || 
                                String(rowNo).toUpperCase().includes("BS") || 
                                det.jml_hasil_produksi === 0 || 
                                det.status_inspeksi === "BS"
                              );
                              
                              const isPanelInsertedByQc = !isDeletedRow && (!!det.is_inserted_qc || !!det.keterangan_cacat?.includes("[TAMBAHAN QC]") || (String(rowNo || "").includes("QC")));
                              const hasTambahanQC = !isDeletedRow && (!!det.detail_masalah?.includes("[QC]") || (det.production_defects && det.production_defects.some((d: any) => d.detail?.includes("[QC]"))));
                              const hasTambahanMnd = !isDeletedRow && (!!det.keterangan_cacat?.includes("[TAMBAHAN MENDING]"));
                              const isRowQcModified = !isDeletedRow && (isPanelInsertedByQc || hasTambahanQC || hasTambahanMnd || (!!det.keterangan_qc && det.keterangan_qc !== "-"));

                              const hasRealError = isMeterRow ? item.hasErrorDetail : (
                                !isDeletedRow && (
                                  isBsRow || hasTambahanQC || (det.production_defects && det.production_defects.some((d: any) => {
                                    const k = (d.kategori || "").toUpperCase().trim();
                                    const dt = (d.detail || "").toUpperCase().trim();
                                    if (k.includes("ISTIRAHAT") || dt.includes("ISTIRAHAT") || dt.includes("GAGAL CACAT") || k === "G") return false;
                                    return true;
                                  })) || (!!det.kategori_masalah && det.kategori_masalah !== "G" && !det.kategori_masalah.includes("ISTIRAHAT"))
                                )
                              );

                              const rowBgClass = isDeletedRow
                                ? "bg-slate-100/60 opacity-70"
                                : isRowQcModified
                                ? "bg-sky-50/90 hover:bg-sky-100/60 border-y border-sky-200"
                                : item.hasIstirahat
                                ? "bg-amber-50/30 hover:bg-amber-50/50"
                                : "hover:bg-slate-50";

                              const stickyCellBgClass = isDeletedRow
                                ? "bg-slate-100"
                                : isRowQcModified
                                ? "bg-sky-100/70"
                                : item.hasIstirahat
                                ? "bg-amber-100"
                                : "bg-white";

                              const parsedCacatItems = cacatLines
                                .map((line: string) => {
                                  const isLineQc = line.includes("[QC]") || line.includes("[TAMBAHAN QC]") || line.includes("[TAMBAHAN MENDING]");
                                  const clean = line
                                    .replace(/\[QC\]/gi, "")
                                    .replace(/\[TAMBAHAN QC\]/gi, "")
                                    .replace(/\[TAMBAHAN MENDING\]/gi, "")
                                    .replace(/^([A-Z0-9]\s*[-.]\s*|\d+\.\s*|\d+-\s*)/i, "")
                                    .trim();
                                  return { isLineQc, text: clean };
                                })
                                .filter((c: any) => c.text.length > 0 && c.text !== "-");

                              return (
                                <tr key={item.id || itemIndex} className={`${rowBgClass} transition-colors`}>
                                  <td className={`sticky left-0 z-10 px-2 py-1 font-bold text-slate-800 text-center border-r border-slate-100 border-b border-slate-100 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)] ${stickyCellBgClass}`}>
                                    {isMeterRow ? (
                                      <div className="flex flex-col items-center justify-center">
                                        <span>{item.displayNo || "-"}</span>
                                        {(isPanelInsertedByQc || hasTambahanQC || hasTambahanMnd || isRowQcModified) ? (
                                          <span className="text-[8px] font-black bg-sky-100 text-[#0070bc] px-1.5 py-0.5 rounded mt-0.5 leading-none border border-sky-300 shadow-2xs">+ QC</span>
                                        ) : null}
                                      </div>
                                    ) : String(rowNo).toUpperCase().includes("AWAL") ? (
                                      <span className="text-[9px] font-black bg-rose-600 text-white px-1.5 py-0.5 rounded leading-none shadow-sm whitespace-nowrap">BS AWAL</span>
                                    ) : String(rowNo).toUpperCase().includes("AKHIR") ? (
                                      <span className="text-[9px] font-black bg-rose-600 text-white px-1.5 py-0.5 rounded leading-none shadow-sm whitespace-nowrap">BS AKHIR</span>
                                    ) : isDeletedRow ? (
                                      <div className="flex flex-col items-center justify-center">
                                        <span className="line-through text-slate-400 font-bold">{String(rowNo || "-").replace(/\s*\((BS|GAGAL)\)/gi, "").trim()}</span>
                                        <span className="text-[9px] font-bold bg-slate-200 text-slate-500 px-1 py-0.5 rounded mt-0.5 leading-none">Dihapus</span>
                                      </div>
                                    ) : (
                                      <div className="flex flex-col items-center justify-center">
                                        <span>{String(rowNo || "-").replace(/\s*\((BS|GAGAL)\)/gi, "").trim()}</span>
                                        {isBsRow ? (
                                          <span className="text-[10px] font-black bg-rose-100 text-rose-600 px-1.5 py-0.5 rounded mt-0.5 leading-none shadow-sm border border-rose-200">BS</span>
                                        ) : isPanelInsertedByQc || hasTambahanQC || hasTambahanMnd ? (
                                          <span className="text-[8px] font-black bg-sky-100 text-[#0070bc] px-1.5 py-0.5 rounded mt-0.5 leading-none border border-sky-300 shadow-2xs">+ QC</span>
                                        ) : null}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-2 py-1 text-slate-600 whitespace-nowrap border-r border-slate-100 border-b border-slate-100">{tgl}</td>
                                  <td className="px-1.5 py-1 font-medium text-slate-700 text-center border-r border-slate-100 border-b border-slate-100">{grpStr}</td>
                                  <td className={`px-2 py-1 leading-tight border-r border-slate-100 border-b border-slate-100 ${(!item.displayOpr && item.hasIstirahat) || item.displayOpr === "Istirahat" ? "italic font-bold text-amber-600" : "font-medium text-slate-700"}`}>
                                    {oprStr}
                                  </td>
                                  
                                  <td className="px-2 py-1 text-center font-bold text-sm border-r border-slate-100 border-b border-slate-100">
                                    {isDeletedRow ? (
                                      <span className="text-slate-300 font-bold">-</span>
                                    ) : !isGradable ? "" : (
                                      hasRealError ? <span className="text-rose-600">X</span> : <span className="text-emerald-600">✓</span>
                                    )}
                                  </td>

                                  {isMeter && (
                                    <td className="px-2 py-1 font-mono text-slate-700 whitespace-nowrap text-[11px] text-center border-r border-slate-100 border-b border-slate-100">
                                      {isMeterRow ? (item.meterDisplay !== "-" ? item.meterDisplay : "") : ""}
                                    </td>
                                  )}
                                  
                                  <td className="px-2 py-1 text-[11px] font-medium whitespace-pre-wrap leading-tight min-w-[160px] border-r border-slate-100 border-b border-slate-100">
                                    {isDeletedRow ? (
                                      <div className="italic text-slate-400 font-medium">[Panel Dihapus]</div>
                                    ) : (
                                      <>
                                        {item.backupOpName && item.hasIstirahat && <div className="text-slate-700 font-bold mb-0.5">{item.backupOpName}</div>}
                                        {(() => {
                                          if (parsedCacatItems.length === 0) {
                                            if (item.backupOpName && item.hasIstirahat) return null;
                                            return <span className="text-slate-400">-</span>;
                                          }
                                          return (
                                            <div className="flex flex-col gap-0.5">
                                              {parsedCacatItems.map((cItem: any, lIdx: number) => {
                                                const numPrefix = parsedCacatItems.length > 1 ? `${lIdx + 1}. ` : "";
                                                return (
                                                  <div
                                                    key={lIdx}
                                                    className={
                                                      cItem.isLineQc
                                                        ? "text-[#0070bc] font-semibold"
                                                        : cItem.text === "START" || cItem.text === "FINISH" || cItem.text === "ISTIRAHAT"
                                                        ? "text-slate-400 font-semibold italic"
                                                        : "text-rose-600 font-medium"
                                                    }
                                                  >
                                                    {numPrefix}{cItem.text}
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          );
                                        })()}
                                        {det.keterangan_qc && det.keterangan_qc !== "-" && (
                                          <div className="text-sky-800 bg-sky-50 border border-sky-200 rounded px-1.5 py-0.5 font-bold text-[10px] mt-0.5 shadow-2xs flex items-center gap-1 w-fit">
                                            <span className="text-sky-600 font-black">QC:</span> {det.keterangan_qc}
                                          </div>
                                        )}
                                      </>
                                    )}
                                  </td>

                                  {(() => {
                                    const activeGrade =
                                      isEditFinalMode && det.id && editFinalGrades[det.id]
                                        ? editFinalGrades[det.id]
                                        : grade;
                                    return (
                                      <>
                                        <td className="px-1 py-1 text-center border-r border-slate-100 border-b border-slate-100 w-14 min-w-[52px]">
                                          {isDeletedRow ? (
                                            <span className="text-slate-300 font-bold">-</span>
                                          ) : isGradable ? (
                                            isEditFinalMode && det.id ? (
                                              <button
                                                type="button"
                                                onClick={() => setEditFinalGrades((prev) => ({ ...prev, [det.id]: "A" }))}
                                                className={`mx-auto px-2 py-0.5 rounded font-bold text-[11px] border transition-all cursor-pointer active:scale-95 ${activeGrade === "A" ? "bg-emerald-100 text-emerald-700 border-emerald-500 ring-2 ring-emerald-400/40" : "bg-white text-slate-300 border-slate-200 hover:border-emerald-300"}`}
                                              >
                                                A
                                              </button>
                                            ) : (
                                              activeGrade === "A" && <div className="mx-auto px-1.5 py-0.5 w-fit rounded bg-emerald-100 text-emerald-700 font-bold flex items-center justify-center text-[11px]">A</div>
                                            )
                                          ) : null}
                                        </td>
                                        <td className="px-1 py-1 text-center border-r border-slate-100 border-b border-slate-100 w-14 min-w-[52px]">
                                          {isDeletedRow ? (
                                            <span className="text-slate-300 font-bold">-</span>
                                          ) : isGradable ? (
                                            isEditFinalMode && det.id ? (
                                              <button
                                                type="button"
                                                onClick={() => setEditFinalGrades((prev) => ({ ...prev, [det.id]: "B" }))}
                                                className={`mx-auto px-2 py-0.5 rounded font-bold text-[11px] border transition-all cursor-pointer active:scale-95 ${activeGrade === "B" ? "bg-amber-100 text-amber-700 border-amber-500 ring-2 ring-amber-400/40" : "bg-white text-slate-300 border-slate-200 hover:border-amber-300"}`}
                                              >
                                                B
                                              </button>
                                            ) : (
                                              activeGrade === "B" && <div className="mx-auto px-1.5 py-0.5 w-fit rounded bg-amber-100 text-amber-700 font-bold flex items-center justify-center text-[11px]">B</div>
                                            )
                                          ) : null}
                                        </td>
                                        <td className="px-1 py-1 text-center border-b border-slate-100 w-14 min-w-[52px]">
                                          {isDeletedRow ? (
                                            <span className="text-slate-300 font-bold">-</span>
                                          ) : isGradable ? (
                                            isEditFinalMode && det.id ? (
                                              <button
                                                type="button"
                                                onClick={() => setEditFinalGrades((prev) => ({ ...prev, [det.id]: "BS" }))}
                                                className={`mx-auto px-2 py-0.5 rounded font-bold text-[11px] border transition-all cursor-pointer active:scale-95 ${activeGrade === "BS" ? "bg-rose-100 text-rose-700 border-rose-500 ring-2 ring-rose-400/40" : "bg-white text-slate-300 border-slate-200 hover:border-rose-300"}`}
                                              >
                                                BS
                                              </button>
                                            ) : (
                                              activeGrade === "BS" && <div className="mx-auto px-1.5 py-0.5 w-fit rounded bg-rose-100 text-rose-700 font-bold flex items-center justify-center text-[11px]">BS</div>
                                            )
                                          ) : null}
                                        </td>
                                      </>
                                    );
                                  })()}
                                </tr>
                              );
                            })
                          ) : (
                            <tr>
                              <td colSpan={9} className="px-3 py-8 text-center text-slate-400 font-medium">Belum ada baris mending</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                      </div>

                      {/* Summary Table & Overall Grade */}
                      <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-col gap-6">
                        <div className="flex flex-col sm:flex-row gap-4 items-stretch w-full">
                          <div className="flex-1">
                            <table className="w-full text-left text-xs border-collapse border border-slate-300 bg-white shadow-sm h-full">
                              <thead>
                                <tr className="bg-slate-100">
                                  <th className="px-2.5 sm:px-3 py-2 border border-slate-300 font-extrabold text-slate-700 min-w-[78px]">KET</th>
                                  <th className="px-2 sm:px-3 py-2 border border-slate-300 font-extrabold text-slate-700 text-center">Produksi</th>
                                  <th className="px-2 sm:px-3 py-2 border border-slate-300 font-extrabold text-slate-700 text-center">Setelah Inspect</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200">
                                <tr className="hover:bg-slate-50 transition-colors">
                                  <td className="px-2.5 sm:px-3 py-2 border border-slate-300 font-bold text-slate-800 leading-snug">
                                    Total <span className="whitespace-nowrap">Grade A</span>
                                  </td>
                                  <td className="px-2 sm:px-3 py-2 border border-slate-300 text-center font-bold text-slate-700">{prodA}</td>
                                  <td className="px-2 sm:px-3 py-2 border border-slate-300 text-center font-bold text-emerald-600">{inspectA}</td>
                                </tr>
                                <tr className="hover:bg-slate-50 transition-colors">
                                  <td className="px-2.5 sm:px-3 py-2 border border-slate-300 font-bold text-slate-800 leading-snug">
                                    Total <span className="whitespace-nowrap">Grade B</span>
                                  </td>
                                  <td className="px-2 sm:px-3 py-2 border border-slate-300 text-center font-bold text-slate-700">{prodB}</td>
                                  <td className="px-2 sm:px-3 py-2 border border-slate-300 text-center font-bold text-amber-600">{inspectB}</td>
                                </tr>
                                <tr className="hover:bg-slate-50 transition-colors">
                                  <td className="px-2.5 sm:px-3 py-2 border border-slate-300 font-bold text-slate-800">BS</td>
                                  <td className="px-2 sm:px-3 py-2 border border-slate-300 text-center font-bold text-slate-700">{prodBS}</td>
                                  <td className="px-2 sm:px-3 py-2 border border-slate-300 text-center font-bold text-rose-600">{inspectBS}</td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                          
                          <div className="flex-1 h-full bg-white border border-slate-300 rounded-xl shadow-sm flex flex-col items-center justify-center py-6 px-4">
                            <span className="text-slate-500 font-bold text-xs uppercase tracking-wider mb-2">Grade Keseluruhan</span>
                            <span className={`text-6xl font-black ${overallGrade === 'A' ? 'text-emerald-500' : overallGrade === 'B' ? 'text-amber-500' : overallGrade === 'C' ? 'text-orange-500' : 'text-rose-600'}`}>
                              {overallGrade}
                            </span>
                            <span className="text-slate-500 text-xs font-semibold mt-3 bg-slate-100 px-3 py-1 rounded-full border border-slate-200">
                              Kategori: Max {bucket} {unit}
                            </span>
                            <span className="text-slate-400 text-[10px] font-medium mt-1">
                              Total: {totalQty} {unit} &bull; Cacat: {totalCacat}
                            </span>
                          </div>
                        </div>

                        {/* Additional Info Cards (4 Columns / 2x2 Responsive) */}
                        {(() => {
                          const qcBatch = pcs.qc_batch || {};
                          let elapsedQc = qcBatch.elapsed_seconds;
                          let pauseQc = qcBatch.pause_seconds || 0;
                          if (elapsedQc === undefined || elapsedQc === null) {
                            const m = (qcBatch.keterangan_qc || "").match(/\[ELAPSED:(\d+)\]/);
                            if (m && m[1]) elapsedQc = parseInt(m[1], 10);
                          }
                          if (!pauseQc) {
                            const mp = (qcBatch.keterangan_qc || "").match(/\[PAUSE:(\d+)\]/);
                            if (mp && mp[1]) pauseQc = parseInt(mp[1], 10);
                          }
                          const durasiQc = calculateDurationStr(startInspect, finishInspect, pauseQc, elapsedQc);

                          const mndBatch = pcs.mending_batch || {};
                          let elapsedMnd = mndBatch.elapsed_seconds;
                          let pauseMnd = mndBatch.pause_seconds || 0;
                          if (elapsedMnd === undefined || elapsedMnd === null) {
                            const m = (mndBatch.keterangan_mending || "").match(/\[ELAPSED:(\d+)\]/);
                            if (m && m[1]) elapsedMnd = parseInt(m[1], 10);
                          }
                          if (!pauseMnd) {
                            const mp = (mndBatch.keterangan_mending || "").match(/\[PAUSE:(\d+)\]/);
                            if (mp && mp[1]) pauseMnd = parseInt(mp[1], 10);
                          }
                          const durasiMnd = calculateDurationStr(pcs.mending_batch?.start_mending || pcs.start_mending, pcs.mending_batch?.finish_mending || pcs.finish_mending, pauseMnd, elapsedMnd);

                          const finalBatch = pcs.final_batch || pcs || {};
                          let elapsedFinal = finalBatch.elapsed_seconds;
                          let pauseFinal = finalBatch.pause_seconds || 0;
                          if (elapsedFinal === undefined || elapsedFinal === null) {
                            const m = (finalBatch.keterangan_final || "").match(/\[ELAPSED:(\d+)\]/);
                            if (m && m[1]) elapsedFinal = parseInt(m[1], 10);
                          }
                          if (!pauseFinal) {
                            const mp = (finalBatch.keterangan_final || "").match(/\[PAUSE:(\d+)\]/);
                            if (mp && mp[1]) pauseFinal = parseInt(mp[1], 10);
                          }
                          const durasiFinal = calculateDurationStr(pcs.tanggal_final ? pcs.start_final : finalBatch.start_final, pcs.tanggal_final ? pcs.finish_final : finalBatch.finish_final, pauseFinal, elapsedFinal);

                          return (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4 w-full">
                              
                              {/* Card 1: Ringkasan Fisik */}
                              <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden flex flex-col justify-between">
                                <div className="bg-slate-50/90 px-3.5 py-2.5 border-b border-slate-200/80 flex items-center gap-2">
                                  <div className="w-6 h-6 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 border border-indigo-100">
                                    <Scale className="w-3.5 h-3.5" />
                                  </div>
                                  <span className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">Ringkasan Fisik</span>
                                </div>
                                <div className="p-3.5 space-y-2 text-xs flex-1 flex flex-col justify-center">
                                  <div className="flex items-center justify-between">
                                    <span className="text-slate-500 font-medium">Total Setelah Inspect</span>
                                    <span className="font-extrabold text-slate-800 bg-slate-100 px-2 py-0.5 rounded text-xs">{totalSetelahInspect}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Berat Inspecting</span>
                                    <span className="font-bold text-slate-700">{beratInspect || "-"}</span>
                                  </div>
                                </div>
                              </div>

                              {/* Card 2: Inspect Info (QC) */}
                              <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden flex flex-col justify-between">
                                <div className="bg-sky-50/70 px-3.5 py-2.5 border-b border-sky-100 flex items-center gap-2">
                                  <div className="w-6 h-6 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0 border border-sky-200/60">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  </div>
                                  <span className="text-[11px] font-extrabold text-sky-900 uppercase tracking-wider">Inspecting (QC)</span>
                                </div>
                                <div className="p-3.5 space-y-2 text-xs flex-1 flex flex-col justify-center">
                                  <div className="flex items-center justify-between">
                                    <span className="text-slate-500 font-medium">Petugas</span>
                                    <span className="font-bold text-slate-800 truncate max-w-[150px]" title={petugasInspect}>{petugasInspect || "-"}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Start</span>
                                    <span className="font-semibold text-slate-700 font-mono text-[11px]">{formatDateTimeStr(tanggalInspect, startInspect, finishInspect, elapsedQc, pauseQc)}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Finish</span>
                                    <span className="font-semibold text-slate-700 font-mono text-[11px]">{formatDateTimeStr(tanggalInspect, finishInspect)}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Durasi</span>
                                    <span className="font-black text-amber-700 font-mono text-[11px] bg-amber-50 px-2 py-0.5 rounded border border-amber-200/60">{durasiQc}</span>
                                  </div>
                                </div>
                              </div>

                              {/* Card 3: Mending Info */}
                              <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden flex flex-col justify-between">
                                <div className="bg-amber-50/70 px-3.5 py-2.5 border-b border-amber-100 flex items-center gap-2">
                                  <div className="w-6 h-6 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 border border-amber-200/60">
                                    <Wrench className="w-3.5 h-3.5" />
                                  </div>
                                  <span className="text-[11px] font-extrabold text-amber-900 uppercase tracking-wider">Mending</span>
                                </div>
                                <div className="p-3.5 space-y-2 text-xs flex-1 flex flex-col justify-center">
                                  <div className="flex items-center justify-between">
                                    <span className="text-slate-500 font-medium">Petugas</span>
                                    <span className="font-bold text-slate-800 truncate max-w-[150px]" title={pcs.mending_batch?.petugas_mending || pcs.petugas_mending}>{pcs.mending_batch?.petugas_mending || pcs.petugas_mending || "-"}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Start</span>
                                    <span className="font-semibold text-slate-700 font-mono text-[11px]">{formatDateTimeStr(pcs.mending_batch?.tanggal_mending || pcs.tanggal_mending, pcs.mending_batch?.start_mending || pcs.start_mending, pcs.mending_batch?.finish_mending || pcs.finish_mending, elapsedMnd, pauseMnd)}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Finish</span>
                                    <span className="font-semibold text-slate-700 font-mono text-[11px]">{formatDateTimeStr(pcs.mending_batch?.tanggal_mending || pcs.tanggal_mending, pcs.mending_batch?.finish_mending || pcs.finish_mending)}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Durasi</span>
                                    <span className="font-black text-amber-700 font-mono text-[11px] bg-amber-50 px-2 py-0.5 rounded border border-amber-200/60">{durasiMnd}</span>
                                  </div>
                                </div>
                              </div>

                              {/* Card 4: Final Inspek Info */}
                              <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden flex flex-col justify-between">
                                <div className="bg-emerald-50/70 px-3.5 py-2.5 border-b border-emerald-100 flex items-center gap-2">
                                  <div className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 border border-emerald-200/60">
                                    <ClipboardCheck className="w-3.5 h-3.5" />
                                  </div>
                                  <span className="text-[11px] font-extrabold text-emerald-900 uppercase tracking-wider">Final Inspek</span>
                                </div>
                                <div className="p-3.5 space-y-2 text-xs flex-1 flex flex-col justify-center">
                                  <div className="flex items-center justify-between">
                                    <span className="text-slate-500 font-medium">Petugas</span>
                                    <span className="font-bold text-slate-800 truncate max-w-[150px]" title={pcs.petugas_final || pcs.final_batch?.petugas_final}>{pcs.petugas_final || pcs.final_batch?.petugas_final || "-"}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Start</span>
                                    <span className="font-semibold text-slate-700 font-mono text-[11px]">{formatDateTimeStr(pcs.tanggal_final || pcs.final_batch?.tanggal_final, pcs.start_final || pcs.final_batch?.start_final, pcs.finish_final || pcs.final_batch?.finish_final, elapsedFinal, pauseFinal)}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Finish</span>
                                    <span className="font-semibold text-slate-700 font-mono text-[11px]">{formatDateTimeStr(pcs.tanggal_final || pcs.final_batch?.tanggal_final, pcs.finish_final || pcs.final_batch?.finish_final)}</span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                                    <span className="text-slate-500 font-medium">Durasi</span>
                                    <span className="font-black text-amber-700 font-mono text-[11px] bg-amber-50 px-2 py-0.5 rounded border border-amber-200/60">{durasiFinal}</span>
                                  </div>
                                </div>
                              </div>

                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Mechanic Downtimes Section for this Machine and Potongan */}
              {(() => {
                const headerInfoTarget = selectedPcsData[0]?.header || {};
                const mechForThisBatch = mechanicDowntimes.filter(
                  (m) => String(m.production_headers?.nomor_mc) === String(headerInfoTarget.nomor_mc) &&
                         (!m.production_headers?.potongan_ke || String(m.production_headers?.potongan_ke) === String(headerInfoTarget.potongan_ke))
                );
                
                if (mechForThisBatch.length > 0) {
                  const cleanPenanggungJawab = (raw: string) => {
                    if (!raw) return "-";
                    const match = raw.match(/^Perbaikan Khusus\s*\((.*)\)$/i);
                    if (match && match[1]) return match[1].trim();
                    return raw.replace(/^Perbaikan Khusus\s*/i, "").trim() || raw;
                  };

                  const formatDurationNice = (totalSec: number | string) => {
                    const sec = typeof totalSec === "string" ? parseInt(totalSec) || 0 : totalSec || 0;
                    if (sec <= 0) return "0 dtk";
                    const hours = Math.floor(sec / 3600);
                    const minutes = Math.floor((sec % 3600) / 60);
                    const seconds = sec % 60;
                    if (hours > 0) {
                      if (minutes > 0) return `${hours} Jam ${minutes} Mnt`;
                      return `${hours} Jam`;
                    }
                    if (minutes > 0) {
                      if (seconds > 0) return `${minutes} Mnt ${seconds} Dtk`;
                      return `${minutes} Mnt`;
                    }
                    return `${seconds} Dtk`;
                  };

                  return (
                    <div className="mt-8 bg-purple-50/50 border border-purple-200 rounded-2xl overflow-hidden">
                      <div className="bg-purple-100/50 px-6 py-4 border-b border-purple-200 flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="bg-purple-600 text-white w-8 h-8 rounded-full flex items-center justify-center shrink-0 shadow-sm">
                            <Wrench className="w-4 h-4 text-white" />
                          </div>
                          <div>
                            <h3 className="text-sm font-bold text-purple-900">
                              Laporan Downtime Khusus (Tanpa Produksi)
                            </h3>
                            <p className="text-xs font-medium text-purple-600/80">
                              Data downtime (Mesin berhenti total)
                            </p>
                          </div>
                        </div>
                      </div>
                      
                      <div className="p-0 overflow-x-auto no-scrollbar">
                        <table className="w-full text-left text-sm whitespace-nowrap">
                          <thead className="bg-purple-50 text-purple-900/70 text-xs uppercase tracking-wider font-bold">
                            <tr>
                              <th className="px-6 py-4">Waktu Laporan</th>
                              <th className="px-6 py-4">Penanggung Jawab</th>
                              <th className="px-6 py-4">Shift</th>
                              <th className="px-6 py-4">Durasi</th>
                              <th className="px-6 py-4">Kategori</th>
                              <th className="px-6 py-4">Detail Masalah</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-purple-100">
                            {mechForThisBatch.map((mech, idx) => {
                              const dt = new Date(mech.production_headers?.tanggal_jam);
                              const timeStr = isNaN(dt.getTime()) ? "-" : dt.toLocaleTimeString("id-ID", { hour: '2-digit', minute: '2-digit' });
                              return (
                                <tr key={mech.id || idx} className="hover:bg-purple-50/30 transition-colors">
                                  <td className="px-6 py-4 font-semibold text-purple-900">{timeStr}</td>
                                  <td className="px-6 py-4 text-purple-800 font-medium">{cleanPenanggungJawab(mech.dikerjakan_oleh)}</td>
                                   <td className="px-6 py-4 text-purple-800">
                                     {(() => {
                                       if (mech.production_headers?.groups?.nama_grup) return mech.production_headers.groups.nama_grup;
                                       try {
                                         const evs = typeof mech.production_headers?.downtime_events === "string" ? JSON.parse(mech.production_headers.downtime_events) : mech.production_headers?.downtime_events;
                                         if (evs && evs[0]?.shift) return evs[0].shift;
                                       } catch(e){}
                                       return "-";
                                     })()}
                                   </td>
                                  <td className="px-6 py-4 font-bold text-purple-900">{formatDurationNice(mech.durasi_detik || 0)}</td>
                                  <td className="px-6 py-4">
                                    <span className="bg-white border border-purple-200 text-purple-700 px-3 py-1 rounded-full text-xs font-bold shadow-sm">
                                      {mech.kategori || "-"}
                                    </span>
                                  </td>
                                  <td className="px-6 py-4 text-purple-800">{mech.detail || "-"}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                }
                return null;
              })()}

            </div>
          </div>
        </div>
      )}
      <QrScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={handleQrScan}
        title="Scan QR / Barcode Potongan"
        subtitle="Arahkan kamera ke barcode potongan kain untuk langsung membuka laporan"
      />
    </div>
  );
}
