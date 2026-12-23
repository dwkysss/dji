"use server";

import { createClient } from "@/lib/supabase/server";
import {
  syncSingleDailyInspectMendingRowToGoogleSheet,
  syncSinglePotongKainRowToGoogleSheet,
} from "@/actions/google-sheet-actions";

function parseTimeToSeconds(timeStr?: string | null): number | null {
  if (!timeStr) return null;
  const m = String(timeStr).trim().match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const s = m[3] ? parseInt(m[3], 10) : 0;
  if (isNaN(h) || isNaN(min) || isNaN(s)) return null;
  return h * 3600 + min * 60 + s;
}

function computeElapsedSeconds(
  startTime?: string | null,
  finishTime?: string | null,
  pauseSeconds: number = 0
): number | null {
  const s = parseTimeToSeconds(startTime);
  const f = parseTimeToSeconds(finishTime);
  if (s === null || f === null) return null;
  let diff = f - s;
  if (diff < 0) diff += 24 * 3600;
  return Math.max(0, diff - (Number(pauseSeconds) || 0));
}

function updateElapsedTagInNotes(notes: string | null | undefined, elapsedSec: number | null, pauseSec: number = 0): string {
  const cleanNotes = String(notes || "")
    .replace(/\[ELAPSED:\d+\]/gi, "")
    .replace(/\[PAUSE:\d+\]/gi, "")
    .trim();
  if (elapsedSec === null) return cleanNotes;
  const tags = `[ELAPSED:${elapsedSec}] [PAUSE:${Math.max(0, Number(pauseSec) || 0)}]`;
  return cleanNotes ? `${cleanNotes} ${tags}` : tags;
}

function normalizeTimeHMS(t?: string | null): string | null {
  if (!t || !String(t).trim()) return null;
  const m = String(t).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return String(t).trim();
  const hh = m[1].padStart(2, "0");
  const mm = m[2].padStart(2, "0");
  const ss = (m[3] || "00").padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export interface SheetSyncOutcome {
  attempted: boolean;
  dailyInspectMending: { success: boolean; skipped?: boolean; error?: string };
  potongKain: { success: boolean; skipped?: boolean; error?: string };
}

async function runSheetSyncForCut(
  nomor_mc: string,
  potongan_ke: number | string,
  pcs_index?: number | string
): Promise<SheetSyncOutcome> {
  const [dailyRes, potongRes] = await Promise.all([
    syncSingleDailyInspectMendingRowToGoogleSheet({
      machine: nomor_mc,
      potonganKe: potongan_ke,
      pcsIndex: pcs_index,
    }).catch((err: any) => ({ success: false, error: err?.message || "Gagal sync jurnal harian" })),
    syncSinglePotongKainRowToGoogleSheet({
      machine: nomor_mc,
      potonganKe: potongan_ke,
      pcsIndex: pcs_index,
      safeMode: false,
    }).catch((err: any) => ({ success: false, error: err?.message || "Gagal sync tab mesin" })),
  ]);

  return {
    attempted: true,
    dailyInspectMending: dailyRes,
    potongKain: potongRes,
  };
}

/**
 * Ambil seluruh data Inspect (QC), Mending, dan Final Inspek untuk 1 potongan kain
 * dikelompokkan per PCS agar Admin dapat mengoreksi metadata maupun grade per panel.
 */
export async function getGreigeCorrectionData(params: {
  nomor_mc: string;
  potongan_ke: number | string;
}) {
  try {
    const mc = String(params.nomor_mc || "").trim().toUpperCase();
    const potNum = parseInt(String(params.potongan_ke || "").replace(/\D/g, ""), 10);
    if (!mc || isNaN(potNum)) {
      return { success: false, error: "Nomor mesin dan nomor potongan wajib diisi." };
    }

    const supabase = await createClient();

    const [qcRes, mendingRes, finalRes] = await Promise.all([
      supabase
        .from("qc_inspection_batches")
        .select(`
          *,
          items:qc_inspection_items (
            id,
            production_detail_id,
            final_inspection_id,
            production_details (
              id, pcs_index, status_inspeksi, final_inspection_id, jml_hasil_produksi,
              kategori_masalah, detail_masalah, keterangan_cacat, meter_kain, is_deleted,
              production_headers (panel_no, tgl, design_id)
            )
          )
        `)
        .eq("nomor_mc", mc)
        .eq("potongan_ke", potNum)
        .order("pcs_index", { ascending: true }),
      supabase
        .from("mending_batches")
        .select(`
          *,
          items:mending_items (
            id,
            production_detail_id,
            hasil_mending,
            production_details (
              id, pcs_index, status_mending, jml_hasil_produksi,
              kategori_masalah, detail_masalah, keterangan_cacat, meter_kain, is_deleted,
              production_headers (panel_no, tgl, design_id)
            )
          )
        `)
        .eq("nomor_mc", mc)
        .eq("potongan_ke", potNum)
        .order("pcs_index", { ascending: true }),
      supabase
        .from("final_inspection_batches")
        .select(`
          *,
          items:final_inspection_items (
            id,
            production_detail_id,
            hasil_final,
            production_details (
              id, pcs_index, status_final_mending, jml_hasil_produksi,
              kategori_masalah, detail_masalah, keterangan_cacat, meter_kain, is_deleted,
              production_headers (panel_no, tgl, design_id)
            )
          )
        `)
        .eq("nomor_mc", mc)
        .eq("potongan_ke", potNum)
        .order("pcs_index", { ascending: true }),
    ]);

    if (qcRes.error) return { success: false, error: `Gagal memuat data QC: ${qcRes.error.message}` };
    if (mendingRes.error) return { success: false, error: `Gagal memuat data Mending: ${mendingRes.error.message}` };
    if (finalRes.error) return { success: false, error: `Gagal memuat data Final: ${finalRes.error.message}` };

    const sortItems = (items: any[] = []) => {
      return [...items].sort((a, b) => {
        const pA = String(a?.production_details?.production_headers?.panel_no || "").toUpperCase();
        const pB = String(b?.production_details?.production_headers?.panel_no || "").toUpperCase();
        if (pA.includes("AWAL") && !pB.includes("AWAL")) return -1;
        if (!pA.includes("AWAL") && pB.includes("AWAL")) return 1;
        if (pA.includes("AKHIR") && !pB.includes("AKHIR")) return 1;
        if (!pA.includes("AKHIR") && pB.includes("AKHIR")) return -1;
        if (pA === "METERAN" && pB === "METERAN") {
          return parseFloat(a?.production_details?.meter_kain || 0) - parseFloat(b?.production_details?.meter_kain || 0);
        }
        return (parseInt(pA, 10) || 0) - (parseInt(pB, 10) || 0);
      });
    };

    const pcsMap = new Map<
      number,
      {
        pcs_index: number;
        design_id: string;
        qcBatch: any | null;
        mendingBatch: any | null;
        finalBatch: any | null;
      }
    >();

    const ensurePcs = (pcsIdx: number, designId?: string) => {
      const idx = Number(pcsIdx) || 1;
      if (!pcsMap.has(idx)) {
        pcsMap.set(idx, {
          pcs_index: idx,
          design_id: designId || "",
          qcBatch: null,
          mendingBatch: null,
          finalBatch: null,
        });
      }
      const entry = pcsMap.get(idx)!;
      if (!entry.design_id && designId) entry.design_id = designId;
      return entry;
    };

    for (const qb of qcRes.data || []) {
      const e = ensurePcs(qb.pcs_index, qb.design_id);
      e.qcBatch = { ...qb, items: sortItems(qb.items) };
    }
    for (const mb of mendingRes.data || []) {
      const e = ensurePcs(mb.pcs_index, mb.design_id);
      e.mendingBatch = { ...mb, items: sortItems(mb.items) };
    }
    for (const fb of finalRes.data || []) {
      const e = ensurePcs(fb.pcs_index, fb.design_id);
      e.finalBatch = { ...fb, items: sortItems(fb.items) };
    }

    const pcsList = Array.from(pcsMap.values()).sort((a, b) => a.pcs_index - b.pcs_index);

    return {
      success: true,
      nomor_mc: mc,
      potongan_ke: potNum,
      pcsList,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || "Gagal memuat data koreksi greige." };
  }
}

/**
 * Simpan Koreksi Batch Inspeksi QC + sinkronisasi otomatis ke Google Sheets
 */
export async function updateQcBatchCorrection(params: {
  batchId: string;
  nomor_mc: string;
  potongan_ke: number | string;
  pcs_index: number;
  tanggal_inspeksi: string;
  petugas_inspeksi: string;
  petugas_inspeksi_2?: string | null;
  petugas_inspeksi_3?: string | null;
  start_inspect?: string | null;
  finish_inspect?: string | null;
  berat_kain?: number | string | null;
  pause_seconds?: number;
  keterangan_qc?: string | null;
  items: { itemId: string; detailId: string; finalInspectionId: number }[];
  syncToSheet?: boolean;
}) {
  try {
    const supabase = await createClient();
    const startHms = normalizeTimeHMS(params.start_inspect);
    const finishHms = normalizeTimeHMS(params.finish_inspect);
    const pauseSec = Number(params.pause_seconds) || 0;
    const elapsedSec = computeElapsedSeconds(startHms, finishHms, pauseSec);

    // Hitung ulang rekap Ceklis / Silang dari item
    let ceklis = 0;
    let silang = 0;
    for (const it of params.items) {
      if (it.finalInspectionId === 1) ceklis++;
      else if (it.finalInspectionId === 3) silang++;
    }

    const parsedBerat =
      params.berat_kain !== null && params.berat_kain !== undefined && String(params.berat_kain).trim() !== ""
        ? parseFloat(String(params.berat_kain).replace(",", "."))
        : null;

    const updatePayload: Record<string, any> = {
      tanggal_inspeksi: params.tanggal_inspeksi,
      petugas_inspeksi: params.petugas_inspeksi.trim(),
      petugas_inspeksi_2: params.petugas_inspeksi_2?.trim() || null,
      petugas_inspeksi_3: params.petugas_inspeksi_3?.trim() || null,
      start_inspect: startHms,
      finish_inspect: finishHms,
      berat_kain: parsedBerat !== null && !isNaN(parsedBerat) ? parsedBerat : null,
      inspeksi_ceklis: ceklis,
      inspeksi_silang: silang,
    };
    if (elapsedSec !== null) {
      updatePayload.elapsed_seconds = elapsedSec;
    }

    const { error: batchErr } = await supabase
      .from("qc_inspection_batches")
      .update(updatePayload)
      .eq("id", params.batchId);

    if (batchErr) {
      return { success: false, error: `Gagal update batch QC: ${batchErr.message}` };
    }

    // Update status per panel pada qc_inspection_items & production_details
    if (params.items.length > 0) {
      const statusLabel = (id: number) => (id === 1 ? "Ceklis" : id === 3 ? "Silang" : id === 4 ? "BS" : "Ceklis");
      await Promise.all(
        params.items.map(async (it) => {
          const st = statusLabel(it.finalInspectionId);
          await Promise.all([
            supabase
              .from("qc_inspection_items")
              .update({ final_inspection_id: it.finalInspectionId })
              .eq("id", it.itemId),
            supabase
              .from("production_details")
              .update({ status_inspeksi: st, final_inspection_id: it.finalInspectionId })
              .eq("id", it.detailId),
          ]);
        })
      );
    }

    const sheetSync =
      params.syncToSheet !== false
        ? await runSheetSyncForCut(params.nomor_mc, params.potongan_ke, params.pcs_index)
        : undefined;

    return { success: true, elapsed_seconds: elapsedSec, sheetSync };
  } catch (err: any) {
    return { success: false, error: err?.message || "Gagal menyimpan koreksi Inspeksi QC." };
  }
}

/**
 * Simpan Koreksi Batch Mending + sinkronisasi otomatis ke Google Sheets
 */
export async function updateMendingBatchCorrection(params: {
  batchId: string;
  nomor_mc: string;
  potongan_ke: number | string;
  pcs_index: number;
  tanggal_mending: string;
  petugas_mending: string;
  start_mending?: string | null;
  finish_mending?: string | null;
  pause_seconds?: number;
  keterangan_mending?: string | null;
  items: { itemId: string; detailId: string; grade: string }[];
  syncToSheet?: boolean;
}) {
  try {
    const supabase = await createClient();
    const startHms = normalizeTimeHMS(params.start_mending);
    const finishHms = normalizeTimeHMS(params.finish_mending);
    const pauseSec = Number(params.pause_seconds) || 0;
    const elapsedSec = computeElapsedSeconds(startHms, finishHms, pauseSec);

    let gradeA = 0;
    let gradeB = 0;
    let gradeBs = 0;
    for (const it of params.items) {
      const g = it.grade.toUpperCase();
      if (g === "A") gradeA++;
      else if (g === "B") gradeB++;
      else if (g === "BS") gradeBs++;
    }

    const updatePayload: Record<string, any> = {
      tanggal_mending: params.tanggal_mending,
      petugas_mending: params.petugas_mending.trim(),
      start_mending: startHms,
      finish_mending: finishHms,
      mending_grade_a: gradeA,
      mending_grade_b: gradeB,
      mending_grade_bs: gradeBs,
      keterangan_mending: updateElapsedTagInNotes(params.keterangan_mending, elapsedSec, pauseSec),
    };
    if (elapsedSec !== null) {
      updatePayload.elapsed_seconds = elapsedSec;
    }

    const { error: batchErr } = await supabase
      .from("mending_batches")
      .update(updatePayload)
      .eq("id", params.batchId);

    if (batchErr) {
      return { success: false, error: `Gagal update batch Mending: ${batchErr.message}` };
    }

    if (params.items.length > 0) {
      await Promise.all(
        params.items.map(async (it) => {
          const g = it.grade.toUpperCase();
          await Promise.all([
            supabase.from("mending_items").update({ hasil_mending: g }).eq("id", it.itemId),
            supabase.from("production_details").update({ status_mending: g }).eq("id", it.detailId),
          ]);
        })
      );
    }

    const sheetSync =
      params.syncToSheet !== false
        ? await runSheetSyncForCut(params.nomor_mc, params.potongan_ke, params.pcs_index)
        : undefined;

    return { success: true, elapsed_seconds: elapsedSec, sheetSync };
  } catch (err: any) {
    return { success: false, error: err?.message || "Gagal menyimpan koreksi Mending." };
  }
}

/**
 * Simpan Koreksi Batch Final Inspek + sinkronisasi otomatis ke Google Sheets
 */
export async function updateFinalBatchCorrection(params: {
  batchId: string;
  nomor_mc: string;
  potongan_ke: number | string;
  pcs_index: number;
  tanggal_final: string;
  petugas_final: string;
  petugas_final_2?: string | null;
  petugas_final_3?: string | null;
  start_final?: string | null;
  finish_final?: string | null;
  pause_seconds?: number;
  keterangan_final?: string | null;
  items: { itemId: string; detailId: string; grade: string }[];
  syncToSheet?: boolean;
}) {
  try {
    const supabase = await createClient();
    const startHms = normalizeTimeHMS(params.start_final);
    const finishHms = normalizeTimeHMS(params.finish_final);
    const pauseSec = Number(params.pause_seconds) || 0;
    const elapsedSec = computeElapsedSeconds(startHms, finishHms, pauseSec);

    let gradeA = 0;
    let gradeB = 0;
    let gradeBs = 0;
    for (const it of params.items) {
      const g = it.grade.toUpperCase();
      if (g === "A") gradeA++;
      else if (g === "B") gradeB++;
      else if (g === "BS") gradeBs++;
    }

    const updatePayload: Record<string, any> = {
      tanggal_final: params.tanggal_final,
      petugas_final: params.petugas_final.trim(),
      petugas_final_2: params.petugas_final_2?.trim() || null,
      petugas_final_3: params.petugas_final_3?.trim() || null,
      start_final: startHms,
      finish_final: finishHms,
      final_grade_a: gradeA,
      final_grade_b: gradeB,
      final_grade_bs: gradeBs,
      keterangan_final: updateElapsedTagInNotes(params.keterangan_final, elapsedSec, pauseSec),
    };
    if (elapsedSec !== null) {
      updatePayload.elapsed_seconds = elapsedSec;
    }

    const { error: batchErr } = await supabase
      .from("final_inspection_batches")
      .update(updatePayload)
      .eq("id", params.batchId);

    if (batchErr) {
      return { success: false, error: `Gagal update batch Final Inspek: ${batchErr.message}` };
    }

    if (params.items.length > 0) {
      await Promise.all(
        params.items.map(async (it) => {
          const g = it.grade.toUpperCase();
          await Promise.all([
            supabase.from("final_inspection_items").update({ hasil_final: g }).eq("id", it.itemId),
            supabase.from("production_details").update({ status_final_mending: g }).eq("id", it.detailId),
          ]);
        })
      );
    }

    const sheetSync =
      params.syncToSheet !== false
        ? await runSheetSyncForCut(params.nomor_mc, params.potongan_ke, params.pcs_index)
        : undefined;

    return { success: true, elapsed_seconds: elapsedSec, sheetSync };
  } catch (err: any) {
    return { success: false, error: err?.message || "Gagal menyimpan koreksi Final Inspek." };
  }
}
