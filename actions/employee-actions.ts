"use server";

import { createClient, createAdminClient } from "@/lib/supabase/server";
import { productionFormSchema, ProductionFormInput } from "@/lib/schemas";
import { revalidatePath } from "next/cache";
import { getShiftDate, parseAsWibDate, getJakartaDateTimeString, getRemainingShiftSeconds, normalizeGroupId } from "@/lib/shift-utils";

// Helper untuk menghasilkan ID acak 8 karakter seperti di Excel (misal: e78cbacd)
function generateExcelStyleId(): string {
  const chars = "abcdef0123456789";
  let result = "";
  for (let i = 0; i < 8; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

function expandBlockNumbers(blokInput?: string | null): string[] {
  if (!blokInput || typeof blokInput !== "string") return [];
  const parts = blokInput.split(",").map(p => p.trim()).filter(Boolean);
  const blocks: string[] = [];

  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (!isNaN(start) && !isNaN(end) && start <= end && end - start <= 100) {
        for (let b = start; b <= end; b++) {
          blocks.push(String(b));
        }
        continue;
      }
    }
    const numMatch = part.match(/\d+/);
    if (numMatch) {
      blocks.push(numMatch[0]);
    } else if (part) {
      blocks.push(part);
    }
  }

  return Array.from(new Set(blocks));
}

function parseMeterNumber(val: any): number {
  if (val === null || val === undefined) return 0;
  const str = String(val).trim();
  if (!str) return 0;
  const parts = str.split(",");
  let maxVal = 0;
  for (const part of parts) {
    let raw = part.includes(":") ? part.split(":").slice(1).join(":") : part;
    raw = raw.replace(/PCS\s*\d+/gi, "");
    if (raw.includes("-")) {
      const rangeParts = raw.split("-");
      raw = rangeParts[rangeParts.length - 1];
    }
    const clean = raw.replace(/[^0-9.]/g, "");
    const v = parseFloat(clean);
    if (!isNaN(v)) maxVal = Math.max(maxVal, v);
  }
  return maxVal;
}

// Concurrency lock in-flight inserts
const inFlightPanelInserts = new Map<string, Promise<{ success: boolean; productionId?: string; error?: string }>>();

export async function createProductionReport(
  inputData: ProductionFormInput,
): Promise<{
  success: boolean;
  productionId?: string;
  error?: string;
}> {
  // Concurrency guard: jika ada request sync paralel untuk panel yang sama saat sinyal lag, tunggu request pertama
  const rawPot = inputData.potonganKe ? parseInt(String(inputData.potonganKe)) : null;
  const isBsCheck = inputData.isPanelGagal || (Array.isArray(inputData.pcsData) && inputData.pcsData.some((p: any) => p.isBs));
  const panelLockKey = (!isBsCheck && !inputData.tanggalPotong && inputData.panelNo && inputData.nomorMc && rawPot)
    ? `${String(inputData.nomorMc).toUpperCase()}_${rawPot}_${inputData.panelNo}_${inputData.operatorId || "all"}`
    : null;

  if (panelLockKey && inFlightPanelInserts.has(panelLockKey)) {
    console.log(`[RACE PREVENTION] Concurrent in-flight insert detected for ${panelLockKey}, awaiting existing promise...`);
    return await inFlightPanelInserts.get(panelLockKey)!;
  }

  const runReportCreation = async () => {
    try {
    // 1. Validasi data input secara server-side menggunakan Zod
    const validated = productionFormSchema.parse(inputData);

    // Gunakan waktu asli submittedAt dari client (saat operator submit di mesin/lokal)
    // agar sinkronisasi terlambat akibat lag tidak mengubah jam atau shift operasional kerja
    const recordTime = validated.submittedAt ? parseAsWibDate(validated.submittedAt) : new Date();
    const tanggalJam = getJakartaDateTimeString(recordTime);
    const tgl = getShiftDate(recordTime);

    const operatorIdNum =
      validated.operatorId && !isNaN(parseInt(validated.operatorId))
        ? parseInt(validated.operatorId)
        : null;
    const groupIdNum = validated.groupId ? parseInt(validated.groupId) : null;
    const designIdNum = validated.designId
      ? parseInt(validated.designId)
      : null;

    const rpmNum = validated.rpm ? parseInt(validated.rpm) : null;
    const potonganKeNum = validated.potonganKe
      ? parseInt(validated.potonganKe)
      : null;
    const statusInspeksiBool = null;
    const photoUrls = {
      before: validated.fotoBefore || null,
      after: validated.fotoAfter || null,
    };

    // 1. Siapkan data untuk Tabel Header
    const headerId = generateExcelStyleId();
    const panelNoNum = validated.panelNo ? parseInt(validated.panelNo) : null;
    const pcsTarget = validated.pcsData?.length || 0;

    let totalDowntimeNum = validated.totalDowntime
      ? parseInt(validated.totalDowntime)
      : 0;
    if (validated.downtimeEvents && validated.downtimeEvents.length > 0) {
      totalDowntimeNum = validated.downtimeEvents.reduce(
        (acc, curr) => acc + (curr.durasiDetik || 0),
        0,
      );
    }

    const headerData = {
      id: headerId,
      tgl,
      tanggal_jam: tanggalJam,
      operator_id: operatorIdNum,
      group_id: normalizeGroupId(validated.groupId),
      design_id: validated.designId,
      nomor_mc: validated.nomorMc || null,
      status_matching: validated.statusMatching,
      course: validated.course || null,
      rpm: validated.rpm ? parseInt(validated.rpm) : null,
      potongan_ke: validated.potonganKe ? parseInt(validated.potonganKe) : null,
      panel_no: validated.panelNo
        ? validated.isPanelGagal
          ? `${validated.panelNo} (BS)`
          : validated.panelNo
        : null,
      pcs: pcsTarget,
      tanggal_potong: validated.tanggalPotong || null,
      pick: validated.pick || null,
      no_order_barang: validated.noOrderBarang || null,
      no_customer: validated.noCustomer || null,
      jenis_benang_dasar: validated.jenisBenangDasar || null,
      liner: validated.liner || null,
      heavy: validated.heavy || null,
      shadow: validated.shadow || null,
      pinggiran: validated.pinggiran || null,
      foto_before: photoUrls.before,
      foto_after: photoUrls.after,
      total_downtime_detik: totalDowntimeNum,
      idempotency_key: validated.idempotencyKey || null,
      created_by_name: validated.created_by_name || null,
      pic: validated.pic || null,
      downtime_events:
        validated.downtimeEvents && validated.downtimeEvents.length > 0
          ? JSON.stringify(validated.downtimeEvents)
          : null,
      operator_backup: validated.operatorBackup || null,
    };

    // 2. Siapkan Data Details & Defects
    const pcsDataToProcess = validated.pcsData || [];

    const downtimeRecordsData: any[] = [];
    if (validated.downtimeEvents && validated.downtimeEvents.length > 0) {
      validated.downtimeEvents.forEach((dt: any) => {
        if (dt.isSubmitted) return; // Abaikan karena sudah dikirim langsung via auto-submit mekanik
        
        if (dt.problems && Array.isArray(dt.problems)) {
          dt.problems.forEach((p: any) => {
            downtimeRecordsData.push({
              header_id: headerId,
              kategori: p.kategori || dt.kategori,
              detail: p.details ? (Array.isArray(p.details) ? p.details.join(", ") : p.details) : dt.detail,
              durasi_detik: dt.durasiDetik || 0,
              blok: p.blok || dt.blok || null,
              dikerjakan_oleh: dt.dikerjakanOleh || null
            });
          });
        } else if (dt.kategori) {
          downtimeRecordsData.push({
            header_id: headerId,
            kategori: dt.kategori,
            detail: dt.detail,
            durasi_detik: dt.durasiDetik || 0,
            blok: dt.blok || null,
            dikerjakan_oleh: dt.dikerjakanOleh || null
          });
        }
      });
    }

    const productionDefectsData: any[] = [];

    const detailData = pcsDataToProcess.map((pcsItem, idx) => {
      const detailId = generateExcelStyleId() + "-" + idx;
      const isBsForce = validated.isPanelGagal || pcsItem.isBs;
      const jmlHasilNum = isBsForce ? 0 : (pcsItem.jmlHasilProduksi
        ? parseInt(pcsItem.jmlHasilProduksi)
        : null);
      const pcsIndexStr = pcsItem.pcsIndex || (idx + 1).toString();
      const pcsIndexNum = parseInt(pcsIndexStr);

      // Filter event khusus untuk PCS ini atau "Semua", DAN abaikan downtime Mekanik agar tidak masuk ke cacat Panel
      const matchedEvents = validated.downtimeEvents
        ? validated.downtimeEvents.filter(
          (e) =>
            (!e.dikerjakanOleh || !e.dikerjakanOleh.startsWith("Mekanik")) &&
            (!e.pcsKe ||
              e.pcsKe === "Semua" ||
              (Array.isArray(e.pcsKe)
                ? e.pcsKe.map((x: string) => String(x).trim())
                : String(e.pcsKe).split(",").map((x: string) => x.trim())
              ).includes(pcsIndexStr)),
        )
        : [];

      let kategoriStr = null;
      let detailStr = null;
      let blokStr = null;
      let indikatorStop = false;

      if (matchedEvents.length > 0) {
        const allCats = new Set<string>();
        const allDetails = new Set<string>();
        const allBloks = new Set<string>();

        matchedEvents.forEach((e: any) => {
          if (e.problems && Array.isArray(e.problems)) {
            e.problems.forEach((p: any) => {
              if (p.kategori) allCats.add(p.kategori);
              if (p.blok) allBloks.add(`Blok ${p.blok}`);
              if (p.details && Array.isArray(p.details)) {
                p.details.forEach((d: string) => {
                  allDetails.add(d);
                  
                  const expanded = expandBlockNumbers(p.blok);
                  if (expanded.length > 0) {
                    expanded.forEach(b => {
                      productionDefectsData.push({
                        production_detail_id: detailId,
                        kategori: p.kategori,
                        detail: d,
                        meter: null,
                        blok: b
                      });
                    });
                  } else {
                    productionDefectsData.push({
                      production_detail_id: detailId,
                      kategori: p.kategori,
                      detail: d,
                      meter: null,
                      blok: p.blok || null
                    });
                  }
                });
              } else if (p.kategori) {
                const expanded = expandBlockNumbers(p.blok);
                if (expanded.length > 0) {
                  expanded.forEach(b => {
                    productionDefectsData.push({
                      production_detail_id: detailId,
                      kategori: p.kategori,
                      detail: null,
                      meter: null,
                      blok: b
                    });
                  });
                } else {
                  productionDefectsData.push({
                    production_detail_id: detailId,
                    kategori: p.kategori,
                    detail: null,
                    meter: null,
                    blok: p.blok || null
                  });
                }
              }
            });
          } else if (e.kategori) {
            allCats.add(e.kategori);
            if (e.detail) allDetails.add(e.detail);
            if (e.blok) allBloks.add(`Blok ${e.blok}`);

            const expanded = expandBlockNumbers(e.blok);
            if (expanded.length > 0) {
              expanded.forEach(b => {
                productionDefectsData.push({
                  production_detail_id: detailId,
                  kategori: e.kategori,
                  detail: e.detail || null,
                  meter: null,
                  blok: b
                });
              });
            } else {
              productionDefectsData.push({
                production_detail_id: detailId,
                kategori: e.kategori,
                detail: e.detail || null,
                meter: null,
                blok: e.blok || null
              });
            }
          }
        });

        kategoriStr = Array.from(allCats).join(", ");
        detailStr = Array.from(allDetails).join(", ");
        blokStr = Array.from(allBloks).join(", ");
        indikatorStop = true;
      }

      if (isBsForce) {
        kategoriStr = "X";
      }

      let keteranganStr: string | null = null;
      if (blokStr) {
        keteranganStr = blokStr;
      }
      if (validated.jenisLaporan === "Mulai Istirahat") {
        keteranganStr = keteranganStr ? keteranganStr + " [SEBELUM ISTIRAHAT]" : "[SEBELUM ISTIRAHAT]";
      }
      if (validated.jenisLaporan === "Selesai Istirahat" || validated.jenisLaporan?.startsWith("Istirahat")) {
        keteranganStr = keteranganStr ? keteranganStr + " [LAPORAN ISTIRAHAT]" : "[LAPORAN ISTIRAHAT]";
      }

      return {
        id: detailId,
        header_id: headerId,
        pcs_index: pcsIndexNum,
        jml_hasil_produksi: jmlHasilNum,
        indikator_stop: indikatorStop,
        kategori_masalah: kategoriStr,
        detail_masalah: detailStr,
        spesifik_masalah: null,
        keterangan_cacat: keteranganStr,
        meter_kain: pcsItem.meterKain || null,
      };
    });

    // 3. Coba simpan ke database Supabase jika terkonfigurasi
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (
      supabaseUrl &&
      supabaseAnonKey &&
      supabaseAnonKey !== "your_supabase_anon_key_here"
    ) {
      try {
        const supabase = await createClient();

        // Ambil nama penanggung jawab berdasarkan akun login
        try {
          if (validated.created_by_name) {
            headerData.created_by_name = validated.created_by_name;
          } else {
            const {
              data: { user },
            } = await supabase.auth.getUser();
            if (user) {
              const adminSupabase = await createAdminClient();
              const { data: profile } = await adminSupabase
                .from("user_profiles")
                .select("full_name")
                .eq("id", user.id)
                .single();
              if (profile) {
                headerData.created_by_name = profile.full_name;
              }
            }
          }
        } catch (err) {
          console.error("Gagal mendapatkan PIC nama:", err);
        }

        const isCutOnlySubmit =
          !!validated.tanggalPotong &&
          (!validated.panelNo ||
            validated.panelNo.trim() === "" ||
            validated.panelNo.toUpperCase() === "POTONG KAIN");

        if (isCutOnlySubmit) {
          if (!validated.nomorMc || !potonganKeNum) {
            return {
              success: false,
              error: "Mesin dan Potongan wajib diisi untuk potong kain.",
            };
          }

          const { data: previousHeaders, error: previousHeadersError } =
            await supabase
              .from("production_headers")
              .select("*, production_details(*)")
              .eq("nomor_mc", validated.nomorMc)
              .eq("potongan_ke", potonganKeNum);

          if (previousHeadersError) {
            throw new Error(
              "Gagal mencari data panel untuk potong kain: " +
              previousHeadersError.message,
            );
          }

          if (!previousHeaders || previousHeaders.length === 0) {
            return {
              success: false,
              error: `Belum ada data panel untuk Mesin ${validated.nomorMc} Potongan ${potonganKeNum}. Potong kain hanya bisa update data yang sudah ada.`,
            };
          }

          const { error: cutUpdateError } = await supabase
            .from("production_headers")
            .update({ tanggal_potong: validated.tanggalPotong })
            .eq("nomor_mc", validated.nomorMc)
            .eq("potongan_ke", potonganKeNum);

          if (cutUpdateError) {
            throw new Error(
              "Gagal menyimpan tanggal potong: " + cutUpdateError.message,
            );
          }

          // Pastikan BS AKHIR juga dibuat untuk potongan ini jika belum ada
          const hasBsAkhir = previousHeaders.some(
            (h: any) => String(h.panel_no || "").trim().toUpperCase() === "BS AKHIR"
          );

          if (!hasBsAkhir) {
            const lastPrev = previousHeaders[previousHeaders.length - 1];
            const pcsCount = lastPrev.production_details?.length || lastPrev.pcs || 1;
            const bsAkhirHeaderId = generateExcelStyleId();
            const bsAkhirHeader = {
              ...lastPrev,
              id: bsAkhirHeaderId,
              tgl: validated.tanggalPotong || lastPrev.tgl,
              tanggal_jam: `${validated.tanggalPotong || lastPrev.tgl} 23:59:59`,
              panel_no: "BS AKHIR",
              pcs: pcsCount,
              tanggal_potong: validated.tanggalPotong,
              total_downtime_detik: 0,
              downtime_events: null,
              idempotency_key: null,
            };
            delete (bsAkhirHeader as any).production_details;

            const bsAkhirDetails = Array.from({ length: pcsCount }).map((_, idx) => ({
              id: generateExcelStyleId() + "-bs-akhir-cut-" + idx,
              header_id: bsAkhirHeaderId,
              pcs_index: idx + 1,
              jml_hasil_produksi: 0,
              indikator_stop: false,
              kategori_masalah: "BS",
              detail_masalah: "Sisa Akhir Potongan",
              spesifik_masalah: null,
              keterangan_cacat: "Sisa Akhir Potongan",
              meter_kain: null,
              status_inspeksi: "BS",
            }));

            await supabase.from("production_headers").insert(bsAkhirHeader);
            await supabase.from("production_details").insert(bsAkhirDetails as any);
          }

          // Auto-archive PDF Riwayat Input per potongan ke Google Drive (non-blocking)
          try {
            const { triggerAutoArchivePdfToDrive } = await import("@/actions/drive-pdf-actions");
            await triggerAutoArchivePdfToDrive({
              nomorMc: validated.nomorMc,
              potonganKe: potonganKeNum,
            });
          } catch {}

          const sheetUrl =
            process.env.GOOGLE_SHEET_URL ||
            process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL;
          if (sheetUrl) {
            type CutSheetHeader = {
              id?: string | null;
              production_details?: { pcs_index?: string | number | null }[];
            };
            const massPayload: {
              id_header: string;
              pcs_index: string | number;
              tanggal_potong: string;
            }[] = [];

            for (const h of previousHeaders as CutSheetHeader[]) {
              const details = h.production_details || [];
              for (const detail of details) {
                massPayload.push({
                  id_header: h.id || "",
                  pcs_index: detail.pcs_index || "",
                  tanggal_potong: validated.tanggalPotong || "",
                });
              }
            }

            if (massPayload.length > 0) {
              fetch(sheetUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "update", data: massPayload }),
              }).catch((err) =>
                console.error(
                  "Gagal sinkron tanggal potong Google Sheets:",
                  err,
                ),
              );
            }
          }

          return { success: true };
        }

        // Cek duplikasi potongan_ke dan panel_no
        // Izinkan panel yang sama jika operator berbeda, atau jika salah satu panel adalah panel BS / Gagal Cacat
        if (potonganKeNum && validated.panelNo) {
          const operatorIdNum =
            validated.operatorId && !isNaN(parseInt(validated.operatorId))
              ? parseInt(validated.operatorId)
              : null;

          const isBsFromPcs = validated.pcsData && validated.pcsData.some((p: any) => p.isBs === true || parseInt(p.jmlHasilProduksi) === 0 || p.jmlHasilProduksi === "0");
          const isBsFromFlag = Boolean(
            validated.isPanelGagal ||
              String(validated.panelNo || "").toUpperCase().includes("(BS)") ||
              String(validated.panelNo || "").trim().toUpperCase() === "BS AKHIR"
          );
          const isCurrentBs = isBsFromPcs || isBsFromFlag;

          // Panel BS tidak pernah memblokir dan tidak pernah diblokir sebagai duplikat panel normal
          if (!isCurrentBs) {
            let dupQuery = supabase
              .from("production_headers")
              .select(`
                id,
                panel_no,
                production_details (
                  jml_hasil_produksi,
                  status_inspeksi,
                  kategori_masalah,
                  is_deleted
                )
              `)
              .eq("nomor_mc", validated.nomorMc)
              .eq("potongan_ke", potonganKeNum)
              .eq("panel_no", validated.panelNo);

            if (operatorIdNum) {
              dupQuery = dupQuery.eq("operator_id", operatorIdNum);
            }

            const { data: existingPanels } = await dupQuery;

            if (existingPanels && existingPanels.length > 0) {
              const hasNormalDuplicate = existingPanels.some((ep: any) => {
                const allDeleted = ep.production_details && ep.production_details.length > 0 &&
                  ep.production_details.every((d: any) => d.is_deleted || d.status_inspeksi === "Dihapus");
                if (allDeleted) return false;

                const isEpBs = String(ep.panel_no || "").toUpperCase().includes("(BS)") ||
                  ep.production_details?.some((d: any) => d.jml_hasil_produksi === 0 || d.status_inspeksi === "BS" || String(d.kategori_masalah || "").toUpperCase().includes("BS"));
                return !isEpBs;
              });

              if (hasNormalDuplicate) {
                const matchedEp = existingPanels.find((ep: any) => {
                  const allDeleted = ep.production_details && ep.production_details.length > 0 &&
                    ep.production_details.every((d: any) => d.is_deleted || d.status_inspeksi === "Dihapus");
                  if (allDeleted) return false;

                  const isEpBs = String(ep.panel_no || "").toUpperCase().includes("(BS)") ||
                    ep.production_details?.some((d: any) => d.jml_hasil_produksi === 0 || d.status_inspeksi === "BS" || String(d.kategori_masalah || "").toUpperCase().includes("BS"));
                  return !isEpBs;
                });

                return {
                  success: true,
                  productionId: matchedEp?.id,
                };
              }
            }
          }
        }

        // Otomatisasi BS AWAL (Sisa Awal Potongan / Kepala Kain)
        const isPanelOne = parseInt(String(validated.panelNo || "0")) === 1 || validated.panelNo === "1";
        if (isPanelOne && validated.nomorMc && potonganKeNum) {
          const { data: existingBsAwal } = await supabase
            .from("production_headers")
            .select("id")
            .eq("nomor_mc", validated.nomorMc)
            .eq("potongan_ke", potonganKeNum)
            .eq("panel_no", "BS AWAL")
            .limit(1);

          if (!existingBsAwal || existingBsAwal.length === 0) {
            const bsAwalHeaderId = generateExcelStyleId();
            const bsAwalHeader = {
              ...headerData,
              id: bsAwalHeaderId,
              panel_no: "BS AWAL",
              total_downtime_detik: 0,
              downtime_events: null,
              idempotency_key: null,
            };
            const bsAwalDetails = pcsDataToProcess.map((pcsItem, idx) => ({
              id: generateExcelStyleId() + "-bs-awal-" + idx,
              header_id: bsAwalHeaderId,
              pcs_index: parseInt(pcsItem.pcsIndex || (idx + 1).toString()),
              jml_hasil_produksi: 0,
              indikator_stop: false,
              kategori_masalah: "BS",
              detail_masalah: "Sisa Awal Potongan",
              spesifik_masalah: null,
              keterangan_cacat: "Sisa Awal Potongan",
              meter_kain: null,
              status_inspeksi: "BS",
            }));

            await supabase.from("production_headers").insert(bsAwalHeader);
            await supabase.from("production_details").insert(bsAwalDetails as any);
          }

          // Otomatisasi Auto-Close Potongan Sebelumnya jika belum ada BS AKHIR
          if (potonganKeNum > 1) {
            try {
              const { data: prevHeaders } = await supabase
                .from("production_headers")
                .select("id, tgl, tanggal_jam, operator_id, group_id, design_id, nomor_mc, status_matching, course, rpm, potongan_ke, pcs, pick, no_order_barang, no_customer, jenis_benang_dasar, liner, heavy, shadow, pinggiran, panel_no, tanggal_potong")
                .eq("nomor_mc", validated.nomorMc)
                .lt("potongan_ke", potonganKeNum)
                .order("potongan_ke", { ascending: false })
                .order("tanggal_jam", { ascending: false });

              if (prevHeaders && prevHeaders.length > 0) {
                const prevPotonganNum = prevHeaders[0].potongan_ke;
                const headersOfPrev = prevHeaders.filter((h: any) => h.potongan_ke === prevPotonganNum);
                const hasBsAkhir = headersOfPrev.some((h: any) => String(h.panel_no || "").trim().toUpperCase() === "BS AKHIR");

                if (!hasBsAkhir && headersOfPrev.length > 0) {
                  const lastPrevHeader = headersOfPrev[0];
                  const cutDate = lastPrevHeader.tgl || tgl;
                  const autoBsAkhirHeaderId = generateExcelStyleId();
                  const autoBsAkhirHeader = {
                    ...lastPrevHeader,
                    id: autoBsAkhirHeaderId,
                    panel_no: "BS AKHIR",
                    total_downtime_detik: 0,
                    downtime_events: null,
                    idempotency_key: null,
                    tanggal_potong: cutDate,
                  };
                  const autoBsAkhirDetails = pcsDataToProcess.map((pcsItem, idx) => ({
                    id: generateExcelStyleId() + "-auto-bs-akhir-" + idx,
                    header_id: autoBsAkhirHeaderId,
                    pcs_index: parseInt(pcsItem.pcsIndex || (idx + 1).toString()),
                    jml_hasil_produksi: 0,
                    indikator_stop: false,
                    kategori_masalah: "BS",
                    detail_masalah: "Sisa Akhir Potongan",
                    spesifik_masalah: null,
                    keterangan_cacat: "Sisa Akhir Potongan",
                    meter_kain: null,
                    status_inspeksi: "BS",
                  }));

                  await supabase.from("production_headers").insert(autoBsAkhirHeader);
                  await supabase.from("production_details").insert(autoBsAkhirDetails as any);

                  // Update tanggal_potong massal untuk potongan sebelumnya
                  await supabase
                    .from("production_headers")
                    .update({ tanggal_potong: cutDate })
                    .eq("nomor_mc", validated.nomorMc)
                    .eq("potongan_ke", prevPotonganNum);

                  // Auto-archive PDF potongan sebelumnya yang otomatis ditutup ke Google Drive
                  try {
                    const { triggerAutoArchivePdfToDrive } = await import("@/actions/drive-pdf-actions");
                    await triggerAutoArchivePdfToDrive({
                      nomorMc: validated.nomorMc,
                      potonganKe: prevPotonganNum,
                    });
                  } catch {}
                }
              }
            } catch (autoCloseErr) {
              console.error("Error auto-closing previous potongan BS AKHIR:", autoCloseErr);
            }
          }
        }

        // Cek idempotency key agar tidak terjadi insert ganda akibat double-click / double-tap
        if (headerData.idempotency_key) {
          const { data: existingByKey } = await supabase
            .from("production_headers")
            .select("id")
            .eq("idempotency_key", headerData.idempotency_key)
            .maybeSingle();

          if (existingByKey && existingByKey.id) {
            console.warn(`[EmployeeForm] Idempotency duplicate detected (${headerData.idempotency_key}). Mengabaikan insert ganda.`);
            return { success: true };
          }
        }

        // A. Insert ke Tabel Header
        const { error: insertHeaderError } = await supabase
          .from("production_headers")
          .insert(headerData);

        if (insertHeaderError) {
          if (insertHeaderError.code === "23505") {
            console.warn(
              "Idempotency key duplicate detected. Returning success.",
            );
            return { success: true };
          }
          throw new Error(
            "Gagal menyimpan header: " + insertHeaderError.message,
          );
        }

        // B. Insert ke Tabel Detail (jika panelNo === "BS AKHIR" langsung, tandai sebagai Sisa Akhir Potongan / BS)
        const isDirectBsAkhir = String(validated.panelNo || "").trim().toUpperCase() === "BS AKHIR";
        const finalDetailData = isDirectBsAkhir
          ? (detailData as any[]).map((d) => ({
              ...d,
              jml_hasil_produksi: 0,
              kategori_masalah: d.kategori_masalah || "BS",
              detail_masalah: d.detail_masalah || "Sisa Akhir Potongan",
              keterangan_cacat: d.keterangan_cacat || "Sisa Akhir Potongan",
              status_inspeksi: "BS",
            }))
          : detailData;

        const { error: detailError } = await supabase
          .from("production_details")
          .insert(finalDetailData as any);

        if (detailError)
          throw new Error(`Gagal menyimpan detail PCS: ${detailError.message}`);

        // C. Insert ke Tabel production_defects
        if (productionDefectsData.length > 0) {
          const { error: defectError } = await supabase
            .from("production_defects")
            .insert(productionDefectsData);
          if (defectError) {
            console.error("Gagal menyimpan production_defects:", defectError);
          }
        }

        // D. Insert ke Tabel downtime_records
        if (downtimeRecordsData.length > 0) {
          const { error: downtimeError } = await supabase
            .from("downtime_records")
            .insert(downtimeRecordsData);
          if (downtimeError) {
            console.error("Gagal menyimpan downtime_records:", downtimeError);
          }
        }

        // Otomatisasi BS AKHIR (Sisa Akhir Potongan / Ekor Kain)
        if (validated.tanggalPotong && validated.nomorMc && potonganKeNum) {
          const { data: existingBsAkhir } = await supabase
            .from("production_headers")
            .select("id")
            .eq("nomor_mc", validated.nomorMc)
            .eq("potongan_ke", potonganKeNum)
            .eq("panel_no", "BS AKHIR")
            .limit(1);

          if (!existingBsAkhir || existingBsAkhir.length === 0) {
            const bsAkhirHeaderId = generateExcelStyleId();
            const bsAkhirHeader = {
              ...headerData,
              id: bsAkhirHeaderId,
              panel_no: "BS AKHIR",
              total_downtime_detik: 0,
              downtime_events: null,
              idempotency_key: null,
              tanggal_potong: validated.tanggalPotong,
            };
            const bsAkhirDetails = pcsDataToProcess.map((pcsItem, idx) => ({
              id: generateExcelStyleId() + "-bs-akhir-" + idx,
              header_id: bsAkhirHeaderId,
              pcs_index: parseInt(pcsItem.pcsIndex || (idx + 1).toString()),
              jml_hasil_produksi: 0,
              indikator_stop: false,
              kategori_masalah: "BS",
              detail_masalah: "Sisa Akhir Potongan",
              spesifik_masalah: null,
              keterangan_cacat: "Sisa Akhir Potongan",
              meter_kain: null,
              status_inspeksi: "BS",
            }));

            await supabase.from("production_headers").insert(bsAkhirHeader);
            await supabase.from("production_details").insert(bsAkhirDetails as any);
          }
        }

        // Update tanggal_potong massal untuk potongan_ke yang sama
        if (validated.tanggalPotong && validated.nomorMc && potonganKeNum) {
          // Ambil ID laporan sebelumnya yang terkait
          const { data: previousHeaders } = await supabase
            .from("production_headers")
            .select("*, production_details(*)")
            .eq("nomor_mc", validated.nomorMc)
            .eq("potongan_ke", potonganKeNum)
            .neq("id", headerId);

          await supabase
            .from("production_headers")
            .update({ tanggal_potong: validated.tanggalPotong })
            .eq("nomor_mc", validated.nomorMc)
            .eq("potongan_ke", potonganKeNum);

          // Auto-archive PDF Riwayat Input per potongan ke Google Drive (non-blocking)
          try {
            const { triggerAutoArchivePdfToDrive } = await import("@/actions/drive-pdf-actions");
            await triggerAutoArchivePdfToDrive({
              nomorMc: validated.nomorMc,
              potonganKe: potonganKeNum,
            });
          } catch {}

          // Trigger sinkronisasi update ke Google Sheets untuk panel-panel sebelumnya
          const sheetUrl =
            process.env.GOOGLE_SHEET_URL ||
            process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL;
          if (sheetUrl && previousHeaders && previousHeaders.length > 0) {
            // Gabungkan semua payload menjadi satu array besar
            let massPayload: any[] = [];
            for (const h of previousHeaders as any[]) {
              const details = h.production_details || [];
              for (const detail of details) {
                massPayload.push({
                  id_header: h.id,
                  pcs_index: detail.pcs_index || "",
                  tanggal_potong: validated.tanggalPotong,
                });
              }
            }

            if (massPayload.length > 0) {
              fetch(sheetUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "update", data: massPayload }),
              }).catch((err) =>
                console.error("Gagal sinkron massal Google Sheets:", err),
              );
            }
          }
        }

        // C. Google Sheets sync is now handled exclusively by the background auto-sync cron job
        // to ensure lightning fast UX and prevent duplicate data race conditions.

        return { success: true, productionId: headerId };
      } catch (dbErr: any) {
        console.error("Database error details:", dbErr);
        return {
          success: false,
          error: dbErr.message || "Gagal menyimpan laporan ke database.",
        };
      }
    }

    if (validated.tanggalPotong && !validated.panelNo) {
      console.log("Mock Mode: Berhasil mensimulasikan update potong kain", {
        tanggalPotong: validated.tanggalPotong,
        nomorMc: validated.nomorMc,
        potonganKe: validated.potonganKe,
      });
      await new Promise((resolve) => setTimeout(resolve, 400));
      return { success: true };
    }

    // 3. Fallback/Mock Mode jika database belum dikonfigurasi (Demo aman)
    console.log(
      "Mock Mode: Berhasil mensimulasikan penyimpanan produksi rajut",
      {
        headerId,
        tgl,
        tanggalJam,
        validated,
      },
    );

    // C. Trigger Sinkronisasi Google Sheets (secara asinkron) bahkan di Mock Mode
    const sheetUrlMock =
      process.env.GOOGLE_SHEET_URL || process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL;
    if (sheetUrlMock) {
      const payloadMock = detailData.map((detail: any) => ({
        "ID Laporan": headerId,
        "Tanggal Produksi": tgl || "",
        "Tanggal & Jam": tanggalJam,
        "Tanggal Potong": validated.tanggalPotong || "",
        Mesin: validated.nomorMc || "",
        Pick: validated.pick || "",
        Course: validated.course || "",
        RPM: validated.rpm ?? "",
        Operator: validated.pic || validated.operatorId?.[0] || "",
        Grup: validated.grupName || validated.groupId || "",
        Design: validated.designName || validated.designId || "",
        Panel: validated.tanggalPotong ? "" : validated.panelNo || "",
        "Potongan Ke": validated.potonganKe ?? "",
        "No Order": validated.noOrderBarang || "",
        "No Customer": validated.noCustomer || "",
        "Total Downtime (Detik)": totalDowntimeNum ?? 0,
        "Meter Awal": "",
        "Meter Akhir": "",
        "Total Produksi Meter": "",
        "PCS Ke": detail.pcs_index || "",
        "Hasil PCS": detail.jml_hasil_produksi ?? 0,
        "Meter Kain": detail.meter_kain ?? "",
        "Roll No": detail.roll_no || "",
        "Mesin Stop?": detail.indikator_stop ? "Ya" : "Tidak",
        "Kategori Masalah": detail.kategori_masalah || "",
        "Spesifik Masalah": detail.spesifik_masalah || "",
        "Keterangan Cacat": detail.keterangan_cacat || detail.jenisLaporan || "",
      }));

      fetch(sheetUrlMock, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadMock),
      }).catch((err) => console.error("Gagal sinkron Google Sheets:", err));
    }

    // Delay simulasi jaringan
    await new Promise((resolve) => setTimeout(resolve, 800));

    revalidatePath("/(employee)/history");
    return { success: true, productionId: headerId };
  } catch (err: any) {
    console.error("Server action error:", err);
      return {
        success: false,
        error: err.message || "Terjadi kesalahan sistem saat memproses laporan.",
      };
    }
  };

  if (panelLockKey) {
    const promise = runReportCreation();
    inFlightPanelInserts.set(panelLockKey, promise);
    try {
      return await promise;
    } finally {
      inFlightPanelInserts.delete(panelLockKey);
    }
  } else {
    return await runReportCreation();
  }
}

export async function uploadProductionPhoto(
  base64Data: string,
  fileName: string,
): Promise<{ success: boolean; publicUrl?: string; error?: string }> {
  try {
    const supabase = await createClient();

    // Hapus base64 header (contoh: data:image/jpeg;base64,)
    const base64Image = base64Data.replace(/^data:image\/\w+;base64,/, "");
    const buffer = Buffer.from(base64Image, "base64");

    const filePath = `mesin/${fileName}`;

    const { data, error } = await supabase.storage
      .from("production-photos")
      .upload(filePath, buffer, {
        contentType: "image/jpeg",
        upsert: true,
      });

    if (error) {
      throw error;
    }

    const { data: publicUrlData } = supabase.storage
      .from("production-photos")
      .getPublicUrl(filePath);

    return { success: true, publicUrl: publicUrlData.publicUrl };
  } catch (err: any) {
    console.error("Server photo upload failed:", err);
    return {
      success: false,
      error: err.message || "Gagal mengunggah foto ke server.",
    };
  }
}

export async function getLastPanelNoByPotongan(
  potonganKe: number,
  nomorMc: string,
): Promise<{ success: boolean; nextPanelNo?: number; error?: string }> {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (
      !supabaseUrl ||
      !supabaseAnonKey ||
      supabaseAnonKey === "your_supabase_anon_key_here"
    ) {
      return { success: true, nextPanelNo: 1 };
    }

    const supabase = await createClient();
    const { data, error } = await supabase
      .from("production_headers")
      .select("panel_no")
      .eq("potongan_ke", potonganKe)
      .eq("nomor_mc", nomorMc)
      .not("panel_no", "is", null)
      .not("panel_no", "eq", "METERAN")
      .not("panel_no", "like", "%GAGAL%")
      .not("panel_no", "like", "%BS%");

    if (error) {
      console.error("Error fetching panel_no:", error);
      return { success: false, error: error.message };
    }

    if (data && data.length > 0) {
      let maxPanelNo = 0;
      for (const row of data as any[]) {
        if (row.panel_no != null) {
          const pStr = String(row.panel_no).trim();
          if (pStr && !pStr.includes("BS") && !pStr.includes("GAGAL") && pStr !== "METERAN") {
            const lastNumberMatch = pStr.match(/\d+$/);
            if (lastNumberMatch) {
              const num = parseInt(lastNumberMatch[0], 10);
              if (num > maxPanelNo) maxPanelNo = num;
            } else {
              const num = parseInt(pStr, 10);
              if (!isNaN(num) && num > maxPanelNo) maxPanelNo = num;
            }
          }
        }
      }

      if (maxPanelNo > 0) {
        return { success: true, nextPanelNo: maxPanelNo + 1 };
      }
    }

    return { success: true, nextPanelNo: 1 };
  } catch (err: any) {
    console.error("Server action error in getLastPanelNoByPotongan:", err);
    return { success: false, error: err.message };
  }
}
export async function searchEmployeeHistory(filters: {
  date?: string;
  startDate?: string;
  endDate?: string;
  nomor_mc?: string;
  group_id?: string;
  operator_ids?: string[];
  design_id?: string;
  potongan_ke?: string;
  tanggal_potong?: string;
  no_customer?: string;
  page?: number;
  perPage?: number;
  sortBy?: "time" | "downtime" | null;
  sortDir?: "asc" | "desc" | null;
  includeDetails?: boolean;
}): Promise<{
  success: boolean;
  data?: any[];
  total?: number;
  activeBlocks?: any[];
  error?: string;
}> {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (
      !supabaseUrl ||
      !supabaseAnonKey ||
      supabaseAnonKey === "your_supabase_anon_key_here"
    ) {
      // Mock data for demo
      return { success: true, data: [] };
    }

    const supabase = await createClient();
    const selectFields = filters.includeDetails
      ? "id, tgl, tanggal_jam, pic, potongan_ke, pcs, no_order_barang, no_customer, panel_no, nomor_mc, total_downtime_detik, operator_backup, operators(nama_operator), groups(nama_grup), design_id, production_details(id, pcs_index, kategori_masalah, detail_masalah, keterangan_cacat, jml_hasil_produksi, meter_kain, production_defects(*)), created_by_name, tanggal_potong, pick, course, rpm, status_matching, jenis_benang_dasar, liner, heavy, shadow, pinggiran, downtime_events, meter_awal, meter_akhir, downtime_records(*)"
      : "id, tgl, tanggal_jam, pic, potongan_ke, pcs, no_order_barang, no_customer, panel_no, nomor_mc, total_downtime_detik, operator_backup, operators(nama_operator), groups(nama_grup), design_id, created_by_name, tanggal_potong, pick, course, rpm, status_matching, jenis_benang_dasar, liner, heavy, shadow, pinggiran, meter_awal, meter_akhir, downtime_events, production_details(id, meter_kain, kategori_masalah, detail_masalah, indikator_stop)";

    // Prepare base query with exact count
    let query: any = (supabase.from("production_headers") as any).select(
      selectFields,
      { count: "exact" },
    );

    // Sorting
    const sortField =
      filters.sortBy === "downtime" ? "total_downtime_detik" : "tanggal_jam";
    const ascending = filters.sortDir === "asc";

    // Apply default order if not provided
    if (filters.sortBy) {
      query = query.order(sortField, { ascending });
    } else {
      query = query.order("tanggal_jam", { ascending: false });
    }

    // Removed created_by_name restriction to allow searching all history

    const startDate = filters.startDate || filters.date;
    const endDate = filters.endDate || filters.startDate || filters.date;

    if (startDate && endDate && (!filters.includeDetails || !filters.potongan_ke)) {
      const endD = parseAsWibDate(endDate);
      const nextEndD = new Date(endD.getTime() + 24 * 60 * 60 * 1000);
      const nextEndDateStr = nextEndD.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

      const startWib = `${startDate} 07:10:00`;
      const endWib = `${nextEndDateStr} 07:09:59.999`;

      if (startDate === endDate) {
        query = query.or(`and(tanggal_jam.gte."${startWib}",tanggal_jam.lte."${endWib}"),tgl.eq."${startDate}",tgl.eq."${nextEndDateStr}"`);
      } else {
        query = query.or(`and(tanggal_jam.gte."${startWib}",tanggal_jam.lte."${endWib}"),and(tgl.gte."${startDate}",tgl.lte."${nextEndDateStr}")`);
      }
    }
    if (filters.nomor_mc && filters.nomor_mc.trim() !== "") {
      const cleanMc = filters.nomor_mc.trim();
      if (/^R\d+$/i.test(cleanMc)) {
        const num = cleanMc.replace(/[^0-9]/g, "");
        const padded = num.padStart(2, "0");
        query = query.or(`nomor_mc.ilike.${cleanMc},nomor_mc.eq.${num},nomor_mc.eq.R${num},nomor_mc.eq.R${padded}`);
      } else {
        query = query.ilike("nomor_mc", cleanMc);
      }
    }
    if (filters.group_id)
      query = query.eq("group_id", parseInt(filters.group_id));

    if (filters.operator_ids && filters.operator_ids.length > 0) {
      // Fetch operator names first to search in 'pic'
      const { data: opData } = await supabase
        .from("operators")
        .select("id, nama_operator")
        .in(
          "id",
          filters.operator_ids.map((id) => parseInt(id)),
        );

      let orConditions: string[] = [];
      if (opData && opData.length > 0) {
        opData.forEach((op) => {
          orConditions.push(`operator_id.eq.${op.id}`);
          if (op.nama_operator) {
            orConditions.push(`pic.ilike.%${op.nama_operator}%`);
          }
        });
        query = query.or(orConditions.join(","));
      } else {
        query = query.in(
          "operator_id",
          filters.operator_ids.map((id) => parseInt(id)),
        );
      }
    }

    if (filters.design_id && !filters.includeDetails)
      query = query.ilike("design_id", `%${filters.design_id}%`);
    if (filters.potongan_ke)
      query = query.eq("potongan_ke", parseInt(filters.potongan_ke));
    if (filters.tanggal_potong)
      query = query.eq("tanggal_potong", filters.tanggal_potong);
    if (filters.no_customer)
      query = query.ilike("no_customer", `%${filters.no_customer}%`);

    // Use chunked pagination to fetch all matching rows from Supabase (bypassing the 1000-row limit)
    let allData: any[] = [];
    const PAGE_SIZE = 1000;
    let from = 0;
    let hasMore = true;

    while (hasMore) {
      const { data: chunk, error: chunkError } = await query.range(from, from + PAGE_SIZE - 1);
      if (chunkError) {
        console.error("Error fetching history chunk:", chunkError);
        return { success: false, error: chunkError.message };
      }
      if (chunk && chunk.length > 0) {
        allData = allData.concat(chunk);
        if (chunk.length < PAGE_SIZE) {
          hasMore = false;
        } else {
          from += PAGE_SIZE;
        }
      } else {
        hasMore = false;
      }
    }

    const data = allData;

    // Grouping by Batch (nomor_mc + potongan_ke)
    const batchesMap = new Map<string, any>();

    (data || []).forEach((row: any) => {
      const shiftDate = row.tanggal_jam ? getShiftDate(row.tanggal_jam) : (row.tgl ? getShiftDate(row.tgl) : "-");

      if (startDate && endDate && (!filters.includeDetails || !filters.potongan_ke)) {
        if (shiftDate < startDate || shiftDate > endDate) {
          return;
        }
      }

      const mcNorm = (row.nomor_mc || "").trim().toUpperCase();
      if (filters.nomor_mc && filters.nomor_mc.trim() !== "") {
        const cleanTarget = filters.nomor_mc.trim().toUpperCase();
        if (/^R\d+$/.test(cleanTarget)) {
          const num = cleanTarget.replace(/[^0-9]/g, "");
          const padded = num.padStart(2, "0");
          const validSet = new Set([cleanTarget, num, `R${num}`, `R${padded}`]);
          if (!validSet.has(mcNorm)) return;
        } else {
          if (mcNorm !== cleanTarget) return;
        }
      }
      const potNorm = row.potongan_ke !== undefined && row.potongan_ke !== null && String(row.potongan_ke).trim() !== ""
        ? String(row.potongan_ke).trim()
        : (row.id ? String(row.id) : shiftDate);
      // Grouping per machine & cut (potongan) so multi-shift/multi-day cuts are not duplicated
      const key = `${mcNorm}_${potNorm}`;

      if (!batchesMap.has(key)) {
        batchesMap.set(key, {
          batch_id: key,
          nomor_mc: row.nomor_mc,
          design_id: row.design_id,
          potongan_ke: row.potongan_ke,
          tgl: shiftDate,
          tanggal_potong: row.tanggal_potong,
          no_order_barang: row.no_order_barang,
          no_customer: row.no_customer,
          pick: row.pick,
          course: row.course,
          rpm: row.rpm,
          status_matching: row.status_matching,
          jenis_benang_dasar: row.jenis_benang_dasar,
          liner: row.liner,
          heavy: row.heavy,
          shadow: row.shadow,
          pinggiran: row.pinggiran,
          // Aggregates
          total_panels: 0,
          total_meter: 0,
          total_downtime_detik: 0,
          waktu_input_terakhir: row.tanggal_jam,
          operators: new Set(),
          panels: [], // to store individual panel info if needed
          is_meter: false,
          has_machine_stop: false,
          has_mechanic_downtime: false,
          is_active_block: false,
          active_block_start_time: null,
          machine_stop_reason: null,
          machine_stop_category: null,
          mechanic_stop_summary: null,
          has_unfilled_shift_report: false,
        });
      }

      const batch = batchesMap.get(key);
      
      if (row.panel_no === "BERHENTI" || (row.production_details && row.production_details.some((d: any) => d.indikator_stop))) {
        batch.has_machine_stop = true;
        const stopDetail = (row.production_details && Array.isArray(row.production_details))
          ? row.production_details.find((d: any) => d.detail_masalah || d.kategori_masalah) || row.production_details[0]
          : null;
        if (stopDetail?.detail_masalah && !batch.machine_stop_reason) {
          batch.machine_stop_reason = stopDetail.detail_masalah;
        }
        if (stopDetail?.kategori_masalah && !batch.machine_stop_category) {
          batch.machine_stop_category = stopDetail.kategori_masalah;
        }
      }

      if (row.panel_no === "Downtime Mekanik (Direct)") {
        batch.has_mechanic_downtime = true;
        let parsedEvents: any[] = [];
        try {
          parsedEvents = typeof row.downtime_events === "string"
            ? JSON.parse(row.downtime_events)
            : Array.isArray(row.downtime_events)
              ? row.downtime_events
              : [];
        } catch {
          parsedEvents = [];
        }

        for (const ev of parsedEvents) {
          if (ev?.isDraft && !ev?.isResolved) {
            batch.is_active_block = true;
            const st = typeof ev.startTime === "number" && ev.startTime > 0
              ? ev.startTime
              : row.tanggal_jam
                ? parseAsWibDate(row.tanggal_jam).getTime()
                : null;
            if (st && (!batch.active_block_start_time || st < batch.active_block_start_time)) {
              batch.active_block_start_time = st;
            }
          }

          if (ev?.isUnfilledShift) {
            batch.has_unfilled_shift_report = true;
          }

          const firstProb = Array.isArray(ev?.problems) ? ev.problems[0] : null;
          const kat = firstProb?.kategori ? String(firstProb.kategori).trim() : "";
          const rawDet = Array.isArray(firstProb?.details) && firstProb.details.length > 0
            ? String(firstProb.details[0]).trim()
            : (ev?.notes ? String(ev.notes).trim() : "");

          if (rawDet.toLowerCase().includes("belum lapor")) {
            batch.has_unfilled_shift_report = true;
          }

          const isGenericAutoText =
            !rawDet ||
            rawDet.toLowerCase().includes("belum lapor") ||
            rawDet.toLowerCase().includes("auto-block") ||
            rawDet.toLowerCase().includes("heartbeat update");

          if (rawDet) {
            const cleanDet = rawDet.toLowerCase().includes("heartbeat update")
              ? "Dalam Perbaikan"
              : rawDet;
            const summary = kat ? `[${kat}] ${cleanDet}` : cleanDet;
            const currentIsGeneric =
              !batch.mechanic_stop_summary ||
              String(batch.mechanic_stop_summary).toLowerCase().includes("belum lapor") ||
              String(batch.mechanic_stop_summary).toLowerCase().includes("auto-block") ||
              String(batch.mechanic_stop_summary).toLowerCase().includes("heartbeat update") ||
              String(batch.mechanic_stop_summary).toLowerCase().includes("dalam perbaikan");

            if (!batch.mechanic_stop_summary || (!isGenericAutoText && currentIsGeneric)) {
              batch.mechanic_stop_summary = summary;
            }
            if (!batch.machine_stop_reason || (!isGenericAutoText && String(batch.machine_stop_reason).toLowerCase().includes("belum lapor"))) {
              batch.machine_stop_reason = cleanDet;
            }
            if (kat && !batch.machine_stop_category) {
              batch.machine_stop_category = kat;
            }
          }
        }
      }
      
      const updateIfMissing = (field: string) => {
        if (row[field] && (!batch[field] || batch[field] === "-")) {
          batch[field] = row[field];
        }
      };

      updateIfMissing("design_id");
      updateIfMissing("no_order_barang");
      updateIfMissing("no_customer");
      if (row.tanggal_potong) {
        if (!batch.tanggal_potong || batch.tanggal_potong === "-" || String(row.tanggal_potong).localeCompare(String(batch.tanggal_potong)) > 0) {
          batch.tanggal_potong = row.tanggal_potong;
        }
      }
      updateIfMissing("pick");
      updateIfMissing("course");
      updateIfMissing("rpm");
      updateIfMissing("status_matching");
      updateIfMissing("jenis_benang_dasar");
      updateIfMissing("liner");
      updateIfMissing("heavy");
      updateIfMissing("shadow");
      updateIfMissing("pinggiran");

      let currentMaxPanel = 0;
      const pStr = String(row.panel_no || "");
      const isBsRow = pStr.includes("BS") || pStr.includes("AWAL") || pStr.includes("AKHIR");
      const isMeteranRow = pStr.toUpperCase() === "METERAN";
      
      if (!isBsRow && !isMeteranRow) {
        if (row.panel_no && !isNaN(parseInt(row.panel_no))) {
          currentMaxPanel = Math.max(currentMaxPanel, parseInt(row.panel_no));
        }
        if (row.production_details && Array.isArray(row.production_details)) {
          row.production_details.forEach((det: any) => {
            if (det.pcs_index && !isNaN(parseInt(det.pcs_index)) && !det.is_deleted && det.status_inspeksi !== "Dihapus") {
              currentMaxPanel = Math.max(currentMaxPanel, parseInt(det.pcs_index));
            }
          });
        }
        if (row.pcs && !isNaN(parseInt(row.pcs))) {
          currentMaxPanel = Math.max(currentMaxPanel, parseInt(row.pcs));
        }
        batch.total_panels = Math.max(batch.total_panels, currentMaxPanel);
      }

      let dtDetik = row.total_downtime_detik || 0;
      if (dtDetik === 0 && row.downtime_records && Array.isArray(row.downtime_records) && row.downtime_records.length > 0) {
        dtDetik = row.downtime_records.reduce((sum: number, rec: any) => sum + (rec.durasi_detik || 0), 0);
      }
      if (dtDetik === 0 && row.downtime_events) {
        try {
          const events = typeof row.downtime_events === "string" ? JSON.parse(row.downtime_events) : row.downtime_events;
          if (Array.isArray(events)) {
            dtDetik = events.reduce((sum: number, ev: any) => sum + (parseInt(ev.durasiDetik || ev.durasi_detik, 10) || 0), 0);
          }
        } catch (e) {}
      }
      // Jika baris laporan mesin mati belum memiliki total_downtime_detik (data lama), hitung durasi dari waktu kejadian ke akhir shift
      if (dtDetik === 0 && (row.panel_no === "BERHENTI" || (row.production_details && row.production_details.some((d: any) => d.indikator_stop)))) {
        const remSec = getRemainingShiftSeconds(row.tanggal_jam || row.tgl);
        dtDetik = remSec > 0 ? remSec : 28800;
      }
      batch.total_downtime_detik += dtDetik;
      if (isMeteranRow) {
        batch.is_meter = true;
        let rowMaxMeter = 0;
        const meterAkhir = parseMeterNumber(row.meter_akhir);
        if (meterAkhir > 0) {
          rowMaxMeter = Math.max(rowMaxMeter, meterAkhir);
        }
        const meterAwal = parseMeterNumber(row.meter_awal);
        if (meterAwal > 0) {
          rowMaxMeter = Math.max(rowMaxMeter, meterAwal);
        }

        // Cek juga dari production_details (meter_kain)
        if (row.production_details && Array.isArray(row.production_details)) {
          row.production_details.forEach((det: any) => {
            if (det.meter_kain) {
              const mVal = parseMeterNumber(det.meter_kain);
              if (mVal > 0) {
                rowMaxMeter = Math.max(rowMaxMeter, mVal);
              }
            }
          });
        }

        // Cek juga dari downtime_events (misal meter saat cacat/istirahat/gagal cacat/opershift, contoh: "PCS 3: 82")
        if (row.downtime_events) {
          try {
            const events = typeof row.downtime_events === "string" ? JSON.parse(row.downtime_events) : row.downtime_events;
            if (Array.isArray(events)) {
              events.forEach((ev: any) => {
                if (ev.problems && Array.isArray(ev.problems)) {
                  ev.problems.forEach((prob: any) => {
                    if (prob.meter) {
                      const val = parseMeterNumber(prob.meter);
                      if (val > 0) {
                        rowMaxMeter = Math.max(rowMaxMeter, val);
                      }
                    }
                  });
                }
              });
            }
          } catch (e) {}
        }

        batch.total_meter = Math.max(batch.total_meter, rowMaxMeter);
      }

      const opName =
        (row.operators ? row.operators.nama_operator : null) ||
        (row.pic && String(row.pic).trim() !== "-" ? row.pic : null) ||
        row.created_by_name;
      if (opName) batch.operators.add(opName);

      // update latest input time and date
      if (row.tanggal_jam >= batch.waktu_input_terakhir) {
        batch.waktu_input_terakhir = row.tanggal_jam;
        batch.tgl = shiftDate;
      }

      batch.panels.push(row);
    });

    // Jika dilakukan filter tanggal, ambil total downtime riil per potongan secara utuh agar sinkron dengan halaman detail
    if ((startDate || endDate) && !filters.includeDetails && batchesMap.size > 0) {
      const validBatches = Array.from(batchesMap.values()).filter(
        (b) =>
          b.nomor_mc &&
          b.potongan_ke !== undefined &&
          b.potongan_ke !== null &&
          String(b.potongan_ke).trim() !== ""
      );

      if (validBatches.length > 0) {
        const uniqueMcs = Array.from(
          new Set(
            validBatches.flatMap((b) => [
              String(b.nomor_mc).trim(),
              String(b.nomor_mc).trim().toUpperCase(),
            ])
          )
        );
        const uniquePots = Array.from(
          new Set(
            validBatches
              .map((b) => parseInt(String(b.potongan_ke)))
              .filter((n) => !isNaN(n))
          )
        );

        if (uniquePots.length > 0) {
          const CHUNK_SIZE = 200;
          let allPotHeaders: any[] = [];
          for (let i = 0; i < uniquePots.length; i += CHUNK_SIZE) {
            const potChunk = uniquePots.slice(i, i + CHUNK_SIZE);
            const { data: chunkData, error: chunkErr } = await supabase
              .from("production_headers")
              .select("nomor_mc, potongan_ke, total_downtime_detik, downtime_events, downtime_records(durasi_detik)")
              .in("nomor_mc", uniqueMcs)
              .in("potongan_ke", potChunk);

            if (!chunkErr && chunkData) {
              allPotHeaders = allPotHeaders.concat(chunkData);
            }
          }

          if (allPotHeaders.length > 0) {
            const potDowntimeMap = new Map<string, number>();

            allPotHeaders.forEach((row: any) => {
              const mcNorm = (row.nomor_mc || "").trim().toUpperCase();
              const potNorm = String(row.potongan_ke || "").trim();
              const k = `${mcNorm}_${potNorm}`;

              let dtDetik = row.total_downtime_detik || 0;
              if (
                dtDetik === 0 &&
                row.downtime_records &&
                Array.isArray(row.downtime_records) &&
                row.downtime_records.length > 0
              ) {
                dtDetik = row.downtime_records.reduce(
                  (sum: number, rec: any) => sum + (rec.durasi_detik || 0),
                  0
                );
              }
              if (dtDetik === 0 && row.downtime_events) {
                try {
                  const events =
                    typeof row.downtime_events === "string"
                      ? JSON.parse(row.downtime_events)
                      : row.downtime_events;
                  if (Array.isArray(events)) {
                    dtDetik = events.reduce(
                      (sum: number, ev: any) =>
                        sum +
                        (parseInt(ev.durasiDetik || ev.durasi_detik, 10) || 0),
                      0
                    );
                  }
                } catch (e) {}
              }

              potDowntimeMap.set(k, (potDowntimeMap.get(k) || 0) + dtDetik);
            });

            for (const batch of validBatches) {
              const mcNorm = (batch.nomor_mc || "").trim().toUpperCase();
              const potNorm = String(batch.potongan_ke || "").trim();
              const k = `${mcNorm}_${potNorm}`;

              if (potDowntimeMap.has(k)) {
                batch.total_downtime_detik = potDowntimeMap.get(k) || 0;
              }
            }
          }
        }
      }
    }

    // Cek mesin yang SEDANG dalam status Block / Auto-Block aktif agar selalu tampil sebagai info di halaman Riwayat
    const activeBlocksSummary: Array<{
      nomor_mc: string;
      design_id: string | null;
      potongan_ke: number | null;
      start_time: number;
      start_date: string;
      operator_name: string;
      kategori: string | null;
      detail: string;
      is_auto_blocked: boolean;
      elapsed_seconds: number;
    }> = [];

    if (!filters.includeDetails && !filters.potongan_ke) {
      try {
        let blockQuery: any = (supabase.from("production_headers") as any)
          .select("id, tgl, tanggal_jam, nomor_mc, design_id, potongan_ke, total_downtime_detik, downtime_events, operators(nama_operator), pic, created_by_name")
          .eq("panel_no", "Downtime Mekanik (Direct)")
          .order("tanggal_jam", { ascending: false })
          .limit(60);

        if (filters.nomor_mc && filters.nomor_mc.trim() !== "") {
          const cleanMc = filters.nomor_mc.trim();
          if (/^R\d+$/i.test(cleanMc)) {
            const num = cleanMc.replace(/[^0-9]/g, "");
            const padded = num.padStart(2, "0");
            blockQuery = blockQuery.or(`nomor_mc.ilike.${cleanMc},nomor_mc.eq.${num},nomor_mc.eq.R${num},nomor_mc.eq.R${padded}`);
          } else {
            blockQuery = blockQuery.ilike("nomor_mc", cleanMc);
          }
        }

        const { data: recentMechanicRows } = await blockQuery;
        const nowMs = Date.now();
        const todayShiftDate = getShiftDate(new Date(nowMs));
        const seenActiveMc = new Set<string>();

        for (const mRow of recentMechanicRows || []) {
          const mcNorm = String(mRow.nomor_mc || "").trim().toUpperCase();
          if (!mcNorm || seenActiveMc.has(mcNorm)) continue;

          let evs: any[] = [];
          try {
            evs = typeof mRow.downtime_events === "string"
              ? JSON.parse(mRow.downtime_events)
              : Array.isArray(mRow.downtime_events)
                ? mRow.downtime_events
                : [];
          } catch {
            evs = [];
          }

          const draftEv = evs.find((e: any) => e?.isDraft && !e?.isResolved);
          if (!draftEv) continue;

          seenActiveMc.add(mcNorm);

          const startTimeMs =
            typeof draftEv.startTime === "number" && draftEv.startTime > 0
              ? draftEv.startTime
              : mRow.tanggal_jam
                ? parseAsWibDate(mRow.tanggal_jam).getTime()
                : nowMs;
          const blockStartDate = getShiftDate(new Date(startTimeMs));
          const elapsedSec = Math.max(
            mRow.total_downtime_detik || 0,
            Math.floor((nowMs - startTimeMs) / 1000)
          );

          // Cari keterangan terbaru dari shiftReports (jika ada) atau problems[0]
          let bestKat: string | null = null;
          let bestDet = "";
          if (draftEv.shiftReports && typeof draftEv.shiftReports === "object") {
            const reps = Object.values(draftEv.shiftReports) as any[];
            reps.sort((a: any, b: any) => (b?.updatedAt || 0) - (a?.updatedAt || 0));
            const latestRep = reps.find((r: any) => r?.detail && String(r.detail).trim() !== "");
            if (latestRep) {
              bestKat = latestRep.kategori || null;
              bestDet = String(latestRep.detail).trim();
            }
          }
          if (!bestDet) {
            const fp = Array.isArray(draftEv.problems) ? draftEv.problems[0] : null;
            bestKat = fp?.kategori ? String(fp.kategori).trim() : null;
            bestDet = Array.isArray(fp?.details) && fp.details.length > 0
              ? String(fp.details[0]).trim()
              : (draftEv.isAutoBlocked ? "Auto-Block: Mesin berhenti > 1 jam" : "Dalam Perbaikan / Block Mesin");
          }

          const opName =
            mRow.operators?.nama_operator ||
            draftEv.initialReporter ||
            (mRow.pic && String(mRow.pic).trim() !== "-" ? mRow.pic : null) ||
            mRow.created_by_name ||
            "Operator";

          activeBlocksSummary.push({
            nomor_mc: mRow.nomor_mc,
            design_id: mRow.design_id || null,
            potongan_ke: mRow.potongan_ke ?? null,
            start_time: startTimeMs,
            start_date: blockStartDate,
            operator_name: opName,
            kategori: bestKat,
            detail: bestDet,
            is_auto_blocked: Boolean(draftEv.isAutoBlocked),
            elapsed_seconds: elapsedSec,
          });

          // Jika rentang filter tanggal bersinggungan dengan masa mesin sedang mati [blockStartDate, todayShiftDate],
          // pastikan mesin tersebut muncul di tabel /history walaupun belum ada input panel/meter di tanggal tsb.
          const overlapsRange =
            !startDate || !endDate
              ? true
              : (blockStartDate <= endDate && todayShiftDate >= startDate);

          if (overlapsRange) {
            const potNorm = mRow.potongan_ke !== undefined && mRow.potongan_ke !== null && String(mRow.potongan_ke).trim() !== ""
              ? String(mRow.potongan_ke).trim()
              : String(mRow.id);
            const targetKey = `${mcNorm}_${potNorm}`;
            const summaryLabel = bestKat ? `[${bestKat}] ${bestDet}` : bestDet;

            if (batchesMap.has(targetKey)) {
              const existingBatch = batchesMap.get(targetKey);
              existingBatch.is_active_block = true;
              existingBatch.active_block_start_time = startTimeMs;
              if (!existingBatch.mechanic_stop_summary) {
                existingBatch.mechanic_stop_summary = summaryLabel;
              }
              if (!existingBatch.machine_stop_reason) {
                existingBatch.machine_stop_reason = bestDet;
              }
              if (!existingBatch.machine_stop_category && bestKat) {
                existingBatch.machine_stop_category = bestKat;
              }
              if (existingBatch.total_downtime_detik < elapsedSec) {
                existingBatch.total_downtime_detik = elapsedSec;
              }
            } else {
              // Pastikan tidak duplikat jika mesin sudah ada di batchesMap di tanggal tsb
              const existingSameMc = Array.from(batchesMap.values()).find(
                (b) => String(b.nomor_mc || "").trim().toUpperCase() === mcNorm
              );
              if (existingSameMc) {
                existingSameMc.is_active_block = true;
                existingSameMc.active_block_start_time = startTimeMs;
                if (!existingSameMc.mechanic_stop_summary) {
                  existingSameMc.mechanic_stop_summary = summaryLabel;
                }
              } else {
                const displayDate = endDate && endDate <= todayShiftDate ? endDate : todayShiftDate;
                batchesMap.set(targetKey, {
                  batch_id: targetKey,
                  nomor_mc: mRow.nomor_mc,
                  design_id: mRow.design_id,
                  potongan_ke: mRow.potongan_ke,
                  tgl: displayDate,
                  tanggal_potong: null,
                  no_order_barang: null,
                  no_customer: null,
                  total_panels: 0,
                  total_meter: 0,
                  total_downtime_detik: elapsedSec,
                  waktu_input_terakhir: mRow.tanggal_jam || new Date(startTimeMs).toISOString(),
                  operators: new Set([opName]),
                  panels: [mRow],
                  is_meter: false,
                  has_machine_stop: true,
                  has_mechanic_downtime: true,
                  is_active_block: true,
                  active_block_start_time: startTimeMs,
                  machine_stop_reason: bestDet,
                  machine_stop_category: bestKat,
                  mechanic_stop_summary: summaryLabel,
                  has_unfilled_shift_report: false,
                });
              }
            }
          }
        }
      } catch (e) {
        console.warn("Error fetching active machine blocks for history:", e);
      }
    }

    let batches = Array.from(batchesMap.values()).map(b => {
      let finalTotalMeter = b.total_meter;
      if (b.is_meter && b.panels && b.panels.length > 0) {
        let maxOfficialMeter = 0;
        b.panels.forEach((p: any) => {
          const mA = parseMeterNumber(p.meter_akhir);
          if (mA > maxOfficialMeter) {
            maxOfficialMeter = mA;
          }
        });
        // Jika ada laporan meter_akhir resmi, utamakan nilai meter_akhir resmi agar tidak tergelembung oleh salah ketik titik cacat
        if (maxOfficialMeter > 0) {
          finalTotalMeter = maxOfficialMeter;
        }
      }

      const isPureMechanicStop =
        b.total_panels === 0 &&
        finalTotalMeter === 0 &&
        (b.has_mechanic_downtime || b.is_active_block);

      return {
        ...b,
        has_machine_stop: b.has_machine_stop || isPureMechanicStop,
        total_meter: finalTotalMeter,
        operators_list: Array.from(b.operators).join(", ")
      };
    });

    // Re-apply sorting on the grouped batches
    const batchSortField = filters.sortBy === "downtime" ? "total_downtime_detik" : "waktu_input_terakhir";
    const batchAscending = filters.sortDir === "asc";

    batches.sort((a, b) => {
      let valA = a[batchSortField];
      let valB = b[batchSortField];

      if (typeof valA === "string" && typeof valB === "string") {
        return batchAscending ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (typeof valA === "number" && typeof valB === "number") {
        return batchAscending ? valA - valB : valB - valA;
      }
      return 0;
    });

    const totalBatches = batches.length;

    // Apply pagination on batches
    let page = filters.page || 1;
    let perPage = filters.perPage || 20;
    const start = (page - 1) * perPage;
    const end = start + perPage;

    const pagedBatches = batches.slice(start, end);

    // Cek apakah potongan selanjutnya sudah ada datanya di database (atau sudah ditandai potong kain)
    if (filters.includeDetails && pagedBatches.length > 0) {
      for (const batch of pagedBatches) {
        if (batch.nomor_mc && batch.potongan_ke) {
          const potNum = parseInt(batch.potongan_ke);
          if (!isNaN(potNum)) {
            let batchTime = batch.tanggal_jam || batch.tgl || "";
            if (batch.panels && Array.isArray(batch.panels)) {
              batch.panels.forEach((p: any) => {
                const ts = p.tanggal_jam || p.tgl || "";
                if (ts && (!batchTime || String(ts).localeCompare(String(batchTime)) < 0)) {
                  batchTime = ts;
                }
              });
            }
            const batchDate = batchTime ? String(batchTime).split("T")[0] : "";

            let query = supabase
              .from("production_headers")
              .select("id")
              .ilike("nomor_mc", batch.nomor_mc.trim())
              .not("id", "ilike", "dummy%")
              .gt("potongan_ke", potNum);

            if (batchDate) {
              query = query.gte("tanggal_jam", batchDate);
            }

            const { data: nextPot } = await query.limit(1);
            const hasNext = Boolean(nextPot && nextPot.length > 0) || Boolean(batch.tanggal_potong);
            batch.has_next_potongan = hasNext;
            if (batch.panels && Array.isArray(batch.panels)) {
              batch.panels.forEach((p: any) => {
                p.has_next_potongan = hasNext;
              });
            }
          }
        }

        // Jika spesifikasi material benang atau no order/customer kosong (misal pada transaksi Lapor Mesin Mati),
        // otomatis lengkapi dari data potongan terakhir yang valid pada mesin ini
        const isMissingSpecs = !batch.jenis_benang_dasar || batch.jenis_benang_dasar === "-" ||
                               !batch.liner || batch.liner === "-" ||
                               !batch.heavy || batch.heavy === "-" ||
                               !batch.shadow || batch.shadow === "-" ||
                               !batch.pinggiran || batch.pinggiran === "-" ||
                               !batch.no_order_barang || batch.no_order_barang === "-" ||
                               !batch.no_customer || batch.no_customer === "-";

        if (isMissingSpecs && batch.nomor_mc) {
          try {
            const { data: refHeader } = await supabase
              .from("production_headers")
              .select("jenis_benang_dasar, liner, heavy, shadow, pinggiran, no_order_barang, no_customer, pick, course, rpm, status_matching")
              .eq("nomor_mc", batch.nomor_mc)
              .neq("panel_no", "BERHENTI")
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();

            if (refHeader) {
              if (!batch.jenis_benang_dasar || batch.jenis_benang_dasar === "-") batch.jenis_benang_dasar = refHeader.jenis_benang_dasar;
              if (!batch.liner || batch.liner === "-") batch.liner = refHeader.liner;
              if (!batch.heavy || batch.heavy === "-") batch.heavy = refHeader.heavy;
              if (!batch.shadow || batch.shadow === "-") batch.shadow = refHeader.shadow;
              if (!batch.pinggiran || batch.pinggiran === "-") batch.pinggiran = refHeader.pinggiran;
              if (!batch.no_order_barang || batch.no_order_barang === "-") batch.no_order_barang = refHeader.no_order_barang;
              if (!batch.no_customer || batch.no_customer === "-") batch.no_customer = refHeader.no_customer;
              if (!batch.pick || batch.pick === "-") batch.pick = refHeader.pick;
              if (!batch.course || batch.course === "-") batch.course = refHeader.course;
              if (!batch.rpm || batch.rpm === "-") batch.rpm = refHeader.rpm;
              if (!batch.status_matching || batch.status_matching === "-") batch.status_matching = refHeader.status_matching;
            }
          } catch (e) {
            console.warn("Fallback query for batch specs failed:", e);
          }
        }
      }
    }

    return {
      success: true,
      data: pagedBatches,
      total: totalBatches,
      activeBlocks: activeBlocksSummary,
    };
  } catch (err: any) {
    console.error("Server action error in searchEmployeeHistory:", err);
    return { success: false, error: err.message || "Gagal memuat riwayat." };
  }
}

export async function getEmployeeHistoryDetail(
  headerId: string,
): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (
      !supabaseUrl ||
      !supabaseAnonKey ||
      supabaseAnonKey === "your_supabase_anon_key_here"
    ) {
      return { success: false, error: "Database not configured." };
    }

    const supabase = await createClient();

    // Fetch Header with relations
    const { data: header, error: headerError } = await supabase
      .from("production_headers")
      .select("*, operators(nama_operator), groups(nama_grup)")
      .eq("id", headerId)
      .single();

    if (headerError) return { success: false, error: headerError.message };

    // Fetch Details with defects
    const { data: details, error: detailsError } = await supabase
      .from("production_details")
      .select("*, production_defects(*)")
      .eq("header_id", headerId)
      .order("pcs_index", { ascending: true });

    if (detailsError) return { success: false, error: detailsError.message };

    // Fetch Downtime Records
    const { data: downtime_records, error: downtimeError } = await supabase
      .from("downtime_records")
      .select("*")
      .eq("header_id", headerId);

    if (downtimeError) return { success: false, error: downtimeError.message };

    return {
      success: true,
      data: {
        ...((header || {}) as Record<string, any>),
        downtime_records: downtime_records || [],
        details: details || [],
      },
    };
  } catch (err: any) {
    console.error("Server action error in getEmployeeHistoryDetail:", err);
    return {
      success: false,
      error: err.message || "Gagal memuat detail riwayat.",
    };
  }
}

export async function updateProductionReport(
  headerId: string,
  data: any,
): Promise<{ success: boolean; error?: string }> {
  try {
    console.log(
      "UPDATE PRODUCTION REPORT DATA:",
      JSON.stringify(data, null, 2),
    );
    const supabase = await createClient();

    // Parse values
    const rpmNum = data.rpm ? parseInt(data.rpm) : null;
    const potonganKeNum = data.potonganKe ? parseInt(data.potonganKe) : null;
    let totalDowntimeNum = 0;
    if (data.downtimeEvents && data.downtimeEvents.length > 0) {
      totalDowntimeNum = data.downtimeEvents.reduce(
        (acc: number, curr: any) => acc + (curr.durasiDetik || 0),
        0,
      );
    } else if (data.totalDowntime && parseInt(data.totalDowntime) > 0) {
      totalDowntimeNum = parseInt(data.totalDowntime);
    }

    // Cek duplikasi potongan_ke dan panel_no
    // Izinkan panel yang sama jika operator berbeda, atau jika salah satu panel adalah panel BS / Gagal Cacat
    if (potonganKeNum && data.panelNo) {
      const operatorIdNum =
        data.operatorId && !isNaN(parseInt(data.operatorId))
          ? parseInt(data.operatorId)
          : null;

      const isBsFromPcs = data.pcsData && data.pcsData.some((p: any) => p.isBs === true || parseInt(p.jmlHasilProduksi) === 0 || p.jmlHasilProduksi === "0");
      const isBsFromFlag = Boolean(data.isPanelGagal || String(data.panelNo || "").toUpperCase().includes("(BS)"));

      const { data: currentHeaderInDb } = await supabase
        .from("production_headers")
        .select("panel_no, production_details(jml_hasil_produksi, status_inspeksi, kategori_masalah)")
        .eq("id", headerId)
        .maybeSingle();

      const isCurrentDbBs = currentHeaderInDb && (
        String(currentHeaderInDb.panel_no || "").toUpperCase().includes("(BS)") ||
        currentHeaderInDb.production_details?.some((d: any) => d.jml_hasil_produksi === 0 || d.status_inspeksi === "BS" || String(d.kategori_masalah || "").toUpperCase().includes("BS"))
      );

      const isCurrentBs = isBsFromPcs || isBsFromFlag || isCurrentDbBs;

      // Jika yang diedit adalah panel BS, jangan diblokir (operator boleh punya panel BS dan panel Normal untuk nomor yang sama)
      if (!isCurrentBs) {
        let dupQuery = supabase
          .from("production_headers")
          .select(`
            id,
            panel_no,
            production_details (
              jml_hasil_produksi,
              status_inspeksi,
              kategori_masalah,
              is_deleted
            )
          `)
          .eq("nomor_mc", data.nomorMc)
          .eq("potongan_ke", potonganKeNum)
          .eq("panel_no", data.panelNo)
          .neq("id", headerId);

        if (operatorIdNum) {
          dupQuery = dupQuery.eq("operator_id", operatorIdNum);
        }

        const { data: existingPanels } = await dupQuery;

        if (existingPanels && existingPanels.length > 0) {
          const hasNormalDuplicate = existingPanels.some((ep: any) => {
            const allDeleted = ep.production_details && ep.production_details.length > 0 &&
              ep.production_details.every((d: any) => d.is_deleted || d.status_inspeksi === "Dihapus");
            if (allDeleted) return false;

            const isEpBs = String(ep.panel_no || "").toUpperCase().includes("(BS)") ||
              ep.production_details?.some((d: any) => d.jml_hasil_produksi === 0 || d.status_inspeksi === "BS" || String(d.kategori_masalah || "").toUpperCase().includes("BS"));
            return !isEpBs;
          });

          if (hasNormalDuplicate) {
            return {
              success: false,
              error: `Potongan ke-${potonganKeNum} dengan Panel ${data.panelNo} sudah ada untuk operator ini!`,
            };
          }
        }
      }
    }

    // 1. Update Header
    const { error: headerError } = await supabase
      .from("production_headers")
      .update({
        operator_id:
          data.operatorId &&
            !isNaN(parseInt(data.operatorId))
            ? parseInt(data.operatorId)
            : null,
        group_id: normalizeGroupId(data.groupId),
        design_id: data.designId,
        nomor_mc: data.nomorMc || null,
        course: data.course || null,
        rpm: rpmNum,
        potongan_ke: potonganKeNum,
        panel_no: data.panelNo || "1",
        pcs: data.pcsData?.length || 0,
        tanggal_potong: data.tanggalPotong || null,
        pick: data.pick || null,
        pic: data.pic || null,
        created_by_name: data.created_by_name || null,
        no_order_barang: data.noOrderBarang || null,
        no_customer: data.noCustomer || null,
        jenis_benang_dasar: data.jenisBenangDasar || null,
        liner: data.liner || null,
        heavy: data.heavy || null,
        shadow: data.shadow || null,
        pinggiran: data.pinggiran || null,
        total_downtime_detik: totalDowntimeNum,
        downtime_events:
          data.downtimeEvents && data.downtimeEvents.length > 0
            ? JSON.stringify(data.downtimeEvents)
            : null,
        operator_backup: data.operatorBackup || null,
      })
      .eq("id", headerId);

    if (headerError) throw new Error(headerError.message);

    // 1b. Jika yang di-update adalah Panel 1, otomatis sinkronkan data header (operator, group, design) ke BS AWAL
    const isPanelOne = parseInt(String(data.panelNo || "0")) === 1 || data.panelNo === "1";
    if (isPanelOne && data.nomorMc && potonganKeNum) {
      const newOperatorId =
        data.operatorId && !isNaN(parseInt(data.operatorId))
          ? parseInt(data.operatorId)
          : null;
      await supabase
        .from("production_headers")
        .update({
          operator_id: newOperatorId,
          group_id: normalizeGroupId(data.groupId),
          design_id: data.designId,
          pic: data.pic || null,
          created_by_name: data.created_by_name || null,
        })
        .eq("nomor_mc", data.nomorMc)
        .eq("potongan_ke", potonganKeNum)
        .eq("panel_no", "BS AWAL");
    }

    // 2. Fetch old details to preserve downstream data (inspeksi, mending, etc)
    const { data: oldDetails } = await supabase
      .from("production_details")
      .select("*")
      .eq("header_id", headerId);

    if (oldDetails && oldDetails.length > 0) {
      const oldDetailIds = oldDetails.map(d => d.id);
      // Hapus data cacat (defects) yang berelasi dengan details ini terlebih dahulu
      await supabase
        .from("production_defects")
        .delete()
        .in("production_detail_id", oldDetailIds);
    }

    // Delete old downtime records
    await supabase.from("downtime_records").delete().eq("header_id", headerId);

    const downtimeRecordsData: any[] = [];
    if (data.downtimeEvents && data.downtimeEvents.length > 0) {
      data.downtimeEvents.forEach((dt: any) => {
        if (dt.problems && Array.isArray(dt.problems)) {
          dt.problems.forEach((p: any) => {
            downtimeRecordsData.push({
              header_id: headerId,
              kategori: p.kategori || dt.kategori,
              detail: p.details ? (Array.isArray(p.details) ? p.details.join(", ") : p.details) : dt.detail,
              durasi_detik: dt.durasiDetik || 0,
              blok: p.blok || dt.blok || null
            });
          });
        } else if (dt.kategori) {
          downtimeRecordsData.push({
            header_id: headerId,
            kategori: dt.kategori,
            detail: dt.detail,
            durasi_detik: dt.durasiDetik || 0,
            blok: dt.blok || null
          });
        }
      });
    }

    const productionDefectsData: any[] = [];

    // 3. Prepare updated details
    if (data.pcsData && data.pcsData.length > 0) {
      const detailData = data.pcsData.map((pcsItem: any, idx: number) => {
        const detailId = generateExcelStyleId() + "-" + idx;
        const isBsForce = Boolean(data.isPanelGagal || pcsItem.isBs || pcsItem.jmlHasilProduksi === "0" || pcsItem.jmlHasilProduksi === 0);
        const jmlHasilNum = isBsForce
          ? 0
          : (pcsItem.jmlHasilProduksi
            ? parseInt(pcsItem.jmlHasilProduksi)
            : null);
        const pcsIndexNum = pcsItem.pcsIndex
          ? parseInt(pcsItem.pcsIndex)
          : null;

        const oldDetail = oldDetails?.find((d: any) => d.pcs_index === pcsIndexNum) || {};

        // Filter event khusus untuk PCS ini atau "Semua"
        const matchedEvents = data.downtimeEvents
          ? data.downtimeEvents.filter(
            (e: any) =>
              !e.pcsKe ||
              e.pcsKe === "Semua" ||
              e.pcsKe
                .split(",")
                .map((x: string) => x.trim())
                .includes((idx + 1).toString()),
          )
          : [];

        let kategoriStr = null;
        let detailStr = null;
        let blokStr = null;
        let indikatorStop = false;

        if (matchedEvents.length > 0) {
          const allCats = new Set<string>();
          const allDetails = new Set<string>();
          const allBloks = new Set<string>();

          matchedEvents.forEach((e: any) => {
            if (e.problems && Array.isArray(e.problems)) {
              e.problems.forEach((p: any) => {
                if (p.kategori) allCats.add(p.kategori);
                if (p.blok) allBloks.add(`Blok ${p.blok}`);
                let meterForThisPcs = "";
                if (p.meter) {
                  if (data.pcsData.length === 1) {
                    meterForThisPcs = p.meter;
                  } else {
                    const match = p.meter.match(new RegExp(`PCS ${idx + 1}:\\s*([^,]+)`));
                    if (match) meterForThisPcs = match[1].trim();
                  }
                  if (meterForThisPcs) {
                    meterForThisPcs = meterForThisPcs.replace(/\b0+(\d+)\b/g, "$1");
                  }
                }

                if (p.details && Array.isArray(p.details)) {
                  p.details.forEach((d: string) => {
                    let detailText = d;
                    if (meterForThisPcs) {
                      detailText += ` (Titik: ${meterForThisPcs}m)`;
                    }
                    allDetails.add(detailText);

                    productionDefectsData.push({
                      production_detail_id: oldDetail.id || detailId,
                      kategori: p.kategori,
                      detail: d,
                      meter: meterForThisPcs || null,
                      blok: p.blok || null
                    });
                  });
                } else if (p.kategori) {
                  productionDefectsData.push({
                    production_detail_id: oldDetail.id || detailId,
                    kategori: p.kategori,
                    detail: null,
                    meter: meterForThisPcs || null,
                    blok: p.blok || null
                  });
                }
              });
            } else if (e.kategori) {
              allCats.add(e.kategori);
              if (e.detail) allDetails.add(e.detail);
              if (e.blok) allBloks.add(`Blok ${e.blok}`);

              productionDefectsData.push({
                production_detail_id: oldDetail.id || detailId,
                kategori: e.kategori,
                detail: e.detail || null,
                meter: e.meter || null,
                blok: e.blok || null
              });
            }
          });

          kategoriStr = Array.from(allCats).join(", ");
          detailStr = Array.from(allDetails).join(", ");
          blokStr = Array.from(allBloks).join(", ");
          indikatorStop = true;
        }

        let keteranganStr: string | null = null;
        if (blokStr) {
          keteranganStr = blokStr;
        }

        let fallbackKeterangan = oldDetail.keterangan_cacat !== undefined ? oldDetail.keterangan_cacat : null;

        if (data.jenisLaporan !== undefined) {
          if (fallbackKeterangan) {
            fallbackKeterangan = fallbackKeterangan.replace(/\[?(LAPORAN|SEBELUM)?\s*ISTIRAHAT\]?/gi, "").trim();
            if (fallbackKeterangan === "") fallbackKeterangan = null;
          }
          if (data.jenisLaporan === "Mulai Istirahat") {
            keteranganStr = keteranganStr ? keteranganStr + " [SEBELUM ISTIRAHAT]" : "[SEBELUM ISTIRAHAT]";
          } else if (data.jenisLaporan === "Selesai Istirahat" || data.jenisLaporan?.startsWith("Istirahat")) {
            keteranganStr = keteranganStr ? keteranganStr + " [LAPORAN ISTIRAHAT]" : "[LAPORAN ISTIRAHAT]";
          }
        } else {
          // Pertahankan [LAPORAN ISTIRAHAT] atau [SEBELUM ISTIRAHAT] jika sebelumnya ada
          if (fallbackKeterangan) {
            if (fallbackKeterangan.includes("[LAPORAN ISTIRAHAT]")) {
              keteranganStr = keteranganStr ? keteranganStr + " [LAPORAN ISTIRAHAT]" : "[LAPORAN ISTIRAHAT]";
            } else if (fallbackKeterangan.includes("[SEBELUM ISTIRAHAT]")) {
              keteranganStr = keteranganStr ? keteranganStr + " [SEBELUM ISTIRAHAT]" : "[SEBELUM ISTIRAHAT]";
            }
          }
        }

        if (oldDetail.keterangan_cacat && oldDetail.keterangan_cacat.includes("[TAMBAHAN QC]")) {
          keteranganStr = keteranganStr ? keteranganStr + " [TAMBAHAN QC]" : "[TAMBAHAN QC]";
        }

        return {
          ...oldDetail,
          id: oldDetail.id || detailId,
          header_id: headerId,
          pcs_index: pcsIndexNum,
          jml_hasil_produksi: jmlHasilNum,
          indikator_stop: indikatorStop,
          kategori_masalah: kategoriStr,
          detail_masalah: detailStr,
          keterangan_cacat: keteranganStr || null,
          meter_kain: pcsItem.meterKain || oldDetail.meter_kain || null,
          roll_no: pcsItem.rollNo || oldDetail.roll_no || null,
        };
      });

      // Delete details for any removed PCS indices
      const newPcsIndices = (data.pcsData || []).map((p: any) => p.pcsIndex ? parseInt(p.pcsIndex) : null).filter(Boolean);
      const removedDetails = (oldDetails || []).filter((d: any) => !newPcsIndices.includes(d.pcs_index));
      const removedDetailIds = removedDetails.map((d: any) => d.id);

      if (removedDetailIds.length > 0) {
        await supabase.from("mending_items").delete().in("production_detail_id", removedDetailIds);
        await supabase.from("qc_inspection_items").delete().in("production_detail_id", removedDetailIds);
        await supabase.from("production_defects").delete().in("production_detail_id", removedDetailIds);
        await supabase.from("production_details").delete().in("id", removedDetailIds);
      }

      // Upsert details so existing IDs & qc_inspection_items foreign keys remain valid
      const { error: upsertError } = await supabase
        .from("production_details")
        .upsert(detailData, { onConflict: "id" });

      if (upsertError) throw new Error(upsertError.message);

      // C. Insert ke Tabel production_defects
      if (productionDefectsData.length > 0) {
        const { error: defectError } = await supabase
          .from("production_defects")
          .insert(productionDefectsData);
        if (defectError) {
          console.error("Gagal menyimpan production_defects:", defectError);
        }
      }

      // D. Insert ke Tabel downtime_records
      if (downtimeRecordsData.length > 0) {
        const { error: downtimeError } = await supabase
          .from("downtime_records")
          .insert(downtimeRecordsData);
        if (downtimeError) {
          console.error("Gagal menyimpan downtime_records:", downtimeError);
        }
      }

      // Update tanggal_potong massal untuk potongan_ke yang sama
      if (data.tanggalPotong && data.nomorMc && potonganKeNum) {
        // Cek dan buat BS AKHIR jika belum ada
        const { data: existingBsAkhir } = await supabase
          .from("production_headers")
          .select("id")
          .eq("nomor_mc", data.nomorMc)
          .eq("potongan_ke", potonganKeNum)
          .eq("panel_no", "BS AKHIR")
          .limit(1);

        if (!existingBsAkhir || existingBsAkhir.length === 0) {
          const bsAkhirHeaderId = generateExcelStyleId();
          const bsAkhirHeader = {
            id: bsAkhirHeaderId,
            tgl: data.tanggalProduksi || data.tanggalPotong,
            tanggal_jam: (data.tanggalPotong || data.tanggalProduksi || "") + " 00:00:00",
            operator_id:
              data.operatorId && !isNaN(parseInt(data.operatorId))
                ? parseInt(data.operatorId)
                : null,
            group_id: normalizeGroupId(data.groupId),
            design_id: data.designId,
            nomor_mc: data.nomorMc || null,
            course: data.course || null,
            rpm: rpmNum,
            potongan_ke: potonganKeNum,
            panel_no: "BS AKHIR",
            pcs: data.pcsData?.length || 1,
            tanggal_potong: data.tanggalPotong,
            pick: data.pick || null,
            pic: data.pic || null,
            created_by_name: data.created_by_name || null,
            no_order_barang: data.noOrderBarang || null,
            no_customer: data.noCustomer || null,
            jenis_benang_dasar: data.jenisBenangDasar || null,
            liner: data.liner || null,
            heavy: data.heavy || null,
            shadow: data.shadow || null,
            pinggiran: data.pinggiran || null,
            idempotency_key: null,
          };
          const bsAkhirDetails = (data.pcsData || []).map((pcsItem: any, idx: number) => ({
            id: generateExcelStyleId() + "-bs-akhir-upd-" + idx,
            header_id: bsAkhirHeaderId,
            pcs_index: parseInt(pcsItem.pcsIndex || (idx + 1).toString()),
            jml_hasil_produksi: 0,
            indikator_stop: false,
            kategori_masalah: "BS",
            detail_masalah: "Sisa Akhir Potongan",
            spesifik_masalah: null,
            keterangan_cacat: "Sisa Akhir Potongan",
            meter_kain: null,
            status_inspeksi: "BS",
          }));

          await supabase.from("production_headers").insert(bsAkhirHeader);
          await supabase.from("production_details").insert(bsAkhirDetails as any);
        }

        // Ambil ID laporan sebelumnya yang terkait
        const { data: previousHeaders } = await supabase
          .from("production_headers")
          .select("*, production_details(*)")
          .eq("nomor_mc", data.nomorMc)
          .eq("potongan_ke", potonganKeNum)
          .neq("id", headerId);

        await supabase
          .from("production_headers")
          .update({ tanggal_potong: data.tanggalPotong })
          .eq("nomor_mc", data.nomorMc)
          .eq("potongan_ke", potonganKeNum);

        // Auto-archive PDF Riwayat Input per potongan ke Google Drive (non-blocking)
        try {
          const { triggerAutoArchivePdfToDrive } = await import("@/actions/drive-pdf-actions");
          await triggerAutoArchivePdfToDrive({
            nomorMc: data.nomorMc,
            potonganKe: potonganKeNum,
          });
        } catch {}

        // Trigger sinkronisasi update ke Google Sheets untuk panel-panel sebelumnya
        const sheetUrl =
          process.env.GOOGLE_SHEET_URL ||
          process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL;
        if (sheetUrl && previousHeaders && previousHeaders.length > 0) {
          let massPayload: any[] = [];
          for (const h of previousHeaders as any[]) {
            const details = h.production_details || [];
            for (const detail of details) {
              massPayload.push({
                id_header: h.id,
                pcs_index: detail.pcs_index || "",
                tanggal_potong: data.tanggalPotong,
              });
            }
          }

          if (massPayload.length > 0) {
            fetch(sheetUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "update", data: massPayload }),
            }).catch((err) =>
              console.error("Gagal sinkron massal Google Sheets:", err),
            );
          }
        }
      }

      const sheetUrl =
        process.env.GOOGLE_SHEET_URL ||
        process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL;
      if (sheetUrl) {
        const payload = detailData.map((detail: any) => ({
          id_header: headerId,
          tanggal_jam:
            data.tanggalJam ||
            new Intl.DateTimeFormat("sv-SE", {
              timeZone: "Asia/Jakarta",
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
              hour12: false,
            }).format(new Date()),
          mesin: data.nomorMc || "",
          pick: data.pick || "",
          course: data.course || "",
          rpm: data.rpm ?? "",
          operator: data.pic || data.operatorId?.[0] || "",
          grup: data.grupName || data.groupId || "",
          design: data.designName || data.designId || "",
          status_matching: data.statusMatching || "",
          panel: data.panelNo || "",
          potongan_ke: data.potonganKe ?? "",
          no_order: data.noOrderBarang || "",
          no_customer: data.noCustomer || "",
          total_downtime: data.totalDowntime ?? 0,
          pcs_index: detail.pcs_index || "",
          jml_hasil: detail.jml_hasil_produksi ?? 0,
          meter_kain: detail.meter_kain ?? "",
          roll_no: detail.roll_no || "",
          indikator_stop: detail.indikator_stop ? "Ya" : "Tidak",
          kategori_masalah: detail.kategori_masalah || "",
          detail_masalah: detail.detail_masalah || "",
          keterangan_cacat: detail.keterangan_cacat || "",
          meter_awal: "",
          meter_akhir: "",
          total_produksi_meter: "",
          tanggal_potong: data.tanggalPotong || "",
        }));

        fetch(sheetUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update",
            id_header: headerId,
            data: payload,
          }),
        })
          .then(async (res) => {
            if (res.ok) {
              const client = await createClient();
              await client
                .from("production_headers")
                .update({ is_synced_to_sheet: true })
                .eq("id", headerId);
            }
          })
          .catch((err) => console.error("Gagal sinkron Google Sheets:", err));
      }
    }

    revalidatePath("/(employee)/history");
    return { success: true };
  } catch (err: any) {
    console.error("Error updating report:", err);
    return {
      success: false,
      error: err.message || "Gagal memperbarui data laporan.",
    };
  }
}

export async function markPotonganAsCut(
  nomorMc: string,
  potonganKe: string | number,
  tanggalPotong?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const potonganNum = parseInt(String(potonganKe));
    const targetDate = tanggalPotong || new Date().toISOString().split("T")[0];

    // 1. Ambil data headers untuk potongan ini
    const { data: headers, error: fetchErr } = await supabase
      .from("production_headers")
      .select("*, production_details(*)")
      .eq("nomor_mc", nomorMc)
      .eq("potongan_ke", potonganNum)
      .order("tanggal_jam", { ascending: true });

    if (fetchErr) throw fetchErr;
    if (!headers || headers.length === 0) {
      return { success: false, error: "Data potongan tidak ditemukan." };
    }

    // 2. Cek apakah BS AKHIR sudah ada
    const hasBsAkhir = headers.some(
      (h: any) => String(h.panel_no || "").trim().toUpperCase() === "BS AKHIR"
    );

    if (!hasBsAkhir) {
      const lastHeader = headers[headers.length - 1];
      const pcsCount = lastHeader.production_details?.length || 1;
      const bsAkhirHeaderId = generateExcelStyleId();

      const bsAkhirHeader = {
        id: bsAkhirHeaderId,
        tgl: lastHeader.tgl || targetDate,
        tanggal_jam: lastHeader.tanggal_jam || `${targetDate} 00:00:00`,
        operator_id: lastHeader.operator_id,
        group_id: normalizeGroupId(lastHeader.group_id),
        design_id: lastHeader.design_id,
        nomor_mc: lastHeader.nomor_mc,
        status_matching: lastHeader.status_matching,
        course: lastHeader.course,
        rpm: lastHeader.rpm,
        potongan_ke: potonganNum,
        panel_no: "BS AKHIR",
        pcs: lastHeader.pcs || pcsCount,
        tanggal_potong: targetDate,
        pick: lastHeader.pick,
        no_order_barang: lastHeader.no_order_barang,
        no_customer: lastHeader.no_customer,
        jenis_benang_dasar: lastHeader.jenis_benang_dasar,
        liner: lastHeader.liner,
        heavy: lastHeader.heavy,
        shadow: lastHeader.shadow,
        pinggiran: lastHeader.pinggiran,
        idempotency_key: null,
      };

      const bsAkhirDetails = Array.from({ length: pcsCount }).map((_, idx) => ({
        id: generateExcelStyleId() + "-bs-akhir-manual-" + idx,
        header_id: bsAkhirHeaderId,
        pcs_index: idx + 1,
        jml_hasil_produksi: 0,
        indikator_stop: false,
        kategori_masalah: "BS",
        detail_masalah: "Sisa Akhir Potongan",
        spesifik_masalah: null,
        keterangan_cacat: "Sisa Akhir Potongan",
        meter_kain: null,
        status_inspeksi: "BS",
      }));

      await supabase.from("production_headers").insert(bsAkhirHeader);
      await supabase.from("production_details").insert(bsAkhirDetails as any);
    }

    // 3. Update tanggal_potong untuk semua header potongan ini
    await supabase
      .from("production_headers")
      .update({ tanggal_potong: targetDate })
      .eq("nomor_mc", nomorMc)
      .eq("potongan_ke", potonganNum);

    // 4. Auto-archive PDF Riwayat Input per potongan ke Google Drive (non-blocking)
    try {
      const { triggerAutoArchivePdfToDrive } = await import("@/actions/drive-pdf-actions");
      await triggerAutoArchivePdfToDrive({
        nomorMc,
        potonganKe: potonganNum,
      });
    } catch {}

    revalidatePath("/(employee)/history");
    return { success: true };
  } catch (err: any) {
    console.error("Error markPotonganAsCut:", err);
    return { success: false, error: err.message || "Gagal menandai potong kain." };
  }
}

