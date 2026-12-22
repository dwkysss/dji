"use server";

import { continuousFormSchema, ContinuousFormInput } from "@/lib/schemas";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { getShiftDate, getShiftName, parseAsWibDate, getJakartaDateTimeString, getCalendarDateTimeFromShift, normalizeGroupId } from "@/lib/shift-utils";

async function resolveAutomaticMeterStart(input: {
  nomorMc?: string | null;
  designId?: string | null;
  potonganKe?: string | null;
}) {
  if (!input.nomorMc) return 0;
  const nomorMcClean = input.nomorMc.trim();
  const potonganKeNum = input.potonganKe ? parseInt(input.potonganKe) : null;

  // Menggunakan createAdminClient agar query mengabaikan RLS & selalu mendapatkan data terbaru
  const supabase = await createAdminClient();

  // 1. Cari record berdasarkan nomor_mc & potongan_ke
  if (potonganKeNum) {
    // Cari laporan meter_akhir resmi yang > 0 untuk potongan ini
    const { data: finishData } = await supabase
      .from("production_headers")
      .select("meter_akhir")
      .ilike("nomor_mc", nomorMcClean)
      .eq("potongan_ke", potonganKeNum)
      .not("meter_akhir", "is", null)
      .gt("meter_akhir", 0)
      .order("tanggal_jam", { ascending: false })
      .limit(1);

    if (finishData && finishData.length > 0 && finishData[0].meter_akhir !== null) {
      const finish = parseFloat(finishData[0].meter_akhir as any);
      if (Number.isFinite(finish) && finish > 0) return finish;
    }

    // Cari laporan meter_awal yang > 0 untuk potongan ini jika meter_akhir belum ada
    const { data: startData } = await supabase
      .from("production_headers")
      .select("meter_awal")
      .ilike("nomor_mc", nomorMcClean)
      .eq("potongan_ke", potonganKeNum)
      .not("meter_awal", "is", null)
      .gt("meter_awal", 0)
      .order("tanggal_jam", { ascending: false })
      .limit(1);

    if (startData && startData.length > 0 && startData[0].meter_awal !== null) {
      const start = parseFloat(startData[0].meter_awal as any);
      if (Number.isFinite(start) && start > 0) return start;
    }

    // Jika potongan ini belum memiliki record meter > 0 (potongan baru), mulai dari 0
    return 0;
  }

  // 2. Fallback: Cari record paling akhir dari mesin ini secara umum
  const { data: latestGeneral } = await supabase
    .from("production_headers")
    .select("tanggal_potong")
    .ilike("nomor_mc", nomorMcClean)
    .order("tanggal_jam", { ascending: false })
    .limit(1);

  if (latestGeneral && latestGeneral.length > 0 && latestGeneral[0].tanggal_potong) {
    return 0;
  }

  const { data: latestFinishGeneral } = await supabase
    .from("production_headers")
    .select("meter_akhir")
    .ilike("nomor_mc", nomorMcClean)
    .not("meter_akhir", "is", null)
    .gt("meter_akhir", 0)
    .order("tanggal_jam", { ascending: false })
    .limit(1);

  if (latestFinishGeneral && latestFinishGeneral.length > 0 && latestFinishGeneral[0].meter_akhir !== null) {
    const finish = parseFloat(latestFinishGeneral[0].meter_akhir as any);
    if (Number.isFinite(finish) && finish > 0) return finish;
  }

  return 0;
}

export async function checkOperatorHandoverStatus(input: {
  nomorMc?: string | null;
  potonganKe?: string | null;
  currentOperator?: string | null;
}) {
  try {
    if (!input.nomorMc || !input.potonganKe) {
      return { success: true, needsMeterAwalInput: false, lastOperatorName: null, lastRecordedMeter: 0 };
    }

    const nomorMcClean = input.nomorMc.trim();
    const potonganKeNum = parseInt(input.potonganKe);
    if (isNaN(potonganKeNum)) {
      return { success: true, needsMeterAwalInput: false, lastOperatorName: null, lastRecordedMeter: 0 };
    }

    const supabase = await createAdminClient();

    // Ambil header produksi terakhir pada potongan ini (abaikan baris Downtime Mekanik / Mesin Mati)
    const { data: rawRecentHeaders, error } = await supabase
      .from("production_headers")
      .select("id, pic, panel_no, meter_awal, meter_akhir, total_produksi_meter, tanggal_jam, operator_backup")
      .ilike("nomor_mc", nomorMcClean)
      .eq("potongan_ke", potonganKeNum)
      .order("tanggal_jam", { ascending: false })
      .limit(20);

    const recentHeaders = (rawRecentHeaders || []).filter((h) => {
      const pNo = String(h.panel_no || "").trim().toLowerCase();
      const rowId = String(h.id || "").toLowerCase();
      if (pNo === "downtime mekanik (direct)" || pNo === "berhenti") return false;
      if (rowId.startsWith("mekanik-") || rowId.startsWith("blk-")) return false;
      return true;
    });

    if (error || recentHeaders.length === 0) {
      // Potongan masih baru / belum ada produksi meteran
      return { success: true, needsMeterAwalInput: false, lastOperatorName: null, lastRecordedMeter: 0 };
    }

    const latestHeader = recentHeaders[0];
    const lastPic = (latestHeader.pic || "").trim();
    const currentPic = (input.currentOperator || "").trim();

    // Jika operator sama atau nama belum dipilih
    if (!currentPic || !lastPic || lastPic.toLowerCase() === currentPic.toLowerCase()) {
      return { success: true, needsMeterAwalInput: false, lastOperatorName: lastPic, lastRecordedMeter: latestHeader.meter_akhir || 0 };
    }

    // Terjadi pergantian operator! Cek apakah operator sebelumnya sudah di-finish.
    const lastOpHeaders = recentHeaders.filter(
      (h) => (h.pic || "").trim().toLowerCase() === lastPic.toLowerCase()
    );
    const lastOpLatest = lastOpHeaders[0];

    const isLatestFinished = lastOpLatest && 
                             lastOpLatest.meter_akhir !== null && 
                             lastOpLatest.meter_akhir > 0 && 
                             !lastOpLatest.operator_backup;

    // 1. Cari titik meter tertinggi yang tercatat dari operator sebelumnya
    let lastMeter = 0;
    let opStartMeter = 0;

    for (const h of lastOpHeaders) {
      if (h.meter_akhir && Number(h.meter_akhir) > lastMeter) {
        lastMeter = Number(h.meter_akhir);
      }
      if (h.meter_awal && Number(h.meter_awal) > 0) {
        if (opStartMeter === 0 || Number(h.meter_awal) < opStartMeter) {
          opStartMeter = Number(h.meter_awal);
        }
      }
    }

    // 2. Jika operator sebelumnya belum punya meter_awal (misal hanya catat masalah/cacat),
    // cari titik serah terima dari operator sebelum dia pada potongan yang sama
    if (opStartMeter === 0) {
      for (const h of recentHeaders) {
        if (h.pic && h.pic.trim().toLowerCase() !== lastPic.toLowerCase()) {
          if (h.meter_akhir && Number(h.meter_akhir) > opStartMeter) {
            opStartMeter = Number(h.meter_akhir);
          }
        }
      }
    }

    // 3. Cek apakah ada catatan titik cacat/trouble pada detail produksi operator sebelumnya
    const headerIds = lastOpHeaders.map((h) => h.id);
    if (headerIds.length > 0) {
      const { data: opDetails } = await supabase
        .from("production_details")
        .select("meter_kain, detail_masalah")
        .in("header_id", headerIds);

      if (opDetails && opDetails.length > 0) {
        for (const d of opDetails) {
          if (d.meter_kain && Number(d.meter_kain) > lastMeter) {
            lastMeter = Number(d.meter_kain);
          }
          if (d.detail_masalah) {
            const match = d.detail_masalah.match(/(?:Titik:\s*|meter\s*|ke-\s*)(\d+)/i);
            if (match && match[1]) {
              const parsedM = Number(match[1]);
              if (parsedM > lastMeter) lastMeter = parsedM;
            }
          }
        }
      }
    }

    const effectiveLastMeter = Math.max(lastMeter, opStartMeter);

    if (isLatestFinished) {
      // Operator lama sudah finish dengan benar
      return {
        success: true,
        needsMeterAwalInput: false,
        lastOperatorName: lastPic,
        lastRecordedMeter: effectiveLastMeter,
        opStartMeter,
      };
    }

    // Operator lama BELUM finish!
    return {
      success: true,
      needsMeterAwalInput: true,
      lastOperatorName: lastPic,
      lastRecordedMeter: effectiveLastMeter,
      opStartMeter,
    };
  } catch (err: any) {
    console.error("Error checkOperatorHandoverStatus:", err);
    return { success: false, needsMeterAwalInput: false, lastOperatorName: null, lastRecordedMeter: 0 };
  }
}

export async function getLastMeterStartByBatch(input: {
  nomorMc?: string | null;
  designId?: string | null;
  potonganKe?: string | null;
}) {
  try {
    const meterStart = await resolveAutomaticMeterStart(input);
    return { success: true, meterStart };
  } catch (error: any) {
    console.error("Error getLastMeterStartByBatch:", error);
    return {
      success: false,
      meterStart: 0,
      error: error.message || "Gagal mengambil meter start",
    };
  }
}

export async function getOriginalT2ATarget(input: {
  nomorMc?: string | null;
  potonganKe?: string | null;
}) {
  try {
    const potonganKeNum = input.potonganKe ? parseInt(input.potonganKe) : null;
    if (!input.nomorMc || !potonganKeNum) return { success: true, originalTarget: null };

    const supabase = await createClient();
    const { data, error } = await supabase
      .from("production_headers")
      .select("meter_awal")
      .eq("nomor_mc", input.nomorMc)
      .eq("potongan_ke", potonganKeNum)
      .not("meter_awal", "is", null)
      .order("tanggal_jam", { ascending: true })
      .limit(1);

    if (error) throw new Error(error.message);
    const firstRecord = data?.[0] as any;
    if (!firstRecord) return { success: true, originalTarget: null };

    const target = parseFloat(firstRecord.meter_awal);
    return { success: true, originalTarget: Number.isFinite(target) ? target : null };
  } catch (error: any) {
    console.error("Error getOriginalT2ATarget:", error);
    return { success: false, originalTarget: null };
  }
}

function generateExcelStyleId(): string {
  const chars = "abcdef0123456789";
  let result = "";
  for (let i = 0; i < 8; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

function parseOptionalMeter(value: string | null | undefined): number | null {
  if (value === undefined || value === null || String(value).trim() === "") {
    return null;
  }
  const num = parseFloat(String(value));
  return Number.isFinite(num) ? num : null;
}

export async function submitOperatorHandover(input: {
  nomorMc: string;
  potonganKe: string | number;
  incomingOperator: string;
  handoverMeter: number;
}) {
  try {
    if (!input.nomorMc || !input.potonganKe || input.handoverMeter === undefined || input.handoverMeter === null) {
      return { success: false, message: "Parameter serah terima tidak lengkap." };
    }

    const nomorMcClean = input.nomorMc.trim();
    const potonganKeNum = typeof input.potonganKe === "number" ? input.potonganKe : parseInt(input.potonganKe);
    const handoverMeterNum = Number(input.handoverMeter);

    if (isNaN(potonganKeNum) || isNaN(handoverMeterNum) || handoverMeterNum < 0) {
      return { success: false, message: "Nomor potongan atau counter meter tidak valid." };
    }

    const supabase = await createAdminClient();

    // Ambil header pada potongan ini
    const { data: recentHeaders, error } = await supabase
      .from("production_headers")
      .select("id, tgl, operator_id, group_id, design_id, pic, meter_awal, meter_akhir, total_produksi_meter, tanggal_jam, operator_backup, pcs")
      .ilike("nomor_mc", nomorMcClean)
      .eq("potongan_ke", potonganKeNum)
      .order("tanggal_jam", { ascending: false })
      .limit(10);

    if (error || !recentHeaders || recentHeaders.length === 0) {
      return { success: false, message: "Tidak ditemukan data produksi sebelumnya pada potongan ini." };
    }

    const latestHeader = recentHeaders[0];
    const lastPic = (latestHeader.pic || "").trim();

    if (!lastPic) {
      return { success: false, message: "Nama operator sebelumnya tidak terdata." };
    }

    // Cari seluruh header milik operator sebelumnya di potongan ini
    const lastOpHeaders = recentHeaders.filter(
      (h) => (h.pic || "").trim().toLowerCase() === lastPic.toLowerCase()
    );
    const lastOpLatest = lastOpHeaders[0];

    if (!lastOpLatest) {
      return { success: false, message: "Header operator sebelumnya tidak ditemukan." };
    }

    // Cari titik meter awal & akhir yang tercatat sebelumnya
    let prevFinishMeter = 0;
    let opStartMeter = 0;
    for (const ph of lastOpHeaders) {
      if (ph.meter_akhir && Number(ph.meter_akhir) > prevFinishMeter) {
        prevFinishMeter = Number(ph.meter_akhir);
      }
      if (ph.meter_awal && Number(ph.meter_awal) > 0) {
        if (opStartMeter === 0 || Number(ph.meter_awal) < opStartMeter) {
          opStartMeter = Number(ph.meter_awal);
        }
      }
    }

    if (opStartMeter === 0) {
      for (const h of recentHeaders) {
        if (h.pic && h.pic.trim().toLowerCase() !== lastPic.toLowerCase()) {
          if (h.meter_akhir && Number(h.meter_akhir) > opStartMeter) {
            opStartMeter = Number(h.meter_akhir);
          }
        }
      }
    }

    const closingStart = prevFinishMeter > 0 ? prevFinishMeter : (opStartMeter > 0 ? opStartMeter : (lastOpLatest.meter_awal || 0));
    const closingEnd = handoverMeterNum;

    if (closingEnd < closingStart) {
      return {
        success: false,
        message: `Counter meter serah terima (${closingEnd}m) tidak boleh lebih kecil dari meter tercatat sebelumnya (${closingStart}m).`
      };
    }

    const closingTotal = closingEnd - closingStart;

    if (lastOpLatest.meter_akhir === null || lastOpLatest.meter_akhir === undefined) {
      // Update header operator sebelumnya yang belum memiliki meter_akhir
      const { error: updateErr } = await supabase
        .from("production_headers")
        .update({
          meter_awal: closingStart,
          meter_akhir: closingEnd,
          total_produksi_meter: closingTotal,
        })
        .eq("id", lastOpLatest.id);

      if (updateErr) {
        throw new Error("Gagal mengupdate header operator sebelumnya: " + updateErr.message);
      }
      console.log(`[Handover] Updated header ${lastOpLatest.id} for ${lastPic}: ${closingStart}m -> ${closingEnd}m (${closingTotal}m)`);
    } else if (closingEnd > closingStart) {
      // Buat header penutup jika header sebelumnya sudah memiliki meter_akhir
      const closingHeaderId = generateExcelStyleId();
      let closingGroupId = lastOpLatest.group_id;
      if (!closingGroupId && lastOpLatest.operator_id) {
        try {
          const { data: opInfo } = await supabase
            .from("operators")
            .select("shift")
            .eq("id", lastOpLatest.operator_id)
            .maybeSingle();
          if (opInfo?.shift) {
            const s = opInfo.shift.toUpperCase();
            closingGroupId = s === "A" ? 1 : s === "B" ? 2 : s === "C" ? 3 : null;
          }
        } catch (e) {}
      }

      const { error: insertErr } = await supabase
        .from("production_headers")
        .insert({
          id: closingHeaderId,
          tgl: lastOpLatest.tgl || getShiftDate(new Date()),
          tanggal_jam: new Date().toISOString(),
          operator_id: lastOpLatest.operator_id,
          group_id: closingGroupId,
          design_id: lastOpLatest.design_id,
          nomor_mc: nomorMcClean,
          potongan_ke: potonganKeNum,
          panel_no: "METERAN",
          pcs: Number(lastOpLatest.pcs) || 1,
          meter_awal: closingStart,
          meter_akhir: closingEnd,
          total_produksi_meter: closingTotal,
          pic: lastPic,
          status_matching: "OK",
        });

      if (insertErr) {
        throw new Error("Gagal membuat header penutup operator sebelumnya: " + insertErr.message);
      }
      console.log(`[Handover] Inserted closing header ${closingHeaderId} for ${lastPic}: ${closingStart}m -> ${closingEnd}m (${closingTotal}m)`);
    }

    revalidatePath("/(employee)/history");
    revalidatePath("/(employee)/dashboard");

    return {
      success: true,
      lastOperatorName: lastPic,
      handoverMeter: closingEnd,
      closingTotal,
    };
  } catch (err: any) {
    console.error("Error submitOperatorHandover:", err);
    return { success: false, message: err?.message || "Terjadi kesalahan saat serah terima shift" };
  }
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

async function applyT2ACutDateUpdate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  input: {
    nomorMc: string;
    potonganKeNum: number;
    tanggalPotong: string;
    /** Header yang baru di-insert; baris ini sudah punya tanggal potong di sheet POST */
    excludeHeaderId?: string;
  },
) {
  const { data: allHeaders, error: headersError } = await supabase
    .from("production_headers")
    .select("*, production_details(*)")
    .eq("nomor_mc", input.nomorMc)
    .eq("potongan_ke", input.potonganKeNum);

  if (headersError) {
    throw new Error(
      "Gagal mencari data meteran untuk potong kain: " + headersError.message,
    );
  }

  if (!allHeaders || allHeaders.length === 0) {
    return {
      success: false as const,
      error: `Belum ada data meteran untuk Mesin ${input.nomorMc} Potongan ${input.potonganKeNum}. Potong kain hanya bisa update data yang sudah ada.`,
    };
  }

  const previousHeaders = input.excludeHeaderId
    ? allHeaders.filter((h) => h.id !== input.excludeHeaderId)
    : allHeaders;

  if (!input.excludeHeaderId && previousHeaders.length === 0) {
    return {
      success: false as const,
      error: `Belum ada data meteran untuk Mesin ${input.nomorMc} Potongan ${input.potonganKeNum}. Potong kain hanya bisa update data yang sudah ada.`,
    };
  }

  const { error: cutUpdateError } = await supabase
    .from("production_headers")
    .update({ tanggal_potong: input.tanggalPotong })
    .eq("nomor_mc", input.nomorMc)
    .eq("potongan_ke", input.potonganKeNum);

  if (cutUpdateError) {
    throw new Error("Gagal menyimpan tanggal potong: " + cutUpdateError.message);
  }

  // Auto-archive PDF Riwayat Input per potongan ke Google Drive (non-blocking)
  try {
    const { triggerAutoArchivePdfToDrive } = await import("@/actions/drive-pdf-actions");
    await triggerAutoArchivePdfToDrive({
      nomorMc: input.nomorMc,
      potonganKe: input.potonganKeNum,
    });
  } catch {}

  const sheetUrl = process.env.GOOGLE_SHEET_URL || process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL;
  if (sheetUrl && previousHeaders.length > 0) {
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
          tanggal_potong: input.tanggalPotong,
        });
      }
    }

    if (massPayload.length > 0) {
      fetch(sheetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", data: massPayload }),
      }).catch((err) =>
        console.error("Gagal sinkron tanggal potong Google Sheets:", err),
      );
    }
  }

  return { success: true as const };
}

export async function submitContinuousReport(inputData: ContinuousFormInput) {
  try {
    const validated = continuousFormSchema.parse(inputData);

    // Gunakan waktu asli submittedAt dari client (saat operator submit di mesin/lokal)
    // agar sinkronisasi terlambat akibat lag tidak mengubah jam atau shift operasional kerja
    const recordTime = validated.submittedAt ? parseAsWibDate(validated.submittedAt) : new Date();
    let tanggalJam = getJakartaDateTimeString(recordTime);
    let tgl = getShiftDate(recordTime);

    const rpmNum = validated.rpm ? parseInt(validated.rpm) : null;
    const potonganKeNum = validated.potonganKe
      ? parseInt(validated.potonganKe)
      : null;

    const isCutOnlySubmit =
      !!validated.tanggalPotong &&
      (!validated.hasilProduksiMeter || validated.hasilProduksiMeter.trim() === "") &&
      (!validated.meterAkhir || validated.meterAkhir.trim() === "");

    if (isCutOnlySubmit) {
      if (!validated.nomorMc || !potonganKeNum) {
        return {
          success: false,
          error: "Mesin dan Potongan wajib diisi untuk potong kain.",
        };
      }
      const supabase = await createClient();
      return await applyT2ACutDateUpdate(supabase, {
        nomorMc: validated.nomorMc,
        potonganKeNum,
        tanggalPotong: validated.tanggalPotong!,
      });
    }
    const isTricoteMc = String(validated.nomorMc || "").trim().toUpperCase().startsWith("T");
    const rawFinishMeter = parseOptionalMeter(validated.meterAkhir);
    // Jika mesin non-Tricote dan meterAkhir adalah 0, ini adalah pelaporan titik cacat tanpa finish meter
    const finishMeterNum = (!isTricoteMc && rawFinishMeter === 0) ? null : rawFinishMeter;
    const startMeterInput = parseOptionalMeter(validated.meterAwal);
    const autoMeterStart =
      isTricoteMc
        ? startMeterInput
        : (finishMeterNum !== null
            ? await resolveAutomaticMeterStart({
                nomorMc: validated.nomorMc,
                designId: validated.designId,
                potonganKe: validated.potonganKe,
              })
            : null);

    const effectiveMeterStart = startMeterInput !== null ? startMeterInput : autoMeterStart;

    const totalProduksiMeter =
      finishMeterNum !== null && effectiveMeterStart !== null
        ? (isTricoteMc ? effectiveMeterStart - finishMeterNum : finishMeterNum - effectiveMeterStart)
        : null;

    if (finishMeterNum !== null && effectiveMeterStart !== null) {
      if (isTricoteMc) {
        if (finishMeterNum > effectiveMeterStart) {
          throw new Error(`Finish Meter (${finishMeterNum}m) tidak boleh lebih besar dari Target (${effectiveMeterStart}m).`);
        }
      } else {
        if (finishMeterNum <= effectiveMeterStart) {
          throw new Error(`Finish Meter (${finishMeterNum}m) harus lebih besar dari Start Meter (${effectiveMeterStart}m).`);
        }
      }
    }

    // GRACE WINDOW FINISH SHIFT 3 (07:10 - 07:25 WIB):
    // Jika operator Shift 3 (malam) baru sempat klik FINISH meteran beberapa menit setelah 07:10 WIB,
    // pastikan laporan FINISH tetap diatribusikan ke Shift 3 (hari operasional kemarin) apabila
    // operator & mesin yang sama memang memiliki aktivitas di Shift 3 sebelumnya.
    if (finishMeterNum !== null && validated.nomorMc && validated.pic) {
      try {
        const wibDate = new Date(recordTime.getTime() + 7 * 60 * 60 * 1000);
        const totalMinutesWib = wibDate.getUTCHours() * 60 + wibDate.getUTCMinutes();
        // 07:10 (430 mnt) s/d 07:25 (445 mnt) WIB
        if (totalMinutesWib >= 430 && totalMinutesWib <= 445) {
          const prevOpDate = new Date(wibDate.getTime() - 24 * 60 * 60 * 1000)
            .toISOString()
            .slice(0, 10);
          const calDateStr = wibDate.toISOString().slice(0, 10);
          const adminSupabase = await createAdminClient();
          const { data: shift3Activity } = await adminSupabase
            .from("production_headers")
            .select("id")
            .ilike("nomor_mc", validated.nomorMc.trim())
            .eq("tgl", prevOpDate)
            .ilike("pic", validated.pic.trim())
            .gte("tanggal_jam", `${prevOpDate} 23:00:00`)
            .lte("tanggal_jam", `${calDateStr} 07:09:59`)
            .limit(1);

          if (shift3Activity && shift3Activity.length > 0) {
            tgl = prevOpDate;
            tanggalJam = `${calDateStr} 07:09:59`;
          }
        }
      } catch (graceErr) {
        console.warn("[Shift3 Finish Grace] Gagal mengecek aktivitas Shift 3 sebelumnya:", graceErr);
      }
    }

    // AUTO-FINISH OPERATOR SEBELUMNYA JIKA PERGANTIAN OPERATOR BELUM FINAL
    if (startMeterInput !== null && potonganKeNum && validated.nomorMc && validated.pic) {
      try {
        const adminSupabase = await createAdminClient();
        const { data: prevHeaders } = await adminSupabase
          .from("production_headers")
          .select("id, tgl, tanggal_jam, operator_id, group_id, design_id, nomor_mc, potongan_ke, pic, meter_awal, meter_akhir, total_produksi_meter, operator_backup")
          .ilike("nomor_mc", validated.nomorMc.trim())
          .eq("potongan_ke", potonganKeNum)
          .order("tanggal_jam", { ascending: false })
          .limit(10);

        if (prevHeaders && prevHeaders.length > 0) {
          const lastHeader = prevHeaders[0];
          const lastPic = (lastHeader.pic || "").trim();
          const incomingPic = validated.pic.trim();

          if (lastPic && lastPic.toLowerCase() !== incomingPic.toLowerCase()) {
            const lastOpHeaders = prevHeaders.filter(
              (h) => (h.pic || "").trim().toLowerCase() === lastPic.toLowerCase()
            );
            const lastOpLatest = lastOpHeaders[0];
            const isAlreadyFinished = lastOpLatest &&
              lastOpLatest.meter_akhir !== null &&
              lastOpLatest.meter_akhir > 0 &&
              !lastOpLatest.operator_backup;

            if (!isAlreadyFinished && lastOpLatest) {
              let prevFinishMeter = 0;
              for (const ph of lastOpHeaders) {
                if (ph.meter_akhir && Number(ph.meter_akhir) > prevFinishMeter) {
                  prevFinishMeter = Number(ph.meter_akhir);
                }
              }

              const closingStart = prevFinishMeter > 0 ? prevFinishMeter : (lastOpLatest.meter_awal || 0);
              const closingEnd = startMeterInput;

              if (closingEnd > closingStart) {
                const closingTotal = closingEnd - closingStart;

                if (lastOpLatest.meter_akhir === null || lastOpLatest.meter_akhir === undefined) {
                  await adminSupabase
                    .from("production_headers")
                    .update({
                      meter_awal: closingStart,
                      meter_akhir: closingEnd,
                      total_produksi_meter: closingTotal,
                    })
                    .eq("id", lastOpLatest.id);
                  console.log(`[Auto-Finish] Updated header ${lastOpLatest.id} for ${lastPic}: ${closingStart}m -> ${closingEnd}m (${closingTotal}m)`);
                } else {
                  const closingHeaderId = generateExcelStyleId();
                  let closingGroupId = lastOpLatest.group_id;
                  if (!closingGroupId && lastOpLatest.operator_id) {
                    try {
                      const { data: opInfo } = await adminSupabase
                        .from("operators")
                        .select("shift")
                        .eq("id", lastOpLatest.operator_id)
                        .maybeSingle();
                      if (opInfo?.shift) {
                        const s = opInfo.shift.toUpperCase();
                        closingGroupId = s === "A" ? 1 : s === "B" ? 2 : s === "C" ? 3 : null;
                      }
                    } catch (e) {}
                  }

                  const closingTgl = lastOpLatest.tgl || tgl;
                  const closingTanggalJam =
                    lastOpLatest.tgl && lastOpLatest.tgl !== tgl
                      ? lastOpLatest.tanggal_jam || tanggalJam
                      : tanggalJam;

                  await adminSupabase
                    .from("production_headers")
                    .insert({
                      id: closingHeaderId,
                      tgl: closingTgl,
                      tanggal_jam: closingTanggalJam,
                      operator_id: lastOpLatest.operator_id,
                      group_id: closingGroupId,
                      design_id: lastOpLatest.design_id || validated.designId,
                      nomor_mc: validated.nomorMc,
                      potongan_ke: potonganKeNum,
                      panel_no: "METERAN",
                      pcs: 1,
                      meter_awal: closingStart,
                      meter_akhir: closingEnd,
                      total_produksi_meter: closingTotal,
                      pic: lastPic,
                      created_by_name: validated.created_by_name || null,
                      status_matching: "OK",
                    });
                  console.log(`[Auto-Finish] Inserted closing header ${closingHeaderId} for ${lastPic}: ${closingStart}m -> ${closingEnd}m (${closingTotal}m)`);
                }
              }
            }
          }
        }
      } catch (handoverErr) {
        console.error("Gagal auto-finish operator sebelumnya saat pergantian shift:", handoverErr);
      }
    }

    const headerId = generateExcelStyleId();

    // Hitung total downtime dari array downtimeEvents (jika ada), atau fallback ke input manual lama
    let totalDowntimeMenit = 0;
    if (validated.downtimeEvents && validated.downtimeEvents.length > 0) {
      totalDowntimeMenit = validated.downtimeEvents.reduce((acc, curr) => acc + curr.durasiDetik, 0);
    } else if (validated.totalDowntime && parseInt(validated.totalDowntime) > 0) {
      totalDowntimeMenit = parseInt(validated.totalDowntime);
    }

    const headerData = {
      id: headerId,
      tgl,
      tanggal_jam: tanggalJam,
      operator_id: validated.operatorId && !isNaN(parseInt(validated.operatorId)) ? parseInt(validated.operatorId) : null,
      group_id: normalizeGroupId(validated.groupId),
      design_id: validated.designId,
      nomor_mc: validated.nomorMc || null,
      status_matching: validated.statusMatching,
      course: validated.course || null,
      rpm: rpmNum,
      potongan_ke: potonganKeNum,
      panel_no: "METERAN", // Keep panel_no since it's back
      pcs: validated.pcsData.length,
      tanggal_potong: validated.tanggalPotong || null,
      pick: validated.pick || null,
      no_order_barang: validated.noOrderBarang || null,
      no_customer: validated.noCustomer || null,
      jenis_benang_dasar: validated.jenisBenangDasar || null,
      liner: validated.liner || null,
      heavy: validated.heavy || null,
      shadow: validated.shadow || null,
      pinggiran: validated.pinggiran || null,
      foto_before: validated.fotoBefore || null,
      foto_after: validated.fotoAfter || null,
      total_downtime_detik: totalDowntimeMenit,
      meter_awal: autoMeterStart,
      meter_akhir: finishMeterNum,
      total_produksi_meter: totalProduksiMeter,
      idempotency_key: validated.idempotencyKey || null,
      created_by_name: validated.created_by_name || null,
      pic: validated.pic || null,
      downtime_events: validated.downtimeEvents && validated.downtimeEvents.length > 0 ? JSON.stringify(validated.downtimeEvents) : null,
      operator_backup: validated.backupOperator || null,
    };

    const pcsDataToProcess = validated.isPanelGagal 
      ? validated.pcsData.filter(pcs => pcs.isBs) 
      : validated.pcsData;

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

    // Cari index PCS yang akan menampung jml_hasil_produksi (jika ada masalah, pilih PCS tersebut, jika tidak pilih PCS pertama)
    let targetYieldIdx = 0;
    const idxWithProblem = pcsDataToProcess.findIndex((pcsItem, idx) => {
      const pcsKey = pcsItem.pcsIndex ? pcsItem.pcsIndex.toString() : (idx + 1).toString();
      const matchedEvents = validated.downtimeEvents 
        ? validated.downtimeEvents.filter(e => (!e.dikerjakanOleh || !e.dikerjakanOleh.startsWith("Mekanik")) && (!e.pcsKe || e.pcsKe === "Semua" || (Array.isArray(e.pcsKe) ? e.pcsKe.map((x: string) => String(x).trim()) : String(e.pcsKe).split(",").map((x: string) => x.trim())).includes(pcsKey)))
        : [];
      return matchedEvents.length > 0 || pcsDataToProcess[idx].isBs;
    });

    if (idxWithProblem !== -1) {
      targetYieldIdx = idxWithProblem;
    }

    const detailData = pcsDataToProcess.map((pcsItem, idx) => {
      const detailId = generateExcelStyleId() + "-" + idx;
      
      // Filter event khusus untuk PCS ini berdasarkan pcsIndex aktual (bukan posisi array), DAN abaikan downtime Mekanik agar tidak masuk ke cacat Panel
      const actualPcsKey = pcsItem.pcsIndex ? pcsItem.pcsIndex.toString() : (idx + 1).toString();
      const matchedEvents = validated.downtimeEvents 
        ? validated.downtimeEvents.filter(e => (!e.dikerjakanOleh || !e.dikerjakanOleh.startsWith("Mekanik")) && (!e.pcsKe || e.pcsKe === "Semua" || (Array.isArray(e.pcsKe) ? e.pcsKe.map((x: string) => String(x).trim()) : String(e.pcsKe).split(",").map((x: string) => x.trim())).includes(actualPcsKey)))
        : [];

      let kategoriStr = null;
      let detailStr = null;
      let blokStr = null;
      let indikatorStop = false;
      let eventMeterForPcs = "";

      if (matchedEvents.length > 0) {
        const allCats = new Set<string>();
        const allDetails = new Set<string>();
        const allBloks = new Set<string>();
        
        matchedEvents.forEach((e: any) => {
          if (e.problems && Array.isArray(e.problems)) {
            e.problems.forEach((p: any) => {
              // Jika problem ini ditugaskan ke PCS tertentu (misal PCS 1 atau PCS 2)
              if (p.pcsKe && p.pcsKe !== "Semua") {
                const targetPcs = Array.isArray(p.pcsKe)
                  ? p.pcsKe.map((x: any) => String(x).trim())
                  : String(p.pcsKe).split(",").map((x: string) => x.trim());
                if (!targetPcs.includes(actualPcsKey)) {
                  return; // Lewati karena masalah ini milik PCS lain!
                }
              }

              if (p.kategori) allCats.add(p.kategori);
              if (p.blok) allBloks.add(`Blok ${p.blok}`);
              
              let meterForThisPcs = "";
              if (p.meter) {
                if (p.pcsKe === actualPcsKey) {
                  meterForThisPcs = p.meter;
                } else if (pcsDataToProcess.length === 1) {
                  meterForThisPcs = p.meter;
                } else {
                  const match = p.meter.match(new RegExp(`PCS ${actualPcsKey}:\\s*([^,]+)`));
                  if (match) meterForThisPcs = match[1].trim();
                  else if (!p.meter.includes("PCS")) meterForThisPcs = p.meter;
                }
                if (meterForThisPcs) {
                  meterForThisPcs = meterForThisPcs.replace(/\b0+(\d+)\b/g, "$1");
                  if (!eventMeterForPcs) eventMeterForPcs = meterForThisPcs;
                }
              }

              if (p.details && Array.isArray(p.details)) {
                p.details.forEach((d: string) => {
                  let detailText = d;
                  if (meterForThisPcs) {
                    detailText += ` (Titik: ${meterForThisPcs}m)`;
                  }
                  allDetails.add(detailText);
                  
                  const expanded = expandBlockNumbers(p.blok);
                  if (expanded.length > 0) {
                    expanded.forEach(b => {
                      productionDefectsData.push({
                        production_detail_id: detailId,
                        kategori: p.kategori,
                        detail: d,
                        meter: meterForThisPcs || null,
                        blok: b
                      });
                    });
                  } else {
                    productionDefectsData.push({
                      production_detail_id: detailId,
                      kategori: p.kategori,
                      detail: d,
                      meter: meterForThisPcs || null,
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
                      meter: meterForThisPcs || null,
                      blok: b
                    });
                  });
                } else {
                  productionDefectsData.push({
                    production_detail_id: detailId,
                    kategori: p.kategori,
                    detail: null,
                    meter: meterForThisPcs || null,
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

      if (pcsItem.isBs) {
        kategoriStr = "X";
      }

      let keteranganStr: string | null = blokStr || null;
      const hasSpecificEvents = validated.downtimeEvents && validated.downtimeEvents.length > 0;
      if ((!hasSpecificEvents || matchedEvents.length > 0) && finishMeterNum !== null) {
        if (validated.jenisLaporan === "Mulai Istirahat" || validated.jenisLaporan === "Istirahat") {
          keteranganStr = keteranganStr ? keteranganStr + " [SEBELUM ISTIRAHAT]" : "[SEBELUM ISTIRAHAT]";
        }
        if (validated.jenisLaporan === "Selesai Istirahat" || validated.jenisLaporan === "Masuk") {
          keteranganStr = keteranganStr ? keteranganStr + " [LAPORAN ISTIRAHAT]" : "[LAPORAN ISTIRAHAT]";
        }
      }

      let meterKainVal = pcsItem.meterKain || null;
      if (!meterKainVal && eventMeterForPcs) {
        meterKainVal = eventMeterForPcs;
      }
      if (!meterKainVal && !hasSpecificEvents && finishMeterNum !== null && (validated.jenisLaporan === "Mulai Istirahat" || validated.jenisLaporan === "Selesai Istirahat" || validated.jenisLaporan === "Istirahat" || validated.jenisLaporan === "Masuk")) {
        meterKainVal = pcsDataToProcess[0]?.meterKain || String(finishMeterNum);
      }

      return {
        id: detailId,
        header_id: headerId,
        pcs_index: parseInt(pcsItem.pcsIndex),
        jml_hasil_produksi: (idx === targetYieldIdx) ? 1 : 0,
        indikator_stop: indikatorStop,
        kategori_masalah: kategoriStr,
        detail_masalah: detailStr,
        spesifik_masalah: null,
        keterangan_cacat: keteranganStr,
        meter_kain: meterKainVal,
        roll_no: pcsItem.rollNo || null,
      };
    });

    // Filter out completely empty rows (no yield and no problems) to prevent cluttering the database and QC table
    const finalDetailData = detailData.filter(d => {
      if (d.jml_hasil_produksi > 0) return true;
      if (d.kategori_masalah || d.detail_masalah || d.indikator_stop) return true;
      if (d.keterangan_cacat && (d.keterangan_cacat.includes("ISTIRAHAT"))) return true;
      if (validated.meterAkhir) return true;
      return false;
    });

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (
      supabaseUrl &&
      supabaseAnonKey &&
      supabaseAnonKey !== "your_supabase_anon_key_here"
    ) {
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

      // Cek idempotency key agar tidak terjadi insert ganda akibat double-click / double-tap
      if (headerData.idempotency_key) {
        const { data: existingByKey } = await supabase
          .from("production_headers")
          .select("id")
          .eq("idempotency_key", headerData.idempotency_key)
          .maybeSingle();

        if (existingByKey && existingByKey.id) {
          console.warn(`[ContinuousForm] Idempotency duplicate detected (${headerData.idempotency_key}). Mengabaikan insert ganda.`);
          return { success: true, productionId: existingByKey.id };
        }
      }

      // Check if this is a pure finish/meter update for an existing session to avoid inserting redundant duplicate headers
      let targetHeaderId = headerId;
      const isPureFinishReport = finishMeterNum !== null && finalDetailData.length === 0 && (!validated.downtimeEvents || validated.downtimeEvents.length === 0);

      if (isPureFinishReport && headerData.nomor_mc && headerData.potongan_ke) {
        const { data: existingFinish } = await supabase
          .from("production_headers")
          .select("id, meter_akhir")
          .eq("nomor_mc", headerData.nomor_mc)
          .eq("potongan_ke", headerData.potongan_ke)
          .eq("tgl", headerData.tgl)
          .order("tanggal_jam", { ascending: false })
          .limit(1);

        if (existingFinish && existingFinish.length > 0 && existingFinish[0].id) {
          targetHeaderId = existingFinish[0].id;
          await supabase
            .from("production_headers")
            .update({
              meter_akhir: headerData.meter_akhir,
              total_produksi_meter: headerData.total_produksi_meter,
              tanggal_potong: headerData.tanggal_potong || undefined,
              total_downtime_detik: headerData.total_downtime_detik,
            })
            .eq("id", targetHeaderId);
        } else {
          const { error: insertHeaderError } = await supabase
            .from("production_headers")
            .insert(headerData);

          if (insertHeaderError) {
            if (insertHeaderError.code === "23505") {
              console.warn("Idempotency key duplicate detected. Returning success.");
              return { success: true };
            }
            throw new Error("Failed to insert continuous header: " + insertHeaderError.message);
          }
        }
      } else {
        const { error: insertHeaderError } = await supabase
          .from("production_headers")
          .insert(headerData);

        if (insertHeaderError) {
          if (insertHeaderError.code === "23505") {
            console.warn("Idempotency key duplicate detected. Returning success.");
            return { success: true };
          }
          throw new Error("Failed to insert continuous header: " + insertHeaderError.message);
        }
      }
      if (finalDetailData.length > 0) {
        const { error: detailError } = await supabase
          .from("production_details")
          .insert(finalDetailData as any);

        if (detailError)
          throw new Error(`Gagal menyimpan detail: ${detailError.message}`);
      }

      // Filter defects that belong to finalDetailData only (in case empty details were stripped)
      const validDetailIds = new Set(finalDetailData.map(d => d.id));
      const filteredDefects = productionDefectsData.filter(d => validDetailIds.has(d.production_detail_id));

      if (filteredDefects.length > 0) {
        const { error: defectError } = await supabase
          .from("production_defects")
          .insert(filteredDefects);
        if (defectError) {
          console.error("Gagal menyimpan continuous production_defects:", defectError);
        }
      }

      if (downtimeRecordsData.length > 0) {
        const { error: downtimeError } = await supabase
          .from("downtime_records")
          .insert(downtimeRecordsData);
        if (downtimeError) {
          console.error("Gagal menyimpan continuous downtime_records:", downtimeError);
        }
      }

      // Update tanggal potong massal untuk semua laporan potongan yang sama
      if (validated.tanggalPotong && validated.nomorMc && potonganKeNum) {
        const cutResult = await applyT2ACutDateUpdate(supabase, {
          nomorMc: validated.nomorMc,
          potonganKeNum,
          tanggalPotong: validated.tanggalPotong,
          excludeHeaderId: headerId,
        });

        if (!cutResult.success) {
          return cutResult;
        }
      }

      // C. Google Sheets sync is now handled exclusively by the background auto-sync cron job
      // to ensure lightning fast UX and prevent duplicate data race conditions.

      revalidatePath("/(employee)/history");
      return { success: true, productionId: headerId };
    }

    // Fallback/Mock Mode Trigger Google Sheets
    const sheetUrlMock = process.env.GOOGLE_SHEET_URL || process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL;
    if (sheetUrlMock) {
      const payloadMock = finalDetailData.map((detail: any) => ({
        "ID Laporan": headerId,
        "Tanggal Produksi": tgl || "",
        "Tanggal & Jam": tanggalJam,
        "Tanggal Potong": validated.tanggalPotong || "",
        Mesin: validated.nomorMc || "",
        Pick: validated.pick || "",
        Course: validated.course || "",
        RPM: validated.rpm ?? "",
        Operator: validated.pic || validated.operatorId || "",
        Grup: validated.grupName || validated.groupId || "",
        Design: validated.designName || validated.designId || "",
        Panel: "METERAN",
        "Potongan Ke": validated.potonganKe ?? "",
        "No Order": validated.noOrderBarang || "",
        "No Customer": validated.noCustomer || "",
        "Total Downtime (Detik)": totalDowntimeMenit ?? 0,
        "Meter Awal": autoMeterStart ?? "",
        "Meter Akhir": finishMeterNum ?? "",
        "Total Produksi Meter": totalProduksiMeter ?? "",
        "PCS Ke": detail.pcs_index || "",
        "Hasil PCS": detail.jml_hasil_produksi ?? 0,
        "Meter Kain": detail.meter_kain ?? "",
        "Roll No": detail.roll_no || "",
        "Mesin Stop?": detail.indikator_stop ? "Ya" : "Tidak",
        "Kategori Masalah": detail.kategori_masalah || "",
        "Keterangan Cacat": detail.keterangan_cacat || "",
      }));

      fetch(sheetUrlMock, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadMock),
      }).catch((err) => console.error("Gagal sinkron Google Sheets:", err));
    }

    revalidatePath("/(employee)/history");
    return { success: true, productionId: headerId };
  } catch (error: any) {
    console.error("Error submitContinuousReport:", error);
    return { success: false, error: error.message || "Gagal menyimpan data" };
  }
}
export async function updateContinuousReport(
  headerId: string,
  data: any,
): Promise<{ success: boolean; error?: string }> {
  try {
    console.log(
      "UPDATE CONTINUOUS REPORT DATA:",
      JSON.stringify(data, null, 2),
    );
    const supabase = await createClient();

    // Parse values
    const rpmNum = data.rpm ? parseInt(data.rpm) : null;
    const potonganKeNum = data.potonganKe ? parseInt(data.potonganKe) : null;
    // Hitung total downtime dari array downtimeEvents (jika ada), atau fallback ke input manual lama
    let totalDowntimeNum = 0;
    if (data.downtimeEvents && data.downtimeEvents.length > 0) {
      totalDowntimeNum = data.downtimeEvents.reduce((acc: number, curr: any) => acc + curr.durasiDetik, 0);
    } else if (data.totalDowntime && parseInt(data.totalDowntime) > 0) {
      totalDowntimeNum = parseInt(data.totalDowntime);
    }

    // 1. Update Header
    const { error: headerError } = await supabase
      .from("production_headers")
      .update({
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
        panel_no: "METERAN",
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
        downtime_events: data.downtimeEvents && data.downtimeEvents.length > 0 ? JSON.stringify(data.downtimeEvents) : null,
        meter_awal: data.meterAwal ? parseFloat(data.meterAwal) : null,
        meter_akhir: data.meterAkhir ? parseFloat(data.meterAkhir) : null,
        total_produksi_meter: data.hasilProduksiMeter
          ? parseFloat(data.hasilProduksiMeter)
          : null,
      })
      .eq("id", headerId);

    if (headerError) throw new Error(headerError.message);

    // 2. Fetch old details to preserve downstream data
    const { data: oldDetails } = await supabase
      .from("production_details")
      .select("*")
      .eq("header_id", headerId);

    if (oldDetails && oldDetails.length > 0) {
      const oldDetailIds = oldDetails.map((d: any) => d.id);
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
    
    // 3. Prepare details
    if (data.pcsData && data.pcsData.length > 0) {
      const detailData = data.pcsData.map((pcsItem: any, idx: number) => {
        const detailId = generateExcelStyleId() + "-" + idx;
        const jmlHasilNum = pcsItem.jmlHasilProduksi
          ? parseInt(pcsItem.jmlHasilProduksi)
          : null;
        const pcsIndexNum = pcsItem.pcsIndex
          ? parseInt(pcsItem.pcsIndex)
          : null;

        const oldDetail = oldDetails?.find((d: any) => d.pcs_index === pcsIndexNum) || {};

        // Filter event khusus untuk PCS ini berdasarkan pcsIndex aktual (bukan posisi array)
        const actualPcsKey = pcsItem.pcsIndex ? pcsItem.pcsIndex.toString() : (idx + 1).toString();
        const matchedEvents = data.downtimeEvents 
          ? data.downtimeEvents.filter((e: any) => {
              if (!e.pcsKe || e.pcsKe === "Semua") return true;
              if (Array.isArray(e.pcsKe)) {
                return e.pcsKe.length === 0 || e.pcsKe.map((x: any) => String(x).trim()).includes(actualPcsKey);
              }
              return String(e.pcsKe).split(",").map((x: string) => x.trim()).includes(actualPcsKey);
            })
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
                // Jika problem ini ditugaskan ke PCS tertentu (misal PCS 1 atau PCS 2)
                if (p.pcsKe && p.pcsKe !== "Semua") {
                  const targetPcs = Array.isArray(p.pcsKe)
                    ? p.pcsKe.map((x: any) => String(x).trim())
                    : String(p.pcsKe).split(",").map((x: string) => x.trim());
                  if (!targetPcs.includes(actualPcsKey)) {
                    return; // Lewati karena masalah ini milik PCS lain!
                  }
                }

                if (p.kategori) allCats.add(p.kategori);
                if (p.blok) allBloks.add(`Blok ${p.blok}`);
                
                let meterForThisPcs = "";
                if (p.meter) {
                  if (p.pcsKe === actualPcsKey) {
                    meterForThisPcs = p.meter;
                  } else if (data.pcsData.length === 1) {
                    meterForThisPcs = p.meter;
                  } else {
                    const match = p.meter.match(new RegExp(`PCS ${actualPcsKey}:\\s*([^,]+)`));
                    if (match) meterForThisPcs = match[1].trim();
                    else if (!p.meter.includes("PCS")) meterForThisPcs = p.meter;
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

        if (pcsItem.isBs) {
          kategoriStr = "X";
        }

        let keteranganStr: string | null = null;
        if (blokStr) {
          keteranganStr = blokStr;
        }
        const editFinishMeterNum = data.meterAkhir ? parseFloat(data.meterAkhir) : null;
        if (editFinishMeterNum !== null) {
          if (data.jenisLaporan === "Mulai Istirahat" || data.jenisLaporan === "Istirahat") {
            keteranganStr = keteranganStr ? keteranganStr + " [SEBELUM ISTIRAHAT]" : "[SEBELUM ISTIRAHAT]";
          }
          if (data.jenisLaporan === "Selesai Istirahat" || data.jenisLaporan === "Masuk") {
            keteranganStr = keteranganStr ? keteranganStr + " [LAPORAN ISTIRAHAT]" : "[LAPORAN ISTIRAHAT]";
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
          meter_kain: pcsItem.meterKain || ((data.jenisLaporan === "Mulai Istirahat" || data.jenisLaporan === "Selesai Istirahat" || data.jenisLaporan === "Istirahat" || data.jenisLaporan === "Masuk") ? data.meterAkhir : null) || null,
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

      // Upsert details so existing IDs & FK constraints remain valid
      const { error: upsertError } = await supabase
        .from("production_details")
        .upsert(detailData, { onConflict: "id" });

      if (upsertError) throw new Error(upsertError.message);

      if (productionDefectsData.length > 0) {
        const { error: defectError } = await supabase
          .from("production_defects")
          .insert(productionDefectsData);
        
        if (defectError) {
          console.error("Gagal menyimpan production_defects pada update:", defectError);
        }
      }

      if (downtimeRecordsData.length > 0) {
        const { error: downtimeError } = await supabase
          .from("downtime_records")
          .insert(downtimeRecordsData);
        if (downtimeError) {
          console.error("Gagal menyimpan downtime_records pada update:", downtimeError);
        }
      }

      const sheetUrl = process.env.GOOGLE_SHEET_URL || process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL;
      if (sheetUrl) {
        const payload = detailData.map((detail: any) => ({
          "ID Laporan": headerId,
          "Tanggal Produksi":
            data.tgl ||
            new Intl.DateTimeFormat("sv-SE", {
              timeZone: "Asia/Jakarta",
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
              hour12: false,
            })
              .format(new Date())
              .split(" ")[0],
          "Tanggal & Jam":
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
          "Tanggal Potong": data.tanggalPotong || "",
          Mesin: data.nomorMc || "",
          Pick: data.pick || "",
          Course: data.course || "",
          RPM: data.rpm ?? "",
          Operator: data.pic || data.operatorId || "",
          Grup: data.groupId || "",
          Design: data.designId || "",
          "Status Matching": data.statusMatching || "",
          Panel: data.panelNo || "",
          "Potongan Ke": data.potonganKe ?? "",
          "No Order": data.noOrderBarang || "",
          "No Customer": data.noCustomer || "",
          "Total Downtime (Detik)": data.totalDowntime ?? 0,
          "Meter Awal": data.meterAwal ?? "",
          "Meter Akhir": data.meterAkhir ?? "",
          "Total Produksi Meter": data.hasilProduksiMeter ?? "",
          "PCS Ke": detail.pcs_index || "",
          "Hasil PCS": detail.jml_hasil_produksi ?? 0,
          "Meter Kain": detail.meter_kain ?? "",
          "Roll No": detail.roll_no || "",
          "Mesin Stop?": detail.indikator_stop ? "Ya" : "Tidak",
          "Kategori Masalah": detail.kategori_masalah || "",
          "Keterangan Cacat": detail.keterangan_cacat || "",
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
    console.error("Error updating continuous report:", err);
    return {
      success: false,
      error: err.message || "Gagal memperbarui data laporan.",
    };
  }
}

export async function getRecentShiftInputHistory(
  nomorMc?: string,
  limitCount: number = 25,
  panelType?: "METERAN" | "PANEL" | "ALL",
  potonganKe?: string | number
): Promise<{
  success: boolean;
  data: any[];
  error?: string;
}> {
  try {
    const supabase = await createAdminClient();
    let query = supabase
      .from("production_headers")
      .select(`
        id,
        tgl,
        tanggal_jam,
        nomor_mc,
        group_id,
        design_id,
        course,
        rpm,
        panel_no,
        potongan_ke,
        pcs,
        tanggal_potong,
        meter_awal,
        meter_akhir,
        total_produksi_meter,
        total_downtime_detik,
        created_by_name,
        pic,
        operator_backup,
        operators (id, nama_operator),
        groups (id, nama_grup),
        downtime_events,
        downtime_records (*),
        production_details (
          *,
          production_defects (*)
        )
      `)
      .order("tanggal_jam", { ascending: false })
      .limit(limitCount);

    if (panelType === "METERAN") {
      query = query.eq("panel_no", "METERAN");
    } else if (panelType === "PANEL") {
      query = query.neq("panel_no", "METERAN");
    }

    if (potonganKe && !isNaN(parseInt(potonganKe.toString()))) {
      query = query.eq("potongan_ke", parseInt(potonganKe.toString()));
    }

        if (nomorMc && nomorMc.trim() !== "") {
      const cleanMc = nomorMc.trim();
      if (/^R\d+$/i.test(cleanMc)) {
        const num = cleanMc.replace(/[^0-9]/g, "");
        const padded = num.padStart(2, "0");
        query = query.or(`nomor_mc.ilike.${cleanMc},nomor_mc.eq.${num},nomor_mc.eq.R${num},nomor_mc.eq.R${padded}`);
      } else {
        query = query.ilike("nomor_mc", cleanMc);
      }
    }

    const { data, error } = await query;
    if (error) {
      console.error("Error fetching shift input history:", error);
      return { success: false, data: [], error: error.message };
    }

    return { success: true, data: data || [] };
  } catch (err: any) {
    console.error("Failed to get shift input history:", err);
    return { success: false, data: [], error: err.message };
  }
}

export async function updateInstantPanelDefectStatus(params: {
  headerId: string;
  detailId?: string | null;
  pcsIndex: number;
  targetStatus: "NORMAL" | "DEFECT";
  defectData?: {
    kategori: string;
    detail: string;
    blok?: string | null;
  };
}): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createAdminClient();
    const { headerId, detailId, pcsIndex, targetStatus, defectData } = params;

    if (!headerId) {
      return { success: false, error: "Header ID tidak ditemukan" };
    }

    if (targetStatus === "DEFECT") {
      if (!defectData || !defectData.kategori) {
        return { success: false, error: "Data kategori cacat wajib diisi" };
      }

      let targetDetailId = detailId;

      // Cek apakah production_detail sudah ada
      if (!targetDetailId) {
        const { data: existingDetails } = await supabase
          .from("production_details")
          .select("id")
          .eq("header_id", headerId)
          .eq("pcs_index", pcsIndex)
          .limit(1);

        if (existingDetails && existingDetails.length > 0) {
          targetDetailId = existingDetails[0].id;
        }
      }

      const kategoriVal = defectData.kategori.trim();
      const detailVal = defectData.detail.trim();
      const blokVal = defectData.blok ? defectData.blok.trim() : null;
      const keteranganVal = blokVal ? `Blok ${blokVal}` : (detailVal || null);

      if (targetDetailId) {
        const { error: updateError } = await supabase
          .from("production_details")
          .update({
            indikator_stop: true,
            kategori_masalah: kategoriVal,
            detail_masalah: detailVal,
            keterangan_cacat: keteranganVal,
          })
          .eq("id", targetDetailId);

        if (updateError) throw updateError;

        await supabase
          .from("production_defects")
          .delete()
          .eq("production_detail_id", targetDetailId);

        const rawBlocks = blokVal ? blokVal.split(",").map(b => b.replace(/blok\s*/gi, "").trim()).filter(Boolean) : [];
        if (rawBlocks.length > 0) {
          const rows = rawBlocks.map(b => ({
            production_detail_id: targetDetailId,
            kategori: kategoriVal,
            detail: detailVal,
            blok: b,
          }));
          await supabase.from("production_defects").insert(rows);
        } else {
          await supabase.from("production_defects").insert({
            production_detail_id: targetDetailId,
            kategori: kategoriVal,
            detail: detailVal,
            blok: null,
          });
        }
      } else {
        const newDetailId = `${headerId}-quick-${pcsIndex}-${Date.now().toString(36)}`;
        const { error: insertError } = await supabase
          .from("production_details")
          .insert({
            id: newDetailId,
            header_id: headerId,
            pcs_index: pcsIndex,
            jml_hasil_produksi: 1,
            indikator_stop: true,
            kategori_masalah: kategoriVal,
            detail_masalah: detailVal,
            keterangan_cacat: keteranganVal,
          });

        if (insertError) throw insertError;

        const rawBlocks = blokVal ? blokVal.split(",").map(b => b.replace(/blok\s*/gi, "").trim()).filter(Boolean) : [];
        if (rawBlocks.length > 0) {
          const rows = rawBlocks.map(b => ({
            production_detail_id: newDetailId,
            kategori: kategoriVal,
            detail: detailVal,
            blok: b,
          }));
          await supabase.from("production_defects").insert(rows);
        } else {
          await supabase.from("production_defects").insert({
            production_detail_id: newDetailId,
            kategori: kategoriVal,
            detail: detailVal,
            blok: null,
          });
        }
      }
    } else {
      // Mengubah jadi NORMAL
      if (detailId) {
        await supabase
          .from("production_defects")
          .delete()
          .eq("production_detail_id", detailId);

        const { error: cleanError } = await supabase
          .from("production_details")
          .update({
            indikator_stop: false,
            kategori_masalah: null,
            detail_masalah: null,
            keterangan_cacat: null,
            spesifik_masalah: null,
          })
          .eq("id", detailId);

        if (cleanError) throw cleanError;
      }
    }

    revalidatePath("/history");
    return { success: true };
  } catch (err: any) {
    console.error("Error updateInstantPanelDefectStatus:", err);
    return { success: false, error: err.message || "Gagal mengubah status cacat" };
  }
}

export async function cleanupDuplicateMeterFinishHeaders(params: {
  nomorMc: string;
  potonganKe: number;
}): Promise<{ success: boolean; deletedHeadersCount?: number; error?: string }> {
  try {
    const supabase = await createAdminClient();

    // 1. Fetch all headers for this machine and potongan
    const { data: headers, error: headersError } = await supabase
      .from("production_headers")
      .select("*, production_details(*, production_defects(*)), downtime_records(*)")
      .ilike("nomor_mc", params.nomorMc)
      .eq("potongan_ke", params.potonganKe)
      .order("tanggal_jam", { ascending: true });

    if (headersError) throw headersError;
    if (!headers || headers.length <= 1) {
      return { success: true, deletedHeadersCount: 0 };
    }

    // 2. Identify pure finish headers (headers that have meter_akhir, no defects, and no downtime events)
    const seenFinishKey = new Set<string>();
    const headerIdsToDelete: string[] = [];
    const detailIdsToDelete: string[] = [];

    headers.forEach((h: any) => {
      const details = h.production_details || [];
      const downtimes = h.downtime_records || [];

      const hasRealDefects = details.some((d: any) => {
        const defects = d.production_defects || [];
        return (
          defects.length > 0 ||
          (d.kategori_masalah && !d.kategori_masalah.includes("ISTIRAHAT")) ||
          (d.detail_masalah && !d.detail_masalah.includes("ISTIRAHAT"))
        );
      });

      const isIstirahat =
        details.some(
          (d: any) =>
            (d.keterangan_cacat || "").includes("ISTIRAHAT") ||
            (d.kategori_masalah || "").includes("ISTIRAHAT"),
        ) ||
        (h.operator_backup !== null &&
          h.operator_backup !== undefined &&
          String(h.operator_backup).trim() !== "");

      const isFinish =
        h.meter_akhir !== null &&
        h.meter_akhir !== undefined &&
        String(h.meter_akhir).trim() !== "";

      // If it is a pure finish header without any defects or istirahat records
      if (isFinish && !hasRealDefects && !isIstirahat && downtimes.length === 0) {
        const oprKey = `${h.operator_id || h.pic || ""}_${h.group_id || ""}_${h.tgl || ""}_${h.meter_akhir}`;
        if (seenFinishKey.has(oprKey)) {
          // This is a redundant duplicate finish header!
          headerIdsToDelete.push(h.id);
          details.forEach((d: any) => detailIdsToDelete.push(d.id));
        } else {
          seenFinishKey.add(oprKey);
        }
      }
    });

    if (headerIdsToDelete.length > 0) {
      // Delete child records first
      if (detailIdsToDelete.length > 0) {
        await supabase
          .from("production_defects")
          .delete()
          .in("production_detail_id", detailIdsToDelete);

        await supabase
          .from("production_details")
          .delete()
          .in("id", detailIdsToDelete);
      }

      await supabase
        .from("production_headers")
        .delete()
        .in("id", headerIdsToDelete);
    }

    revalidatePath("/history");
    return { success: true, deletedHeadersCount: headerIdsToDelete.length };
  } catch (err: any) {
    console.error("Error cleanupDuplicateMeterFinishHeaders:", err);
    return { success: false, error: err.message || "Gagal membersihkan data duplikat" };
  }
}

export async function updateQuickMeterValue(params: {
  headerId: string;
  detailId?: string;
  newMeter: string | number;
  rowType: "START" | "FINISH" | "ISTIRAHAT" | "DEFECT";
  pcsIndex?: string | number;
  newKategori?: string;
  newDetailMasalah?: string;
  newBlok?: string;
  newDurasiDetik?: number;
  newTanggal?: string;
  newJam?: string;
  newGroupName?: string;
  newOperatorId?: string | number;
  newOperatorName?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createAdminClient();
    const meterNum = typeof params.newMeter === "string" ? parseFloat(params.newMeter) : params.newMeter;
    if (isNaN(meterNum)) {
      return { success: false, error: "Nilai meter tidak valid (harus berupa angka)." };
    }

    // 1. Ambil data header saat ini
    const { data: header, error: hErr } = await supabase
      .from("production_headers")
      .select("*")
      .eq("id", params.headerId)
      .single();

    if (hErr || !header) {
      return { success: false, error: "Header produksi tidak ditemukan: " + (hErr?.message || "") };
    }

    // Update Tanggal & Jam jika diberikan
    if (params.newTanggal || params.newJam) {
      const currentTs = header.tanggal_jam || header.tgl || new Date().toISOString();
      const currentDt = parseAsWibDate(currentTs);
      const currentIso = currentDt.toISOString();

      const currentShiftDate = header.tgl || getShiftDate(currentTs);
      const targetDate = params.newTanggal ? params.newTanggal.trim() : currentShiftDate;
      let targetTime = "12:00:00";
      if (params.newJam && params.newJam.trim()) {
        const cleanJam = params.newJam.trim().replace(/\./g, ":");
        targetTime = cleanJam.length === 5 ? `${cleanJam}:00` : cleanJam;
      } else if (currentTs.includes(" ")) {
        targetTime = currentTs.split(" ")[1];
      } else if (currentTs.includes("T")) {
        targetTime = currentTs.split("T")[1].slice(0, 8);
      }

      const { tanggal_jam: newTanggalJam, tgl: newTgl } = getCalendarDateTimeFromShift(targetDate, targetTime);

      const { error: timeErr } = await supabase
        .from("production_headers")
        .update({
          tanggal_jam: newTanggalJam,
          tgl: newTgl,
          is_synced_to_sheet: false,
        })
        .eq("id", params.headerId);

      if (timeErr) throw timeErr;
    }

    // Update Grup & Operator jika diberikan
    if (params.newGroupName || params.newOperatorId !== undefined || params.newOperatorName) {
      const opPayload: Record<string, any> = { is_synced_to_sheet: false };
      if (params.newGroupName) {
        const g = params.newGroupName.trim().toUpperCase();
        if (g === "A" || g === "1") opPayload.group_id = 1;
        else if (g === "B" || g === "2") opPayload.group_id = 2;
        else if (g === "C" || g === "3") opPayload.group_id = 3;
      }
      if (params.newOperatorId !== undefined && String(params.newOperatorId).trim() !== "") {
        const parsedOpId = parseInt(String(params.newOperatorId), 10);
        if (!isNaN(parsedOpId)) opPayload.operator_id = parsedOpId;
      }
      if (params.newOperatorName && params.newOperatorName.trim() !== "") {
        opPayload.pic = params.newOperatorName.trim();
      }

      if (Object.keys(opPayload).length > 1) {
        const { error: opErr } = await supabase
          .from("production_headers")
          .update(opPayload)
          .eq("id", params.headerId);
        if (opErr) throw opErr;
      }
    }

    if (params.rowType === "START") {
      // Update Start Meter
      const oldMeterAwal = header.meter_awal !== null && header.meter_awal !== undefined ? Number(header.meter_awal) : null;
      const updatePayload: any = {
        meter_awal: meterNum,
        is_synced_to_sheet: false,
      };
      if (header.meter_akhir !== null && header.meter_akhir !== undefined) {
        updatePayload.total_produksi_meter = Math.abs(Number(header.meter_akhir) - meterNum);
      }
      const { error: updErr } = await supabase
        .from("production_headers")
        .update(updatePayload)
        .eq("id", params.headerId);
      if (updErr) throw updErr;

      // Jika baris START ini tidak punya meter_akhir sendiri (sesi dipisah antara baris START & baris FINISH),
      // otomatis sinkronkan meter_awal & total_produksi_meter pada baris FINISH berikutnya milik operator/grup yang sama!
      if ((header.meter_akhir === null || header.meter_akhir === undefined) && header.nomor_mc && header.potongan_ke) {
        let finQuery = supabase
          .from("production_headers")
          .select("id, meter_awal, meter_akhir, pic, operator_id, group_id, tanggal_jam")
          .eq("nomor_mc", header.nomor_mc)
          .eq("potongan_ke", header.potongan_ke)
          .not("meter_akhir", "is", null)
          .order("tanggal_jam", { ascending: true });

        if (header.group_id) {
          finQuery = finQuery.eq("group_id", header.group_id);
        }
        const { data: finCandidates } = await finQuery;
        const matchedFinish = (finCandidates || []).find((f: any) => {
          const sameOp =
            (header.operator_id && f.operator_id === header.operator_id) ||
            (header.pic && f.pic && String(f.pic).trim().toLowerCase() === String(header.pic).trim().toLowerCase());
          if (!sameOp) return false;
          if (header.tanggal_jam && f.tanggal_jam && String(f.tanggal_jam) < String(header.tanggal_jam)) return false;
          const fStart = f.meter_awal !== null && f.meter_awal !== undefined ? Number(f.meter_awal) : null;
          // Sinkronkan jika meter_awal di baris FINISH masih kosong/0 atau sama dengan meter_awal lama
          return fStart === null || fStart === 0 || (oldMeterAwal !== null && fStart === oldMeterAwal);
        });

        if (matchedFinish && matchedFinish.meter_akhir !== null && matchedFinish.meter_akhir !== undefined) {
          const mEnd = Number(matchedFinish.meter_akhir);
          await supabase
            .from("production_headers")
            .update({
              meter_awal: meterNum,
              total_produksi_meter: Math.max(0, mEnd - meterNum),
              is_synced_to_sheet: false,
            })
            .eq("id", matchedFinish.id);
        }
      }
    } else if (params.rowType === "FINISH" || params.rowType === "ISTIRAHAT") {
      // Update Finish / Istirahat Meter di production_headers sekaligus sinkronkan meter_kain di semua PCS pada header ini
      const updatePayload: any = {
        meter_akhir: meterNum,
        is_synced_to_sheet: false,
      };
      if (header.meter_awal !== null && header.meter_awal !== undefined) {
        updatePayload.total_produksi_meter = Math.abs(meterNum - Number(header.meter_awal));
      }
      const { error: updErr } = await supabase
        .from("production_headers")
        .update(updatePayload)
        .eq("id", params.headerId);
      if (updErr) throw updErr;

      // Sinkronkan meter_kain pada seluruh production_details milik header ini (agar PCS 1, 2, 3 konsisten)
      const detailSyncPayload: any = {
        meter_kain: String(meterNum),
        is_synced_to_sheet: false,
      };
      if (params.rowType === "ISTIRAHAT") {
        // Jangan timpa detail_masalah dengan "(Titik: ...)" pada baris Istirahat murni
        await supabase
          .from("production_details")
          .update(detailSyncPayload)
          .eq("header_id", params.headerId);
      } else {
        await supabase
          .from("production_details")
          .update(detailSyncPayload)
          .eq("header_id", params.headerId);
      }
    } else if (params.rowType === "DEFECT") {
      // Defensive: jika ternyata header ini adalah baris Istirahat/Finish murni (punya meter_akhir dan tidak ada cacat),
      // tetap ikut update meter_akhir & total_produksi_meter agar tampilan tabel langsung berubah
      const { data: existingHeaderDetails } = await supabase
        .from("production_details")
        .select("id, kategori_masalah, detail_masalah, keterangan_cacat")
        .eq("header_id", params.headerId);
      const isPureCheckpointHeader =
        header.meter_akhir !== null &&
        header.meter_akhir !== undefined &&
        Array.isArray(existingHeaderDetails) &&
        existingHeaderDetails.length > 0 &&
        existingHeaderDetails.every((d: any) => {
          const ket = String(d.keterangan_cacat || "").toUpperCase();
          const det = String(d.detail_masalah || "").replace(/\(Titik:\s*[^)]+\)/gi, "").trim();
          return !d.kategori_masalah && !det && (ket.includes("ISTIRAHAT") || ket.includes("FINISH"));
        });

      if (isPureCheckpointHeader) {
        const hdrUpd: any = {
          meter_akhir: meterNum,
          is_synced_to_sheet: false,
        };
        if (header.meter_awal !== null && header.meter_awal !== undefined) {
          hdrUpd.total_produksi_meter = Math.abs(meterNum - Number(header.meter_awal));
        }
        await supabase.from("production_headers").update(hdrUpd).eq("id", params.headerId);
        await supabase
          .from("production_details")
          .update({ meter_kain: String(meterNum), detail_masalah: null, is_synced_to_sheet: false })
          .eq("header_id", params.headerId);
        return { success: true };
      }
      // 1. Update downtime_events JSON pada production_headers
      let dtEvents: any[] = [];
      try {
        dtEvents = typeof header.downtime_events === "string"
          ? JSON.parse(header.downtime_events)
          : (header.downtime_events || []);
      } catch (e) {}

      const pcsTarget = params.pcsIndex ? String(params.pcsIndex).trim() : "";

      dtEvents = dtEvents.map((evt: any) => {
        if (!evt.problems || !Array.isArray(evt.problems)) return evt;
        const updatedProblems = evt.problems.map((prob: any) => {
          const matchesPcs = !pcsTarget || !evt.pcsKe || evt.pcsKe === "Semua" || evt.pcsKe.includes(pcsTarget);
          if (matchesPcs) {
            let updatedMeter = prob.meter || "";
            if (updatedMeter.includes("PCS")) {
              if (pcsTarget && updatedMeter.includes(`PCS ${pcsTarget}:`)) {
                updatedMeter = updatedMeter.replace(new RegExp(`(PCS\\s*${pcsTarget}:\\s*)([^,]+)`), `$1${meterNum}`);
              } else {
                updatedMeter = `PCS ${pcsTarget || 1}: ${meterNum}`;
              }
            } else {
              updatedMeter = pcsTarget ? `PCS ${pcsTarget}: ${meterNum}` : String(meterNum);
            }

            let updatedDetails = prob.details;
            if (params.newDetailMasalah !== undefined && params.newDetailMasalah !== "") {
              const split = params.newDetailMasalah
                .split(/,|\n/)
                .map((s: string) => s.replace(/^\d+[\.\-]\s*/, "").trim())
                .filter(Boolean);
              updatedDetails = split.length > 0 ? split : [params.newDetailMasalah];
            }

            return {
              ...prob,
              meter: updatedMeter,
              kategori: params.newKategori !== undefined && params.newKategori !== "" ? params.newKategori : prob.kategori,
              details: updatedDetails,
              blok: params.newBlok !== undefined ? (params.newBlok || undefined) : prob.blok,
            };
          }
          return prob;
        });

        return {
          ...evt,
          durasiDetik: params.newDurasiDetik !== undefined ? params.newDurasiDetik : evt.durasiDetik,
          problems: updatedProblems,
        };
      });

      await supabase
        .from("production_headers")
        .update({
          downtime_events: JSON.stringify(dtEvents),
          is_synced_to_sheet: false,
        })
        .eq("id", params.headerId);

      // 2. Cari dan update production_details yang bersangkutan
      let targetDetailId = params.detailId && !params.detailId.startsWith("dtevent::") ? params.detailId : null;
      if (!targetDetailId) {
        let query = supabase.from("production_details").select("id").eq("header_id", params.headerId);
        if (pcsTarget) {
          query = query.eq("pcs_index", parseInt(pcsTarget) || 1);
        }
        const { data: detList } = await query;
        if (detList && detList.length > 0) {
          targetDetailId = detList[0].id;
        }
      }

      if (targetDetailId) {
        const { data: curDetail } = await supabase
          .from("production_details")
          .select("*")
          .eq("id", targetDetailId)
          .single();

        let rawDetailText = params.newDetailMasalah || curDetail?.detail_masalah || "";
        rawDetailText = rawDetailText.replace(/\(Titik:\s*[^)]+\)/gi, "").trim();
        const finalDetailText = rawDetailText ? `${rawDetailText} (Titik: ${meterNum}m)` : `(Titik: ${meterNum}m)`;

        const detailUpdatePayload: any = {
          meter_kain: meterNum,
          detail_masalah: finalDetailText,
          is_synced_to_sheet: false,
        };
        if (params.newKategori !== undefined && params.newKategori !== "") detailUpdatePayload.kategori_masalah = params.newKategori;
        if (params.newBlok !== undefined) detailUpdatePayload.keterangan_cacat = params.newBlok ? `Blok ${params.newBlok}` : null;

        await supabase
          .from("production_details")
          .update(detailUpdatePayload)
          .eq("id", targetDetailId);

        // 3. Update production_defects
        if (params.newDetailMasalah !== undefined && params.newDetailMasalah !== "") {
          const splitDetails = params.newDetailMasalah
            .split(/,|\n/)
            .map((s: string) => s.replace(/^\d+[\.\-]\s*/, "").trim())
            .filter(Boolean);

          const { data: existingDefects } = await supabase
            .from("production_defects")
            .select("id")
            .eq("production_detail_id", targetDetailId);

          if (splitDetails.length > 0 && existingDefects && existingDefects.length === splitDetails.length) {
            for (let i = 0; i < existingDefects.length; i++) {
              const payload: any = {
                meter: String(meterNum),
                detail: splitDetails[i],
              };
              if (params.newKategori !== undefined && params.newKategori !== "") payload.kategori = params.newKategori;
              if (params.newBlok !== undefined) payload.blok = params.newBlok || null;
              await supabase
                .from("production_defects")
                .update(payload)
                .eq("id", existingDefects[i].id);
            }
          } else {
            const defectUpdatePayload: any = {
              meter: String(meterNum),
            };
            if (params.newKategori !== undefined && params.newKategori !== "") defectUpdatePayload.kategori = params.newKategori;
            if (splitDetails.length === 1) defectUpdatePayload.detail = splitDetails[0];
            if (params.newBlok !== undefined) defectUpdatePayload.blok = params.newBlok || null;

            await supabase
              .from("production_defects")
              .update(defectUpdatePayload)
              .eq("production_detail_id", targetDetailId);
          }
        } else {
          // Hanya update meter tanpa mengubah detail defect
          await supabase
            .from("production_defects")
            .update({ meter: String(meterNum) })
            .eq("production_detail_id", targetDetailId);
        }
      }

      // 4. Update downtime_records jika ada
      if (params.newBlok !== undefined || params.newKategori !== undefined || params.newDetailMasalah !== undefined) {
        const dtRecPayload: any = {};
        if (params.newBlok !== undefined) dtRecPayload.blok = params.newBlok || null;
        if (params.newKategori !== undefined && params.newKategori !== "") dtRecPayload.kategori = params.newKategori;
        if (params.newDetailMasalah !== undefined && params.newDetailMasalah !== "") dtRecPayload.detail = params.newDetailMasalah;
        if (Object.keys(dtRecPayload).length > 0) {
          await supabase.from("downtime_records").update(dtRecPayload).eq("header_id", params.headerId);
        }
      }
    }

    revalidatePath("/(dashboard)/shift-history/detail");
    revalidatePath("/shift-history/detail");
    revalidatePath("/(employee)/history/detail");
    revalidatePath("/history/detail");
    revalidatePath("/history");

    return { success: true };
  } catch (err: any) {
    console.error("Error updateQuickMeterValue:", err);
    return { success: false, error: err.message || "Gagal memperbarui nilai meter." };
  }
}
/**
 * Update tanggal & jam untuk sebuah baris header produksi (Panel atau Meter)
 */
export async function updateRecordTimestamp(params: {
  headerId: string;
  newTanggal: string; // YYYY-MM-DD
  newJam: string;     // HH:mm or HH:mm:ss
}): Promise<{ success: boolean; error?: string; shiftInfo?: string }> {
  try {
    const supabase = await createAdminClient();
    const { data: header, error: hErr } = await supabase
      .from("production_headers")
      .select("id, tgl, tanggal_jam")
      .eq("id", params.headerId)
      .single();

    if (hErr || !header) {
      return { success: false, error: "Data header tidak ditemukan: " + (hErr?.message || "") };
    }

    const targetDate = params.newTanggal.trim();
    let targetTime = params.newJam.trim().replace(/\./g, ":");
    if (targetTime.length === 5) targetTime += ":00";

    const { tanggal_jam: newTanggalJam, tgl: newTgl, shift: shiftName } = getCalendarDateTimeFromShift(targetDate, targetTime);

    const { error: updErr } = await supabase
      .from("production_headers")
      .update({
        tanggal_jam: newTanggalJam,
        tgl: newTgl,
        is_synced_to_sheet: false,
      })
      .eq("id", params.headerId);

    if (updErr) throw updErr;

    revalidatePath("/(dashboard)/shift-history/detail");
    revalidatePath("/shift-history/detail");
    revalidatePath("/(employee)/history/detail");
    revalidatePath("/history/detail");
    revalidatePath("/history");
    revalidatePath("/reports/monthly-machine");
    revalidatePath("/reports/daily-production");

    return { 
      success: true, 
      shiftInfo: `${shiftName} (${newTgl})` 
    };
  } catch (err: any) {
    console.error("Error updateRecordTimestamp:", err);
    return { success: false, error: err.message || "Gagal memperbarui waktu inputan." };
  }
}

export async function addMissingFinishReport(params: {
  nomorMc: string;
  potonganKe: string | number;
  operatorName: string;
  finishMeter: number;
  tanggal: string; // YYYY-MM-DD
  jam: string;     // HH:mm or HH:mm:ss
  keterangan?: string;
}): Promise<{ success: boolean; error?: string; insertedId?: string }> {
  try {
    const supabase = await createAdminClient();
    const nomorMcClean = params.nomorMc.trim();
    const potonganKeNum = typeof params.potonganKe === "number" ? params.potonganKe : parseInt(params.potonganKe);
    const finishMeterNum = Number(params.finishMeter);

    if (!nomorMcClean || isNaN(potonganKeNum) || isNaN(finishMeterNum) || finishMeterNum < 0) {
      return { success: false, error: "Data mesin, nomor potongan, atau nilai meter finish tidak valid." };
    }

    // Ambil seluruh header pada potongan ini
    const { data: headers, error: hErr } = await supabase
      .from("production_headers")
      .select("id, tgl, tanggal_jam, operator_id, group_id, design_id, nomor_mc, potongan_ke, pic, meter_awal, meter_akhir, total_produksi_meter, pcs, operators(nama_operator)")
      .ilike("nomor_mc", nomorMcClean)
      .eq("potongan_ke", potonganKeNum)
      .order("tanggal_jam", { ascending: true });

    if (hErr || !headers || headers.length === 0) {
      return { success: false, error: "Data produksi tidak ditemukan pada potongan ini." };
    }

    // Filter header milik operator yang bersangkutan (cek baik kolom pic maupun relasi operators.nama_operator)
    const targetOpLower = params.operatorName.trim().toLowerCase();
    const opHeaders = headers.filter((h: any) => {
      const picName = (h.pic || "").trim().toLowerCase();
      const relName = (h.operators?.nama_operator || "").trim().toLowerCase();
      return picName === targetOpLower || relName === targetOpLower;
    });

    if (opHeaders.length === 0) {
      return { success: false, error: `Data operator ${params.operatorName} tidak ditemukan pada potongan ini.` };
    }

    // Cek meter_awal terendah & meter_akhir tertinggi yang sudah pernah dicatat oleh operator ini
    let prevFinishMeter = 0;
    let opStartMeter = 0;
    for (const ph of opHeaders) {
      if (ph.meter_akhir && Number(ph.meter_akhir) > prevFinishMeter) {
        prevFinishMeter = Number(ph.meter_akhir);
      }
      if (ph.meter_awal && Number(ph.meter_awal) > 0) {
        if (opStartMeter === 0 || Number(ph.meter_awal) < opStartMeter) {
          opStartMeter = Number(ph.meter_awal);
        }
      }
    }

    // Jika operator ini belum punya meter_awal sama sekali (misal lupa START / langsung catat cacat),
    // ambil meter_akhir tertinggi dari operator sebelumnya pada potongan yang sama!
    let prevOperatorEndMeter = 0;
    if (opStartMeter === 0 && prevFinishMeter === 0) {
      const firstOpTime = opHeaders[0]?.tanggal_jam || "";
      for (const h of headers as any[]) {
        const picName = (h.pic || "").trim().toLowerCase();
        const relName = (h.operators?.nama_operator || "").trim().toLowerCase();
        if (picName === targetOpLower || relName === targetOpLower) continue;
        if (firstOpTime && h.tanggal_jam && String(h.tanggal_jam) > String(firstOpTime)) continue;
        const mEnd = Number(h.meter_akhir) || 0;
        if (mEnd > prevOperatorEndMeter && mEnd <= finishMeterNum) {
          prevOperatorEndMeter = mEnd;
        }
      }
    }

    // Jika belum pernah ada meter_akhir, closingStart adalah opStartMeter (atau meter akhir operator sebelumnya)
    const fallbackStart = opStartMeter > 0 ? opStartMeter : prevOperatorEndMeter;
    const closingStart =
      prevFinishMeter > 0 && prevFinishMeter <= finishMeterNum
        ? prevFinishMeter
        : fallbackStart <= finishMeterNum
          ? fallbackStart
          : finishMeterNum;

    const closingTotal = Math.max(0, finishMeterNum - closingStart);
    const refHeader = opHeaders[opHeaders.length - 1];

    const targetDate = params.tanggal.trim();
    let targetTime = params.jam.trim().replace(/\./g, ":");
    if (targetTime.length === 5) targetTime += ":00";
    const { tanggal_jam: newTanggalJam, tgl: newTgl } = getCalendarDateTimeFromShift(targetDate, targetTime);

    const newHeaderId = generateExcelStyleId();
    const pcsCount = Number(refHeader.pcs) || 1;

    const { error: insErr } = await supabase.from("production_headers").insert({
      id: newHeaderId,
      tgl: newTgl,
      tanggal_jam: newTanggalJam,
      operator_id: refHeader.operator_id,
      group_id: normalizeGroupId(refHeader.group_id),
      design_id: refHeader.design_id,
      nomor_mc: nomorMcClean,
      potongan_ke: potonganKeNum,
      panel_no: "METERAN",
      pcs: pcsCount,
      meter_awal: closingStart,
      meter_akhir: finishMeterNum,
      total_produksi_meter: closingTotal,
      pic: params.operatorName.trim(),
      created_by_name: "Kepala Shift",
      status_matching: "OK",
    });

    if (insErr) throw insErr;

    // Insert detail rows untuk setiap PCS agar terdistribusi merata di setiap tab (1-indexed: PCS 1..N)
    const detailsToInsert = Array.from({ length: pcsCount }).map((_, i) => ({
      id: `${newHeaderId}-${i}`,
      header_id: newHeaderId,
      pcs_index: i + 1,
      meter_kain: String(finishMeterNum),
      keterangan_cacat: "FINISH",
      detail_masalah: params.keterangan ? `Finish Susulan: ${params.keterangan}` : null,
    }));

    await supabase.from("production_details").insert(detailsToInsert);

    revalidatePath("/(dashboard)/shift-history/detail");
    revalidatePath("/shift-history/detail");
    revalidatePath("/(employee)/history/detail");
    revalidatePath("/history/detail");
    revalidatePath("/history");
    revalidatePath("/reports/monthly-machine");
    revalidatePath("/reports/daily-production");

    return { success: true, insertedId: newHeaderId };
  } catch (err: any) {
    console.error("Error addMissingFinishReport:", err);
    return { success: false, error: err?.message || "Gagal menambahkan laporan finish susulan." };
  }
}
