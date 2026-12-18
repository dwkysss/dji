"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { Edit, CheckCircle2, XCircle, Trash2, PlusCircle } from "lucide-react";
import { PROBLEM_DETAILS } from "@/lib/constants";
import { formatDefectLinesWithNumbering } from "@/lib/defect-format-utils";
import QuickEditMeterModal from "@/components/forms/QuickEditMeterModal";
import AddMissingFinishModal from "@/components/forms/AddMissingFinishModal";
import { parseAsWibDate, formatDurationSmart } from "@/lib/shift-utils";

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

const cleanMeterVal = (val: any) => {
  if (val === null || val === undefined) return "";
  const str = String(val);
  const clean = str.replace(/PCS\s*\d+\s*:\s*/gi, "");
  const trimmed = clean.replace(/[a-zA-Z\s]+$/g, "").trim();
  // Hilangkan leading zero (misal "01" -> "1", "05" -> "5", "01 - 05" -> "1 - 5")
  return trimmed.replace(/\b0+(\d+)\b/g, "$1");
};

export default function MeterHistoryTable({
  panels,
  pcsKey,
  downtimeRecords,
  setDetailToDelete,
  selectedDetailIds,
  onToggleSelectDetail,
  onToggleSelectAll,
  onRequestBulkDelete,
  hasNextPotongan,
  onDataUpdated,
  onRefresh,
}: {
  panels: any[];
  pcsKey: string;
  downtimeRecords?: any[];
  setDetailToDelete?: (val: any) => void;
  selectedDetailIds?: string[];
  onToggleSelectDetail?: (id: string) => void;
  onToggleSelectAll?: (ids: string[]) => void;
  onRequestBulkDelete?: () => void;
  hasNextPotongan?: boolean;
  onDataUpdated?: () => void;
  onRefresh?: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const isShiftCorrectionPage = pathname ? pathname.includes("shift-history") : false;

  const [editingRowItem, setEditingRowItem] = useState<any | null>(null);
  const [addFinishModalData, setAddFinishModalData] = useState<{
    isOpen: boolean;
    operatorName: string;
    groupName?: string;
    lastRecordedMeter: number;
    suggestedFinishMeter?: number;
    defaultDate?: string;
  } | null>(null);
  const header = panels[0] || {};
  const actualDowntimeRecords = downtimeRecords || panels.flatMap(p => p.downtime_records || []);
  const hasNext = hasNextPotongan ?? panels.some((p: any) => Boolean(p.has_next_potongan || p.tanggal_potong || p.production_headers?.tanggal_potong));

  const detailsToDisplay = React.useMemo(() => {
    const list: any[] = [];
    panels.forEach((p: any) => {
      const details = p.production_details || [];
      if (details.length === 0) {
        let dtEvents: any[] = [];
        try {
          dtEvents = typeof p.downtime_events === 'string' ? JSON.parse(p.downtime_events) : (p.downtime_events || []);
        } catch (e) { }

        const matchedEvents = dtEvents.filter((e: any) => {
          if (!e.pcsKe || e.pcsKe === "Semua") return true;
          if (Array.isArray(e.pcsKe)) {
            return e.pcsKe.length === 0 || e.pcsKe.map((x: any) => String(x).trim()).includes(pcsKey);
          }
          return String(e.pcsKe).split(",").map((x: any) => x.trim()).includes(pcsKey);
        });

        const problemsForThisPcs: any[] = [];
        matchedEvents.forEach((e: any, evIdx: number) => {
          if (e.problems && Array.isArray(e.problems)) {
            e.problems.forEach((prob: any, probIdx: number) => {
              let meterVal = "";
              if (prob.meter) {
                const match = prob.meter.match(new RegExp(`PCS ${pcsKey}:\\s*([^,]+)`));
                if (match) meterVal = match[1].trim();
                else if (!prob.meter.includes("PCS")) meterVal = prob.meter.trim();
              }
              const detailText = Array.isArray(prob.details) ? prob.details.join(", ") : (prob.details || "");
              const probUniqueId = prob.id || `dtevent::${p.id}::${e.id || evIdx}::${probIdx}`;
              problemsForThisPcs.push({
                id: probUniqueId,
                raw_prob_id: prob.id || null,
                event_id: e.id || null,
                prob_idx: probIdx,
                header_id: p.id,
                kategori_masalah: prob.kategori || e.kategori || "A",
                detail_masalah: detailText + (meterVal ? ` (Titik: ${meterVal}m)` : ""),
                keterangan_cacat: prob.blok ? `Blok ${prob.blok}` : null,
                meter_kain: meterVal || null,
                durasi_detik: e.durasiDetik,
              });
            });
          }
        });

        if (problemsForThisPcs.length > 0) {
          problemsForThisPcs.forEach((prob) => {
            list.push({
              ...prob,
              production_headers: p,
              final_inspection_id: p.final_inspection_id || 1,
            });
          });
        } else {
          list.push({
            production_headers: p,
            final_inspection_id: p.final_inspection_id || 1,
          });
        }
      } else {
        details.forEach((d: any) => {
          list.push({
            ...d,
            production_headers: p,
            final_inspection_id: d.final_inspection_id ?? p.final_inspection_id ?? 1,
          });
        });
      }
    });
    return list;
  }, [panels, pcsKey]);

  const displayItems = React.useMemo(() => {
    const filtered = detailsToDisplay.filter((item: any) => {
      const h = item.production_headers || {};
      let hasRealDefects = false;
      if (item.production_defects && Array.isArray(item.production_defects)) {
        item.production_defects.forEach((d: any) => {
          if (!((d.kategori || "").toUpperCase().includes("ISTIRAHAT") || (d.detail || "").toUpperCase().includes("ISTIRAHAT"))) {
            hasRealDefects = true;
          }
        });
      }
      if (!item.production_defects || item.production_defects.length === 0) {
        if (item.kategori_masalah && !item.kategori_masalah.toUpperCase().includes("ISTIRAHAT")) {
          hasRealDefects = true;
        }
      }
      const hasIstirahatRaw = (
        (item.keterangan_cacat || "").toUpperCase().includes("ISTIRAHAT") ||
        (item.kategori_masalah || "").toUpperCase().includes("ISTIRAHAT") ||
        (item.detail_masalah || "").toUpperCase().includes("ISTIRAHAT") ||
        (item.detail_masalah || "").toUpperCase().includes("OPLOS SHIFT") ||
        (item.detail_masalah || "").toUpperCase().includes("GANTI OPERATOR")
      );
      const hasIstirahat = hasIstirahatRaw && !hasRealDefects;
      const isIstirahat = hasIstirahat && (!item.kategori_masalah || item.kategori_masalah === "G" || item.detail_masalah?.toUpperCase().includes("GAGAL CACAT"));
      const isFinishReport = !hasIstirahat && h.meter_akhir !== null && h.meter_akhir !== undefined && String(h.meter_akhir).trim() !== "";
      const hasDefect = !!item.kategori_masalah || !!item.detail_masalah || (item.keterangan_cacat && item.keterangan_cacat !== "START" && item.keterangan_cacat !== "FINISH" && !isIstirahat);

      // Remove early filtering so that we don't lose the START row injection for operators who have no defects in a specific PCS


      if (!isIstirahat) return true;
      const hasMeter = (item.meter_kain !== null && item.meter_kain !== undefined && String(item.meter_kain).trim() !== "") ||
        (h.meter_akhir !== null && h.meter_akhir !== undefined && String(h.meter_akhir).trim() !== "") ||
        (h.meter_awal !== null && h.meter_awal !== undefined && String(h.meter_awal).trim() !== "");
      return hasMeter;
    });

    const processed = filtered.map((item: any) => {
      const h = item.production_headers || {};
      const actualOpr = h.operators?.nama_operator || h.pic || "";
      const opr = actualOpr;
      const grp = h.groups?.nama_grup || "";
      const tgl = h.tgl || "";
      const rawJam = h.tanggal_jam || h.created_at || item.tanggal_jam || item.created_at || "";
      const jamStr = rawJam ? formatWibTime(rawJam) : "-";
      const operatorStr = (grp ? `(${grp}) ` : '') + opr;

      let hasRealDefectsMap = false;
      if (item.production_defects && Array.isArray(item.production_defects)) {
        item.production_defects.forEach((d: any) => {
          if (!((d.kategori || "").toUpperCase().includes("ISTIRAHAT") || (d.detail || "").toUpperCase().includes("ISTIRAHAT"))) {
            hasRealDefectsMap = true;
          }
        });
      }
      if (!item.production_defects || item.production_defects.length === 0) {
        if (item.kategori_masalah && !item.kategori_masalah.toUpperCase().includes("ISTIRAHAT")) {
          hasRealDefectsMap = true;
        }
      }
      const hasIstirahatRaw = (
        (item.keterangan_cacat || "").toUpperCase().includes("ISTIRAHAT") ||
        (item.kategori_masalah || "").toUpperCase().includes("ISTIRAHAT") ||
        (item.detail_masalah || "").toUpperCase().includes("ISTIRAHAT") ||
        (item.detail_masalah || "").toUpperCase().includes("OPLOS SHIFT") ||
        (item.detail_masalah || "").toUpperCase().includes("GANTI OPERATOR") ||
        (h.jenis_laporan || "").toUpperCase().includes("ISTIRAHAT")
      );
      const hasIstirahat = hasIstirahatRaw && !hasRealDefectsMap;
      const isIstirahat = hasIstirahat && !item.kategori_masalah && !item.detail_masalah;

      const isFinish = !hasIstirahat && (item.keterangan_cacat === "FINISH" || item.production_headers?.panel_no === "FINISH" || item.production_headers?.meter_akhir);
      const isStart = item.keterangan_cacat === "START" || item.production_headers?.panel_no === "START";
      const isGradable = !hasIstirahat && !isFinish && !isStart;

      return {
        item,
        isIstirahat,
        isGradable,
        opr,
        grp,
        tgl,
        jamStr,
        rawJam,
        operatorStr,
        hasIstirahat,
        hasIstirahatRaw,
        backupOp: h.operator_backup,
      };
    });

    const getMeterNumericVal = (p: any) => {
      const { item, isIstirahat, hasIstirahat } = p;
      const h = item.production_headers || {};
      const isFinishReport = h.meter_akhir !== null && h.meter_akhir !== undefined && String(h.meter_akhir).trim() !== "";

      let defectMeterStr = "";
      if (item.production_defects && Array.isArray(item.production_defects)) {
        for (const defect of item.production_defects) {
          if (defect.meter) {
            defectMeterStr = defect.meter;
            break;
          }
        }
      }

      let meterDisplay = "-";
      if (hasIstirahat || isFinishReport) {
        if (h.meter_akhir !== null && h.meter_akhir !== undefined && String(h.meter_akhir).trim() !== "") {
          meterDisplay = cleanMeterVal(h.meter_akhir);
        } else if (h.meter_awal !== null && h.meter_awal !== undefined && String(h.meter_awal).trim() !== "") {
          meterDisplay = cleanMeterVal(h.meter_awal);
        } else if (item.meter_kain !== null && item.meter_kain !== undefined && String(item.meter_kain).trim() !== "") {
          meterDisplay = cleanMeterVal(item.meter_kain);
        }
      } else {
        if (item.detail_masalah) {
          const meterMatch = item.detail_masalah.match(/\(Titik:\s*([A-Za-z0-9\s.\-]+)\)/i);
          if (meterMatch && meterMatch[1] && meterMatch[1].includes("-")) {
            meterDisplay = cleanMeterVal(meterMatch[1]);
          }
        }
        if (meterDisplay === "-") {
          if (item.meter_kain !== null && item.meter_kain !== undefined && String(item.meter_kain).trim() !== "") {
            meterDisplay = cleanMeterVal(item.meter_kain);
          } else if (defectMeterStr) {
            meterDisplay = cleanMeterVal(defectMeterStr);
          } else if (item.detail_masalah) {
            const meterMatch = item.detail_masalah.match(/\(Titik:\s*([A-Za-z0-9\s.\-]+)\)/i);
            if (meterMatch && meterMatch[1]) {
              meterDisplay = cleanMeterVal(meterMatch[1]);
            }
          }
        }

        if (meterDisplay === "-") {
          if (h.meter_akhir || h.meter_awal) {
            meterDisplay = cleanMeterVal(h.meter_akhir || h.meter_awal);
          }
        }
      }

      const clean = cleanMeterVal(meterDisplay);
      const firstPart = clean.split("-")[0].trim();
      const num = parseFloat(firstPart);
      return isNaN(num) ? 0 : num;
    };

    const getCurrentShiftItems = (list: any[]) => {
      let lastTotalIdx = -1;
      for (let k = list.length - 1; k >= 0; k--) {
        if (list[k]?.isTotalRow) {
          lastTotalIdx = k;
          break;
        }
      }
      return list.slice(lastTotalIdx + 1).filter((it) => !it.isTotalRow);
    };

    // Group processed items into operator shift segments
    const shiftGroups: Array<{
      operatorStr: string;
      items: any[];
    }> = [];

    processed.forEach((p: any) => {
      const currentShift = shiftGroups[shiftGroups.length - 1];
      if (!currentShift || currentShift.operatorStr !== p.operatorStr) {
        shiftGroups.push({
          operatorStr: p.operatorStr,
          items: [p],
        });
      } else {
        currentShift.items.push(p);
      }
    });

    // Sort items within each operator shift by meter ascending and determine Istirahat vs Masuk
    shiftGroups.forEach((sg) => {
      sg.items.sort((a, b) => {
        const mA = getMeterNumericVal(a);
        const mB = getMeterNumericVal(b);
        if (mA !== mB) return mA - mB;
        const rawJamA = String(a.rawJam || a.item.created_at || "");
        const rawJamB = String(b.rawJam || b.item.created_at || "");
        return rawJamA.localeCompare(rawJamB);
      });

      // Menentukan apakah sebuah baris istirahat adalah Mulai Istirahat ("Istirahat") atau Selesai Istirahat ("Masuk")
      let istirahatSeqInShift = 0;
      sg.items.forEach((p) => {
        if (p.hasIstirahat) {
          const ket = (p.item.keterangan_cacat || "").toUpperCase();
          const det = (p.item.detail_masalah || "").toUpperCase();
          const isExplicitSebelum = ket.includes("SEBELUM ISTIRAHAT") || det.includes("SEBELUM ISTIRAHAT") || ket.includes("MULAI ISTIRAHAT") || det.includes("MULAI ISTIRAHAT");
          const isExplicitLaporan = ket.includes("LAPORAN ISTIRAHAT") || det.includes("LAPORAN ISTIRAHAT") || ket.includes("SELESAI ISTIRAHAT") || det.includes("SELESAI ISTIRAHAT") || ket.includes("[MASUK]") || det.includes("[MASUK]");

          let isMasuk = false;
          if (isExplicitLaporan) {
            isMasuk = true;
          } else if (isExplicitSebelum) {
            isMasuk = false;
          } else {
            // Fallback kronologis: genap (0, 2..) = Istirahat, ganjil (1, 3..) = Masuk
            isMasuk = istirahatSeqInShift % 2 === 1;
          }

          p.isMasuk = isMasuk;
          p.isMulaiIstirahat = !isMasuk;
          istirahatSeqInShift++;
        } else {
          p.isMasuk = false;
          p.isMulaiIstirahat = false;
        }
      });
    });

    const sortedProcessed = shiftGroups.flatMap((sg) => sg.items);

    const items: any[] = [];
    let currentOpStartMeter: number | null = null;
    let currentOpLastMeter: number | null = null;
    let prevOperatorLastMeter: number | null = null;
    let globalRowCount = 0;
    let isSameAsPrev = false;
    let lastOprString = "";

    sortedProcessed.forEach((p: any, idx: number) => {
      const { item, isIstirahat, isGradable, opr, grp, tgl, jamStr, rawJam, operatorStr, hasIstirahat, backupOp } = p;
      const h = item.production_headers || {};

      let cacatLines: string[] = [];
      let defectMeterStr = "";

      const katsRaw = item.kategori_masalah;
      const kats = katsRaw ? (Array.isArray(katsRaw) ? katsRaw : katsRaw.split(",").map((s: string) => s.trim())) : [];

      if (item.production_defects && Array.isArray(item.production_defects) && item.production_defects.length > 0) {
        const groupedMap = new Map<string, Set<string>>();
        const orderList: string[] = [];

        item.production_defects.forEach((defect: any) => {
          if ((defect.kategori || "").toUpperCase().includes("ISTIRAHAT") || (defect.detail || "").toUpperCase().includes("ISTIRAHAT")) return;
          const k = defect.kategori || "";
          const rawDet = defect.detail || "";

          // Split jika ada beberapa jenis cacat yang tergabung dalam satu string (dipisahkan koma atau baris baru)
          const splitDetails = (rawDet.includes(",") || rawDet.includes("\n"))
            ? rawDet.split(/,|\n/).map((s: string) => s.replace(/^\d+[\.\-]\s*/, "").trim()).filter(Boolean)
            : [rawDet];

          splitDetails.forEach((det: string) => {
            const key = k && det ? `${k} - ${det}` : (k || det);
            if (!key) return;

            if (!groupedMap.has(key)) {
              groupedMap.set(key, new Set<string>());
              orderList.push(key);
            }

            if (defect.blok) {
              const cleanB = String(defect.blok).replace(/blok\s*/gi, "").trim();
              if (cleanB) {
                cleanB.split(",").forEach((bStr) => {
                  const trimmed = bStr.trim();
                  if (trimmed) groupedMap.get(key)!.add(trimmed);
                });
              }
            }
          });

          if (defect.meter) defectMeterStr = defect.meter;
        });

        cacatLines = orderList.map((key) => {
          const blocks = Array.from(groupedMap.get(key) || []);
          if (blocks.length > 0) {
            return `${key} (Blok ${blocks.join(", ")})`;
          }
          return key;
        });

        let ketCacat = item.keterangan_cacat || "";
        const hasTambahanQC = ketCacat.includes("[TAMBAHAN QC]");
        if (hasTambahanQC) {
          if (cacatLines.length === 0) cacatLines.push("[TAMBAHAN QC]");
          else cacatLines = cacatLines.map(line => line + " [TAMBAHAN QC]");
        }
      } else {
        let cleanD = item.detail_masalah
          ? item.detail_masalah.replace(/\(Titik:\s*[A-Za-z0-9\s.\-]+\)/gi, "").replace(/\|\s*$/, "").replace(/,\s*$/, "").trim()
          : "";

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
            customParts.forEach(custom => {
              const cleanCustom = custom.replace(/^,\s*|\s*,\s*$/g, "").trim();
              if (cleanCustom) cacatLines.push(`${k} - ${cleanCustom}`);
            });
          } else {
            const parts = d.split(",").map((s: string) => s.trim()).filter(Boolean);
            parts.forEach(p => cacatLines.push(`${k} - ${p}`));
          }
        };

        if (kats.length > 0) {
          if (cleanD?.includes(" | ")) {
            const catDetails = cleanD.split(" | ");
            for (let i = 0; i < Math.max(kats.length, catDetails.length); i++) {
              const k = kats[i] || "Unknown";
              const d = catDetails[i] || "";
              pushDetailsForCat(k, d);
            }
          } else if (cleanD) {
            const dets = (cleanD.includes(",") || cleanD.includes("\n"))
              ? cleanD.split(/,|\n/).map((s: string) => s.replace(/^\d+[\.\-]\s*/, "").trim()).filter(Boolean)
              : [cleanD];

            if (kats.length === 1 && dets.length > 1) {
              dets.forEach((d: string) => {
                pushDetailsForCat(kats[0], d);
              });
            } else if (kats.length === dets.length) {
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
          } else {
            cacatLines.push(kats.join(", "));
          }
        } else if (cleanD) {
          cacatLines.push(cleanD);
        }

        let ketCacat = item.keterangan_cacat || "";
        const hasTambahanQC = ketCacat.includes("[TAMBAHAN QC]");
        ketCacat = ketCacat.replace(/\[?(SEBELUM|LAPORAN)?\s*ISTIRAHAT\]?/gi, "").trim();
        ketCacat = ketCacat.replace(/\[TAMBAHAN QC\]/gi, "").trim();
        ketCacat = ketCacat.replace(/^,\s*|\s*,\s*$/g, "");

        if (ketCacat.toUpperCase() === "START" || ketCacat.toUpperCase() === "FINISH") {
          ketCacat = "";
        }

        const hasDefectsArray = item.production_defects && Array.isArray(item.production_defects) && item.production_defects.length > 0;

        if (ketCacat && !hasDefectsArray) {
          if (cacatLines.length > 0) {
            const parts = ketCacat.split(",").map((s: string) => s.trim()).filter(Boolean);
            if (cacatLines.length === 1 && parts.length > 1) {
              const cleanAllBlocks = parts
                .map((p: string) => p.replace(/blok\s*/gi, "").trim())
                .filter(Boolean)
                .join(", ");
              cacatLines = cacatLines.map((line) =>
                line.match(/\(Blok/i) ? line : `${line} (Blok ${cleanAllBlocks})`
              );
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
                  return cleanB ? `${line} (Blok ${cleanB})` : line;
                }
                return line;
              });
            }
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
            cacatLines = cacatLines.map(line => line + " [TAMBAHAN QC]");
          }
        }
      }

      const isFinishReport = !hasIstirahat && h.meter_akhir !== null && h.meter_akhir !== undefined && String(h.meter_akhir).trim() !== "";
      const isStartRow = item.keterangan_cacat === "START" || (!item.kategori_masalah && !item.detail_masalah && item.meter_kain === 0 && !isIstirahat);

      let meterDisplay = "-";
      if (hasIstirahat || isFinishReport) {
        if (h.meter_akhir !== null && h.meter_akhir !== undefined && String(h.meter_akhir).trim() !== "") {
          meterDisplay = cleanMeterVal(h.meter_akhir);
        } else if (h.meter_awal !== null && h.meter_awal !== undefined && String(h.meter_awal).trim() !== "") {
          meterDisplay = cleanMeterVal(h.meter_awal);
        } else if (item.meter_kain !== null && item.meter_kain !== undefined && String(item.meter_kain).trim() !== "") {
          meterDisplay = cleanMeterVal(item.meter_kain);
        } else if (defectMeterStr) {
          meterDisplay = cleanMeterVal(defectMeterStr);
        }
      } else {
        if (item.detail_masalah) {
          const meterMatch = item.detail_masalah.match(/\(Titik:\s*([A-Za-z0-9\s.\-]+)\)/i);
          if (meterMatch && meterMatch[1] && meterMatch[1].includes("-")) {
            meterDisplay = cleanMeterVal(meterMatch[1]);
          }
        }
        if (meterDisplay === "-") {
          if (item.meter_kain !== null && item.meter_kain !== undefined && String(item.meter_kain).trim() !== "") {
            meterDisplay = cleanMeterVal(item.meter_kain);
          } else if (defectMeterStr) {
            meterDisplay = cleanMeterVal(defectMeterStr);
          } else if (item.detail_masalah) {
            const meterMatch = item.detail_masalah.match(/\(Titik:\s*([A-Za-z0-9\s.\-]+)\)/i);
            if (meterMatch && meterMatch[1]) {
              meterDisplay = cleanMeterVal(meterMatch[1]);
            }
          }
        }

        if (meterDisplay === "-") {
          if (h.meter_akhir || h.meter_awal) {
            meterDisplay = cleanMeterVal(h.meter_akhir || h.meter_awal);
          }
        }
      }

      if (idx === 0) {
        lastOprString = operatorStr;
      }

      if (operatorStr !== lastOprString && items.length > 0) {
        const [prevGrp, prevOpr] = lastOprString.includes(") ")
          ? [lastOprString.match(/\(([^)]+)\)/)?.[1] || "", lastOprString.replace(/^\([^)]+\)\s*/, "")]
          : ["", lastOprString];

        // Pastikan ada baris FINISH jika operator sebelumnya sudah lapor finish (cek hanya di segmen shift saat ini)
        const prevOpItems = getCurrentShiftItems(items).filter((it) => it.oprStr === prevOpr);
        const hasFinish = prevOpItems.some((it) => it.cacatDisplay === "FINISH");
        const prevItem = sortedProcessed[idx - 1];
        const lastOpHeader = prevItem?.item?.production_headers;

        if (!hasFinish && lastOpHeader?.meter_akhir && !prevItem?.hasIstirahat) {
          items.push({
            id: `finish-${lastOprString}-${Math.random()}`,
            isStartRow: false,
            isMeter: true,
            displayNo: (globalRowCount + 1).toString(),
            tglStr: lastOpHeader?.tgl || prevItem?.tgl || "-",
            jamStr: lastOpHeader?.tanggal_jam ? formatWibTime(lastOpHeader.tanggal_jam) : (prevItem?.jamStr || "-"),
            grpStr: prevGrp,
            oprStr: prevOpr,
            meterDisplay: cleanMeterVal(lastOpHeader.meter_akhir),
            cacatDisplay: "FINISH",
            rawTanggalJam: lastOpHeader?.tanggal_jam || prevItem?.rawJam,
            rawTgl: lastOpHeader?.tgl || prevItem?.tgl,
            backupOpName: "",
            isGradable: false,
            showTgl: false,
            showGrp: false,
            showOpr: false,
            hasErrorDetail: false,
            isIstirahat: false,
            hasIstirahat: false,
            downtimeDisplay: "-",
            db_id: `finish-${lastOpHeader.id}`,
            header_id: lastOpHeader.id,
            pcs_index: pcsKey,
          });
          globalRowCount += 1;
        }

        const totalMeter = currentOpLastMeter !== null && currentOpStartMeter !== null
          ? Math.abs(currentOpLastMeter - currentOpStartMeter)
          : null;

        // Cek apakah operator sebelumnya sudah memiliki baris FINISH di segmen shift saat ini
        const updatedPrevOpItems = getCurrentShiftItems(items).filter((it) => it.oprStr === prevOpr);
        const prevHasFinish = updatedPrevOpItems.some((it) => it.cacatDisplay === "FINISH");

        // Cari start meter operator berikutnya sebagai sugesti finish meter
        let nextOpSuggestedMeter: number | undefined = undefined;
        for (let sIdx = idx; sIdx < sortedProcessed.length; sIdx++) {
          if (sortedProcessed[sIdx].operatorStr !== operatorStr) break;
          const sH = sortedProcessed[sIdx].item?.production_headers;
          if (sH && sH.meter_awal !== undefined && sH.meter_awal !== null && Number(sH.meter_awal) > 0) {
            nextOpSuggestedMeter = Number(sH.meter_awal);
            break;
          }
        }

        items.push({
          id: `total-${lastOprString}-${Math.random()}`,
          isTotalRow: true,
          totalLabel: `Total Produksi${prevGrp ? ` (${prevGrp})` : ""} ${prevOpr}:`,
          totalMeter: totalMeter !== null ? `${totalMeter} Meter` : "-",
          hasFinish: prevHasFinish,
          opr: prevOpr,
          grp: prevGrp,
          lastMeter: currentOpLastMeter || 0,
          suggestedFinishMeter: nextOpSuggestedMeter || currentOpLastMeter || 0,
          defaultDate: prevItem?.tgl || h.tgl,
        });
        prevOperatorLastMeter = currentOpLastMeter;
        currentOpStartMeter = null;
        currentOpLastMeter = null;
        lastOprString = operatorStr;
        isSameAsPrev = false;
      } else if (items.length > 0) {
        isSameAsPrev = true;
      }

      if (!isSameAsPrev) {
        const startTglStr = h.tgl || "-";

        // Prioritaskan meter_awal resmi yang dicatat oleh operator ini pada potongan ini jika ada
        let opExplicitStartMeter: string | null = null;
        for (let sIdx = idx; sIdx < sortedProcessed.length; sIdx++) {
          if (sortedProcessed[sIdx].operatorStr !== operatorStr) break;
          const sH = sortedProcessed[sIdx].item?.production_headers;
          if (sH && sH.meter_awal !== undefined && sH.meter_awal !== null) {
            opExplicitStartMeter = cleanMeterVal(sH.meter_awal);
            break;
          }
        }

        const startMeter = opExplicitStartMeter !== null
          ? opExplicitStartMeter
          : (prevOperatorLastMeter !== null
            ? String(prevOperatorLastMeter)
            : (h.meter_awal !== undefined && h.meter_awal !== null ? cleanMeterVal(h.meter_awal) : "0"));

        items.push({
          id: `start-${idx}-${Math.random()}`,
          isStartRow: true,
          isMeter: true,
          displayNo: (globalRowCount + 1).toString(),
          tglStr: startTglStr,
          jamStr,
          grpStr: grp,
          oprStr: opr,
          meterDisplay: startMeter,
          cacatDisplay: "START",
          rawTanggalJam: rawJam || h.tanggal_jam || h.created_at,
          rawTgl: h.tgl,
          isGradable: false,
          showTgl: true,
          showGrp: true,
          showOpr: true,
          hasErrorDetail: false,
          db_id: h.id ? `header-${h.id}` : undefined,
          header_id: h.id,
          pcs_index: item.pcs_index,
        });
        globalRowCount += 1;
        const startMeterVal = parseFloat(cleanMeterVal(startMeter));
        if (!isNaN(startMeterVal)) {
          if (currentOpStartMeter === null) currentOpStartMeter = startMeterVal;
          currentOpLastMeter = startMeterVal;
        }
        isSameAsPrev = true;
      }

      const meterVal = parseFloat(meterDisplay);
      if (!isNaN(meterVal)) {
        if (currentOpStartMeter === null) currentOpStartMeter = meterVal;
        currentOpLastMeter = meterVal;
      }

      let showTgl = true;
      let showGrp = true;
      let showOpr = true;

      let prevTgl = "";
      let prevGrp = "";
      let prevActualOprStr = "-";
      for (let k = items.length - 1; k >= 0; k--) {
        const pItem = items[k];
        if (!pItem.isTotalRow) {
          if (!prevTgl) prevTgl = pItem.tglStr;
          if (!prevGrp) prevGrp = pItem.grpStr;
          if (prevActualOprStr === "-") prevActualOprStr = pItem.oprStr || "-";

          if (prevTgl && prevGrp && prevActualOprStr !== "-") break;
        }
      }

      const cleanedCacatLines = formatDefectLinesWithNumbering(
        cacatLines
          .map((line: string) => line.replace(/\s*\(Titik:\s*[A-Za-z0-9\s.\-]+\)/gi, "").trim())
          .filter(Boolean)
      );

      const isLastItemOfThisOp = sortedProcessed.slice(idx + 1).every((nextItem: any) => {
        const nextOpr = nextItem.opr || (nextItem.item?.production_headers?.pic || "").trim();
        return nextOpr !== opr;
      });

      const isLastItemOfTable = idx === sortedProcessed.length - 1;
      const isIstirahatFinish = hasIstirahat && isFinishReport && (isLastItemOfThisOp || isLastItemOfTable);

      const isTrueFinish = isFinishReport && !hasIstirahat && (isLastItemOfThisOp || isLastItemOfTable);

      let cacatText = isStartRow
        ? "START"
        : (cleanedCacatLines.length > 0 ? cleanedCacatLines.join("\n") : (isTrueFinish ? "FINISH" : "-"));

      let backupOpName = "";
      if (backupOp) {
        backupOpName = backupOp;
      } else if (h.operator_backup) {
        backupOpName = h.operator_backup;
      } else if (hasIstirahat) {
        const searchStr = `${h.operator_backup || ""} ${h.pic || ""} ${h.jenis_laporan || ""} ${item.keterangan_cacat || ""} ${item.detail_masalah || ""}`;
        const match = searchStr.match(/Backup:\s*([^)\],]+)/i);
        if (match && match[1]) {
          backupOpName = match[1].trim();
        }
      }

      if (opr === prevActualOprStr) showOpr = false;
      if (tgl === prevTgl) showTgl = false;
      if (grp === prevGrp && !showOpr) showGrp = false;

      const hasErrorDetail = !!item.kategori_masalah || !!item.detail_masalah;

      let downtimeDisplay = "-";
      if (!isStartRow && !isIstirahat) {
        let dtEvents: any[] = [];
        try {
          if (h.downtime_events) {
            dtEvents = typeof h.downtime_events === 'string'
              ? JSON.parse(h.downtime_events)
              : h.downtime_events;
          }
        } catch (e) { }

        let totalDowntimeSecs = 0;

        if (dtEvents.length > 0) {
          const detailDefects = item.production_defects || [];
          const metersInThisRow = new Set<string>();

          detailDefects.forEach((d: any) => {
            if (d.meter) metersInThisRow.add(cleanMeterVal(d.meter));
          });
          if (defectMeterStr) metersInThisRow.add(cleanMeterVal(defectMeterStr));
          if (meterDisplay && meterDisplay !== "-") {
            metersInThisRow.add(cleanMeterVal(meterDisplay));
          }

          if (metersInThisRow.size > 0) {
            dtEvents.forEach((e: any) => {
              if (!e.problems || !Array.isArray(e.problems)) return;
              const hasMatch = e.problems.some((p: any) => {
                const rawMeter = p?.meter || e?.meter;
                if (!rawMeter) return false;

                // 1. Cek jika meter cocok langsung
                if (metersInThisRow.has(cleanMeterVal(rawMeter))) return true;

                // 2. Cek jika rawMeter berisi format "PCS X: meter"
                if (String(rawMeter).includes("PCS")) {
                  const pcsMatch = String(rawMeter).match(new RegExp(`PCS\\s*${pcsKey}:\\s*([^,]+)`, "i"));
                  if (pcsMatch && metersInThisRow.has(cleanMeterVal(pcsMatch[1]))) {
                    return true;
                  }
                }

                // 3. Cek jika rawMeter berisi daftar meter yang dipisahkan koma
                const meterTokens = String(rawMeter).split(",").map((s) => cleanMeterVal(s));
                if (meterTokens.some((token) => metersInThisRow.has(token))) {
                  return true;
                }

                return false;
              });
              if (hasMatch) {
                totalDowntimeSecs += parseInt(e.durasiDetik, 10) || 0;
              }
            });
          }

          // Fallback: Jika totalDowntimeSecs masih 0, tetapi ini baris aktif pertama untuk header ini
          if (totalDowntimeSecs === 0) {
            const firstActiveIdx = sortedProcessed.findIndex((pp: any) => {
              const ppH = pp.item.production_headers || {};
              return ppH.id === h.id && !pp.isIstirahat;
            });
            if (idx === firstActiveIdx) {
              const matchedEventsForPcs = dtEvents.filter(
                (e: any) =>
                  !e.pcsKe ||
                  e.pcsKe === "Semua" ||
                  e.pcsKe.split(",").map((x: any) => x.trim()).includes(pcsKey)
              );
              totalDowntimeSecs = (matchedEventsForPcs.length > 0 ? matchedEventsForPcs : dtEvents).reduce(
                (acc: number, e: any) => acc + (parseInt(e.durasiDetik, 10) || 0),
                0
              );
            }
          }
        } else if (actualDowntimeRecords && actualDowntimeRecords.length > 0) {
          const headerRecords = actualDowntimeRecords.filter((r: any) => r.header_id === h.id);
          const firstActiveIdx = sortedProcessed.findIndex((pp: any) => {
            const ppH = pp.item.production_headers || {};
            return ppH.id === h.id && !pp.isIstirahat;
          });
          if (idx === firstActiveIdx) {
            totalDowntimeSecs = headerRecords.reduce((acc: number, r: any) => acc + (parseInt(r.durasi_detik, 10) || 0), 0);
          }
        }

        if (totalDowntimeSecs > 0) {
          downtimeDisplay = formatDurationSmart(totalDowntimeSecs, { zeroText: "-" });
        }
      }


      const isPlaceholder = meterDisplay === "-" && !hasErrorDetail && !isIstirahat && !isFinishReport && !isStartRow;

      // Prevent duplicate FINISH rows within the SAME operator shift segment
      const isDuplicateFinish = (cacatText === "FINISH") && getCurrentShiftItems(items).some(
        (it) => it.oprStr === opr && it.cacatDisplay === "FINISH"
      );

      if (!isPlaceholder && !isDuplicateFinish) {
        items.push({
          ...item,
          id: item.id || `item-${idx}-${Math.random()}`,
          isStartRow: false,
          isMeter: true,
          displayNo: (globalRowCount + 1).toString(),
          tglStr: tgl,
          jamStr,
          grpStr: grp,
          oprStr: opr,
          meterDisplay,
          cacatDisplay: cacatText,
          backupOpName,
          isGradable,
          showTgl,
          showGrp,
          showOpr,
          hasErrorDetail,
          isIstirahat,
          hasIstirahat,
          hasIstirahatRaw: Boolean(p.hasIstirahatRaw),
          isMasuk: Boolean(p.isMasuk),
          isMulaiIstirahat: Boolean(p.isMulaiIstirahat),
          isIstirahatFinish,
          isLastItemOfTable,
          downtimeDisplay,
          rawTanggalJam: rawJam || h.tanggal_jam || h.created_at,
          rawTgl: h.tgl,
          db_id: item.id || (h.id ? `header-${h.id}` : undefined),
          header_id: h.id,
          pcs_index: item.pcs_index
        });
        globalRowCount += 1;

        if (isFinishReport && !hasIstirahat && cleanedCacatLines.length > 0 && (isLastItemOfThisOp || isLastItemOfTable)) {
          const isDuplicateFinish = getCurrentShiftItems(items).some(
            (it) => it.oprStr === opr && it.cacatDisplay === "FINISH"
          );
          if (!isDuplicateFinish) {
            items.push({
              id: `finish-${item.id || idx}-${Math.random()}`,
              isStartRow: false,
              isMeter: true,
              displayNo: (globalRowCount + 1).toString(),
              tglStr: tgl,
              jamStr,
              grpStr: grp,
              oprStr: opr,
              meterDisplay: cleanMeterVal(h.meter_akhir),
              cacatDisplay: "FINISH",
              backupOpName: "",
              isGradable: false,
              showTgl: false,
              showGrp: false,
              showOpr: false,
              hasErrorDetail: false,
              isIstirahat: false,
              hasIstirahat: false,
              downtimeDisplay: "-",
              rawTanggalJam: rawJam || h.tanggal_jam || h.created_at,
              rawTgl: h.tgl,
              db_id: `finish-${h.id}`,
              header_id: h.id,
              pcs_index: item.pcs_index
            });
            globalRowCount += 1;
          }
        }
      }
    });

    if (items.length > 0 && currentOpStartMeter !== null && currentOpLastMeter !== null) {
      const [lastGrp, lastOprOnly] = lastOprString.includes(") ")
        ? [lastOprString.match(/\(([^)]+)\)/)?.[1] || "", lastOprString.replace(/^\([^)]+\)\s*/, "")]
        : ["", lastOprString];

      const currentOpItems = getCurrentShiftItems(items).filter((it) => it.oprStr === lastOprOnly);
      const hasFinish = currentOpItems.some((it) => it.cacatDisplay === "FINISH");
      const lastItem = sortedProcessed[sortedProcessed.length - 1];
      const lastOpHeader = lastItem?.item?.production_headers;

      if (!hasFinish && lastOpHeader?.meter_akhir && !lastItem?.hasIstirahat) {
        items.push({
          id: `finish-last-${lastOprString}-${Math.random()}`,
          isStartRow: false,
          isMeter: true,
          displayNo: (globalRowCount + 1).toString(),
          tglStr: lastItem?.tgl || "-",
          jamStr: lastItem?.jamStr || "-",
          grpStr: lastGrp,
          oprStr: lastOprOnly,
          meterDisplay: cleanMeterVal(lastOpHeader.meter_akhir),
          cacatDisplay: "FINISH",
          rawTanggalJam: lastItem?.rawJam || lastOpHeader?.tanggal_jam || lastOpHeader?.created_at,
          rawTgl: lastItem?.tgl || lastOpHeader?.tgl,
          backupOpName: "",
          isGradable: false,
          showTgl: false,
          showGrp: false,
          showOpr: false,
          hasErrorDetail: false,
          isIstirahat: false,
          hasIstirahat: false,
          downtimeDisplay: "-",
          db_id: `finish-${lastOpHeader.id}`,
          header_id: lastOpHeader.id,
          pcs_index: pcsKey,
        });
        globalRowCount += 1;
      }

      const updatedLastOpItems = getCurrentShiftItems(items).filter((it) => it.oprStr === lastOprOnly);
      const lastHasFinish = updatedLastOpItems.some((it) => it.cacatDisplay === "FINISH");
      const totalMeter = Math.abs(currentOpLastMeter - currentOpStartMeter);
      items.push({
        id: `total-last-${lastOprString}-${Math.random()}`,
        isTotalRow: true,
        totalLabel: `Total Produksi${lastGrp ? ` (${lastGrp})` : ""} ${lastOprOnly}:`,
        totalMeter: `${totalMeter} Meter`,
        hasFinish: lastHasFinish,
        opr: lastOprOnly,
        grp: lastGrp,
        lastMeter: currentOpLastMeter || 0,
        suggestedFinishMeter: currentOpLastMeter || 0,
        defaultDate: lastItem?.tgl || lastOpHeader?.tgl,
      });
    }

    return items;
  }, [detailsToDisplay, panels, hasNext]);

  const selectableIds = React.useMemo(() => {
    return displayItems
      .filter((it: any) => !it.isTotalRow && it.db_id)
      .map((it: any) => it.db_id);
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
          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">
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
            <th className="px-1 py-2 w-8 text-center border-r border-slate-100">NO</th>
            <th className="px-1 py-2 w-20 border-r border-slate-100">TGL</th>
            <th className="px-1 py-2 w-14 text-center border-r border-slate-100">JAM</th>
            <th className="px-1 py-2 w-10 text-center border-r border-slate-100">Group</th>
            <th className="px-1 py-2 w-24 border-r border-slate-100">Operator</th>
            <th className="px-1 py-2 text-center w-12 border-r border-slate-100">METER</th>
            <th className="px-1 py-2 text-center w-12 border-r border-slate-100">KET ✓/X</th>
            <th className="px-2 py-2 min-w-[250px] w-full border-r border-slate-100">KETERANGAN CACAT</th>
            <th className="px-1 py-2 text-center w-16 border-r border-slate-100">DOWNTIME</th>
            <th className="px-1 py-2 text-center w-12">AKSI</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
          {displayItems.map((item: any, index: number) => {
            if (item.isTotalRow) {
              return (
                <tr key={item.id || index} className="bg-slate-100 border-t-2 border-b-2 border-slate-300">
                  <td colSpan={onToggleSelectDetail ? 11 : 10} className="px-3 py-2 text-center text-xs font-semibold text-slate-600">
                    <div className="flex items-center justify-center gap-2 flex-wrap">
                      <span>
                        {item.totalLabel} <span className="font-extrabold text-slate-800 ml-1">{item.totalMeter}</span>
                      </span>
                      {/* KHUSUS HALAMAN KEPALA SHIFT: Jika operator ini belum lapor FINISH */}
                      {isShiftCorrectionPage && !item.hasFinish && item.opr && (
                        <button
                          type="button"
                          onClick={() => {
                            setAddFinishModalData({
                              isOpen: true,
                              operatorName: item.opr,
                              groupName: item.grp,
                              lastRecordedMeter: item.lastMeter || 0,
                              suggestedFinishMeter: item.suggestedFinishMeter,
                              defaultDate: item.defaultDate,
                            });
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-black text-[11px] shadow-xs transition-all cursor-pointer ml-2 active:scale-95"
                          title={`Tambah Laporan Finish Susulan untuk ${item.opr}`}
                        >
                          <PlusCircle className="w-3.5 h-3.5" />
                          <span>+ Tambah Finish {item.opr}</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            }

            if (item.isStartRow) {
              const isStartSelected = !!(selectedDetailIds && item.db_id && selectedDetailIds.includes(item.db_id));
              const startRowBgClass = isStartSelected
                ? "bg-rose-50/70 hover:bg-rose-100/60 border-y border-rose-200"
                : "hover:bg-slate-50";

              return (
                <tr key={item.id || index} className={`${startRowBgClass} transition-colors`}>
                  {onToggleSelectDetail && (
                    <td className={`px-1 py-1.5 text-center text-xs border-r border-slate-100 border-b border-slate-100 ${isStartSelected ? "bg-rose-100/80" : ""}`}>
                      {item.db_id ? (
                        <input
                          type="checkbox"
                          checked={isStartSelected}
                          onChange={() => onToggleSelectDetail(item.db_id)}
                          className="w-3.5 h-3.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                          title="Pilih Sesi Awal Operator Ini"
                        />
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                  )}
                  <td className={`px-1 py-1.5 font-bold text-slate-800 text-center text-xs w-7 border-r border-slate-100 border-b border-slate-100 ${isStartSelected ? "bg-rose-100/80" : ""}`}>
                    {item.displayNo}
                  </td>
                  <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap text-xs w-24 border-r border-slate-100 border-b border-slate-100">
                    {item.tglStr}
                  </td>
                  <td className="px-1 py-1.5 text-slate-600 text-center font-mono text-[11px] whitespace-nowrap border-r border-slate-100 border-b border-slate-100 font-bold">
                    {item.jamStr || "-"}
                  </td>
                  <td className="px-1 py-1.5 font-medium text-slate-700 text-center text-xs w-12 border-r border-slate-100 border-b border-slate-100">
                    {item.grpStr}
                  </td>
                  <td className="px-2 py-1.5 font-medium text-slate-700 leading-tight text-xs w-28 border-r border-slate-100 border-b border-slate-100">
                    {item.oprStr}
                  </td>
                  <td className="px-1 py-1.5 text-center font-bold text-slate-800 text-xs w-14 border-r border-slate-100 border-b border-slate-100">
                    {item.meterDisplay}
                  </td>
                  <td className="px-1 py-1.5 text-center font-bold text-sm w-14 border-r border-slate-100 border-b border-slate-100">
                  </td>
                  <td className="px-3 py-1.5 text-[11px] font-medium text-slate-400 whitespace-pre leading-tight border-r border-slate-100 border-b border-slate-100">
                    START
                  </td>
                  <td className="px-1 py-1.5 text-center text-[11px] font-medium text-slate-400 border-r border-slate-100 border-b border-slate-100">
                    -
                  </td>
                  <td className="px-1 py-1.5 text-center w-12 border-b border-slate-100">
                    <div className="flex items-center justify-center gap-1">
                      {item.header_id && (
                        <button
                          type="button"
                          onClick={() => setEditingRowItem(item)}
                          className="inline-flex items-center justify-center p-1.5 rounded hover:bg-sky-100 text-[#0070bc] transition-colors cursor-pointer"
                          title="Edit Start Meter"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {setDetailToDelete && item.db_id && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isStartSelected && onRequestBulkDelete) {
                              onRequestBulkDelete();
                            } else {
                              setDetailToDelete({
                                id: item.db_id,
                                isMeter: true,
                                name: `Sesi Awal (${item.oprStr || "Operator"}) - ${item.meterDisplay || "0"} Meter`,
                              });
                            }
                          }}
                          className={`inline-flex items-center justify-center p-1.5 rounded transition-colors cursor-pointer ${isStartSelected
                              ? "bg-rose-600 text-white hover:bg-rose-700 shadow-xs"
                              : "hover:bg-rose-100 text-rose-600"
                            }`}
                          title={
                            isStartSelected
                              ? `Hapus ${selectedDetailIds?.length} data terpilih bersamaan`
                              : "Hapus Sesi Awal Operator Ini"
                          }
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            }

            let hasRealError = false;
            if (item.production_defects && Array.isArray(item.production_defects) && item.production_defects.length > 0) {
              hasRealError = item.production_defects.some((d: any) => {
                const k = (d.kategori || "").toUpperCase().trim();
                const det = (d.detail || "").toUpperCase().trim();
                if (k.includes("ISTIRAHAT") || det.includes("ISTIRAHAT")) return false;
                if (det.includes("GAGAL CACAT") || k === "G") return false;
                return true;
              });
            } else {
              const katStr = (item.kategori_masalah || "").toUpperCase().trim();
              const detStr = (item.detail_masalah || "").toUpperCase().trim();
              if (katStr && katStr !== "G" && !katStr.includes("ISTIRAHAT") && !katStr.includes("GAGAL CACAT")) {
                hasRealError = true;
              }
              if (detStr && !detStr.includes("ISTIRAHAT") && !detStr.includes("START") && !detStr.includes("FINISH") && !detStr.includes("GAGAL CACAT")) {
                hasRealError = true;
              }
            }
            if ((item.keterangan_cacat || "").includes("[TAMBAHAN QC]") || item.hasTambahanQC) {
              hasRealError = true;
            }

            // Fallback check dari cacatDisplay jika terdapat temuan cacat riil
            if (!hasRealError && item.cacatDisplay && item.cacatDisplay !== "-" && item.cacatDisplay !== "START" && item.cacatDisplay !== "FINISH" && !item.hasIstirahat) {
              const upper = item.cacatDisplay.toUpperCase();
              if (!upper.includes("GAGAL CACAT") && !upper.includes("ISTIRAHAT")) {
                hasRealError = true;
              }
            }

            const isGagalCacatOnly = (
              (item.detail_masalah || "").toUpperCase().includes("GAGAL CACAT") ||
              (item.keterangan_cacat || "").toUpperCase().includes("GAGAL CACAT") ||
              (item.kategori_masalah || "").toUpperCase() === "G" ||
              (item.production_defects && item.production_defects.some((d: any) => (d.detail || "").toUpperCase().includes("GAGAL CACAT") || (d.kategori || "").toUpperCase() === "G")) ||
              (item.cacatDisplay && item.cacatDisplay.toUpperCase().includes("GAGAL CACAT"))
            ) && !hasRealError;

            const hasMeterDefect = hasRealError;
            const isRowQcModified = item.hasTambahanQC || !!item.keterangan_cacat?.includes("[TAMBAHAN QC]") || !!item.keterangan_cacat?.includes("[TAMBAHAN MENDING]");
            const isSelected = !!(selectedDetailIds && item.db_id && selectedDetailIds.includes(item.db_id));

            const rowBgClass = isSelected
              ? "bg-rose-50/70 hover:bg-rose-100/60 border-y border-rose-200"
              : isRowQcModified
                ? "bg-sky-50/90 hover:bg-sky-100/60 border-y border-sky-200"
                : item.isMasuk
                  ? "bg-emerald-50/30 hover:bg-emerald-100/30"
                  : item.hasIstirahat
                    ? "bg-amber-50/30 hover:bg-amber-100/30"
                    : "hover:bg-slate-50";

            const cacatRawLines = (item.cacatDisplay && item.cacatDisplay !== "-")
              ? item.cacatDisplay.split("\n").map((l: string) => l.trim()).filter(Boolean)
              : [];

            const parsedCacatItems = cacatRawLines.map((line: string) => {
              const isLineQc = line.includes("[QC]") || line.includes("[TAMBAHAN QC]") || line.includes("[TAMBAHAN MENDING]") || item.hasTambahanQC;
              const cleanText = line
                .replace(/\[QC\]/gi, "")
                .replace(/\[TAMBAHAN QC\]/gi, "")
                .replace(/\[TAMBAHAN MENDING\]/gi, "")
                .replace(/^([A-Z0-9]\s*[-.]\s*|\d+\.\s*|\d+-\s*)/i, "")
                .trim();
              return { isLineQc, text: cleanText };
            }).filter((c: any) => c.text.length > 0 && c.text !== "-");

            return (
              <tr key={item.id || index} className={`${rowBgClass} transition-colors`}>
                {onToggleSelectDetail && (
                  <td className={`px-1 py-1.5 text-center text-xs border-r border-slate-100 border-b border-slate-100 ${isSelected ? "bg-rose-100/80" : ""}`}>
                    {item.db_id && !item.isStartRow && item.cacatDisplay !== "START" ? (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelectDetail(item.db_id)}
                        className="w-3.5 h-3.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                      />
                    ) : (
                      <span className="text-slate-300">-</span>
                    )}
                  </td>
                )}
                <td className={`px-1 py-1.5 font-bold text-slate-800 text-center text-xs w-7 border-r border-slate-100 border-b border-slate-100 ${isSelected ? "bg-rose-100/80" : isRowQcModified ? "bg-sky-100/70" : ""}`}>
                  <div className="flex flex-col items-center justify-center">
                    <span>{item.displayNo}</span>
                    {isRowQcModified && (
                      <span className="block text-[8px] font-black bg-sky-100 text-[#0070bc] px-1 py-0.5 rounded mt-0.5 leading-none border border-sky-300 shadow-2xs">+ QC</span>
                    )}
                  </div>
                </td>
                <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap text-xs w-24 border-r border-slate-100 border-b border-slate-100">
                  {item.showTgl ? item.tglStr : ""}
                </td>
                <td className="px-1 py-1.5 text-slate-600 text-center font-mono text-[11px] whitespace-nowrap border-r border-slate-100 border-b border-slate-100 font-bold">
                  {item.jamStr || "-"}
                </td>
                <td className={`px-1 py-1.5 text-center text-xs w-12 border-r border-slate-100 border-b border-slate-100 font-medium text-slate-700`}>
                  {item.showGrp ? item.grpStr : ""}
                </td>
                <td className={`px-2 py-1.5 leading-tight text-xs w-28 border-r border-slate-100 border-b border-slate-100 ${(item.hasIstirahat && !item.showOpr) ? "italic font-bold" : "font-medium text-slate-700"}`}>
                  {item.showOpr ? (
                    item.oprStr
                  ) : item.hasIstirahat ? (
                    item.isMasuk ? (
                      <span className="text-emerald-700 font-bold italic tracking-wide">
                        {item.isIstirahatFinish ? "Masuk / FINISH" : "Masuk"}
                      </span>
                    ) : (
                      <span className="text-amber-700 font-bold italic tracking-wide">
                        {item.isIstirahatFinish ? "Istirahat / FINISH" : "Istirahat"}
                      </span>
                    )
                  ) : (
                    ""
                  )}
                </td>
                <td className="px-1 py-1.5 text-center font-bold text-slate-800 text-xs w-14 border-r border-slate-100 border-b border-slate-100">
                  {item.meterDisplay}
                </td>
                <td className="px-1 py-1.5 text-center w-14 border-r border-slate-100 border-b border-slate-100">
                  {(() => {
                    if (item.isStartRow || item.cacatDisplay === "START") return null;
                    if (item.hasIstirahat || item.cacatDisplay === "ISTIRAHAT" || item.cacatDisplay === "FINISH" || item.cacatDisplay?.toUpperCase().includes("FINISH")) {
                      return null;
                    }
                    if (hasRealError || isRowQcModified) {
                      return <XCircle className="w-4 h-4 text-rose-500 inline-block" />;
                    }
                    return <CheckCircle2 className="w-4 h-4 text-emerald-500 inline-block" />;
                  })()}
                </td>
                <td className={`px-3 py-1.5 text-[11px] font-medium whitespace-pre leading-tight border-r border-slate-100 border-b border-slate-100 ${item.hasIstirahat ? 'text-slate-500' : 'text-slate-700'}`}>
                  {Boolean(item.hasIstirahat || item.hasIstirahatRaw || (item.keterangan_cacat && item.keterangan_cacat.toUpperCase().includes("ISTIRAHAT")) || (item.detail_masalah && item.detail_masalah.toUpperCase().includes("ISTIRAHAT"))) && (
                    <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                      {(item.backupOpName && item.backupOpName.trim().toLowerCase() !== (item.oprStr || "").trim().toLowerCase()) ? (
                        <span className="text-slate-700 font-bold">{item.backupOpName}</span>
                      ) : item.showOpr ? (
                        <span className="text-slate-700 font-bold">ISTIRAHAT</span>
                      ) : (
                        <span className="text-slate-700 font-bold">{item.backupOpName || "-"}</span>
                      )}
                      {item.isIstirahatFinish && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-2xs tracking-wider">
                          FINISH {item.isLastItemOfTable && Boolean(hasNext) ? "(SELESAI POTONGAN)" : ""}
                        </span>
                      )}
                    </div>
                  )}
                  {parsedCacatItems.length > 0 ? (
                    <div className="flex flex-col gap-0.5">
                      {parsedCacatItems.map((cItem: any, idx: number) => {
                        const numPrefix = parsedCacatItems.length > 1 ? `${idx + 1}. ` : "";
                        return (
                          <div
                            key={idx}
                            className={
                              cItem.text.toUpperCase() === "FINISH"
                                ? "text-slate-700 font-bold"
                                : cItem.isLineQc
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
                  ) : (
                    !item.hasIstirahat && <span className="text-slate-400">-</span>
                  )}
                </td>
                <td className={`px-1 py-1.5 text-center text-[11px] font-bold border-r border-slate-100 border-b border-slate-100 ${item.downtimeDisplay && item.downtimeDisplay !== "-" ? "text-rose-600" : "text-slate-400"}`}>
                  {item.downtimeDisplay || "-"}
                </td>
                <td className="px-1 py-1.5 text-center w-12 border-b border-slate-100">
                  <div className="flex items-center justify-center gap-1">
                    {item.header_id && !item.isStartRow && (
                      <button
                        type="button"
                        onClick={() => setEditingRowItem(item)}
                        className="inline-flex items-center justify-center p-1.5 rounded hover:bg-sky-100 text-[#0070bc] transition-colors cursor-pointer"
                        title="Edit Meter & Data Baris"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {setDetailToDelete && item.db_id && !item.isStartRow && item.cacatDisplay !== "START" && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isSelected && onRequestBulkDelete) {
                            onRequestBulkDelete();
                          } else {
                            setDetailToDelete({
                              id: item.db_id,
                              isMeter: true,
                              name: `Meter: ${item.meterDisplay || "-"} - ${item.cacatDisplay || "Normal"}`,
                            });
                          }
                        }}
                        className={`inline-flex items-center justify-center p-1.5 rounded transition-colors cursor-pointer ${isSelected
                            ? "bg-rose-600 text-white hover:bg-rose-700 shadow-xs"
                            : "hover:bg-rose-100 text-rose-600"
                          }`}
                        title={
                          isSelected
                            ? `Hapus ${selectedDetailIds?.length} data terpilih bersamaan`
                            : "Hapus Data Baris Ini"
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <QuickEditMeterModal
        isOpen={Boolean(editingRowItem)}
        rowItem={editingRowItem}
        onClose={() => setEditingRowItem(null)}
        onSuccess={() => {
          setEditingRowItem(null);
          if (onDataUpdated) onDataUpdated();
          else if (onRefresh) onRefresh();
          else router.refresh();
        }}
      />

      {addFinishModalData && (
        <AddMissingFinishModal
          isOpen={addFinishModalData.isOpen}
          onClose={() => setAddFinishModalData(null)}
          nomorMc={header.nomor_mc || ""}
          potonganKe={header.potongan_ke || ""}
          operatorName={addFinishModalData.operatorName}
          groupName={addFinishModalData.groupName}
          lastRecordedMeter={addFinishModalData.lastRecordedMeter}
          suggestedFinishMeter={addFinishModalData.suggestedFinishMeter}
          defaultDate={addFinishModalData.defaultDate}
          onSuccess={() => {
            setAddFinishModalData(null);
            if (onDataUpdated) onDataUpdated();
            else if (onRefresh) onRefresh();
            else router.refresh();
          }}
        />
      )}
    </>
  );
}
