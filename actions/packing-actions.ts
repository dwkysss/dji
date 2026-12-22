"use server";

import { createClient, getAuthenticatedUser } from "@/lib/supabase/server";
import { getShiftDate } from "@/lib/shift-utils";
import { revalidatePath } from "next/cache";
import {
  parsePackingShippingMeta,
  buildKeteranganWithShippingMeta,
} from "@/lib/packing-shipping-utils";

const KNOWN_METER_MACHINES = new Set(["R11", "R12", "R13", "R16", "MC-01", "MC-02"]);

function isMeterMachineCode(nomorMc: string, hasMeterHeader = false): boolean {
  if (hasMeterHeader) return true;
  const code = String(nomorMc || "").trim().toUpperCase();
  if (!code) return false;
  return code.startsWith("T") || code.startsWith("MC-") || KNOWN_METER_MACHINES.has(code);
}

export interface PackingQueueItem {
  id: number; // final_inspection_batches ID
  nomor_mc: string;
  design_id: string;
  potongan_ke: number;
  pcs_index: number;
  tanggal_final: string;
  petugas_final: string;
  total_panel: number;
  final_grade_a: number;
  final_grade_b: number;
  final_grade_bs: number;
  berat_kain: number;
  is_meteran: boolean;
  keterangan_final?: string;
  created_at: string;
}

export interface PackingBatchRecord {
  id: string;
  session_id?: string | null;
  created_at: string;
  tanggal_packing: string;
  nomor_mc: string;
  design_id: string;
  potongan_ke: number;
  pcs_index: number;
  final_inspection_batch_id?: number | null;
  petugas_packing: string;
  petugas_packing_2?: string | null;
  start_packing: string;
  finish_packing: string;
  elapsed_seconds: number;
  pause_seconds: number;
  keterangan_packing?: string | null;
  status: string;
  // Metadata Pengiriman
  is_shipped?: boolean;
  tanggal_pengiriman?: string | null;
  petugas_inspeksi?: string | null;
  petugas_pengiriman?: string | null;
  no_surat_jalan?: string | null;
  catatan_pengiriman?: string | null;
  shipped_at?: string | null;
  start_muat?: string | null;
  finish_muat?: string | null;
  elapsed_seconds_muat?: number | null;
  clean_keterangan_packing?: string | null;
  // Diperkaya dari final_inspection_batches & production_headers
  total_panel?: number;
  final_grade_a?: number;
  final_grade_b?: number;
  final_grade_bs?: number;
  berat_kain?: number;
  is_meteran?: boolean;
  no_customer?: string | null;
  no_order_barang?: string | null;
}

export interface SavePackingSessionPayload {
  selected_items: Array<{
    final_inspection_batch_id?: number | null;
    nomor_mc: string;
    design_id: string;
    potongan_ke: number;
    pcs_index?: number;
  }>;
  tanggal_packing?: string;
  petugas_packing: string;
  petugas_packing_2?: string;
  start_packing: string;
  finish_packing: string;
  elapsed_seconds: number;
  pause_seconds?: number;
  keterangan_packing?: string;
}

/**
 * Mengambil daftar potongan yang telah lulus Final Inspek Mending dan siap untuk di-packing
 */
export async function getAvailablePackingQueue(): Promise<{
  success: boolean;
  data?: PackingQueueItem[];
  error?: string;
}> {
  try {
    const supabase = await createClient();

    // 1. Ambil semua data final_inspection_batches
    const { data: finalBatches, error: finalErr } = await supabase
      .from("final_inspection_batches")
      .select(`
        id,
        nomor_mc,
        design_id,
        potongan_ke,
        pcs_index,
        tanggal_final,
        petugas_final,
        total_panel,
        final_grade_a,
        final_grade_b,
        final_grade_bs,
        berat_kain,
        keterangan_final,
        created_at
      `)
      .order("created_at", { ascending: false });

    if (finalErr) {
      console.error("Error fetching final_inspection_batches:", finalErr);
      return { success: false, error: finalErr.message };
    }

    if (!finalBatches || finalBatches.length === 0) {
      return { success: true, data: [] };
    }

    // 2. Ambil data batch yang SUDAH selesai di-packing
    const { data: packedBatches, error: packedErr } = await supabase
      .from("packing_batches")
      .select("final_inspection_batch_id, nomor_mc, design_id, potongan_ke, pcs_index");

    if (packedErr) {
      console.error("Error fetching packing_batches:", packedErr);
      return { success: false, error: packedErr.message };
    }

    const packedFinalIds = new Set(
      (packedBatches || [])
        .map((p) => p.final_inspection_batch_id)
        .filter(Boolean)
    );

    const packedKeys = new Set(
      (packedBatches || []).map(
        (p) => `${p.nomor_mc}_${p.design_id}_${p.potongan_ke}_${p.pcs_index || 1}`
      )
    );

    // Filter yang belum pernah di-pack
    const pendingBatches = finalBatches.filter((b) => {
      if (b.id && packedFinalIds.has(b.id)) return false;
      const key = `${b.nomor_mc}_${b.design_id}_${b.potongan_ke}_${b.pcs_index || 1}`;
      if (packedKeys.has(key)) return false;
      return true;
    });

    if (pendingBatches.length === 0) {
      return { success: true, data: [] };
    }

    // 3. Ambil header meteran untuk menentukan jenis kain (Meteran / Panel) secara ringan
    const nomorMcs = Array.from(new Set(pendingBatches.map((b) => b.nomor_mc)));
    const { data: headerRows } = await supabase
      .from("production_headers")
      .select("nomor_mc, design_id, potongan_ke")
      .in("nomor_mc", nomorMcs)
      .eq("panel_no", "METERAN");

    const meteranKeys = new Set<string>();
    (headerRows || []).forEach((h) => {
      meteranKeys.add(`${h.nomor_mc}_${h.design_id}_${h.potongan_ke}`);
    });

    const queue: PackingQueueItem[] = pendingBatches.map((b) => {
      const isMeteran = isMeterMachineCode(
        b.nomor_mc,
        meteranKeys.has(`${b.nomor_mc}_${b.design_id}_${b.potongan_ke}`)
      );

      return {
        id: Number(b.id),
        nomor_mc: b.nomor_mc,
        design_id: b.design_id,
        potongan_ke: Number(b.potongan_ke),
        pcs_index: Number(b.pcs_index || 1),
        tanggal_final: b.tanggal_final || "",
        petugas_final: b.petugas_final || "-",
        total_panel: Number(b.total_panel || 0),
        final_grade_a: Number(b.final_grade_a || 0),
        final_grade_b: Number(b.final_grade_b || 0),
        final_grade_bs: Number(b.final_grade_bs || 0),
        berat_kain: Number(b.berat_kain || 0),
        is_meteran: isMeteran,
        keterangan_final: b.keterangan_final || "",
        created_at: b.created_at,
      };
    });

    return { success: true, data: queue };
  } catch (err: any) {
    console.error("Error in getAvailablePackingQueue:", err);
    return { success: false, error: err.message || "Gagal mengambil antrian packing" };
  }
}

/**
 * Menyimpan data SESI PACKING borongan/keseluruhan untuk beberapa potongan kain sekaligus
 */
export async function saveBatchPackingSession(
  payload: SavePackingSessionPayload
): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    if (!payload.selected_items || payload.selected_items.length === 0) {
      return { success: false, error: "Pilih minimal satu potongan kain yang telah di-pack!" };
    }

    if (!payload.petugas_packing || !payload.petugas_packing.trim()) {
      return { success: false, error: "Pilih atau masukkan nama Petugas Packing Utama!" };
    }

    const supabase = await createClient();

    // Cegah duplikasi jika potongan sudah sempat di-pack oleh perangkat/petugas lain
    const selectedFinalIds = payload.selected_items
      .map((item) => item.final_inspection_batch_id)
      .filter((id): id is number => Boolean(id));
    const selectedMcs = Array.from(new Set(payload.selected_items.map((item) => item.nomor_mc)));

    const { data: existingPacked } = await supabase
      .from("packing_batches")
      .select("final_inspection_batch_id, nomor_mc, design_id, potongan_ke, pcs_index")
      .in("nomor_mc", selectedMcs);

    if (existingPacked && existingPacked.length > 0) {
      const existingIdSet = new Set(
        existingPacked.map((e) => e.final_inspection_batch_id).filter(Boolean)
      );
      const existingKeySet = new Set(
        existingPacked.map((e) => `${e.nomor_mc}_${e.design_id}_${e.potongan_ke}_${e.pcs_index || 1}`)
      );

      const conflicts = payload.selected_items.filter((item) => {
        if (item.final_inspection_batch_id && selectedFinalIds.includes(item.final_inspection_batch_id) && existingIdSet.has(item.final_inspection_batch_id)) {
          return true;
        }
        return existingKeySet.has(
          `${item.nomor_mc}_${item.design_id}_${item.potongan_ke}_${item.pcs_index || 1}`
        );
      });

      if (conflicts.length > 0) {
        const conflictLabels = conflicts
          .slice(0, 3)
          .map((c) => `${c.nomor_mc} Ke-${c.potongan_ke}`)
          .join(", ");
        return {
          success: false,
          error: `Potongan ${conflictLabels} sudah tercatat selesai di-pack sebelumnya. Muat ulang antrian terlebih dahulu.`,
        };
      }
    }

    const sessionId = crypto.randomUUID();
    // Gunakan tanggal operasional pabrik (cut-off 07:10 WIB) bukan UTC
    const todayStr = payload.tanggal_packing || getShiftDate(new Date());

    const insertRows = payload.selected_items.map((item) => ({
      session_id: sessionId,
      final_inspection_batch_id: item.final_inspection_batch_id || null,
      nomor_mc: item.nomor_mc,
      design_id: item.design_id,
      potongan_ke: Number(item.potongan_ke),
      pcs_index: Number(item.pcs_index || 1),
      tanggal_packing: todayStr,
      petugas_packing: payload.petugas_packing.trim(),
      petugas_packing_2: payload.petugas_packing_2 ? payload.petugas_packing_2.trim() : null,
      start_packing: payload.start_packing,
      finish_packing: payload.finish_packing,
      elapsed_seconds: Number(payload.elapsed_seconds || 0),
      pause_seconds: Number(payload.pause_seconds || 0),
      keterangan_packing: payload.keterangan_packing ? payload.keterangan_packing.trim() : null,
      status: "COMPLETED",
    }));

    const { data, error } = await supabase
      .from("packing_batches")
      .insert(insertRows)
      .select();

    if (error) {
      console.error("Error inserting batch packing session:", error);
      return { success: false, error: error.message };
    }

    revalidatePath("/packing");
    revalidatePath("/packing/shipping");

    return { success: true, data };
  } catch (err: any) {
    console.error("Error in saveBatchPackingSession:", err);
    return { success: false, error: err.message || "Gagal menyimpan data sesi packing" };
  }
}

/**
 * Menyimpan data pengerjaan packing potongan tunggal (legacy support)
 */
export async function savePackingBatch(payload: {
  final_inspection_batch_id?: number | null;
  nomor_mc: string;
  design_id: string;
  potongan_ke: number;
  pcs_index?: number;
  tanggal_packing?: string;
  petugas_packing: string;
  petugas_packing_2?: string;
  start_packing: string;
  finish_packing: string;
  elapsed_seconds: number;
  pause_seconds?: number;
  keterangan_packing?: string;
}): Promise<{ success: boolean; data?: any; error?: string }> {
  return saveBatchPackingSession({
    selected_items: [
      {
        final_inspection_batch_id: payload.final_inspection_batch_id,
        nomor_mc: payload.nomor_mc,
        design_id: payload.design_id,
        potongan_ke: payload.potongan_ke,
        pcs_index: payload.pcs_index,
      },
    ],
    tanggal_packing: payload.tanggal_packing,
    petugas_packing: payload.petugas_packing,
    petugas_packing_2: payload.petugas_packing_2,
    start_packing: payload.start_packing,
    finish_packing: payload.finish_packing,
    elapsed_seconds: payload.elapsed_seconds,
    pause_seconds: payload.pause_seconds,
    keterangan_packing: payload.keterangan_packing,
  });
}

/**
 * Mengambil riwayat pengerjaan packing dengan filter
 */
export async function getPackingHistory(filters?: {
  tanggal?: string;
  nomor_mc?: string;
  potongan_ke?: string;
  petugas?: string;
}): Promise<{
  success: boolean;
  data?: PackingBatchRecord[];
  error?: string;
}> {
  try {
    const supabase = await createClient();

    let query = supabase
      .from("packing_batches")
      .select("*")
      .order("created_at", { ascending: false });

    if (filters?.tanggal) {
      query = query.eq("tanggal_packing", filters.tanggal);
    }
    if (filters?.nomor_mc) {
      query = query.eq("nomor_mc", filters.nomor_mc);
    }
    if (filters?.potongan_ke) {
      query = query.eq("potongan_ke", Number(filters.potongan_ke));
    }
    if (filters?.petugas) {
      query = query.or(
        `petugas_packing.ilike.%${filters.petugas}%,petugas_packing_2.ilike.%${filters.petugas}%`
      );
    }

    const { data, error } = await query;

    if (error) {
      console.error("Error fetching packing_history:", error);
      return { success: false, error: error.message };
    }

    const rows = (data || []) as PackingBatchRecord[];
    if (rows.length === 0) {
      return { success: true, data: [] };
    }

    // Perkaya detail panel, grade, & berat dari final_inspection_batches
    const finalIds = Array.from(
      new Set(rows.map((r) => r.final_inspection_batch_id).filter((id): id is number => Boolean(id)))
    );
    const nomorMcs = Array.from(new Set(rows.map((r) => r.nomor_mc)));

    const [finalRes, headerMetaRes] = await Promise.all([
      finalIds.length > 0
        ? supabase
            .from("final_inspection_batches")
            .select("id, total_panel, final_grade_a, final_grade_b, final_grade_bs, berat_kain")
            .in("id", finalIds)
        : Promise.resolve({ data: [] as any[] }),
      nomorMcs.length > 0
        ? supabase
            .from("production_headers")
            .select("nomor_mc, design_id, potongan_ke, panel_no, no_customer, no_order_barang")
            .in("nomor_mc", nomorMcs)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    const finalMap = new Map<number, any>();
    (finalRes.data || []).forEach((f: any) => {
      finalMap.set(Number(f.id), f);
    });

    const meterKeys = new Set<string>();
    const orderMetaMap = new Map<string, { no_customer: string | null; no_order_barang: string | null }>();
    (headerMetaRes.data || []).forEach((h: any) => {
      const k = `${h.nomor_mc}_${h.design_id}_${h.potongan_ke}`;
      if (String(h.panel_no || "").toUpperCase() === "METERAN") {
        meterKeys.add(k);
      }
      const existing = orderMetaMap.get(k);
      const cust = h.no_customer && String(h.no_customer).trim() !== "-" ? String(h.no_customer).trim() : null;
      const ord = h.no_order_barang && String(h.no_order_barang).trim() !== "-" ? String(h.no_order_barang).trim() : null;
      if (!existing) {
        orderMetaMap.set(k, { no_customer: cust, no_order_barang: ord });
      } else {
        if (!existing.no_customer && cust) existing.no_customer = cust;
        if (!existing.no_order_barang && ord) existing.no_order_barang = ord;
      }
    });

    const enriched = rows.map((r) => {
      const f = r.final_inspection_batch_id ? finalMap.get(Number(r.final_inspection_batch_id)) : null;
      const batchKey = `${r.nomor_mc}_${r.design_id}_${r.potongan_ke}`;
      const orderMeta = orderMetaMap.get(batchKey);
      const { cleanKeteranganPacking, shipping } = parsePackingShippingMeta(r);
      return {
        ...r,
        keterangan_packing: cleanKeteranganPacking || null,
        clean_keterangan_packing: cleanKeteranganPacking || null,
        is_shipped: shipping.isShipped,
        tanggal_pengiriman: shipping.tanggalPengiriman,
        petugas_inspeksi: shipping.petugasInspeksi,
        petugas_pengiriman: shipping.petugasPengiriman,
        no_surat_jalan: shipping.noSuratJalan,
        catatan_pengiriman: shipping.catatanPengiriman,
        shipped_at: shipping.shippedAt || null,
        start_muat: shipping.startMuat || null,
        finish_muat: shipping.finishMuat || null,
        elapsed_seconds_muat: shipping.elapsedSecondsMuat ?? null,
        total_panel: f ? Number(f.total_panel || 0) : undefined,
        final_grade_a: f ? Number(f.final_grade_a || 0) : undefined,
        final_grade_b: f ? Number(f.final_grade_b || 0) : undefined,
        final_grade_bs: f ? Number(f.final_grade_bs || 0) : undefined,
        berat_kain: f ? Number(f.berat_kain || 0) : undefined,
        is_meteran: isMeterMachineCode(r.nomor_mc, meterKeys.has(batchKey)),
        no_customer: orderMeta?.no_customer || null,
        no_order_barang: orderMeta?.no_order_barang || null,
      };
    });

    return { success: true, data: enriched };
  } catch (err: any) {
    console.error("Error in getPackingHistory:", err);
    return { success: false, error: err.message || "Gagal mengambil riwayat packing" };
  }
}

const PACKING_DELETE_ROLES = new Set(["admin", "superadmin", "manager", "kepala_shift"]);

async function assertCanDeletePacking(): Promise<{ allowed: boolean; error?: string }> {
  const { user, role } = await getAuthenticatedUser();
  if (!user) {
    return { allowed: false, error: "Sesi login tidak valid. Silakan login ulang." };
  }
  const effectiveRole = String(role || user.user_metadata?.role || "")
    .trim()
    .toLowerCase();
  if (!PACKING_DELETE_ROLES.has(effectiveRole)) {
    return {
      allowed: false,
      error: "Akses ditolak: Hanya Admin, Manager, atau Kepala Shift yang dapat menghapus data packing.",
    };
  }
  return { allowed: true };
}

/**
 * Menghapus data packing (membatalkan status pack 1 potongan)
 */
export async function deletePackingBatch(id: string): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const authCheck = await assertCanDeletePacking();
    if (!authCheck.allowed) {
      return { success: false, error: authCheck.error };
    }

    const supabase = await createClient();

    const { error } = await supabase
      .from("packing_batches")
      .delete()
      .eq("id", id);

    if (error) {
      console.error("Error deleting packing_batch:", error);
      return { success: false, error: error.message };
    }

    revalidatePath("/packing");
    revalidatePath("/packing/shipping");
    return { success: true };
  } catch (err: any) {
    console.error("Error in deletePackingBatch:", err);
    return { success: false, error: err.message || "Gagal menghapus data packing" };
  }
}

/**
 * Menghapus seluruh data dalam 1 sesi packing berdasarkan session_id
 */
export async function deletePackingSession(sessionId: string): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const authCheck = await assertCanDeletePacking();
    if (!authCheck.allowed) {
      return { success: false, error: authCheck.error };
    }

    if (!sessionId) {
      return { success: false, error: "Session ID tidak valid." };
    }
    const supabase = await createClient();

    const { error } = await supabase
      .from("packing_batches")
      .delete()
      .eq("session_id", sessionId);

    if (error) {
      console.error("Error deleting packing_session:", error);
      return { success: false, error: error.message };
    }

    revalidatePath("/packing");
    revalidatePath("/packing/shipping");
    return { success: true };
  } catch (err: any) {
    console.error("Error in deletePackingSession:", err);
    return { success: false, error: err.message || "Gagal menghapus sesi packing" };
  }
}

/**
 * Menandai potongan yang sudah selesai di-pack sebagai SUDAH DIKIRIM beserta tanggal pengiriman,
 * sekaligus memperbarui Laporan Potong Kain & Google Sheet.
 */
export async function markPackingBatchesShipped(params: {
  ids: string[];
  tanggalPengiriman: string;
  petugasInspeksi?: string;
  petugasPengiriman?: string;
  noSuratJalan?: string;
  catatanPengiriman?: string;
  startMuat?: string;
  finishMuat?: string;
  elapsedSecondsMuat?: number;
}): Promise<{ success: boolean; updatedCount?: number; error?: string }> {
  try {
    if (!params.ids || params.ids.length === 0) {
      return { success: false, error: "Pilih minimal satu potongan untuk ditandai sudah dikirim." };
    }
    const tgl = String(params.tanggalPengiriman || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) {
      return { success: false, error: "Format tanggal pengiriman tidak valid." };
    }
    if (!String(params.petugasInspeksi || "").trim()) {
      return { success: false, error: "Pilih minimal satu Petugas Angkut / Muat Barang terlebih dahulu." };
    }

    const supabase = await createClient();
    const { data: existingRows, error: fetchErr } = await supabase
      .from("packing_batches")
      .select("id, nomor_mc, potongan_ke, pcs_index, keterangan_packing")
      .in("id", params.ids);

    if (fetchErr) {
      return { success: false, error: fetchErr.message };
    }
    if (!existingRows || existingRows.length === 0) {
      return { success: false, error: "Data packing yang dipilih tidak ditemukan." };
    }

    const shippedAt = new Date().toISOString();
    let updatedCount = 0;

    for (const row of existingRows) {
      const { cleanKeteranganPacking } = parsePackingShippingMeta(row);
      const nextKeterangan = buildKeteranganWithShippingMeta(cleanKeteranganPacking, {
        tanggalPengiriman: tgl,
        petugasInspeksi: params.petugasInspeksi?.trim() || null,
        petugasPengiriman: params.petugasPengiriman?.trim() || null,
        noSuratJalan: params.noSuratJalan?.trim() || null,
        catatanPengiriman: params.catatanPengiriman?.trim() || null,
        shippedAt,
        startMuat: params.startMuat?.trim() || null,
        finishMuat: params.finishMuat?.trim() || null,
        elapsedSecondsMuat:
          params.elapsedSecondsMuat !== undefined && params.elapsedSecondsMuat > 0
            ? Math.floor(params.elapsedSecondsMuat)
            : null,
      });

      const { error: updErr } = await supabase
        .from("packing_batches")
        .update({
          status: "SHIPPED",
          keterangan_packing: nextKeterangan,
        })
        .eq("id", row.id);

      if (!updErr) {
        updatedCount++;
      }
    }

    revalidatePath("/packing");
    revalidatePath("/packing/shipping");
    revalidatePath("/reports/mending-potong");

    // Sinkronkan tanggal pengiriman ke Google Sheets (Laporan Potong Kain) secara non-blocking
    try {
      const { syncSinglePotongKainRowToGoogleSheet } = await import("@/actions/google-sheet-actions");
      await Promise.allSettled(
        existingRows.map((row: any) =>
          syncSinglePotongKainRowToGoogleSheet({
            machine: row.nomor_mc,
            potonganKe: row.potongan_ke,
            pcsIndex: row.pcs_index || 1,
            safeMode: false,
          })
        )
      );
    } catch (syncErr) {
      console.warn("[Packing Ship] Gagal trigger sync Google Sheet:", syncErr);
    }

    return { success: true, updatedCount };
  } catch (err: any) {
    console.error("Error in markPackingBatchesShipped:", err);
    return { success: false, error: err?.message || "Gagal menandai status pengiriman." };
  }
}

/**
 * Membatalkan status pengiriman sehingga potongan kembali ke daftar Siap Kirim
 */
export async function unmarkPackingBatchesShipped(ids: string[]): Promise<{
  success: boolean;
  updatedCount?: number;
  error?: string;
}> {
  try {
    if (!ids || ids.length === 0) {
      return { success: false, error: "Pilih minimal satu item." };
    }

    const supabase = await createClient();
    const { data: existingRows, error: fetchErr } = await supabase
      .from("packing_batches")
      .select("id, nomor_mc, potongan_ke, pcs_index, keterangan_packing")
      .in("id", ids);

    if (fetchErr) return { success: false, error: fetchErr.message };

    let updatedCount = 0;
    for (const row of existingRows || []) {
      const { cleanKeteranganPacking } = parsePackingShippingMeta(row);
      const nextKeterangan = buildKeteranganWithShippingMeta(cleanKeteranganPacking, null);
      const { error: updErr } = await supabase
        .from("packing_batches")
        .update({
          status: "COMPLETED",
          keterangan_packing: nextKeterangan,
        })
        .eq("id", row.id);

      if (!updErr) updatedCount++;
    }

    revalidatePath("/packing");
    revalidatePath("/packing/shipping");
    revalidatePath("/reports/mending-potong");

    try {
      const { syncSinglePotongKainRowToGoogleSheet } = await import("@/actions/google-sheet-actions");
      await Promise.allSettled(
        (existingRows || []).map((row: any) =>
          syncSinglePotongKainRowToGoogleSheet({
            machine: row.nomor_mc,
            potonganKe: row.potongan_ke,
            pcsIndex: row.pcs_index || 1,
            safeMode: false,
          })
        )
      );
    } catch {}

    return { success: true, updatedCount };
  } catch (err: any) {
    console.error("Error in unmarkPackingBatchesShipped:", err);
    return { success: false, error: err?.message || "Gagal membatalkan status pengiriman." };
  }
}
