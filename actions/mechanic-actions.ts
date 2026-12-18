"use server";

import { createClient, createAdminClient } from "@/lib/supabase/server";
import { getShiftDate, parseAsWibDate, getJakartaDateTimeString, getShiftBoundarySegments } from "@/lib/shift-utils";

export interface MachineBlockHandoffLog {
  id: string;
  startTime: number;
  operatorName: string;
  shift: string;
  timestamp: string;
  dateStr: string;
  dateIso: string;
  notes: string;
}

export interface MachineBlockShiftActivity {
  id: string;
  kategori: string;
  detail: string;
  /** Epoch ms mulai kegiatan di dalam shift ini (kegiatan pertama otomatis mengikuti awal segmen shift) */
  startTimeMs: number;
  /** Epoch ms saat kegiatan ini pertama kali dilaporkan/disimpan (menjadi default jam mulai kegiatan berikutnya) */
  reportedAtMs?: number;
}

export interface MachineBlockShiftReport {
  shiftDate: string;
  shiftGroup: "A" | "B" | "C";
  shiftName: string;
  operatorId?: string;
  operatorName: string;
  kategori: string;
  detail: string;
  /** Jika dalam 1 shift ada > 1 kegiatan/kode, simpan timeline kegiatannya di sini */
  activities?: MachineBlockShiftActivity[];
  updatedAt: number;
}

export interface ActiveMachineBlockData {
  id: string;
  draftHeaderId: string;
  nomorMc: string;
  startTime: number;
  startTimeStr: string;
  startDateStr: string;
  dateIso: string;
  initialReporter: string;
  shift: string;
  isAutoBlocked: boolean;
  lastHeartbeatHour: number;
  handoffLogs: MachineBlockHandoffLog[];
  shiftReports?: Record<string, MachineBlockShiftReport>;
}

function parseDowntimeEventsArray(raw: any): any[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function groupIdToShiftName(groupId: number | string | null | undefined, fallback = "A"): string {
  if (!groupId) return fallback;
  const s = String(groupId).toUpperCase();
  if (s === "2" || s.includes("B")) return "B";
  if (s === "3" || s.includes("C")) return "C";
  if (s === "1" || s.includes("A")) return "A";
  return fallback;
}

function resolveGroupIdNum(groupId: string | number | null | undefined): number | null {
  if (groupId === null || groupId === undefined || groupId === "") return null;
  const parsed = parseInt(String(groupId), 10);
  if (!isNaN(parsed)) return parsed;
  const str = String(groupId).toUpperCase();
  if (str.includes("A")) return 1;
  if (str.includes("B")) return 2;
  if (str.includes("C")) return 3;
  return null;
}

function buildActiveBlockFromRow(row: any, dt: any): ActiveMachineBlockData {
  const parsedStart =
    typeof dt.startTime === "number" && dt.startTime > 0
      ? dt.startTime
      : row.tanggal_jam
        ? parseAsWibDate(row.tanggal_jam).getTime()
        : Date.now();

  const shift = dt.shift || groupIdToShiftName(row.group_id, "A");
  const startDateObj = new Date(parsedStart);

  return {
    id: dt.blockId || `block-${parsedStart}`,
    draftHeaderId: row.id,
    nomorMc: row.nomor_mc || "",
    startTime: parsedStart,
    startTimeStr:
      dt.startTimeStr ||
      startDateObj.toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Jakarta",
      }),
    startDateStr:
      dt.startDateStr ||
      startDateObj.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" }),
    dateIso: dt.dateIso || row.tgl || getShiftDate(startDateObj),
    initialReporter: dt.initialReporter || "Operator",
    shift,
    isAutoBlocked: Boolean(dt.isAutoBlocked),
    lastHeartbeatHour: typeof dt.lastHeartbeatHour === "number" ? dt.lastHeartbeatHour : 0,
    handoffLogs: Array.isArray(dt.handoffLogs) ? dt.handoffLogs : [],
    shiftReports:
      dt.shiftReports && typeof dt.shiftReports === "object" && !Array.isArray(dt.shiftReports)
        ? dt.shiftReports
        : {},
  };
}

function mergeHandoffLogs(
  existingLogs: MachineBlockHandoffLog[] = [],
  incomingLogs: MachineBlockHandoffLog[] = []
): MachineBlockHandoffLog[] {
  const byId = new Map<string, MachineBlockHandoffLog>();
  for (const log of existingLogs) {
    if (log && log.id) byId.set(log.id, log);
  }
  for (const log of incomingLogs) {
    if (log && log.id) byId.set(log.id, log);
  }
  return Array.from(byId.values()).sort((a, b) => (a.startTime || 0) - (b.startTime || 0));
}

async function getDbClient() {
  try {
    return await createAdminClient();
  } catch {
    return await createClient();
  }
}

async function findActiveDraftRow(db: any, nomorMc: string): Promise<{ row: any; event: any } | null> {
  if (!nomorMc) return null;
  const { data: rows, error } = await db
    .from("production_headers")
    .select(
      "id, tgl, tanggal_jam, operator_id, group_id, design_id, nomor_mc, potongan_ke, total_downtime_detik, downtime_events"
    )
    .eq("nomor_mc", nomorMc)
    .eq("panel_no", "Downtime Mekanik (Direct)")
    .order("tanggal_jam", { ascending: false })
    .limit(10);

  if (error || !rows || rows.length === 0) return null;

  for (const row of rows) {
    const events = parseDowntimeEventsArray(row.downtime_events);
    const draftEvt = events.find((e: any) => e && e.isDraft === true);
    if (draftEvt) {
      return { row, event: draftEvt };
    }
  }
  return null;
}

export async function getActiveMachineBlock(nomorMc: string): Promise<{
  success: boolean;
  block: ActiveMachineBlockData | null;
  error?: string;
}> {
  try {
    if (!nomorMc) return { success: true, block: null };
    const supabase = await createClient();
    const found = await findActiveDraftRow(supabase, nomorMc);
    if (!found) {
      return { success: true, block: null };
    }
    return {
      success: true,
      block: buildActiveBlockFromRow(found.row, found.event),
    };
  } catch (error: any) {
    console.error("Exception in getActiveMachineBlock:", error);
    return { success: false, block: null, error: error.message || "Unknown error" };
  }
}

export async function syncMachineBlockMetadata(data: {
  headerId?: string;
  nomorMc: string;
  handoffLogs: MachineBlockHandoffLog[];
  shift?: string;
  operatorId?: string;
  groupId?: string;
}): Promise<{
  success: boolean;
  headerId?: string;
  handoffLogs?: MachineBlockHandoffLog[];
  alreadyClosed?: boolean;
  error?: string;
}> {
  try {
    const db = await getDbClient();

    let targetRow: any = null;
    let existingEvent: any = null;

    if (data.headerId) {
      const { data: row } = await db
        .from("production_headers")
        .select(
          "id, tgl, tanggal_jam, operator_id, group_id, design_id, nomor_mc, potongan_ke, total_downtime_detik, downtime_events"
        )
        .eq("id", data.headerId)
        .maybeSingle();

      if (row) {
        const events = parseDowntimeEventsArray(row.downtime_events);
        const draftEvt = events.find((e: any) => e && e.isDraft === true);
        if (draftEvt) {
          targetRow = row;
          existingEvent = draftEvt;
        }
      }
    }

    if (!targetRow && data.nomorMc) {
      const found = await findActiveDraftRow(db, data.nomorMc);
      if (found) {
        targetRow = found.row;
        existingEvent = found.event;
      }
    }

    if (!targetRow || !existingEvent) {
      return {
        success: false,
        alreadyClosed: true,
        error: "Blokir mesin sudah diselesaikan atau dibatalkan dari perangkat lain.",
      };
    }

    const mergedLogs = mergeHandoffLogs(
      Array.isArray(existingEvent.handoffLogs) ? existingEvent.handoffLogs : [],
      Array.isArray(data.handoffLogs) ? data.handoffLogs : []
    );

    const updatedEvent = {
      ...existingEvent,
      shift: data.shift || existingEvent.shift,
      handoffLogs: mergedLogs,
    };

    const updatePayload: Record<string, any> = {
      downtime_events: JSON.stringify([updatedEvent]),
    };
    const groupIdNum = resolveGroupIdNum(data.groupId || data.shift);
    if (groupIdNum !== null) updatePayload.group_id = groupIdNum;
    const opIdNum = data.operatorId && !isNaN(parseInt(data.operatorId, 10)) ? parseInt(data.operatorId, 10) : null;
    if (opIdNum !== null) updatePayload.operator_id = opIdNum;

    const { error: updateError } = await db
      .from("production_headers")
      .update(updatePayload)
      .eq("id", targetRow.id);

    if (updateError) {
      return { success: false, error: updateError.message };
    }

    return { success: true, headerId: targetRow.id, handoffLogs: mergedLogs };
  } catch (error: any) {
    console.error("Exception in syncMachineBlockMetadata:", error);
    return { success: false, error: error.message || "Unknown error" };
  }
}

export async function submitMechanicDowntime(data: {
  nomorMc: string;
  operatorId: string;
  groupId: string;
  designId: string;
  tanggalProduksi: string;
  potonganKe: string;
  downtimeEvent: any;
  createdTime?: number | string;
  headerId?: string;
  isHeartbeat?: boolean;
  heartbeatHour?: number;
  isFinalizingBlock?: boolean;
  course?: string;
  pick?: string;
  rpm?: string | number;
}) {
  try {
    const supabase = await createClient();

    // 1. Prepare header data (+ fallback spesifikasi mesin jika course/pick/rpm/design belum terisi)
    let resolvedDesignId = data.designId ? String(data.designId).trim() : "";
    let resolvedCourse = data.course ? String(data.course).trim() : "";
    let resolvedPick = data.pick ? String(data.pick).trim() : "";
    let resolvedRpm =
      data.rpm !== undefined && data.rpm !== null && String(data.rpm).trim() !== ""
        ? parseInt(String(data.rpm), 10)
        : null;
    if (resolvedRpm !== null && isNaN(resolvedRpm)) resolvedRpm = null;

    if (data.nomorMc && (!resolvedDesignId || (!resolvedCourse && !resolvedPick) || !resolvedRpm)) {
      const { data: latestSpec } = await supabase
        .from("production_headers")
        .select("design_id, course, pick, rpm")
        .eq("nomor_mc", data.nomorMc)
        .not("design_id", "is", null)
        .order("tanggal_jam", { ascending: false })
        .limit(5);

      if (latestSpec && latestSpec.length > 0) {
        const best =
          latestSpec.find((r: any) => r.course || r.pick || r.rpm) || latestSpec[0];
        if (!resolvedDesignId && best?.design_id) resolvedDesignId = String(best.design_id);
        if (!resolvedCourse && best?.course) resolvedCourse = String(best.course);
        if (!resolvedPick && best?.pick) resolvedPick = String(best.pick);
        if (!resolvedRpm && best?.rpm) resolvedRpm = Number(best.rpm) || null;
      }
    }

    const operatorIdNum = data.operatorId && !isNaN(parseInt(data.operatorId)) ? parseInt(data.operatorId) : null;
    const groupIdNum = resolveGroupIdNum(data.groupId);
    const potonganKeNum = data.potonganKe && !isNaN(parseInt(data.potonganKe)) ? parseInt(data.potonganKe) : null;

    const eventDate = data.createdTime ? parseAsWibDate(data.createdTime) : new Date();
    const tanggalJam = getJakartaDateTimeString(eventDate);
    const tgl = data.tanggalProduksi || getShiftDate(eventDate);

    let dt = { ...(data.downtimeEvent || {}) };
    const isDraft = Boolean(dt.isDraft);
    const durasiSec = (dt && dt.durasiDetik && !isNaN(parseInt(dt.durasiDetik))) ? parseInt(dt.durasiDetik) : 0;

    // 2. ANTI-DUPLICATION GUARD A: Saat membuat DRAFT baru (!headerId && isDraft)
    // Pastikan 1 mesin maksimal hanya punya 1 draft blokir aktif di DB
    if (isDraft && !data.headerId && data.nomorMc) {
      const existing = await findActiveDraftRow(supabase, data.nomorMc);
      if (existing) {
        return {
          success: true,
          headerId: existing.row.id,
          alreadyExists: true,
          existingBlock: buildActiveBlockFromRow(existing.row, existing.event),
        };
      }
    }

    // Generate unique header ID or reuse provided headerId (for updating draft)
    const headerId = data.headerId || `mekanik-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 7)}`;
    const isExisting = Boolean(data.headerId);

    if (isExisting) {
      // Ambil state terbaru dari DB untuk validasi concurrency (anti-race-condition)
      const { data: existingRow } = await supabase
        .from("production_headers")
        .select(
          "id, tgl, tanggal_jam, operator_id, group_id, design_id, nomor_mc, potongan_ke, total_downtime_detik, downtime_events"
        )
        .eq("id", headerId)
        .maybeSingle();

      const existingEvents = parseDowntimeEventsArray(existingRow?.downtime_events);
      const existingDraftEvt = existingEvents.find((e: any) => e && e.isDraft === true);

      // ANTI-DUPLICATION GUARD B: Jika sedang Heartbeat atau Finalisasi, tapi draft di DB sudah hilang / sudah selesai
      if ((data.isHeartbeat || data.isFinalizingBlock) && (!existingRow || !existingDraftEvt)) {
        return {
          success: false,
          alreadyClosed: true,
          error: "Perbaikan mesin ini sudah diselesaikan atau dibatalkan dari perangkat lain.",
        };
      }

      // ANTI-DUPLICATION GUARD C: Monotonic Guard untuk Live Heartbeat Update
      if (data.isHeartbeat && existingDraftEvt) {
        const dbHeartbeatHour = typeof existingDraftEvt.lastHeartbeatHour === "number" ? existingDraftEvt.lastHeartbeatHour : 0;
        const incomingHour = typeof data.heartbeatHour === "number" ? data.heartbeatHour : 0;
        if (incomingHour > 0 && dbHeartbeatHour >= incomingHour) {
          return {
            success: true,
            headerId,
            skipped: true,
            existingBlock: buildActiveBlockFromRow(existingRow, existingDraftEvt),
          };
        }

        // Pertahankan metadata & handoffLogs dari DB agar heartbeat dari Laptop tidak menimpa log dari Tablet A
        dt = {
          ...existingDraftEvt,
          ...dt,
          blockId: existingDraftEvt.blockId || dt.blockId,
          startTime: existingDraftEvt.startTime || dt.startTime,
          startTimeStr: existingDraftEvt.startTimeStr || dt.startTimeStr,
          startDateStr: existingDraftEvt.startDateStr || dt.startDateStr,
          dateIso: existingDraftEvt.dateIso || dt.dateIso,
          initialReporter: existingDraftEvt.initialReporter || dt.initialReporter,
          shift: existingDraftEvt.shift || dt.shift,
          lastHeartbeatHour: incomingHour || dbHeartbeatHour,
          handoffLogs: mergeHandoffLogs(
            Array.isArray(existingDraftEvt.handoffLogs) ? existingDraftEvt.handoffLogs : [],
            Array.isArray(dt.handoffLogs) ? dt.handoffLogs : []
          ),
        };
      }

      // Jika finalisasi blok, gabungkan juga handoffLogs terbaru dari DB agar tidak ada log yang hilang
      if (data.isFinalizingBlock && existingDraftEvt) {
        dt = {
          ...dt,
          isDraft: false,
          handoffLogs: mergeHandoffLogs(
            Array.isArray(existingDraftEvt.handoffLogs) ? existingDraftEvt.handoffLogs : [],
            Array.isArray(dt.handoffLogs) ? dt.handoffLogs : []
          ),
        };
      }

      const nowWib = getJakartaDateTimeString(new Date());
      const rawDikerjakan = String(dt?.dikerjakanOleh || "").trim();
      const pkMatch = rawDikerjakan.match(/^Perbaikan Khusus\s*\((.*)\)$/i);
      const resolvedPic = pkMatch && pkMatch[1] ? pkMatch[1].trim() : (rawDikerjakan || null);

      const updatePayload: Record<string, any> = {
        tanggal_jam: data.isFinalizingBlock ? tanggalJam : nowWib,
        total_downtime_detik: durasiSec,
        downtime_events: JSON.stringify([dt]),
        group_id: groupIdNum,
        operator_id: operatorIdNum,
      };
      if (resolvedPic) updatePayload.pic = resolvedPic;
      if (resolvedDesignId) updatePayload.design_id = resolvedDesignId;
      if (resolvedCourse) updatePayload.course = resolvedCourse;
      if (resolvedPick) updatePayload.pick = resolvedPick;
      if (resolvedRpm !== null) updatePayload.rpm = resolvedRpm;

      const { error: updateError } = await supabase
        .from("production_headers")
        .update(updatePayload)
        .eq("id", headerId);

      if (updateError) {
        console.error("Error updating mechanic dummy header:", updateError);
        return { success: false, error: updateError.message };
      }

      // Hapus downtime_records lama sebelum mengisi yang baru
      await supabase.from("downtime_records").delete().eq("header_id", headerId);
    } else {
      // We will inject a dummy production_headers just for this downtime
      const rawDikerjakan = String(dt?.dikerjakanOleh || "").trim();
      const pkMatch = rawDikerjakan.match(/^Perbaikan Khusus\s*\((.*)\)$/i);
      const resolvedPic = pkMatch && pkMatch[1] ? pkMatch[1].trim() : (rawDikerjakan || null);

      const headerPayload: Record<string, any> = {
        id: headerId,
        tgl,
        tanggal_jam: tanggalJam,
        operator_id: operatorIdNum,
        group_id: groupIdNum,
        pic: resolvedPic,
        design_id: resolvedDesignId || null,
        course: resolvedCourse || null,
        pick: resolvedPick || null,
        rpm: resolvedRpm,
        nomor_mc: data.nomorMc || null,
        potongan_ke: potonganKeNum,
        panel_no: "Downtime Mekanik (Direct)", // Special marker for dummy header
        pcs: 0, // no pieces
        total_downtime_detik: durasiSec,
        downtime_events: JSON.stringify([dt])
      };

      const { error: headerError } = await supabase
        .from("production_headers")
        .insert(headerPayload);

      if (headerError) {
        console.error("Error inserting mechanic dummy header:", headerError);
        return { success: false, error: headerError.message };
      }
    }

    // 3. Prepare downtime_records data
    const downtimeRecordsData: any[] = [];
    if (dt.problems && Array.isArray(dt.problems)) {
      dt.problems.forEach((p: any) => {
        downtimeRecordsData.push({
          header_id: headerId,
          kategori: p.kategori || dt.kategori,
          detail: p.details ? (Array.isArray(p.details) ? p.details.join(", ") : p.details) : dt.detail,
          durasi_detik: durasiSec,
          blok: p.blok || dt.blok || null,
          dikerjakan_oleh: dt.dikerjakanOleh || null
        });
      });
    } else if (dt.kategori) {
      downtimeRecordsData.push({
        header_id: headerId,
        kategori: dt.kategori,
        detail: dt.detail,
        durasi_detik: durasiSec,
        blok: dt.blok || null,
        dikerjakan_oleh: dt.dikerjakanOleh || null
      });
    }

    if (downtimeRecordsData.length > 0) {
      const { error: dtError } = await supabase
        .from("downtime_records")
        .insert(downtimeRecordsData);

      if (dtError) {
        console.error("Error inserting mechanic downtime_records:", dtError);
        return { success: false, error: dtError.message };
      }
    }

    return { success: true, headerId };
  } catch (error: any) {
    console.error("Exception in submitMechanicDowntime:", error);
    return { success: false, error: error.message || "Unknown error" };
  }
}

export async function cancelMechanicDowntime(headerId?: string, nomorMc?: string) {
  try {
    if (!headerId && !nomorMc) return { success: false, error: "Header ID atau Nomor Mesin diperlukan" };
    const db = await getDbClient();

    const targetIds = new Set<string>();
    if (headerId) targetIds.add(headerId);

    // Pastikan juga jika ada draft aktif lain untuk nomorMc yang sama ikut dibersihkan
    if (nomorMc) {
      const found = await findActiveDraftRow(db, nomorMc);
      if (found?.row?.id) {
        targetIds.add(found.row.id);
      }
    }

    for (const id of targetIds) {
      await db.from("downtime_records").delete().eq("header_id", id);
      await db.from("production_details").delete().eq("header_id", id);
      await db.from("production_headers").delete().eq("id", id);
    }

    return { success: true, deletedIds: Array.from(targetIds) };
  } catch (error: any) {
    console.error("Exception in cancelMechanicDowntime:", error);
    return { success: false, error: error.message || "Unknown error" };
  }
}

function normalizeShiftGroupCode(raw?: string | number | null, fallback: "A" | "B" | "C" = "A"): "A" | "B" | "C" {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const s = String(raw).toUpperCase().trim();
  if (s === "2" || s.includes("B")) return "B";
  if (s === "3" || s.includes("C")) return "C";
  if (s === "1" || s.includes("A")) return "A";
  return fallback;
}

function mergeShiftReports(
  existing?: Record<string, MachineBlockShiftReport> | null,
  incoming?: Record<string, MachineBlockShiftReport> | null
): Record<string, MachineBlockShiftReport> {
  const merged: Record<string, MachineBlockShiftReport> = { ...(existing || {}) };
  if (incoming && typeof incoming === "object") {
    for (const [key, val] of Object.entries(incoming)) {
      if (!val) continue;
      const prev = merged[key];
      if (!prev || (val.updatedAt || 0) >= (prev.updatedAt || 0)) {
        merged[key] = val;
      }
    }
  }
  return merged;
}

function computeShiftActivitySplits(
  activities: MachineBlockShiftActivity[] | undefined,
  fallbackKat: string,
  fallbackDet: string,
  segStartMs: number,
  segEndMs: number,
  totalDurationSec: number
): Array<{
  id: string;
  kategori: string;
  detail: string;
  startTimeMs: number;
  endTimeMs: number;
  durasiDetik: number;
}> {
  const valid = Array.isArray(activities)
    ? activities.filter((a) => a && String(a.detail || "").trim() !== "")
    : [];

  if (valid.length <= 1) {
    const first = valid[0];
    return [
      {
        id: first?.id || `act-${segStartMs}`,
        kategori: (first?.kategori || fallbackKat || "F").trim(),
        detail: String(first?.detail || fallbackDet || "Mesin Mati / Dalam Perbaikan").trim(),
        startTimeMs: segStartMs,
        endTimeMs: segEndMs,
        durasiDetik: Math.max(0, totalDurationSec),
      },
    ];
  }

  const sorted = [...valid].sort((a, b) => (a.startTimeMs || 0) - (b.startTimeMs || 0));
  const n = sorted.length;
  const starts: number[] = new Array(n);
  starts[0] = segStartMs;

  const minStepMs = 60_000; // minimal 1 menit per kegiatan
  for (let i = 1; i < n; i++) {
    const minAllowed = starts[i - 1] + minStepMs;
    const maxAllowed = Math.max(minAllowed, segEndMs - minStepMs * (n - i));
    const rawStart = Number(sorted[i].startTimeMs) || minAllowed;
    starts[i] = Math.min(Math.max(rawStart, minAllowed), maxAllowed);
  }

  let allocated = 0;
  return sorted.map((act, i) => {
    const sMs = starts[i];
    const eMs = i < n - 1 ? starts[i + 1] : segEndMs;
    let durSec: number;
    if (i < n - 1) {
      durSec = Math.max(60, Math.round((eMs - sMs) / 1000));
      // Pastikan masih menyisakan minimal 60 detik untuk kegiatan tersisa
      const maxForThis = Math.max(60, totalDurationSec - allocated - 60 * (n - 1 - i));
      durSec = Math.min(durSec, maxForThis);
      allocated += durSec;
    } else {
      durSec = Math.max(60, totalDurationSec - allocated);
    }

    return {
      id: act.id || `act-${i}-${sMs}`,
      kategori: (act.kategori || fallbackKat || "D").trim(),
      detail: String(act.detail || "").trim(),
      startTimeMs: sMs,
      endTimeMs: eMs,
      durasiDetik: durSec,
    };
  });
}

function buildDeterministicSegmentHeaderId(blockId: string, shiftDate: string, shiftGroup: string): string {
  const shortBlock = String(blockId || "blk")
    .replace(/^block-/i, "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(-10);
  const compactDate = String(shiftDate || "").replace(/-/g, "");
  return `blk-${shortBlock}-${compactDate}-${shiftGroup.toUpperCase()}`;
}

/**
 * Menyelaraskan seluruh segmen shift untuk blokir mesin aktif (per batas 07:10 / 15:10 / 23:10 WIB)
 * mengikuti rotasi grup asli mesin (misal B -> C -> A), sehingga:
 * - Setiap shift yang sudah lewat punya 1 baris rapi (<= 8 jam) di DB & Google Sheet (tidak pernah kosong atau > 44 jam).
 * - Shift yang belum diisi operator ditandai "Belum Lapor" (tidak dipalsukan ke nama pelapor awal).
 * - Baris draftHeaderId selalu menyimpan segmen shift berjalan saat ini (<= 8 jam) + master metadata block.
 */
export async function syncBlockShiftSegments(params: {
  draftHeaderId: string;
  blockId?: string;
  nomorMc: string;
  startTime: number;
  endTime: number;
  initialShiftGroup?: string;
  initialReporter?: string;
  designId?: string;
  course?: string;
  pick?: string;
  rpm?: string | number;
  potonganKe?: string;
  isAutoBlocked?: boolean;
  heartbeatHour?: number;
  handoffLogs?: MachineBlockHandoffLog[];
  shiftReports?: Record<string, MachineBlockShiftReport>;
  finalize?: boolean;
  currentShiftOverride?: {
    operatorId?: string;
    operatorName: string;
    shiftGroup: "A" | "B" | "C";
    problems: { kategori: string; details: string[]; pcsKe?: string }[];
    notes?: string;
    preserveChecklist?: boolean;
  };
}): Promise<{
  success: boolean;
  alreadyClosed?: boolean;
  block?: ActiveMachineBlockData;
  segmentCount?: number;
  error?: string;
}> {
  try {
    const db = await getDbClient();

    const { data: existingRow } = await db
      .from("production_headers")
      .select(
        "id, tgl, tanggal_jam, operator_id, group_id, design_id, course, pick, rpm, nomor_mc, potongan_ke, total_downtime_detik, downtime_events"
      )
      .eq("id", params.draftHeaderId)
      .maybeSingle();

    const existingEvents = parseDowntimeEventsArray(existingRow?.downtime_events);
    const existingDraftEvt = existingEvents.find((e: any) => e && e.isDraft === true);

    if (!existingRow || !existingDraftEvt) {
      return {
        success: false,
        alreadyClosed: true,
        error: "Perbaikan mesin ini sudah diselesaikan atau dibatalkan dari perangkat lain.",
      };
    }

    const blockId = existingDraftEvt.blockId || params.blockId || `block-${params.startTime}`;
    const startTime =
      typeof existingDraftEvt.startTime === "number" && existingDraftEvt.startTime > 0
        ? existingDraftEvt.startTime
        : params.startTime;
    const endTime = Math.max(startTime + 1000, params.endTime || Date.now());
    const initialGroup = normalizeShiftGroupCode(
      existingDraftEvt.shift || params.initialShiftGroup || existingRow.group_id,
      "A"
    );
    const initialReporter = existingDraftEvt.initialReporter || params.initialReporter || "Operator";
    const isAutoBlocked = Boolean(existingDraftEvt.isAutoBlocked ?? params.isAutoBlocked);
    const heartbeatHour = Math.max(
      typeof existingDraftEvt.lastHeartbeatHour === "number" ? existingDraftEvt.lastHeartbeatHour : 0,
      typeof params.heartbeatHour === "number" ? params.heartbeatHour : 0
    );

    const mergedLogs = mergeHandoffLogs(
      Array.isArray(existingDraftEvt.handoffLogs) ? existingDraftEvt.handoffLogs : [],
      Array.isArray(params.handoffLogs) ? params.handoffLogs : []
    );
    const mergedReports = mergeShiftReports(existingDraftEvt.shiftReports, params.shiftReports);

    // Resolve machine specs once
    let resolvedDesignId = (params.designId || existingRow.design_id || "").trim();
    let resolvedCourse = (params.course || existingRow.course || "").trim();
    let resolvedPick = (params.pick || existingRow.pick || "").trim();
    let resolvedRpm: number | null =
      params.rpm !== undefined && params.rpm !== null && String(params.rpm).trim() !== ""
        ? parseInt(String(params.rpm), 10)
        : existingRow.rpm
          ? Number(existingRow.rpm)
          : null;
    if (resolvedRpm !== null && isNaN(resolvedRpm)) resolvedRpm = null;

    if (params.nomorMc && (!resolvedDesignId || (!resolvedCourse && !resolvedPick) || !resolvedRpm)) {
      const { data: latestSpec } = await db
        .from("production_headers")
        .select("design_id, course, pick, rpm")
        .eq("nomor_mc", params.nomorMc)
        .not("design_id", "is", null)
        .order("tanggal_jam", { ascending: false })
        .limit(5);
      if (latestSpec && latestSpec.length > 0) {
        const best = latestSpec.find((r: any) => r.course || r.pick || r.rpm) || latestSpec[0];
        if (!resolvedDesignId && best?.design_id) resolvedDesignId = String(best.design_id);
        if (!resolvedCourse && best?.course) resolvedCourse = String(best.course);
        if (!resolvedPick && best?.pick) resolvedPick = String(best.pick);
        if (!resolvedRpm && best?.rpm) resolvedRpm = Number(best.rpm) || null;
      }
    }

    const potonganKeNum =
      params.potonganKe && !isNaN(parseInt(params.potonganKe, 10))
        ? parseInt(params.potonganKe, 10)
        : existingRow.potongan_ke ?? null;

    const segments = getShiftBoundarySegments(startTime, endTime, initialGroup);
    if (segments.length === 0) {
      return { success: false, error: "Rentang waktu segmen tidak valid." };
    }

    const startDateObj = new Date(startTime);
    const startTimeStr =
      existingDraftEvt.startTimeStr ||
      startDateObj.toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Jakarta",
      });
    const startDateStr =
      existingDraftEvt.startDateStr ||
      startDateObj.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" });
    const startDateIso = existingDraftEvt.dateIso || getShiftDate(startDateObj);

    // 1. Upsert setiap segmen shift yang SUDAH SELESAI (0 .. segments.length - 2)
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      const segKey = `${seg.shiftDate}::${seg.shiftGroup}`;
      const report = mergedReports[segKey];

      const segHeaderId = buildDeterministicSegmentHeaderId(blockId, seg.shiftDate, seg.shiftGroup);
      const segGroupIdNum = resolveGroupIdNum(seg.shiftGroup);

      const isFilled = Boolean(report && report.operatorName && report.detail);
      const opName = isFilled
        ? report.operatorName
        : i === 0
          ? initialReporter
          : "Belum Lapor";
      const opIdNum =
        isFilled && report.operatorId && !isNaN(parseInt(report.operatorId, 10))
          ? parseInt(report.operatorId, 10)
          : null;
      const kat = isFilled ? report.kategori || "D" : "F";
      const det = isFilled
        ? report.detail
        : i === 0
          ? "Mesin Mati / Dalam Perbaikan (Menunggu Konfirmasi)"
          : "Mesin Mati / Dalam Perbaikan (Belum Lapor Operator)";

      const segSplits = computeShiftActivitySplits(
        isFilled ? report?.activities : undefined,
        kat,
        det,
        seg.startTime,
        seg.endTime,
        seg.durationSec
      );
      const segProblems = segSplits.map((sp) => ({
        kategori: sp.kategori,
        details: [sp.detail],
        pcsKe: "Semua",
      }));

      const segEvent = {
        id: `seg-${segHeaderId}`,
        blockId,
        durasiDetik: seg.durationSec,
        pcsKe: "Semua",
        dikerjakanOleh: `Perbaikan Khusus (${opName})`,
        kategori: segSplits[0]?.kategori || kat,
        detail: segSplits.map((sp) => (segSplits.length > 1 ? `[${sp.kategori}] ${sp.detail}` : sp.detail)).join(" ; "),
        problems: segProblems,
        activities: segSplits,
        shift: seg.shiftGroup,
        notes: isFilled
          ? `Laporan Shift ${seg.shiftGroup} oleh ${opName}`
          : `Auto-Split Shift ${seg.shiftGroup} (Menunggu konfirmasi operator/admin)`,
        isResolved: true,
        isDraft: false,
        needsAdminReview: !isFilled,
      };

      const headerPayload: Record<string, any> = {
        id: segHeaderId,
        tgl: seg.shiftDate,
        tanggal_jam: getJakartaDateTimeString(new Date(seg.startTime)),
        operator_id: opIdNum,
        group_id: segGroupIdNum,
        pic: opName,
        design_id: resolvedDesignId || null,
        course: resolvedCourse || null,
        pick: resolvedPick || null,
        rpm: resolvedRpm,
        nomor_mc: params.nomorMc,
        potongan_ke: potonganKeNum,
        panel_no: "Downtime Mekanik (Direct)",
        pcs: 0,
        total_downtime_detik: seg.durationSec,
        downtime_events: JSON.stringify([segEvent]),
      };

      const { error: upsertErr } = await db
        .from("production_headers")
        .upsert(headerPayload, { onConflict: "id" });
      if (upsertErr) {
        console.error(`Error upserting shift segment ${segHeaderId}:`, upsertErr);
        continue;
      }

      await db.from("downtime_records").delete().eq("header_id", segHeaderId);
      await db.from("downtime_records").insert(
        segSplits.map((sp) => ({
          header_id: segHeaderId,
          kategori: sp.kategori,
          detail: sp.detail,
          durasi_detik: sp.durasiDetik,
          blok: null,
          dikerjakan_oleh: `Perbaikan Khusus (${opName})`,
        }))
      );
    }

    // 2. Update segmen TERAKHIR (shift berjalan saat ini) pada draftHeaderId
    const lastSeg = segments[segments.length - 1];
    const lastKey = `${lastSeg.shiftDate}::${lastSeg.shiftGroup}`;
    const lastReport = mergedReports[lastKey];
    const finalize = Boolean(params.finalize);
    const override = params.currentShiftOverride;

    const finalGroup: "A" | "B" | "C" =
      finalize && override?.shiftGroup ? override.shiftGroup : lastSeg.shiftGroup;
    const lastGroupIdNum = resolveGroupIdNum(finalGroup);

    let lastOpName = "Belum Lapor";
    let lastOpIdNum: number | null = null;
    let lastProblems: { kategori: string; details: string[]; pcsKe?: string }[] = [];
    let lastNotes = "";

    if (finalize && override?.preserveChecklist && lastReport && lastReport.operatorName && lastReport.detail) {
      lastOpName = override.operatorName || lastReport.operatorName;
      const effectiveOpIdStr = override.operatorId || lastReport.operatorId;
      lastOpIdNum =
        effectiveOpIdStr && !isNaN(parseInt(effectiveOpIdStr, 10))
          ? parseInt(effectiveOpIdStr, 10)
          : null;
      const repActs = Array.isArray(lastReport.activities) ? lastReport.activities : [];
      lastProblems =
        repActs.length > 0
          ? repActs.map((a) => ({
              kategori: a.kategori || lastReport.kategori || "D",
              details: [a.detail],
              pcsKe: "Semua",
            }))
          : [{ kategori: lastReport.kategori || "D", details: [lastReport.detail], pcsKe: "Semua" }];
      lastNotes = override.notes || `Selesai diperbaiki oleh ${lastOpName} pada Shift ${finalGroup}`;
      mergedReports[`${lastSeg.shiftDate}::${finalGroup}`] = {
        ...lastReport,
        shiftDate: lastSeg.shiftDate,
        shiftGroup: finalGroup,
        shiftName: lastSeg.shiftName,
        operatorId: effectiveOpIdStr || lastReport.operatorId,
        operatorName: lastOpName,
        updatedAt: Date.now(),
      };
    } else if (finalize && override) {
      lastOpName = override.operatorName || initialReporter;
      lastOpIdNum =
        override.operatorId && !isNaN(parseInt(override.operatorId, 10))
          ? parseInt(override.operatorId, 10)
          : null;
      lastProblems =
        override.problems && override.problems.length > 0
          ? override.problems
          : [{ kategori: "D", details: ["Perbaikan Selesai"], pcsKe: "Semua" }];
      lastNotes = override.notes || `Selesai diperbaiki oleh ${lastOpName} pada Shift ${finalGroup}`;
      // Simpan juga ke mergedReports supaya konsisten
      mergedReports[`${lastSeg.shiftDate}::${finalGroup}`] = {
        shiftDate: lastSeg.shiftDate,
        shiftGroup: finalGroup,
        shiftName: lastSeg.shiftName,
        operatorId: override.operatorId,
        operatorName: lastOpName,
        kategori: lastProblems[0]?.kategori || "D",
        detail: lastProblems
          .map((p) => (Array.isArray(p.details) ? p.details.join(", ") : String(p.details || "")))
          .filter(Boolean)
          .join(" | "),
        updatedAt: Date.now(),
      };
    } else if (lastReport && lastReport.operatorName && lastReport.detail) {
      lastOpName = lastReport.operatorName;
      lastOpIdNum =
        lastReport.operatorId && !isNaN(parseInt(lastReport.operatorId, 10))
          ? parseInt(lastReport.operatorId, 10)
          : null;
      lastProblems = [{ kategori: lastReport.kategori || "D", details: [lastReport.detail], pcsKe: "Semua" }];
      lastNotes = `Laporan Shift ${finalGroup} oleh ${lastOpName} (Perbaikan berjalan)`;
    } else if (segments.length === 1) {
      lastOpName = initialReporter;
      lastOpIdNum = existingRow.operator_id ?? null;
      lastProblems = [
        {
          kategori: "F",
          details: ["Mesin Mati / Dalam Perbaikan (Menunggu Konfirmasi)"],
          pcsKe: "Semua",
        },
      ];
      lastNotes = `Mesin mati pada Shift ${finalGroup} (Menunggu konfirmasi)`;
    } else {
      lastOpName = "Belum Lapor";
      lastOpIdNum = null;
      lastProblems = [
        {
          kategori: "F",
          details: ["Mesin Mati / Dalam Perbaikan (Belum Lapor Operator)"],
          pcsKe: "Semua",
        },
      ];
      lastNotes = `Mesin masih mati pada Shift ${finalGroup} (Belum lapor operator)`;
    }

    const primaryKat = lastProblems[0]?.kategori || "F";
    const primaryDet =
      lastProblems[0]?.details && lastProblems[0].details.length > 0
        ? lastProblems[0].details.join(", ")
        : "Mesin Mati / Dalam Perbaikan";

    const useLastActivities =
      !finalize &&
      lastReport?.activities &&
      lastReport.activities.length > 1;
    const lastSplits = useLastActivities
      ? computeShiftActivitySplits(
          lastReport.activities,
          primaryKat,
          primaryDet,
          lastSeg.startTime,
          lastSeg.endTime,
          lastSeg.durationSec
        )
      : finalize && lastReport?.activities && lastReport.activities.length > 1
        ? computeShiftActivitySplits(
            lastReport.activities,
            primaryKat,
            primaryDet,
            lastSeg.startTime,
            lastSeg.endTime,
            lastSeg.durationSec
          )
        : null;

    const effectiveLastProblems = lastSplits
      ? lastSplits.map((sp) => ({ kategori: sp.kategori, details: [sp.detail], pcsKe: "Semua" }))
      : lastProblems;

    const masterEvent = {
      id: finalize ? `final-${params.draftHeaderId}` : `auto-draft-${startTime}`,
      blockId,
      startTime,
      startTimeStr,
      startDateStr,
      dateIso: startDateIso,
      initialReporter,
      durasiDetik: lastSeg.durationSec,
      pcsKe: "Semua",
      dikerjakanOleh: `Perbaikan Khusus (${lastOpName})`,
      kategori: effectiveLastProblems[0]?.kategori || primaryKat,
      detail: lastSplits
        ? lastSplits.map((sp) => `[${sp.kategori}] ${sp.detail}`).join(" ; ")
        : primaryDet,
      problems: effectiveLastProblems,
      ...(lastSplits ? { activities: lastSplits } : {}),
      shift: initialGroup,
      activeSegmentShift: finalGroup,
      notes: lastNotes,
      isAutoBlocked,
      isDraft: !finalize,
      isResolved: finalize,
      lastHeartbeatHour: heartbeatHour,
      handoffLogs: mergedLogs,
      shiftReports: mergedReports,
    };

    const draftUpdatePayload: Record<string, any> = {
      tgl: lastSeg.shiftDate,
      tanggal_jam: getJakartaDateTimeString(new Date(lastSeg.startTime)),
      total_downtime_detik: lastSeg.durationSec,
      group_id: lastGroupIdNum,
      operator_id: lastOpIdNum,
      pic: lastOpName,
      downtime_events: JSON.stringify([masterEvent]),
    };
    if (resolvedDesignId) draftUpdatePayload.design_id = resolvedDesignId;
    if (resolvedCourse) draftUpdatePayload.course = resolvedCourse;
    if (resolvedPick) draftUpdatePayload.pick = resolvedPick;
    if (resolvedRpm !== null) draftUpdatePayload.rpm = resolvedRpm;

    const { error: updDraftErr } = await db
      .from("production_headers")
      .update(draftUpdatePayload)
      .eq("id", params.draftHeaderId);
    if (updDraftErr) {
      return { success: false, error: updDraftErr.message };
    }

    await db.from("downtime_records").delete().eq("header_id", params.draftHeaderId);
    const lastDtRows = lastSplits
      ? lastSplits.map((sp) => ({
          header_id: params.draftHeaderId,
          kategori: sp.kategori,
          detail: sp.detail,
          durasi_detik: sp.durasiDetik,
          blok: null,
          dikerjakan_oleh: `Perbaikan Khusus (${lastOpName})`,
        }))
      : lastProblems.map((p) => ({
          header_id: params.draftHeaderId,
          kategori: p.kategori || "F",
          detail: Array.isArray(p.details) ? p.details.join(", ") : String(p.details || ""),
          durasi_detik: lastSeg.durationSec,
          blok: null,
          dikerjakan_oleh: `Perbaikan Khusus (${lastOpName})`,
        }));
    if (lastDtRows.length > 0) {
      await db.from("downtime_records").insert(lastDtRows);
    }

    return {
      success: true,
      segmentCount: segments.length,
      block: {
        id: blockId,
        draftHeaderId: params.draftHeaderId,
        nomorMc: params.nomorMc,
        startTime,
        startTimeStr,
        startDateStr,
        dateIso: startDateIso,
        initialReporter,
        shift: initialGroup,
        isAutoBlocked,
        lastHeartbeatHour: heartbeatHour,
        handoffLogs: mergedLogs,
        shiftReports: mergedReports,
      },
    };
  } catch (error: any) {
    console.error("Exception in syncBlockShiftSegments:", error);
    return { success: false, error: error.message || "Unknown error" };
  }
}

/**
 * Menyimpan laporan self-report untuk 1 slot shift tertentu dari Checklist Shift di tablet,
 * lalu langsung memperbarui baris shift tersebut di DB.
 */
export async function saveBlockShiftReport(params: {
  draftHeaderId: string;
  blockId?: string;
  nomorMc: string;
  startTime: number;
  initialShiftGroup?: string;
  initialReporter?: string;
  designId?: string;
  course?: string;
  pick?: string;
  rpm?: string | number;
  potonganKe?: string;
  isAutoBlocked?: boolean;
  heartbeatHour?: number;
  handoffLogs?: MachineBlockHandoffLog[];
  report: MachineBlockShiftReport;
}) {
  const key = `${params.report.shiftDate}::${params.report.shiftGroup}`;
  return syncBlockShiftSegments({
    draftHeaderId: params.draftHeaderId,
    blockId: params.blockId,
    nomorMc: params.nomorMc,
    startTime: params.startTime,
    endTime: Date.now(),
    initialShiftGroup: params.initialShiftGroup,
    initialReporter: params.initialReporter,
    designId: params.designId,
    course: params.course,
    pick: params.pick,
    rpm: params.rpm,
    potonganKe: params.potonganKe,
    isAutoBlocked: params.isAutoBlocked,
    heartbeatHour: params.heartbeatHour,
    handoffLogs: params.handoffLogs,
    shiftReports: { [key]: { ...params.report, updatedAt: Date.now() } },
    finalize: false,
  });
}

/**
 * Aksi Admin (dari halaman Laporan Bulanan Mesin) untuk mengedit Operator, Grup,
 * Kategori, & Detail pada baris Downtime Mekanik / Mesin Mati (termasuk baris "Belum Lapor"),
 * sekaligus opsi sinkron ulang 1 tanggal tersebut ke Google Sheet.
 */
export async function updateMechanicDowntimeEntry(params: {
  headerId: string;
  operatorId?: string | number | null;
  operatorName: string;
  groupName: "A" | "B" | "C";
  kategori: string;
  detail: string;
  syncToSheet?: boolean;
}): Promise<{ success: boolean; syncMessage?: string; error?: string }> {
  try {
    if (!params.headerId) return { success: false, error: "Header ID tidak ditemukan." };
    const db = await getDbClient();

    const { data: hdr, error: fetchErr } = await db
      .from("production_headers")
      .select("id, nomor_mc, tgl, tanggal_jam, total_downtime_detik, downtime_events")
      .eq("id", params.headerId)
      .maybeSingle();

    if (fetchErr || !hdr) {
      return { success: false, error: fetchErr?.message || "Data downtime tidak ditemukan." };
    }

    const opName = String(params.operatorName || "").trim() || "Belum Lapor";
    const opIdNum =
      params.operatorId !== undefined && params.operatorId !== null && String(params.operatorId).trim() !== ""
        ? parseInt(String(params.operatorId), 10)
        : null;
    const validOpId = opIdNum !== null && !isNaN(opIdNum) ? opIdNum : null;
    const groupIdNum = resolveGroupIdNum(params.groupName) || 1;
    const kat = String(params.kategori || "D").trim().toUpperCase();
    const det = String(params.detail || "").trim();
    if (!det) return { success: false, error: "Detail keterangan tidak boleh kosong." };

    const events = parseDowntimeEventsArray(hdr.downtime_events);
    if (events.length > 0) {
      events[0] = {
        ...events[0],
        dikerjakanOleh: `Perbaikan Khusus (${opName})`,
        shift: params.groupName,
        kategori: kat,
        detail: det,
        problems: [{ kategori: kat, details: [det], pcsKe: "Semua" }],
        needsAdminReview: false,
      };
    } else {
      events.push({
        id: `admin-edit-${Date.now()}`,
        durasiDetik: hdr.total_downtime_detik || 0,
        pcsKe: "Semua",
        dikerjakanOleh: `Perbaikan Khusus (${opName})`,
        kategori: kat,
        detail: det,
        problems: [{ kategori: kat, details: [det], pcsKe: "Semua" }],
        shift: params.groupName,
        isResolved: true,
        isDraft: false,
      });
    }

    const { error: updErr } = await db
      .from("production_headers")
      .update({
        operator_id: validOpId,
        group_id: groupIdNum,
        pic: opName,
        downtime_events: JSON.stringify(events),
      })
      .eq("id", params.headerId);

    if (updErr) {
      return { success: false, error: updErr.message };
    }

    await db.from("downtime_records").delete().eq("header_id", params.headerId);
    const { error: insErr } = await db.from("downtime_records").insert({
      header_id: params.headerId,
      kategori: kat,
      detail: det,
      durasi_detik: hdr.total_downtime_detik || 0,
      blok: null,
      dikerjakan_oleh: `Perbaikan Khusus (${opName})`,
    });

    if (insErr) {
      return { success: false, error: insErr.message };
    }

    let syncMessage: string | undefined;
    if (params.syncToSheet && hdr.nomor_mc && (hdr.tanggal_jam || hdr.tgl)) {
      try {
        const opDateStr = getShiftDate(hdr.tanggal_jam || hdr.tgl);
        const [yStr, mStr, dStr] = opDateStr.split("-");
        const yearNum = parseInt(yStr, 10);
        const monthNum = parseInt(mStr, 10);
        const dayNum = parseInt(dStr, 10);
        if (!isNaN(yearNum) && !isNaN(monthNum) && !isNaN(dayNum)) {
          const { syncAllMonthlyMachines } = await import("@/actions/google-sheet-actions");
          const sRes = await syncAllMonthlyMachines({
            month: monthNum,
            year: yearNum,
            machines: [hdr.nomor_mc],
            safeMode: false,
            startDay: dayNum,
            endDay: dayNum,
          });
          syncMessage = sRes.success
            ? `Tersimpan & tersinkron ke Google Sheet (${hdr.nomor_mc} Tgl ${dayNum}).`
            : `Tersimpan di DB, namun sync Sheet gagal: ${sRes.message}`;
        }
      } catch (syncErr: any) {
        syncMessage = `Tersimpan di DB, namun sync Sheet error: ${syncErr?.message || syncErr}`;
      }
    }

    return { success: true, syncMessage };
  } catch (error: any) {
    console.error("Exception in updateMechanicDowntimeEntry:", error);
    return { success: false, error: error.message || "Unknown error" };
  }
}
