import * as XLSX from "xlsx";
import { createAdminClient } from "@/lib/supabase/server";
import { REGISTERED_MACHINES } from "@/lib/constants";
import { getMonthlyMachineReport } from "@/actions/report-actions";
import { getShiftDate } from "@/lib/shift-utils";
import type { ProductionAnomaly } from "@/lib/anomaly-detector";

const MONTH_SHEET_NAMES = [
  "",
  "Januari",
  "Februari",
  "Maret",
  "APRIL",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

interface SheetMachineCols {
  machine: string;
  startCol: number;
  tglCol: number;
  teamCol: number;
  operatorCol: number;
  produksiCol: number;
  cacatCol: number;
  downtimeCol: number;
}

export interface SheetCellRow {
  day: number;
  team: string;
  operatorName: string;
  produksi: number;
  cacat: number;
  downtimeSec: number;
  downtimeStr: string;
}

function normalizeMachineCode(raw: string): string {
  return String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function detectMachineBlocks(headerRow: any[]): Map<string, SheetMachineCols> {
  const result = new Map<string, SheetMachineCols>();
  const regSet = new Set(REGISTERED_MACHINES.map((m) => m.toUpperCase()));

  for (let c = 0; c < headerRow.length; c++) {
    const h = String(headerRow[c] ?? "").trim();
    if (!/tanggal/i.test(h)) continue;

    // Cari nama mesin dari 4 kolom awal blok (misal "R1 Desain", "T1C Tanggal", "R2 KETERANGAN")
    let foundMc = "";
    for (let k = c; k < Math.min(headerRow.length, c + 5); k++) {
      const cell = String(headerRow[k] ?? "").trim();
      const m = cell.match(/\b(R\d+[A-Z]?|T\d+[A-Z]?|S\d+[A-Z]?)\b/i);
      if (m) {
        const cand = m[1].toUpperCase();
        if (regSet.has(cand)) {
          foundMc = cand;
          break;
        }
      }
    }
    if (!foundMc || result.has(foundMc)) continue;

    // Cari kolom "Eff 100%" dalam blok ini sebagai anchor yang konsisten di semua mesin
    let effCol = -1;
    for (let k = c + 1; k < Math.min(headerRow.length, c + 15); k++) {
      const cell = String(headerRow[k] ?? "").trim();
      if (/eff\s*100/i.test(cell)) {
        effCol = k;
        break;
      }
    }
    if (effCol < 0) continue;

    // Cari kolom Downtime ("JUMLAH BEAM (KHUSUS L)" atau kolom ke-18 setelah Eff 100%)
    let downtimeCol = effCol + 18;
    for (let k = effCol + 15; k < Math.min(headerRow.length, effCol + 22); k++) {
      const cell = String(headerRow[k] ?? "").trim();
      if (/jumlah\s*beam|downtime|jam/i.test(cell)) {
        downtimeCol = k;
        break;
      }
    }

    result.set(foundMc, {
      machine: foundMc,
      startCol: c,
      tglCol: c,
      teamCol: effCol + 1,
      operatorCol: effCol + 2,
      produksiCol: effCol + 3,
      cacatCol: effCol + 5,
      downtimeCol,
    });
  }

  return result;
}

function parseSheetNumber(val: any): number {
  if (typeof val === "number" && !isNaN(val)) return val;
  const str = String(val ?? "").trim().replace(/,/g, ".");
  if (!str) return 0;
  const n = parseFloat(str.replace(/[^0-9.-]/g, ""));
  return isNaN(n) ? 0 : n;
}

function parseDurationToSeconds(val: any): { sec: number; str: string } {
  if (typeof val === "number" && !isNaN(val) && val > 0 && val < 2) {
    // Fraction of day in Excel/Sheets time
    const sec = Math.round(val * 86400);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = (x: number) => (x < 10 ? "0" : "") + x;
    return { sec, str: `${pad(h)}:${pad(m)}:${pad(s)}` };
  }
  const str = String(val ?? "").trim();
  if (!str) return { sec: 0, str: "" };
  const parts = str.split(":").map((p) => parseInt(p.trim(), 10));
  if (parts.length === 3 && parts.every((n) => !isNaN(n))) {
    return { sec: parts[0] * 3600 + parts[1] * 60 + parts[2], str };
  }
  if (parts.length === 2 && parts.every((n) => !isNaN(n))) {
    return { sec: parts[0] * 3600 + parts[1] * 60, str };
  }
  return { sec: 0, str };
}

function formatHms(totalSec: number): string {
  if (!totalSec || totalSec <= 0) return "00:00:00";
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (x: number) => (x < 10 ? "0" : "") + x;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function normOpName(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * Mengambil Spreadsheet ID Laporan Bulanan dari `google_sheet_configs` (`monthly_machine`)
 * secara READ-ONLY dan membaca tab bulan via `gviz/tq?tqx=out:csv` (HTTP GET saja).
 */
export async function readMonthlySheetCsvSnapshot(params: {
  month: number;
  year: number;
  spreadsheetId?: string;
}): Promise<{
  success: boolean;
  spreadsheetId?: string;
  sheetName?: string;
  byMachine?: Map<string, Map<string, SheetCellRow>>; // machine -> `${day}::${team}` -> row
  error?: string;
}> {
  try {
    let ssId = (params.spreadsheetId || "").trim();
    if (!ssId) {
      const supabase = await createAdminClient();
      const { data } = await supabase
        .from("google_sheet_configs")
        .select("spreadsheet_id")
        .eq("id", "monthly_machine")
        .maybeSingle();
      ssId = String(data?.spreadsheet_id || "").trim();
    }

    if (!ssId) {
      return {
        success: false,
        error: "Spreadsheet ID Laporan Bulanan belum diisi di menu Integrasi Google Sheets.",
      };
    }

    const monthName = MONTH_SHEET_NAMES[params.month];
    if (!monthName) {
      return { success: false, error: `Bulan tidak valid: ${params.month}` };
    }
    const sheetName = `${monthName} ${params.year}`;

    // Strictly READ-ONLY HTTP GET to Google Sheets GVIZ CSV endpoint
    const csvUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
      ssId
    )}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}`;

    const res = await fetch(csvUrl, {
      method: "GET",
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      return {
        success: false,
        error: `Gagal membaca Google Sheet (${sheetName}): HTTP ${res.status}`,
      };
    }

    const csvText = await res.text();
    if (!csvText || csvText.trim().startsWith("<!DOCTYPE html") || csvText.includes("ServiceLogin")) {
      return {
        success: false,
        error:
          "Google Sheet tidak dapat dibaca secara publik (redirect ke halaman login). Pastikan akses 'Anyone with the link' aktif.",
      };
    }

    const wb = XLSX.read(csvText, { type: "string" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
    if (!rows || rows.length < 2) {
      return { success: false, error: `Tab '${sheetName}' kosong atau tidak terbaca.` };
    }

    const blocks = detectMachineBlocks(rows[0]);
    const byMachine = new Map<string, Map<string, SheetCellRow>>();

    for (const [mc, cols] of blocks.entries()) {
      const machineMap = new Map<string, SheetCellRow>();
      let currentDay = 0;

      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        if (!row) continue;
        const rawTgl = String(row[cols.tglCol] ?? "").trim();
        if (/^\d{1,2}$/.test(rawTgl)) {
          const parsedDay = parseInt(rawTgl, 10);
          if (parsedDay >= 1 && parsedDay <= 31) currentDay = parsedDay;
        }
        if (currentDay <= 0) continue;

        const team = String(row[cols.teamCol] ?? "").trim().toUpperCase();
        if (!["A", "B", "C"].includes(team)) continue;

        const opName = String(row[cols.operatorCol] ?? "").trim();
        const produksi = Math.round(parseSheetNumber(row[cols.produksiCol]) * 100) / 100;
        const cacat = Math.round(parseSheetNumber(row[cols.cacatCol]) * 100) / 100;
        const { sec: downtimeSec, str: downtimeStr } = parseDurationToSeconds(row[cols.downtimeCol]);

        const key = `${currentDay}::${team}`;
        // Hanya simpan slot pertama jika tabel punya blok duplikat di bawahnya
        if (!machineMap.has(key)) {
          machineMap.set(key, {
            day: currentDay,
            team,
            operatorName: opName,
            produksi,
            cacat,
            downtimeSec,
            downtimeStr,
          });
        }
      }

      byMachine.set(mc, machineMap);
    }

    return {
      success: true,
      spreadsheetId: ssId,
      sheetName,
      byMachine,
    };
  } catch (err: any) {
    console.error("Exception in readMonthlySheetCsvSnapshot:", err);
    return {
      success: false,
      error: err?.message || "Gagal membaca CSV Google Sheets.",
    };
  }
}

/**
 * Membandingkan (100% READ-ONLY) angka di Aplikasi vs Google Sheet (LAPORAN EFISIENSI 2026)
 * untuk hari operasional yang sudah selesai dalam rentang `daysBack`.
 */
export async function auditMonthlySheetConsistency(options?: {
  daysBack?: number;
}): Promise<{
  success: boolean;
  anomalies: ProductionAnomaly[];
  checkedCells: number;
  sheetName?: string;
  error?: string;
}> {
  try {
    const nowMs = Date.now();
    const todayOp = getShiftDate(new Date(nowMs));
    const daysBack = Math.min(14, Math.max(1, options?.daysBack ?? 3));

    // Kumpulkan tanggal operasional yang sudah tutup (opDate < todayOp) dalam rentang daysBack
    const closedDates: string[] = [];
    for (let d = 1; d <= daysBack; d++) {
      const dt = new Date(nowMs - d * 86400 * 1000);
      const ymd = getShiftDate(dt);
      if (ymd < todayOp && !closedDates.includes(ymd)) {
        closedDates.push(ymd);
      }
    }

    if (closedDates.length === 0) {
      return { success: true, anomalies: [], checkedCells: 0 };
    }

    // Group tanggal per (month, year) jika melewati pergantian bulan
    const monthGroups = new Map<string, { month: number; year: number; dates: string[] }>();
    for (const ymd of closedDates) {
      const [yStr, mStr] = ymd.split("-");
      const key = `${yStr}-${mStr}`;
      if (!monthGroups.has(key)) {
        monthGroups.set(key, {
          month: parseInt(mStr, 10),
          year: parseInt(yStr, 10),
          dates: [],
        });
      }
      monthGroups.get(key)!.dates.push(ymd);
    }

    const anomalies: ProductionAnomaly[] = [];
    let checkedCells = 0;
    let lastSheetName = "";
    const detectedAt = new Date(nowMs).toISOString();

    for (const { month, year, dates } of monthGroups.values()) {
      const sheetSnap = await readMonthlySheetCsvSnapshot({ month, year });
      if (!sheetSnap.success || !sheetSnap.byMachine) {
        return {
          success: false,
          anomalies: [],
          checkedCells: 0,
          error: sheetSnap.error || "Gagal membaca Google Sheet.",
        };
      }
      lastSheetName = sheetSnap.sheetName || "";

      const machinesToAudit = REGISTERED_MACHINES.filter((mc) =>
        sheetSnap.byMachine!.has(mc.toUpperCase())
      );

      const reports = await Promise.all(
        machinesToAudit.map(async (mc) => {
          const rep = await getMonthlyMachineReport(month, year, mc);
          return { mc, rep };
        })
      );

      for (const { mc, rep } of reports) {
        if (!rep.success || !rep.data) continue;
        const sheetMap = sheetSnap.byMachine.get(mc.toUpperCase());
        if (!sheetMap) continue;

        for (const ymd of dates) {
          const dayNum = parseInt(ymd.split("-")[2], 10);
          const dayObj = rep.data.find((x: any) => Number(x.tanggal) === dayNum);
          if (!dayObj || !dayObj.teamData) continue;

          for (const team of ["A", "B", "C"] as const) {
            const appTeam = dayObj.teamData[team];
            const sheetRow = sheetMap.get(`${dayNum}::${team}`);

            const appProd = Math.round((Number(appTeam?.hasil_produksi) || 0) * 100) / 100;
            const appCacat = Math.round((Number(appTeam?.jumlah_cacat) || 0) * 100) / 100;
            const appDt = Number(appTeam?.downtime_detik) || 0;
            const appOp = String(appTeam?.operator_name || "").trim();

            const shProd = sheetRow?.produksi || 0;
            const shCacat = sheetRow?.cacat || 0;
            const shDt = sheetRow?.downtimeSec || 0;
            const shOp = sheetRow?.operatorName || "";

            const appHasData = Boolean(appOp || appProd > 0 || appCacat > 0 || appDt > 0);
            const shHasData = Boolean(shOp || shProd > 0 || shCacat > 0 || shDt > 0);
            if (!appHasData && !shHasData) continue;

            checkedCells++;

            const diffs: string[] = [];
            if (Math.abs(appProd - shProd) > 0.01) {
              diffs.push(`Produksi: App ${appProd} vs Sheet ${shProd}`);
            }
            if (Math.abs(appCacat - shCacat) > 0.01) {
              diffs.push(`Cacat: App ${appCacat} vs Sheet ${shCacat}`);
            }
            if (Math.abs(appDt - shDt) > 15) {
              diffs.push(`Downtime: App ${formatHms(appDt)} vs Sheet ${formatHms(shDt)}`);
            }
            if (appOp && shOp && normOpName(appOp) !== normOpName(shOp)) {
              diffs.push(`Operator: App "${appOp}" vs Sheet "${shOp}"`);
            } else if (appOp && !shOp && !shHasData) {
              diffs.push(`Baris di Sheet masih kosong (App: ${appOp})`);
            }

            if (diffs.length > 0) {
              const isMajorDiff =
                Math.abs(appProd - shProd) > 0.01 ||
                Math.abs(appCacat - shCacat) > 0.01 ||
                Math.abs(appDt - shDt) >= 300 ||
                (appOp && shOp && normOpName(appOp) !== normOpName(shOp)) ||
                (appOp && !shOp && !shHasData);
              anomalies.push({
                key: `SHEET_MISMATCH::${mc}::${ymd}::${team}`,
                ruleId: "SHEET_MISMATCH",
                severity: isMajorDiff ? "warning" : "info",
                machine: mc,
                opDate: ymd,
                shift: `Grup ${team}`,
                operatorName: appOp || shOp || "-",
                title: `Data Sheet Tidak Sesuai Aplikasi (Grup ${team})`,
                detail: `${diffs.join(" • ")}`,
                fixUrl: `/reports/monthly-machine?mc=${encodeURIComponent(mc)}&month=${month}&year=${year}`,
                detectedAt,
              });
            }
          }
        }
      }
    }

    return {
      success: true,
      anomalies,
      checkedCells,
      sheetName: lastSheetName,
    };
  } catch (err: any) {
    console.error("Exception in auditMonthlySheetConsistency:", err);
    return {
      success: false,
      anomalies: [],
      checkedCells: 0,
      error: err?.message || "Gagal melakukan audit Google Sheet.",
    };
  }
}
