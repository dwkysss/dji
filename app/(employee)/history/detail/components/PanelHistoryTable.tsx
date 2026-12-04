"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Edit, CheckCircle2, XCircle, Trash2, Clock } from "lucide-react";
import { PROBLEM_DETAILS } from "@/lib/constants";
import { formatDefectLinesWithNumbering } from "@/lib/defect-format-utils";
import QuickDefectModal, { QuickDefectData } from "@/components/forms/QuickDefectModal";
import PinAuthModal from "@/components/PinAuthModal";
import { updateInstantPanelDefectStatus } from "@/actions/continuous-actions";
import { parseAsWibDate, formatDurationSmart } from "@/lib/shift-utils";
import EditTimestampModal from "@/components/forms/EditTimestampModal";

const formatWibTime = (dateVal?: string): string => {
  if (!dateVal || dateVal === "-" || dateVal === "—") return "-";
  try {
    let str = String(dateVal).trim();
    if (!str) return "-";
    if (/^\d{2}:\d{2}(:\d{2})?$/.test(str)) {
      return str.substring(0, 5);
    }

    if (str.includes(" ") && !str.includes("Z") && !str.includes("+") && !str.includes("-", 10)) {
      const timePart = str.split(" ")[1];
      if (timePart && timePart.includes(":")) {
        return timePart.substring(0, 5);
      }
    }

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

export default function PanelHistoryTable({
  panels,
  pcsKey,
  downtimeRecords,
  setDetailToDelete,
  selectedDetailIds,
  onToggleSelectDetail,
  onToggleSelectAll,
  onRequestBulkDelete,
  onRefresh,
  allowEditTimestamp,
}: {
  panels: any[];
  pcsKey: string;
  downtimeRecords?: any[];
  setDetailToDelete?: (val: any) => void;
  selectedDetailIds?: string[];
  onToggleSelectDetail?: (id: string) => void;
  onToggleSelectAll?: (ids: string[]) => void;
  onRequestBulkDelete?: () => void;
  onRefresh?: () => void;
  allowEditTimestamp?: boolean;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentUrl = React.useMemo(() => {
    if (!pathname) return "";
    const qs = searchParams?.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }, [pathname, searchParams]);

  const isShiftCorrectionPage = pathname ? pathname.includes("shift-history") : false;
  const canEditTimestamp = allowEditTimestamp ?? isShiftCorrectionPage;

  const [quickDefectModal, setQuickDefectModal] = useState<{
    isOpen: boolean;
    headerId: string;
    detailId?: string | null;
    panelNo: string;
    pcsIndex: number;
  } | null>(null);

  const [pinAuthModal, setPinAuthModal] = useState<{
    isOpen: boolean;
    headerId: string;
    detailId: string;
    panelNo: string;
    pcsIndex: number;
  } | null>(null);

  const [confirmNormalModal, setConfirmNormalModal] = useState<{
    headerId: string;
    detailId: string;
    panelNo: string;
    pcsIndex: number;
  } | null>(null);

  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [editingTimestamp, setEditingTimestamp] = useState<{
    headerId: string;
    panelNo?: string;
    tgl?: string;
    jam?: string;
    opr?: string;
  } | null>(null);

  const handleSaveQuickDefect = async (defectData: QuickDefectData) => {
    if (!quickDefectModal) return;
    try {
      const res = await updateInstantPanelDefectStatus({
        headerId: quickDefectModal.headerId,
        detailId: quickDefectModal.detailId,
        pcsIndex: quickDefectModal.pcsIndex,
        targetStatus: "DEFECT",
        defectData: defectData,
      });

      if (!res.success) {
        throw new Error(res.error || "Gagal memperbarui status cacat");
      }

      setQuickDefectModal(null);
      if (onRefresh) onRefresh();
    } catch (e: any) {
      alert(e.message || "Terjadi kesalahan saat menyimpan data");
    }
  };

  const handlePinAuthSuccess = () => {
    if (!pinAuthModal) return;
    setConfirmNormalModal({
      headerId: pinAuthModal.headerId,
      detailId: pinAuthModal.detailId,
      panelNo: pinAuthModal.panelNo,
      pcsIndex: pinAuthModal.pcsIndex,
    });
    setPinAuthModal(null);
  };

  const handleConfirmResetToNormal = async () => {
    if (!confirmNormalModal) return;
    setIsUpdatingStatus(true);
    try {
      const res = await updateInstantPanelDefectStatus({
        headerId: confirmNormalModal.headerId,
        detailId: confirmNormalModal.detailId,
        pcsIndex: confirmNormalModal.pcsIndex,
        targetStatus: "NORMAL",
      });

      if (!res.success) {
        throw new Error(res.error || "Gagal mengubah status menjadi normal");
      }

      setConfirmNormalModal(null);
      if (onRefresh) onRefresh();
    } catch (e: any) {
      alert(e.message || "Terjadi kesalahan saat mengubah status");
    } finally {
      setIsUpdatingStatus(false);
    }
  };
  const header = panels[0] || {};
  const actualDowntimeRecords = downtimeRecords || panels.flatMap(p => p.downtime_records || []);

  const detailsToDisplay = React.useMemo(() => {
    const list: any[] = [];
    panels.forEach((p: any) => {
      const details = p.production_details || [];
      if (details.length === 0) {
        list.push({
          production_headers: p,
          final_inspection_id: p.final_inspection_id || 1,
        });
      } else {
        details.forEach((d: any) => {
          list.push({
            ...d,
            production_headers: d.production_headers || p,
            final_inspection_id: d.final_inspection_id ?? p.final_inspection_id ?? 1,
          });
        });
      }
    });
    return list;
  }, [panels]);

  const displayItems = React.useMemo(() => {
    const sorted = [...detailsToDisplay].sort((a: any, b: any) => {
      const pAStr = String(a.production_headers?.panel_no || "").trim().toUpperCase();
      const pBStr = String(b.production_headers?.panel_no || "").trim().toUpperCase();

      const isAwalA = pAStr.includes("AWAL");
      const isAwalB = pBStr.includes("AWAL");
      if (isAwalA && !isAwalB) return -1;
      if (!isAwalA && isAwalB) return 1;

      const isAkhirA = pAStr.includes("AKHIR");
      const isAkhirB = pBStr.includes("AKHIR");
      if (isAkhirA && !isAkhirB) return 1;
      if (!isAkhirA && isAkhirB) return -1;

      const pA = parseInt(pAStr || "0");
      const pB = parseInt(pBStr || "0");
      if (pA !== pB) return pA - pB;

      const isQcA = !!a.isPanelInsertedByQc || !!a.keterangan_cacat?.includes("[TAMBAHAN QC]") || !!a.keterangan_cacat?.includes("[TAMBAHAN MENDING]") || !!a.hasTambahanQC || !!a.hasTambahanMnd || (!!a.keterangan_qc && a.keterangan_qc !== "-");
      const isQcB = !!b.isPanelInsertedByQc || !!b.keterangan_cacat?.includes("[TAMBAHAN QC]") || !!b.keterangan_cacat?.includes("[TAMBAHAN MENDING]") || !!b.hasTambahanQC || !!b.hasTambahanMnd || (!!b.keterangan_qc && b.keterangan_qc !== "-");
      if (!isQcA && isQcB) return -1;
      if (isQcA && !isQcB) return 1;

      // Jika nomor panel sama, urutkan berdasarkan waktu input kronologis (tanggal_jam)
      const rawTimeA = a.production_headers?.tanggal_jam || a.tanggal_jam || a.created_at || a.production_headers?.created_at || "";
      const rawTimeB = b.production_headers?.tanggal_jam || b.tanggal_jam || b.created_at || b.production_headers?.created_at || "";
      const timeA = rawTimeA ? new Date(rawTimeA).getTime() : 0;
      const timeB = rawTimeB ? new Date(rawTimeB).getTime() : 0;
      if (timeA !== timeB && !isNaN(timeA) && !isNaN(timeB) && timeA > 0 && timeB > 0) {
        return timeA - timeB;
      }

      // Jika waktu sama/tidak ada, dahulukan panel BS (terjadi di awal) sebelum panel Normal
      const isBsA = a.jml_hasil_produksi === 0 || a.status_inspeksi === "BS" || String(a.production_headers?.panel_no || "").includes("(BS)") || String(a.kategori_masalah || "").includes("BS");
      const isBsB = b.jml_hasil_produksi === 0 || b.status_inspeksi === "BS" || String(b.production_headers?.panel_no || "").includes("(BS)") || String(b.kategori_masalah || "").includes("BS");
      if (isBsA && !isBsB) return -1;
      if (!isBsA && isBsB) return 1;

      return String(a.id || "").localeCompare(String(b.id || ""));
    });

    const processed = sorted.map((item: any) => {
      const h = item.production_headers || {};
      const opr = h.operators?.nama_operator || h.pic || "";
      const grp = h.groups?.nama_grup || "";
      const tgl = h.tgl || "";
      const rawJam = h.tanggal_jam || h.created_at || item.tanggal_jam || item.created_at || "";
      const jamStr = rawJam ? formatWibTime(rawJam) : "-";
      const operatorStr = (grp ? `(${grp}) ` : '') + opr;

      const hasIstirahat = (
        !!h.operator_backup ||
        (item.keterangan_cacat || "").toUpperCase().includes("ISTIRAHAT") || 
        (item.kategori_masalah || "").toUpperCase().includes("ISTIRAHAT") || 
        (item.detail_masalah || "").toUpperCase().includes("ISTIRAHAT") || 
        (item.detail_masalah || "").toUpperCase().includes("OPLOS SHIFT") || 
        (item.detail_masalah || "").toUpperCase().includes("GANTI OPERATOR")
      );
      const hasRealDetail = (!!item.detail_masalah && !item.detail_masalah.toUpperCase().includes("ISTIRAHAT")) ||
        (!!item.kategori_masalah && !item.kategori_masalah.toUpperCase().includes("ISTIRAHAT") && item.kategori_masalah !== "G") ||
        (item.production_defects && item.production_defects.length > 0);
      const isIstirahatOnly = hasIstirahat && !hasRealDetail;

      const isFinish = item.keterangan_cacat === "FINISH" || item.production_headers?.panel_no === "FINISH";
      const isStart = item.keterangan_cacat === "START" || item.production_headers?.panel_no === "START";
      const isGradable = !isFinish && !isStart;

      return {
        item,
        isIstirahatOnly,
        hasIstirahat,
        isGradable,
        opr,
        grp,
        tgl,
        jamStr,
        operatorStr,
      };
    });

    const items: any[] = [];
    let currentOpCount = 0;
    let lastTgl = "";
    let lastGrp = "";
    let lastOpr = "";

    processed.forEach((p: any, i: number) => {
      const { item, isIstirahatOnly, hasIstirahat, isGradable, opr, grp, tgl, jamStr, operatorStr } = p;

      const isDeleted = !!item.is_deleted || item.status_inspeksi === "Dihapus" || item.status_mending === "Dihapus" || (item.keterangan_cacat || "").includes("[DIHAPUS]");
      const isBS = item.jml_hasil_produksi === 0 || item.status_inspeksi === "BS" || item.final_inspection_id === 4 || item.kategori_masalah === "X";
      if (!isBS && !isDeleted) {
        currentOpCount += 1;
      }

      let showTgl = false;
      let showGrp = false;
      let showOpr = false;

      if (i === 0) {
        showTgl = true;
        showGrp = true;
        showOpr = true;
      } else {
        if (opr !== lastOpr) {
          showTgl = true;
          showGrp = true;
          showOpr = true;
        } else if (tgl !== lastTgl) {
          showTgl = true;
        }
      }

      lastTgl = tgl;
      lastGrp = grp;
      lastOpr = opr;

      items.push({
        ...item,
        isMeter: false,
        isStartRow: false,
        isIstirahatOnly,
        hasIstirahat,
        isFinishReport: false,
        displayNo: item.production_headers?.panel_no || "-",
        meterDisplay: "-",
        cacatDisplay: item.detail_masalah || item.keterangan_cacat || "-",
        isGradable,
        showTgl,
        showGrp,
        showOpr,
        oprStr: opr,
        grpStr: grp,
        tglStr: tgl,
        jamStr,
        hasErrorDetail: !!item.kategori_masalah || !!item.detail_masalah
      });

      let nextOprStr = null;
      if (i + 1 < processed.length) {
        nextOprStr = processed[i + 1].operatorStr;
      }

      if (nextOprStr === null || nextOprStr !== operatorStr) {
        if (currentOpCount > 0) {
          const [prevGrp, prevOpr] = operatorStr.includes(") ") 
            ? [operatorStr.match(/\(([^)]+)\)/)?.[1] || "", operatorStr.replace(/^\([^)]+\)\s*/, "")]
            : ["", operatorStr];

          items.push({
            id: `total-${operatorStr}-${Math.random()}`,
            isTotalRow: true,
            totalLabel: `Total Produksi${prevGrp ? ` (${prevGrp})` : ""} ${prevOpr}:`,
            totalCount: currentOpCount,
          });
        }
        currentOpCount = 0;
      }
    });

    return items;
  }, [detailsToDisplay, panels]);

  const panelCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    displayItems.forEach((it: any) => {
      if (it.isTotalRow) return;
      const isDeleted = !!it.is_deleted || it.status_inspeksi === "Dihapus" || (it.keterangan_cacat || "").includes("[DIHAPUS]");
      if (isDeleted) return;
      const clean = (it.displayNo || "-").replace(/\s*\((BS|GAGAL)\)/gi, "").trim();
      if (clean && clean !== "-" && !clean.toUpperCase().includes("AWAL") && !clean.toUpperCase().includes("AKHIR")) {
        counts[clean] = (counts[clean] || 0) + 1;
      }
    });
    return counts;
  }, [displayItems]);

  const selectableIds = React.useMemo(() => {
    return displayItems
      .filter(
        (it: any) =>
          !it.isTotalRow &&
          it.id &&
          it.status_inspeksi !== "Dihapus" &&
          !it.is_deleted
      )
      .map((it: any) => it.id);
  }, [displayItems]);

  const isAllSelected =
    selectableIds.length > 0 &&
    selectableIds.every((id) => selectedDetailIds?.includes(id));
  const isSomeSelected =
    selectableIds.some((id) => selectedDetailIds?.includes(id)) && !isAllSelected;

  return (
    <>
      <table className="w-full text-left border-collapse text-xs">
      <thead>
        <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">
          {onToggleSelectDetail && (
            <th className="px-1 py-2 w-7 text-center border-r border-slate-100">
              <input
                type="checkbox"
                checked={isAllSelected}
                ref={(el) => {
                  if (el) el.indeterminate = isSomeSelected;
                }}
                onChange={() => {
                  if (onToggleSelectAll) {
                    onToggleSelectAll(selectableIds);
                  }
                }}
                className="w-3.5 h-3.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                title="Pilih Semua Baris di PCS ini"
              />
            </th>
          )}
          <th className="px-1 py-2 w-8 text-center border-r border-slate-100">PNL</th>
          <th className="px-1 py-2 w-20 border-r border-slate-100">TGL</th>
          <th className="px-1 py-2 w-14 text-center border-r border-slate-100">JAM</th>
          <th className="px-1 py-2 w-10 text-center border-r border-slate-100">Group</th>
          <th className="px-1 py-2 w-24 border-r border-slate-100">Operator</th>
          <th className="px-1 py-2 text-center w-12 border-r border-slate-100">KET ✓/X</th>
          <th className="px-2 py-2 min-w-[250px] w-full border-r border-slate-100">KETERANGAN CACAT</th>
          <th className="px-1 py-2 text-center w-16 border-r border-slate-100">DOWNTIME</th>
          <th className={`px-2 py-2 text-center whitespace-nowrap ${canEditTimestamp ? "w-24" : "w-14"}`}>AKSI</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
        {displayItems.map((item: any, idx: number) => {
          if (item.isTotalRow) {
            return (
              <tr key={item.id || idx} className="bg-slate-100 border-t border-b border-slate-200 font-semibold text-slate-700">
                <td colSpan={onToggleSelectDetail ? 6 : 5} className="px-3 py-2 text-right whitespace-nowrap">
                  {item.totalLabel}
                </td>
                <td className="px-1 py-2 text-center text-slate-800 font-extrabold whitespace-nowrap">
                  {item.totalCount}
                </td>
                <td colSpan={3} className="bg-slate-100"></td>
              </tr>
            );
          }

          const detail = item;
          const itemHeader = item.production_headers || header;
          const rawPanelNo = itemHeader?.panel_no || item.displayNo || "-";
          const isBsAwal = String(rawPanelNo).toUpperCase().includes("AWAL");
          const isBsAkhir = String(rawPanelNo).toUpperCase().includes("AKHIR");
          const isSisa = isBsAwal || isBsAkhir;

          const isIstirahatOnly = item.isIstirahatOnly;
          const hasIstirahat = item.hasIstirahat;
          const displayOp = item.showOpr ? (item.oprStr || "-") : "";
          const displayTgl = item.showTgl ? (item.tglStr || "-") : "";
          const displayJam = item.jamStr || "-";
          const displayGrp = item.showGrp ? (item.grpStr || "-") : "";

          let downtimeDisplay = "-";
          let masalahLines: string[] = [];
          let backupOpName = "";
          if (hasIstirahat) {
            if (itemHeader?.operator_backup) {
              backupOpName = itemHeader.operator_backup;
            } else {
              const searchStr = `${itemHeader?.pic || ""} ${itemHeader?.jenis_laporan || ""} ${detail?.keterangan_cacat || ""} ${detail?.detail_masalah || ""}`;
              const match = searchStr.match(/Backup:\s*([^)\],]+)/i);
              if (match && match[1]) {
                backupOpName = match[1].trim();
              }
            }
          }

          if (isIstirahatOnly) {
            // No extra defect parsing needed for pure istirahat row
          } else {
            const isTambahanQc =
              !!detail.keterangan_cacat?.includes("[TAMBAHAN QC]") ||
              (!isBsAkhir && (detail.jml_hasil_produksi === 0 || detail.status_inspeksi === "BS"));
            let matchedEvents: any[] = [];
            
            if (!isTambahanQc && actualDowntimeRecords && actualDowntimeRecords.length > 0) {
              // Since downtime records are now native rows, we filter by header_id.
              // Note: For panels, downtime_records doesn't store pcs_index natively, 
              // but we can just map all downtimes of the header to the first PCS, 
              // or display it globally. The old logic filtered by `e.pcsKe`. 
              // If we didn't migrate pcs_index to downtime_records, we might just show it on the first PCS of the batch.
              // For safety, let's also read the legacy dtEvents if downtimeRecords is empty.
              matchedEvents = actualDowntimeRecords.filter(r => r.header_id === itemHeader.id);
              
              // Only display downtime on the very first PCS of the header to avoid repeating it for every PCS,
              // unless it's specifically for this PCS (which we don't have in the new table).
              if (detail.pcs_index !== 1 && detail.pcs_index !== "1") {
                matchedEvents = []; // Don't show downtime again on subsequent PCS
              }
            } else if (!isTambahanQc) {
              // Fallback to legacy
              let dtEvents: any[] = [];
              try {
                if (itemHeader.downtime_events) {
                  dtEvents = typeof itemHeader.downtime_events === 'string'
                    ? JSON.parse(itemHeader.downtime_events)
                    : itemHeader.downtime_events;
                }
              } catch (e) { }

              matchedEvents = dtEvents.filter((e: any) => {
                if (!e.pcsKe || e.pcsKe === "Semua") return true;
                const targetPcs = String(detail.pcs_index);
                if (Array.isArray(e.pcsKe)) {
                  return e.pcsKe.length === 0 || e.pcsKe.map((x: any) => String(x).trim()).includes(targetPcs);
                }
                return String(e.pcsKe).split(",").map((x: any) => x.trim()).includes(targetPcs);
              });
            }

            if (matchedEvents.length > 0) {
              const totalSeconds = matchedEvents.reduce((acc: number, e: any) => acc + (parseInt(e.durasiDetik || e.durasi_detik, 10) || 0), 0);
              if (totalSeconds > 0) {
                downtimeDisplay = formatDurationSmart(totalSeconds, { zeroText: "-" });
              }
            } else if (
              isBsAkhir &&
              (detail.pcs_index === 1 || detail.pcs_index === "1" || !detail.pcs_index) &&
              Number(itemHeader?.total_downtime_detik || 0) > 0
            ) {
              downtimeDisplay = formatDurationSmart(Number(itemHeader.total_downtime_detik), { zeroText: "-" });
            }

            // isBsAwal, isBsAkhir, isSisa hoisted to outer row scope

            let cacatLines: string[] = [];
            
            const katsRaw = detail.kategori_masalah;
            const kats = katsRaw ? (Array.isArray(katsRaw) ? katsRaw : katsRaw.split(",").map((s: string) => s.trim())) : [];
            
            if (isSisa) {
              cacatLines = [isBsAwal ? "Sisa Awal Potongan" : "Sisa Akhir Potongan"];
            } else if (detail.production_defects && Array.isArray(detail.production_defects) && detail.production_defects.length > 0) {
              const groupedMap = new Map<string, Set<string>>();
              const orderList: string[] = [];

              detail.production_defects.forEach((d: any) => {
                if ((d.kategori || "").toUpperCase().includes("ISTIRAHAT") || (d.detail || "").toUpperCase().includes("ISTIRAHAT")) return;
                const k = d.kategori || "";
                const det = d.detail || "";
                const key = k && det ? `${k} - ${det}` : (k || det);
                if (!key) return;

                if (!groupedMap.has(key)) {
                  groupedMap.set(key, new Set<string>());
                  orderList.push(key);
                }

                if (d.blok) {
                  const cleanB = String(d.blok).replace(/blok\s*/gi, "").trim();
                  if (cleanB) {
                    cleanB.split(",").forEach((bStr) => {
                      const trimmed = bStr.trim();
                      if (trimmed) groupedMap.get(key)!.add(trimmed);
                    });
                  }
                }
              });

              cacatLines = orderList.map((key) => {
                const blocks = Array.from(groupedMap.get(key) || []);
                if (blocks.length > 0) {
                  return `${key} (Blok ${blocks.join(", ")})`;
                }
                return key;
              });

              let ketCacat = detail.keterangan_cacat || "";
              const hasTambahanQC = ketCacat.includes("[TAMBAHAN QC]");
              if (hasTambahanQC) {
                if (cacatLines.length === 0) cacatLines.push("[TAMBAHAN QC]");
                else cacatLines = cacatLines.map(line => line + " [TAMBAHAN QC]");
              }
            } else {
              // Fallback to legacy string parsing if defects table is empty (for backward compatibility)
              const displayDetail = detail.detail_masalah || "";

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

              const hasDefectsArray = detail.production_defects && Array.isArray(detail.production_defects) && detail.production_defects.length > 0;
              let ketCacat = detail.keterangan_cacat || "";
              ketCacat = ketCacat.replace(/\[?(SEBELUM|LAPORAN)?\s*ISTIRAHAT\]?/gi, "").trim();
              ketCacat = ketCacat.replace(/\(?Backup:\s*[^)]+\)?/gi, "").trim();
              ketCacat = ketCacat.replace(/\[TAMBAHAN QC\]/gi, "").trim();
              ketCacat = ketCacat.replace(/^,\s*|\s*,\s*$/g, "").trim();

              if (ketCacat && !hasDefectsArray) {
                if (cacatLines.length > 0) {
                  const parts = ketCacat.split(",").map((s: string) => s.trim()).filter(Boolean);
                  if (cacatLines.length === 1 && parts.length > 1) {
                    const cleanAllBlocks = parts
                      .map((p: string) => p.replace(/blok\s*/gi, "").trim())
                      .filter((b: string) => b && !b.toLowerCase().includes("backup") && !b.toLowerCase().includes("istirahat"))
                      .join(", ");
                    if (cleanAllBlocks) {
                      cacatLines = cacatLines.map((line) =>
                        line.match(/\(Blok/i) ? line : `${line} (Blok ${cleanAllBlocks})`
                      );
                    }
                  } else {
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
                        if (cleanB && !cleanB.toLowerCase().includes("backup") && !cleanB.toLowerCase().includes("istirahat")) {
                          return cleanB ? `${line} (Blok ${cleanB})` : line;
                        }
                      }
                      return line;
                    });
                  }
                } else {
                  const isJustBlok = /^blok\s*\d+(\s*,\s*blok\s*\d+)*$/i.test(ketCacat.trim()) || /^\d+(\s*,\s*\d+)*$/.test(ketCacat.trim()) || /^blok\s*$/i.test(ketCacat.trim());
                  if (!isJustBlok) {
                    const cleanB = ketCacat.replace(/blok\s*/gi, "").trim();
                    if (cleanB && !cleanB.toLowerCase().includes("backup") && !cleanB.toLowerCase().includes("istirahat") && cleanB !== "()" && cleanB !== "-") {
                      cacatLines.push(ketCacat);
                    }
                  }
                }
              }
              
              const hasTambahanQC = (detail.keterangan_cacat || "").includes("[TAMBAHAN QC]");
              if (hasTambahanQC) {
                if (cacatLines.length === 0) cacatLines.push("[TAMBAHAN QC]");
                else cacatLines = cacatLines.map(line => line + " [TAMBAHAN QC]");
              }
            }

            masalahLines.push(...cacatLines);

            if (detail.keterangan_qc && detail.keterangan_qc !== "-") {
              masalahLines.push(`QC: ${detail.keterangan_qc}`);
            }

            if (hasIstirahat) {
              if (itemHeader?.operator_backup) {
                backupOpName = itemHeader.operator_backup;
              } else {
                const searchStr = `${itemHeader?.pic || ""} ${itemHeader?.jenis_laporan || ""} ${detail?.keterangan_cacat || ""} ${detail?.detail_masalah || ""}`;
                const match = searchStr.match(/Backup:\s*([^)\],]+)/i);
                if (match && match[1]) {
                  backupOpName = match[1].trim();
                }
              }
            }
          }
          
          masalahLines = formatDefectLinesWithNumbering(masalahLines);
          const hasDefect = masalahLines.length > 0 && masalahLines[0] !== "-";
          if (masalahLines.length === 0) masalahLines.push("-");

          const isDeleted = !!detail.is_deleted || detail.status_inspeksi === "Dihapus" || detail.status_mending === "Dihapus" || (detail.keterangan_cacat || "").includes("[DIHAPUS]");
          const isBsRow = String(item.displayNo).toUpperCase().includes("AWAL") || String(item.displayNo).toUpperCase().includes("AKHIR") || String(item.displayNo).includes("(BS)") || detail.jml_hasil_produksi === 0 || detail.status_inspeksi === "BS";

          const isPanelInsertedByQc = !!detail.is_inserted_qc || !!detail.keterangan_cacat?.includes("[TAMBAHAN QC]") || !!itemHeader?.keterangan_cacat?.includes("[TAMBAHAN QC]") || (String(item.displayNo || "").includes("QC"));
          const hasTambahanQC = !!detail.detail_masalah?.includes("[QC]") || (detail.production_defects && detail.production_defects.some((d: any) => d.detail?.includes("[QC]")));
          const hasTambahanMnd = !!detail.keterangan_cacat?.includes("[TAMBAHAN MENDING]") || !!itemHeader?.keterangan_cacat?.includes("[TAMBAHAN MENDING]");
          const isRowQcModified = isPanelInsertedByQc || hasTambahanQC || hasTambahanMnd || (!!detail.keterangan_qc && detail.keterangan_qc !== "-");

          let hasRealError = false;
          if (isBsRow) {
            hasRealError = true;
          } else if (detail.production_defects && Array.isArray(detail.production_defects) && detail.production_defects.length > 0) {
            hasRealError = detail.production_defects.some((d: any) => {
              const k = (d.kategori || "").toUpperCase().trim();
              const det = (d.detail || "").toUpperCase().trim();
              if (k.includes("ISTIRAHAT") || det.includes("ISTIRAHAT")) return false;
              if (det.includes("GAGAL CACAT") || k === "G") return false;
              return true;
            });
          } else {
            const katStr = (detail.kategori_masalah || "").toUpperCase().trim();
            const detStr = (detail.detail_masalah || "").toUpperCase().trim();
            if (katStr && katStr !== "G" && !katStr.includes("ISTIRAHAT") && !katStr.includes("GAGAL CACAT")) {
              hasRealError = true;
            }
            if (detStr && !detStr.includes("ISTIRAHAT") && !detStr.includes("START") && !detStr.includes("FINISH") && !detStr.includes("GAGAL CACAT")) {
              hasRealError = true;
            }
          }
          if (hasTambahanQC) {
            hasRealError = true;
          }

          const isGagalCacatOnly = (
            (detail.detail_masalah || "").toUpperCase().includes("GAGAL CACAT") ||
            (detail.keterangan_cacat || "").toUpperCase().includes("GAGAL CACAT") ||
            (detail.kategori_masalah || "").toUpperCase() === "G" ||
            (detail.production_defects && detail.production_defects.some((d: any) => (d.detail || "").toUpperCase().includes("GAGAL CACAT") || (d.kategori || "").toUpperCase() === "G"))
          ) && !hasRealError;

          const isSelected = !!(selectedDetailIds && detail.id && selectedDetailIds.includes(detail.id));

          const rowBgClass = isSelected
            ? "bg-rose-50/70 hover:bg-rose-100/60 border-y border-rose-200"
            : isDeleted
            ? "bg-slate-100/60 opacity-80"
            : isRowQcModified
            ? "bg-sky-50/90 hover:bg-sky-100/60 border-y border-sky-200"
            : hasIstirahat
            ? "bg-amber-50/30 hover:bg-amber-50/50"
            : "hover:bg-slate-50";

          const stickyCellBgClass = isSelected
            ? "bg-rose-100/80"
            : isDeleted
            ? "bg-slate-100"
            : isRowQcModified
            ? "bg-sky-100/70"
            : hasIstirahat
            ? "bg-amber-100"
            : "";

          const cleanPanelNo = (item.displayNo || "-").replace(/\s*\((BS|GAGAL)\)/gi, "").trim();
          const isDouble = !isDeleted && !String(item.displayNo).toUpperCase().includes("AWAL") && !String(item.displayNo).toUpperCase().includes("AKHIR") && (panelCounts[cleanPanelNo] || 0) > 1;

          return (
            <tr key={item.id || idx} className={`${rowBgClass} transition-colors`}>
              {onToggleSelectDetail && (
                <td className={`px-1 py-1 text-center border-r border-slate-100 ${stickyCellBgClass}`}>
                  {detail.id && !isDeleted ? (
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => onToggleSelectDetail(detail.id)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                    />
                  ) : (
                    <span className="text-slate-300">-</span>
                  )}
                </td>
              )}
              <td className={`px-1 py-1 font-bold text-slate-800 text-center border-r border-slate-100 flex flex-col items-center justify-center ${stickyCellBgClass}`}>
                {String(item.displayNo).toUpperCase().includes("AWAL") ? (
                  <span className="text-[9px] font-black bg-rose-600 text-white px-1.5 py-0.5 rounded leading-none shadow-sm whitespace-nowrap">BS AWAL</span>
                ) : String(item.displayNo).toUpperCase().includes("AKHIR") ? (
                  <span className="text-[9px] font-black bg-rose-600 text-white px-1.5 py-0.5 rounded leading-none shadow-sm whitespace-nowrap">BS AKHIR</span>
                ) : (
                  <div className="flex flex-col items-center justify-center">
                    <span>{cleanPanelNo}</span>
                    {isDeleted ? (
                      <span className="text-[9px] font-black bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded mt-0.5 leading-none shadow-sm border border-rose-200">
                        DIHAPUS
                      </span>
                    ) : (
                      <div className="flex flex-col items-center gap-0.5 mt-0.5">
                        {isDouble && (
                          <span className="text-[8px] font-black bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded leading-none border border-amber-300 shadow-2xs">
                            DOUBLE
                          </span>
                        )}
                        {(String(item.displayNo).includes("(BS)") || item.jml_hasil_produksi === 0) ? (
                          <span className="text-[10px] font-black bg-rose-100 text-rose-600 px-1.5 py-0.5 rounded mt-0.5 leading-none shadow-sm border border-rose-200">BS</span>
                        ) : isPanelInsertedByQc || hasTambahanQC || hasTambahanMnd ? (
                          <span className="text-[8px] font-black bg-sky-100 text-[#0070bc] px-1.5 py-0.5 rounded mt-0.5 leading-none border border-sky-300 shadow-2xs">+ QC</span>
                        ) : null}
                      </div>
                    )}
                  </div>
                )}
              </td>
              <td className="px-1 py-1 text-slate-600 whitespace-nowrap border-r border-slate-100">
                {displayTgl}
              </td>
              <td className="px-1 py-1 text-slate-600 text-center font-mono text-[11px] whitespace-nowrap border-r border-slate-100">
                {displayJam}
              </td>
              <td className={`px-1 py-1 font-medium text-center text-slate-700 border-r border-slate-100`}>
                {displayGrp}
              </td>
              <td className={`px-1 py-1 leading-tight border-r border-slate-100 ${(hasIstirahat && !item.showOpr) ? "italic font-bold text-center" : "font-medium text-slate-700"}`}>
                {item.showOpr ? (
                  item.oprStr || "-"
                ) : hasIstirahat ? (
                  <span className="text-amber-700 font-bold italic tracking-wide">Istirahat</span>
                ) : (
                  ""
                )}
              </td>
              <td className="px-1 py-1 text-center border-r border-slate-100 font-bold text-sm select-none">
                {isDeleted ? (
                  <span className="text-slate-400 font-bold">-</span>
                ) : (String(item.displayNo).toUpperCase().includes("AWAL") || String(item.displayNo).toUpperCase().includes("AKHIR")) ? (
                  <span className="text-rose-600 font-black">X</span>
                ) : hasRealError ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPinAuthModal({
                        isOpen: true,
                        headerId: item.production_headers?.id,
                        detailId: detail.id,
                        panelNo: cleanPanelNo,
                        pcsIndex: parseInt(pcsKey.replace(/[^0-9]/g, "") || "1"),
                      });
                    }}
                    className="w-6 h-6 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200/80 inline-flex items-center justify-center font-black transition-all cursor-pointer active:scale-90 hover:shadow-xs"
                    title="Status Cacat (X). Klik untuk ubah ke Normal (Perlu PIN Supervisor)"
                  >
                    X
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setQuickDefectModal({
                        isOpen: true,
                        headerId: item.production_headers?.id,
                        detailId: detail.id || null,
                        panelNo: cleanPanelNo,
                        pcsIndex: parseInt(pcsKey.replace(/[^0-9]/g, "") || "1"),
                      });
                    }}
                    className="w-6 h-6 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border border-emerald-200/80 inline-flex items-center justify-center font-black transition-all cursor-pointer active:scale-90 hover:shadow-xs"
                    title="Status Normal (✓). Klik untuk lapor cacat cepat pada panel ini"
                  >
                    ✓
                  </button>
                )}
              </td>
              <td className={`px-2 py-1 text-[11px] font-medium whitespace-pre leading-tight border-r border-slate-100`}>
                {(() => {
                  const parsedCacatItems = masalahLines
                    .filter((l) => l && l !== "-")
                    .map((line) => {
                      const isLineQc = line.includes("[QC]") || line.includes("[TAMBAHAN QC]") || line.includes("[TAMBAHAN MENDING]");
                      const clean = line
                        .replace(/\[QC\]/gi, "")
                        .replace(/\[TAMBAHAN QC\]/gi, "")
                        .replace(/\[TAMBAHAN MENDING\]/gi, "")
                        .replace(/^([A-Z0-9]\s*[-.]\s*|\d+\.\s*|\d+-\s*)/i, "")
                        .trim();
                      return { isLineQc, text: clean };
                    })
                    .filter((c) => c.text.length > 0 && c.text !== "-");

                  const renderCacatLines = () => {
                    if (parsedCacatItems.length === 0) {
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
                                  : isGagalCacatOnly
                                  ? "text-slate-500 font-medium"
                                  : "text-rose-600 font-medium"
                              }
                            >
                              {numPrefix}{cItem.text}
                            </div>
                          );
                        })}
                      </div>
                    );
                  };

                  return isDeleted ? (
                    <div className="italic text-slate-400 font-medium">[Panel Dihapus]</div>
                  ) : hasIstirahat ? (
                    <>
                      {(backupOpName && backupOpName.trim().toLowerCase() !== (item.oprStr || "").trim().toLowerCase()) ? (
                        <div className="font-bold text-slate-700 mb-0.5">{backupOpName}</div>
                      ) : item.showOpr ? (
                        <div className="font-bold text-slate-700 mb-0.5">ISTIRAHAT</div>
                      ) : (
                        <div className="font-bold text-slate-700 mb-0.5">{backupOpName || "-"}</div>
                      )}
                      {renderCacatLines()}
                      {detail.keterangan_qc && detail.keterangan_qc !== "-" && (
                        <div className="text-sky-800 bg-sky-50 border border-sky-200 rounded px-1.5 py-0.5 font-bold text-[10px] mt-0.5 shadow-2xs flex items-center gap-1 w-fit">
                          <span className="text-sky-600 font-black">QC:</span> {detail.keterangan_qc}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      {renderCacatLines()}
                      {detail.keterangan_qc && detail.keterangan_qc !== "-" && (
                        <div className="text-sky-800 bg-sky-50 border border-sky-200 rounded px-1.5 py-0.5 font-bold text-[10px] mt-0.5 shadow-2xs flex items-center gap-1 w-fit">
                          <span className="text-sky-600 font-black">QC:</span> {detail.keterangan_qc}
                        </div>
                      )}
                    </>
                  );
                })()}
              </td>
              <td className={`px-1 py-1 text-center text-[11px] font-bold border-r border-slate-100 ${downtimeDisplay && downtimeDisplay !== "-" ? "text-rose-600" : "text-slate-400"}`}>
                {downtimeDisplay}
              </td>
              <td className="px-2 py-1 text-center whitespace-nowrap">
                {isDeleted ? (
                  <span className="text-[10px] text-slate-400 font-semibold italic">Dihapus</span>
                ) : (
                  <div className="flex items-center justify-center gap-1">
                    {itemHeader?.id && detail.keterangan_cacat !== "FINISH" && !isBsAwal && !isBsAkhir && (
                      <Link
                        href={currentUrl ? `/edit/${itemHeader.id}?returnUrl=${encodeURIComponent(currentUrl)}` : `/edit/${itemHeader.id}`}
                        className="inline-flex items-center justify-center p-1.5 rounded hover:bg-sky-100 text-[#0070bc] transition-colors cursor-pointer"
                        title="Edit Data Lengkap (Operator, Cacat, Downtime, dll.)"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </Link>
                    )}
                    {canEditTimestamp && itemHeader?.id && !isBsAwal && !isBsAkhir && (
                      <button
                        type="button"
                        onClick={() => setEditingTimestamp({
                          headerId: itemHeader.id,
                          panelNo: cleanPanelNo,
                          tgl: item.tglStr || item.tgl || itemHeader.tgl || "",
                          jam: item.jamStr || "",
                          opr: item.oprStr || itemHeader.operators?.nama_operator || "",
                        })}
                        className="inline-flex items-center justify-center p-1.5 rounded hover:bg-amber-100 text-amber-600 transition-colors cursor-pointer"
                        title="Koreksi Tanggal & Jam"
                      >
                        <Clock className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {setDetailToDelete && (detail.id || itemHeader?.id) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isSelected && onRequestBulkDelete) {
                            onRequestBulkDelete();
                          } else {
                            setDetailToDelete({
                              id: detail.id || (itemHeader?.id ? `header-${itemHeader.id}` : null),
                              panelNo: item.displayNo,
                              name: isBsAwal
                                ? "BS AWAL (Sisa Awal Potongan)"
                                : isBsAkhir
                                ? "BS AKHIR (Sisa Akhir Potongan)"
                                : `${detail.kategori_masalah || "Panel"} - ${detail.detail_masalah || "Normal"}`,
                            });
                          }
                        }}
                        className={`inline-flex items-center justify-center p-1.5 rounded transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-rose-600 text-white hover:bg-rose-700 shadow-xs"
                            : "hover:bg-rose-100 text-rose-600"
                        }`}
                        title={
                          isSelected
                            ? `Hapus ${selectedDetailIds?.length} data terpilih bersamaan`
                            : isBsAwal
                            ? "Hapus BS AWAL"
                            : isBsAkhir
                            ? "Hapus BS AKHIR"
                            : "Hapus Data Baris Ini"
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>

    {/* Quick Defect Modal (Ubah ✔ -> ❌) */}
    {quickDefectModal && (
      <QuickDefectModal
        isOpen={quickDefectModal.isOpen}
        onClose={() => setQuickDefectModal(null)}
        onSave={handleSaveQuickDefect}
        panelNo={quickDefectModal.panelNo}
        pcsIndex={quickDefectModal.pcsIndex}
      />
    )}

    {/* PIN Auth Modal (Otorisasi Supervisor Ubah ❌ -> ✔) */}
    {pinAuthModal && (
      <PinAuthModal
        isOpen={pinAuthModal.isOpen}
        onClose={() => setPinAuthModal(null)}
        onSuccess={handlePinAuthSuccess}
        title="Otorisasi Ubah Status Normal"
        description={`Masukkan PIN Supervisor/Admin untuk menghapus catatan cacat pada Panel ${pinAuthModal.panelNo}.`}
      />
    )}

    {/* Confirmation Dialog Ubah ❌ -> ✔ */}
    {canEditTimestamp && editingTimestamp && (
      <EditTimestampModal
        isOpen={Boolean(editingTimestamp)}
        onClose={() => setEditingTimestamp(null)}
        headerId={editingTimestamp.headerId}
        title={`Koreksi Waktu Panel ${editingTimestamp.panelNo || ""}`}
        subtitle={`${editingTimestamp.opr || "Operator"} • Waktu Sebelumnya: ${editingTimestamp.jam || "-"}`}
        initialTanggal={editingTimestamp.tgl}
        initialJam={editingTimestamp.jam}
        onSuccess={() => {
          setEditingTimestamp(null);
          if (onRefresh) onRefresh();
        }}
      />
    )}

    {confirmNormalModal && (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fadeIn"
        onClick={() => setConfirmNormalModal(null)}
      >
        <div
          className="w-full max-w-sm bg-white rounded-3xl p-6 shadow-2xl border border-slate-100 flex flex-col gap-4 animate-scaleIn"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-black shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-800">
                Ubah Menjadi Normal (✔)?
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Panel {confirmNormalModal.panelNo} (PCS {confirmNormalModal.pcsIndex})
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed bg-emerald-50/60 p-3 rounded-xl border border-emerald-100">
            Apakah Anda yakin ingin menghapus seluruh catatan cacat pada panel ini dan mengubah statusnya menjadi <strong>Normal (✔)</strong>?
          </p>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={isUpdatingStatus}
              onClick={() => setConfirmNormalModal(null)}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={isUpdatingStatus}
              onClick={handleConfirmResetToNormal}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black transition-all shadow-md shadow-emerald-600/20 flex items-center gap-1.5 cursor-pointer active:scale-95 disabled:opacity-50"
            >
              {isUpdatingStatus ? "Memproses..." : "Ya, Jadikan Normal"}
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}
