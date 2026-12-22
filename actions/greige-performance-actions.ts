"use server";

import { createAdminClient } from "@/lib/supabase/server";
import { getShiftDate } from "@/lib/shift-utils";
import { parsePackingShippingMeta } from "@/lib/packing-shipping-utils";

export type GreigeStageKey = "inspek" | "mending" | "final" | "packing" | "muat";

export interface GreigeStageStats {
  batches: number; // jumlah potongan dikerjakan
  sessions: number; // untuk packing (session unik) atau muat (surat jalan/pengiriman unik)
  panels: number; // total panel / meter
  beratKg: number;
  durationSec: number;
}

export interface GreigeWorkerPerformance {
  name: string;
  isStandardTeam: boolean;
  inspek: GreigeStageStats;
  mending: GreigeStageStats;
  final: GreigeStageStats;
  packing: GreigeStageStats;
  muat: GreigeStageStats;
  totalBatches: number;
  totalDurationSec: number;
  totalBeratKg: number;
}

export interface GreigeActivityItem {
  id: string;
  stage: GreigeStageKey;
  stageLabel: string;
  workerName: string;
  coWorkers: string[];
  tanggal: string;
  startTime: string;
  finishTime: string;
  durationSec: number;
  nomorMc: string;
  designId: string;
  potonganKe: number;
  pcsIndex: number;
  panels: number;
  beratKg: number;
  noSuratJalan?: string | null;
  sessionId?: string | null;
  note?: string | null;
}

export interface GreigePerformanceReport {
  startDate: string;
  endDate: string;
  machine: string;
  totals: {
    inspek: GreigeStageStats;
    mending: GreigeStageStats;
    final: GreigeStageStats;
    packing: GreigeStageStats;
    muat: GreigeStageStats;
  };
  workers: GreigeWorkerPerformance[];
  activities: GreigeActivityItem[];
}

const STANDARD_GREIGE_WORKERS = ["Nurdin", "Hendra", "Taufik", "Oting", "Andri", "Atin"];

function normalizeWorkerName(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (!s || s === "-" || s === "—") return "";
  const lower = s.toLowerCase();
  if (lower === "dede oting" || lower === "oting") return "Oting";
  const std = STANDARD_GREIGE_WORKERS.find((w) => w.toLowerCase() === lower);
  if (std) return std;
  return s.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function splitWorkerNames(rawList: Array<string | null | undefined>, splitComma = false): string[] {
  const set = new Set<string>();
  for (const raw of rawList) {
    if (!raw) continue;
    const parts = splitComma ? String(raw).split(",") : [String(raw)];
    for (const part of parts) {
      const clean = normalizeWorkerName(part);
      if (clean) set.add(clean);
    }
  }
  return Array.from(set);
}

function parseTagSeconds(notes?: string | null, tag: "ELAPSED" | "PAUSE" = "ELAPSED"): number | null {
  if (!notes) return null;
  const regex = tag === "ELAPSED" ? /\[ELAPSED:(\d+)\]/ : /\[PAUSE:(\d+)\]/;
  const match = String(notes).match(regex);
  if (match && match[1]) {
    const val = parseInt(match[1], 10);
    return Number.isNaN(val) ? null : val;
  }
  return null;
}

function computeTimeDiffSec(startStr?: string | null, finishStr?: string | null): number {
  if (!startStr || !finishStr) return 0;
  const parsePart = (t: string) => {
    const clean = t.trim().replace(/\./g, ":");
    const parts = clean.split(":").map((x) => parseInt(x, 10));
    if (parts.length < 2 || parts.some((n) => Number.isNaN(n))) return null;
    const h = parts[0];
    const m = parts[1];
    const s = parts[2] || 0;
    return h * 3600 + m * 60 + s;
  };
  const s1 = parsePart(startStr);
  const s2 = parsePart(finishStr);
  if (s1 === null || s2 === null) return 0;
  let diff = s2 - s1;
  if (diff < 0) diff += 24 * 3600;
  return Math.max(0, diff);
}

function resolveBatchDurationSec(params: {
  elapsedSeconds?: number | null;
  pauseSeconds?: number | null;
  startTime?: string | null;
  finishTime?: string | null;
  notes?: string | null;
}): number {
  const rawElapsed = Number(params.elapsedSeconds);
  if (!Number.isNaN(rawElapsed) && rawElapsed > 0) {
    return rawElapsed;
  }
  const tagElapsed = parseTagSeconds(params.notes, "ELAPSED");
  if (tagElapsed !== null && tagElapsed > 0) {
    return tagElapsed;
  }
  const rawDiff = computeTimeDiffSec(params.startTime, params.finishTime);
  if (rawDiff <= 0) return 0;
  const pause =
    Number(params.pauseSeconds) ||
    parseTagSeconds(params.notes, "PAUSE") ||
    0;
  return Math.max(0, rawDiff - pause);
}

function createEmptyStageStats(): GreigeStageStats {
  return {
    batches: 0,
    sessions: 0,
    panels: 0,
    beratKg: 0,
    durationSec: 0,
  };
}

function createEmptyWorker(name: string, isStandardTeam: boolean): GreigeWorkerPerformance {
  return {
    name,
    isStandardTeam,
    inspek: createEmptyStageStats(),
    mending: createEmptyStageStats(),
    final: createEmptyStageStats(),
    packing: createEmptyStageStats(),
    muat: createEmptyStageStats(),
    totalBatches: 0,
    totalDurationSec: 0,
    totalBeratKg: 0,
  };
}

export async function getGreigePerformanceReport(params?: {
  startDate?: string;
  endDate?: string;
  machine?: string;
}): Promise<{ success: boolean; data?: GreigePerformanceReport; error?: string }> {
  try {
    const todayOp = getShiftDate(new Date());
    const startDate = params?.startDate || todayOp;
    const endDate = params?.endDate || startDate;
    const machine = params?.machine && params.machine !== "ALL" ? params.machine.trim() : "ALL";

    const supabase = await createAdminClient();

    // 1. Inspek (qc_inspection_batches)
    let qcQuery = supabase
      .from("qc_inspection_batches")
      .select(
        "id, nomor_mc, potongan_ke, pcs_index, design_id, berat_kain, tanggal_inspeksi, start_inspect, finish_inspect, petugas_inspeksi, petugas_inspeksi_2, petugas_inspeksi_3, inspeksi_ceklis, inspeksi_silang, pause_seconds, elapsed_seconds"
      )
      .gte("tanggal_inspeksi", startDate)
      .lte("tanggal_inspeksi", endDate)
      .limit(50000);
    if (machine !== "ALL") qcQuery = qcQuery.eq("nomor_mc", machine);

    // 2. Mending (mending_batches)
    let mendingQuery = supabase
      .from("mending_batches")
      .select(
        "id, nomor_mc, potongan_ke, pcs_index, design_id, tanggal_mending, start_mending, finish_mending, petugas_mending, total_panel, keterangan_mending, pause_seconds, elapsed_seconds"
      )
      .gte("tanggal_mending", startDate)
      .lte("tanggal_mending", endDate)
      .limit(50000);
    if (machine !== "ALL") mendingQuery = mendingQuery.eq("nomor_mc", machine);

    // 3. Final Inspek (final_inspection_batches)
    let finalQuery = supabase
      .from("final_inspection_batches")
      .select(
        "id, nomor_mc, potongan_ke, pcs_index, design_id, tanggal_final, start_final, finish_final, petugas_final, petugas_final_2, petugas_final_3, total_panel, berat_kain, keterangan_final, pause_seconds, elapsed_seconds"
      )
      .gte("tanggal_final", startDate)
      .lte("tanggal_final", endDate)
      .limit(50000);
    if (machine !== "ALL") finalQuery = finalQuery.eq("nomor_mc", machine);

    // 4 & 5. Packing & Muat Barang (packing_batches)
    // Untuk Muat Barang, tanggal_pengiriman ada di metadata keterangan_packing, sehingga kita ambil seluruh packing_batches (filter mesin di query jika ada)
    let packingQuery = supabase
      .from("packing_batches")
      .select(
        "id, session_id, tanggal_packing, nomor_mc, design_id, potongan_ke, pcs_index, final_inspection_batch_id, petugas_packing, petugas_packing_2, start_packing, finish_packing, elapsed_seconds, pause_seconds, keterangan_packing, status"
      )
      .order("created_at", { ascending: false })
      .limit(50000);
    if (machine !== "ALL") packingQuery = packingQuery.eq("nomor_mc", machine);

    const [qcRes, mendingRes, finalRes, packingRes] = await Promise.all([
      qcQuery,
      mendingQuery,
      finalQuery,
      packingQuery,
    ]);

    if (qcRes.error) console.warn("[Greige Perf] QC error:", qcRes.error.message);
    if (mendingRes.error) console.warn("[Greige Perf] Mending error:", mendingRes.error.message);
    if (finalRes.error) console.warn("[Greige Perf] Final error:", finalRes.error.message);
    if (packingRes.error) console.warn("[Greige Perf] Packing error:", packingRes.error.message);

    const qcRows = qcRes.data || [];
    const mendingRows = mendingRes.data || [];
    const finalRows = finalRes.data || [];
    const packingRows = packingRes.data || [];

    // Perkaya berat_kain & total_panel untuk packing_batches dari final_inspection_batches
    const finalIdList = Array.from(
      new Set(
        packingRows
          .map((p: any) => p.final_inspection_batch_id)
          .filter((id: any) => id !== null && id !== undefined)
      )
    );
    const finalMetaById = new Map<number, { total_panel: number; berat_kain: number }>();
    if (finalIdList.length > 0) {
      const { data: extraFinals } = await supabase
        .from("final_inspection_batches")
        .select("id, total_panel, berat_kain")
        .in("id", finalIdList);
      (extraFinals || []).forEach((ef: any) => {
        finalMetaById.set(Number(ef.id), {
          total_panel: Number(ef.total_panel || 0),
          berat_kain: Number(ef.berat_kain || 0),
        });
      });
    }

    const workersMap = new Map<string, GreigeWorkerPerformance>();
    STANDARD_GREIGE_WORKERS.forEach((name) => {
      workersMap.set(name, createEmptyWorker(name, true));
    });

    const getOrCreateWorker = (name: string): GreigeWorkerPerformance => {
      let existing = workersMap.get(name);
      if (!existing) {
        existing = createEmptyWorker(
          name,
          STANDARD_GREIGE_WORKERS.some((w) => w.toLowerCase() === name.toLowerCase())
        );
        workersMap.set(name, existing);
      }
      return existing;
    };

    const totals = {
      inspek: createEmptyStageStats(),
      mending: createEmptyStageStats(),
      final: createEmptyStageStats(),
      packing: createEmptyStageStats(),
      muat: createEmptyStageStats(),
    };

    const activities: GreigeActivityItem[] = [];

    // Helper tracking unique sessions / surat jalan
    const packingSessionSeenGlobal = new Set<string>();
    const packingSessionSeenWorker = new Map<string, Set<string>>();
    const muatSjSeenGlobal = new Set<string>();
    const muatSjSeenWorker = new Map<string, Set<string>>();

    // ==================== 1. PROSES INSPEK ====================
    for (const row of qcRows) {
      const panels = (Number(row.inspeksi_ceklis) || 0) + (Number(row.inspeksi_silang) || 0);
      const beratKg = Number(row.berat_kain) || 0;
      const durSec = resolveBatchDurationSec({
        elapsedSeconds: row.elapsed_seconds,
        pauseSeconds: row.pause_seconds,
        startTime: row.start_inspect,
        finishTime: row.finish_inspect,
      });

      totals.inspek.batches += 1;
      totals.inspek.panels += panels;
      totals.inspek.beratKg += beratKg;
      totals.inspek.durationSec += durSec;

      const names = splitWorkerNames([
        row.petugas_inspeksi,
        row.petugas_inspeksi_2,
        row.petugas_inspeksi_3,
      ]);

      for (const workerName of names) {
        const w = getOrCreateWorker(workerName);
        w.inspek.batches += 1;
        w.inspek.panels += panels;
        w.inspek.beratKg += beratKg;
        w.inspek.durationSec += durSec;

        activities.push({
          id: `inspek_${row.id}_${workerName}`,
          stage: "inspek",
          stageLabel: "Inspek",
          workerName,
          coWorkers: names.filter((n) => n !== workerName),
          tanggal: row.tanggal_inspeksi || "",
          startTime: row.start_inspect || "",
          finishTime: row.finish_inspect || "",
          durationSec: durSec,
          nomorMc: row.nomor_mc || "-",
          designId: row.design_id || "-",
          potonganKe: Number(row.potongan_ke) || 0,
          pcsIndex: Number(row.pcs_index) || 1,
          panels,
          beratKg,
        });
      }
    }

    // ==================== 2. PROSES MENDING ====================
    for (const row of mendingRows) {
      const panels = Number(row.total_panel) || 0;
      const durSec = resolveBatchDurationSec({
        elapsedSeconds: row.elapsed_seconds,
        pauseSeconds: row.pause_seconds,
        startTime: row.start_mending,
        finishTime: row.finish_mending,
        notes: row.keterangan_mending,
      });

      totals.mending.batches += 1;
      totals.mending.panels += panels;
      totals.mending.durationSec += durSec;

      const names = splitWorkerNames([row.petugas_mending], true);
      for (const workerName of names) {
        const w = getOrCreateWorker(workerName);
        w.mending.batches += 1;
        w.mending.panels += panels;
        w.mending.durationSec += durSec;

        activities.push({
          id: `mending_${row.id}_${workerName}`,
          stage: "mending",
          stageLabel: "Mending",
          workerName,
          coWorkers: names.filter((n) => n !== workerName),
          tanggal: row.tanggal_mending || "",
          startTime: row.start_mending || "",
          finishTime: row.finish_mending || "",
          durationSec: durSec,
          nomorMc: row.nomor_mc || "-",
          designId: row.design_id || "-",
          potonganKe: Number(row.potongan_ke) || 0,
          pcsIndex: Number(row.pcs_index) || 1,
          panels,
          beratKg: 0,
        });
      }
    }

    // ==================== 3. PROSES FINAL INSPEK ====================
    for (const row of finalRows) {
      const panels = Number(row.total_panel) || 0;
      const beratKg = Number(row.berat_kain) || 0;
      const durSec = resolveBatchDurationSec({
        elapsedSeconds: row.elapsed_seconds,
        pauseSeconds: row.pause_seconds,
        startTime: row.start_final,
        finishTime: row.finish_final,
        notes: row.keterangan_final,
      });

      totals.final.batches += 1;
      totals.final.panels += panels;
      totals.final.beratKg += beratKg;
      totals.final.durationSec += durSec;

      const names = splitWorkerNames([
        row.petugas_final,
        row.petugas_final_2,
        row.petugas_final_3,
      ]);
      for (const workerName of names) {
        const w = getOrCreateWorker(workerName);
        w.final.batches += 1;
        w.final.panels += panels;
        w.final.beratKg += beratKg;
        w.final.durationSec += durSec;

        activities.push({
          id: `final_${row.id}_${workerName}`,
          stage: "final",
          stageLabel: "Final Inspek",
          workerName,
          coWorkers: names.filter((n) => n !== workerName),
          tanggal: row.tanggal_final || "",
          startTime: row.start_final || "",
          finishTime: row.finish_final || "",
          durationSec: durSec,
          nomorMc: row.nomor_mc || "-",
          designId: row.design_id || "-",
          potonganKe: Number(row.potongan_ke) || 0,
          pcsIndex: Number(row.pcs_index) || 1,
          panels,
          beratKg,
        });
      }
    }

    // ==================== 4. PROSES PACKING & 5. MUAT BARANG ====================
    for (const row of packingRows) {
      const meta = row.final_inspection_batch_id
        ? finalMetaById.get(Number(row.final_inspection_batch_id))
        : undefined;
      const panels = meta?.total_panel || 0;
      const beratKg = meta?.berat_kain || 0;
      const { cleanKeteranganPacking, shipping } = parsePackingShippingMeta(row);

      // 4. Packing (filter by tanggal_packing)
      if (row.tanggal_packing >= startDate && row.tanggal_packing <= endDate) {
        const sessionKey = String(row.session_id || `single_${row.id}`);
        const durSec = resolveBatchDurationSec({
          elapsedSeconds: row.elapsed_seconds,
          pauseSeconds: row.pause_seconds,
          startTime: row.start_packing,
          finishTime: row.finish_packing,
        });

        totals.packing.batches += 1;
        totals.packing.panels += panels;
        totals.packing.beratKg += beratKg;
        if (!packingSessionSeenGlobal.has(sessionKey)) {
          packingSessionSeenGlobal.add(sessionKey);
          totals.packing.sessions += 1;
          totals.packing.durationSec += durSec;
        }

        const names = splitWorkerNames([row.petugas_packing, row.petugas_packing_2], true);
        for (const workerName of names) {
          const w = getOrCreateWorker(workerName);
          w.packing.batches += 1;
          w.packing.panels += panels;
          w.packing.beratKg += beratKg;

          if (!packingSessionSeenWorker.has(workerName)) {
            packingSessionSeenWorker.set(workerName, new Set());
          }
          const seenSet = packingSessionSeenWorker.get(workerName)!;
          if (!seenSet.has(sessionKey)) {
            seenSet.add(sessionKey);
            w.packing.sessions += 1;
            w.packing.durationSec += durSec;
          }

          activities.push({
            id: `packing_${row.id}_${workerName}`,
            stage: "packing",
            stageLabel: "Packing",
            workerName,
            coWorkers: names.filter((n) => n !== workerName),
            tanggal: row.tanggal_packing || "",
            startTime: row.start_packing || "",
            finishTime: row.finish_packing || "",
            durationSec: durSec,
            nomorMc: row.nomor_mc || "-",
            designId: row.design_id || "-",
            potonganKe: Number(row.potongan_ke) || 0,
            pcsIndex: Number(row.pcs_index) || 1,
            panels,
            beratKg,
            sessionId: row.session_id || null,
            note: cleanKeteranganPacking || null,
          });
        }
      }

      // 5. Muat Barang / Pengiriman (filter by shipping.tanggalPengiriman)
      if (
        shipping.isShipped &&
        shipping.tanggalPengiriman &&
        shipping.tanggalPengiriman >= startDate &&
        shipping.tanggalPengiriman <= endDate
      ) {
        const sjKey = `${shipping.tanggalPengiriman}__${shipping.noSuratJalan || "NO_SJ"}__${
          shipping.shippedAt ? shipping.shippedAt.slice(0, 16) : row.id
        }`;
        const muatDurSec = resolveBatchDurationSec({
          elapsedSeconds: shipping.elapsedSecondsMuat,
          startTime: shipping.startMuat,
          finishTime: shipping.finishMuat,
        });

        totals.muat.batches += 1;
        totals.muat.panels += panels;
        totals.muat.beratKg += beratKg;
        if (!muatSjSeenGlobal.has(sjKey)) {
          muatSjSeenGlobal.add(sjKey);
          totals.muat.sessions += 1;
          totals.muat.durationSec += muatDurSec;
        }

        const names = splitWorkerNames([shipping.petugasInspeksi], true);
        for (const workerName of names) {
          const w = getOrCreateWorker(workerName);
          w.muat.batches += 1;
          w.muat.panels += panels;
          w.muat.beratKg += beratKg;

          if (!muatSjSeenWorker.has(workerName)) {
            muatSjSeenWorker.set(workerName, new Set());
          }
          const seenSet = muatSjSeenWorker.get(workerName)!;
          if (!seenSet.has(sjKey)) {
            seenSet.add(sjKey);
            w.muat.sessions += 1;
            w.muat.durationSec += muatDurSec;
          }

          activities.push({
            id: `muat_${row.id}_${workerName}`,
            stage: "muat",
            stageLabel: "Muat Barang",
            workerName,
            coWorkers: names.filter((n) => n !== workerName),
            tanggal: shipping.tanggalPengiriman,
            startTime: shipping.startMuat || "",
            finishTime: shipping.finishMuat || "",
            durationSec: muatDurSec,
            nomorMc: row.nomor_mc || "-",
            designId: row.design_id || "-",
            potonganKe: Number(row.potongan_ke) || 0,
            pcsIndex: Number(row.pcs_index) || 1,
            panels,
            beratKg,
            noSuratJalan: shipping.noSuratJalan || null,
            note: shipping.catatanPengiriman || shipping.petugasPengiriman || null,
          });
        }
      }
    }

    // Hitung total keseluruhan per petugas & urutkan (teraktif paling atas, standard team tetap tampil)
    const workers = Array.from(workersMap.values())
      .map((w) => {
        w.totalBatches =
          w.inspek.batches +
          w.mending.batches +
          w.final.batches +
          w.packing.batches +
          w.muat.batches;
        w.totalDurationSec =
          w.inspek.durationSec +
          w.mending.durationSec +
          w.final.durationSec +
          w.packing.durationSec +
          w.muat.durationSec;
        w.totalBeratKg =
          w.inspek.beratKg +
          w.final.beratKg +
          w.packing.beratKg +
          w.muat.beratKg;
        return w;
      })
      .sort((a, b) => {
        if (b.totalBatches !== a.totalBatches) return b.totalBatches - a.totalBatches;
        if (a.isStandardTeam !== b.isStandardTeam) return a.isStandardTeam ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    activities.sort((a, b) => {
      if (a.tanggal !== b.tanggal) return b.tanggal.localeCompare(a.tanggal);
      if (a.startTime !== b.startTime) return b.startTime.localeCompare(a.startTime);
      return b.potonganKe - a.potonganKe;
    });

    return {
      success: true,
      data: {
        startDate,
        endDate,
        machine,
        totals,
        workers,
        activities,
      },
    };
  } catch (err: any) {
    console.error("Exception in getGreigePerformanceReport:", err);
    return {
      success: false,
      error: err?.message || "Gagal memuat data kinerja tim Greige.",
    };
  }
}
