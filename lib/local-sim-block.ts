import {
  getShiftBoundarySegments,
  getShiftDate,
  getJakartaDateTimeString,
  normalizeGroupName,
} from "@/lib/shift-utils";

export const LOCAL_SIM_ACTIVE_KEY = "dji_local_sim_active_block";
export const LOCAL_SIM_FINALIZED_KEY = "dji_local_sim_finalized_batches";

export function isLocalSimHost(): boolean {
  // Diaktifkan di browser (termasuk production) agar fitur Simulasi Lokal tersedia untuk penyuluhan operator.
  // Data 100% tersimpan di localStorage browser masing-masing dan tidak pernah menulis ke database Supabase.
  return typeof window !== "undefined";
}

function splitSimulatedActivities(
  activities: Array<{ id?: string; kategori?: string; detail?: string; startTimeMs?: number }> | undefined,
  fallbackKat: string,
  fallbackDet: string,
  segStartMs: number,
  segEndMs: number,
  totalDurationSec: number
) {
  const valid = Array.isArray(activities)
    ? activities.filter((a) => a && String(a.detail || "").trim() !== "")
    : [];

  if (valid.length <= 1) {
    const first = valid[0];
    return [
      {
        id: first?.id || `act-${segStartMs}`,
        kategori: String(first?.kategori || fallbackKat || "F").trim(),
        detail: String(first?.detail || fallbackDet || "Mesin Mati / Dalam Perbaikan").trim(),
        startTimeMs: segStartMs,
        endTimeMs: segEndMs,
        durasiDetik: Math.max(1, totalDurationSec),
      },
    ];
  }

  const sorted = [...valid].sort((a, b) => (a.startTimeMs || 0) - (b.startTimeMs || 0));
  const n = sorted.length;
  const starts: number[] = new Array(n);
  starts[0] = segStartMs;

  const minStepMs = 60_000;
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
      const maxForThis = Math.max(60, totalDurationSec - allocated - 60 * (n - 1 - i));
      durSec = Math.min(durSec, maxForThis);
      allocated += durSec;
    } else {
      durSec = Math.max(60, totalDurationSec - allocated);
    }

    return {
      id: act.id || `act-${i}-${sMs}`,
      kategori: String(act.kategori || fallbackKat || "D").trim(),
      detail: String(act.detail || "").trim(),
      startTimeMs: sMs,
      endTimeMs: eMs,
      durasiDetik: durSec,
    };
  });
}

export interface BuildSimulatedBatchOptions {
  activeBlock: any;
  endTimeMs: number;
  designId?: string;
  potonganKe?: string | number;
  finalize?: boolean;
  unblockOverride?: {
    operatorName: string;
    shiftGroup: string;
    problems: Array<{ kategori?: string; details?: string[] }>;
  };
}

/**
 * Builds a complete batch object (including per-shift split `panels[]`)
 * matching the exact shape consumed by `/history` and `/history/detail`.
 */
export function buildSimulatedBatch(opts: BuildSimulatedBatchOptions) {
  const { activeBlock, endTimeMs, finalize = false, unblockOverride } = opts;
  const mc = String(activeBlock?.nomorMc || "R1").trim().toUpperCase();
  const potNum = Number(opts.potonganKe) || 1;
  const designId = String(opts.designId || "WLD 7075 AO").trim();
  const startTime = Number(activeBlock?.startTime) || Date.now() - 3600_000;
  const safeEnd = Math.max(endTimeMs, startTime + 60_000);
  const initGroup = normalizeGroupName(activeBlock?.shift, undefined, "B");
  const initialReporter = String(activeBlock?.initialReporter || "Operator").trim();
  const reportsMap: Record<string, any> = activeBlock?.shiftReports || {};

  const segments = getShiftBoundarySegments(startTime, safeEnd, initGroup);
  const panels: any[] = [];
  const operatorsSet = new Set<string>();
  let hasUnfilledShift = false;
  let totalDurasi = 0;
  let latestSummary = "";
  let latestReason = "";
  let latestKat: string | null = null;

  segments.forEach((seg, idx) => {
    const isLast = idx === segments.length - 1;
    const key = `${seg.shiftDate}::${seg.shiftGroup}`;
    const rep = reportsMap[key];
    const isFilled = Boolean(rep && rep.operatorName && rep.detail);

    let opName = initialReporter;
    let kat = "F";
    let det = "Dalam Perbaikan / Block Mesin";
    let isUnfilled = false;
    let acts = isFilled ? rep.activities : undefined;

    if (isFilled) {
      opName = String(rep.operatorName).trim();
      kat = String(rep.kategori || "D").trim();
      det = String(rep.detail).trim();
    } else if (finalize && isLast && unblockOverride) {
      opName = String(unblockOverride.operatorName || initialReporter).trim();
      const fp = unblockOverride.problems?.[0];
      kat = String(fp?.kategori || "D").trim();
      det =
        Array.isArray(fp?.details) && fp.details.length > 0
          ? fp.details.join(", ")
          : "Perbaikan Khusus / Block Mesin Selesai";
    } else if (idx > 0) {
      opName = "Belum Lapor";
      kat = "F";
      det = "Mesin Mati / Dalam Perbaikan (Belum Lapor Operator)";
      isUnfilled = true;
      hasUnfilledShift = true;
    } else if (idx === 0 && finalize && segments.length > 1) {
      opName = initialReporter;
      kat = "F";
      det = "Mesin Mati / Dalam Perbaikan (Menunggu Konfirmasi)";
      isUnfilled = true;
      hasUnfilledShift = true;
    } else {
      opName = initialReporter;
      kat = "F";
      det = "Auto-Block: Mesin berhenti > 1 jam (Dalam Perbaikan)";
    }

    if (opName !== "Belum Lapor") {
      operatorsSet.add(opName);
    }

    totalDurasi += seg.durationSec;

    const splits = splitSimulatedActivities(
      acts,
      kat,
      det,
      seg.startTime,
      seg.endTime,
      seg.durationSec
    );

    const isGeneric =
      isUnfilled ||
      det.toLowerCase().includes("auto-block") ||
      det.toLowerCase().includes("dalam perbaikan");
    if (!latestSummary || !isGeneric) {
      latestSummary = `[${splits[0]?.kategori || kat}] ${det}`;
      latestReason = det;
      latestKat = splits[0]?.kategori || kat;
    }

    const segStartIso = getJakartaDateTimeString(seg.startTime);

    panels.push({
      id: `sim-seg-${activeBlock.id || startTime}-${seg.shiftDate}-${seg.shiftGroup}`,
      tgl: seg.shiftDate,
      tanggal_jam: segStartIso,
      nomor_mc: mc,
      design_id: designId,
      potongan_ke: potNum,
      panel_no: "Downtime Mekanik (Direct)",
      total_downtime_detik: seg.durationSec,
      pic: opName,
      grup: seg.shiftGroup,
      operators: { nama_operator: opName },
      groups: { nama_grup: seg.shiftGroup },
      downtime_events: [
        {
          id: `sim-ev-${idx}-${seg.startTime}`,
          blockId: activeBlock.id || `sim-${startTime}`,
          startTime: seg.startTime,
          waktu: segStartIso,
          durasiDetik: seg.durationSec,
          pcsKe: "Semua",
          dikerjakanOleh: `Perbaikan Khusus (${opName})`,
          kategori: splits[0]?.kategori || kat,
          detail: splits.map((sp) => (splits.length > 1 ? `[${sp.kategori}] ${sp.detail}` : sp.detail)).join(" ; "),
          problems: splits.map((sp) => ({
            kategori: sp.kategori,
            details: [sp.detail],
            pcsKe: "Semua",
          })),
          activities: splits,
          shift: seg.shiftGroup,
          activeSegmentShift: seg.shiftGroup,
          notes: isFilled
            ? `Laporan Shift ${seg.shiftGroup} oleh ${opName}`
            : isUnfilled
            ? `Auto-Split Shift ${seg.shiftGroup} (Belum Lapor)`
            : `Simulasi Lokal Shift ${seg.shiftGroup}`,
          isDraft: !finalize && isLast,
          isResolved: finalize || !isLast,
          isUnfilledShift: isUnfilled,
        },
      ],
    });
  });

  const lastSeg = segments[segments.length - 1];
  const startIso = activeBlock?.dateIso || getShiftDate(new Date(startTime));
  const endIso = lastSeg?.shiftDate || getShiftDate(new Date(safeEnd));
  const batchId = finalize
    ? `sim_final_${mc}_${potNum}_${startTime}`
    : `sim_active_${mc}_${potNum}`;

  return {
    batch: {
      batch_id: batchId,
      nomor_mc: mc,
      design_id: designId,
      potongan_ke: potNum,
      tgl: endIso,
      start_date: startIso,
      end_date: endIso,
      waktu_input_terakhir: getJakartaDateTimeString(safeEnd),
      total_panels: 0,
      total_meter: 0,
      total_downtime_detik: totalDurasi,
      operators_list: Array.from(operatorsSet).join(", ") || initialReporter,
      is_meter: false,
      has_machine_stop: true,
      has_mechanic_downtime: true,
      is_active_block: !finalize,
      is_simulated_local: true,
      is_finalized_sim: finalize,
      active_block_start_time: startTime,
      machine_stop_reason: latestReason || "Dalam Perbaikan",
      machine_stop_category: latestKat,
      mechanic_stop_summary: latestSummary || "Dalam Perbaikan",
      has_unfilled_shift_report: hasUnfilledShift,
      panels,
    },
    activeBlockBanner: !finalize
      ? {
          nomor_mc: mc,
          design_id: designId,
          potongan_ke: potNum,
          start_time: startTime,
          start_date: startIso,
          end_date: endIso,
          operator_name: Array.from(operatorsSet).slice(-1)[0] || initialReporter,
          kategori: latestKat,
          detail: latestReason || "Auto-Block: Mesin berhenti > 1 jam (Dalam Perbaikan)",
          is_auto_blocked: Boolean(activeBlock?.isAutoBlocked),
          elapsed_seconds: totalDurasi,
          is_simulated_local: true,
        }
      : null,
  };
}

export function readActiveSimulatedEntry() {
  if (!isLocalSimHost()) return null;
  try {
    const raw = localStorage.getItem(LOCAL_SIM_ACTIVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const blk = parsed?.activeBlock;
    if (!blk?.isSimulatedLocal) return null;
    const extraHours = Number(parsed.simExtraHours) || 0;
    const simNowMs = Date.now() + extraHours * 3600 * 1000;
    return buildSimulatedBatch({
      activeBlock: blk,
      endTimeMs: simNowMs,
      designId: parsed.designId,
      potonganKe: parsed.potonganKe,
      finalize: false,
    });
  } catch {
    return null;
  }
}

export function readFinalizedSimulatedBatches(): any[] {
  if (!isLocalSimHost()) return [];
  try {
    const raw = localStorage.getItem(LOCAL_SIM_FINALIZED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFinalizedSimulatedBatch(opts: Omit<BuildSimulatedBatchOptions, "finalize">) {
  if (!isLocalSimHost()) return null;
  try {
    const built = buildSimulatedBatch({ ...opts, finalize: true });
    const existing = readFinalizedSimulatedBatches().filter(
      (b: any) => b?.batch_id !== built.batch.batch_id
    );
    const next = [built.batch, ...existing].slice(0, 10);
    localStorage.setItem(LOCAL_SIM_FINALIZED_KEY, JSON.stringify(next));
    return built.batch;
  } catch {
    return null;
  }
}

export function findLocalSimulatedBatch(
  batchId?: string | null,
  nomorMc?: string | null,
  potonganKe?: string | null
) {
  if (!isLocalSimHost()) return null;
  const finalized = readFinalizedSimulatedBatches();
  const active = readActiveSimulatedEntry()?.batch;
  const candidates = [...(active ? [active] : []), ...finalized];

  if (batchId) {
    const byId = candidates.find((b: any) => b?.batch_id === batchId);
    if (byId) return byId;
  }

  if (batchId?.startsWith("sim_") && nomorMc) {
    const mcUpper = String(nomorMc).trim().toUpperCase();
    return (
      candidates.find(
        (b: any) =>
          String(b?.nomor_mc || "").trim().toUpperCase() === mcUpper &&
          (!potonganKe || String(b?.potongan_ke) === String(potonganKe))
      ) || null
    );
  }

  return null;
}

export function clearAllLocalSimulations() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(LOCAL_SIM_ACTIVE_KEY);
    localStorage.removeItem(LOCAL_SIM_FINALIZED_KEY);
  } catch {}
}

/** Mengecek apakah mesin sedang dalam status Block Mesin aktif (lokal nyata, simulasi lokal, atau server). */
export async function checkMachineHasActiveBlock(
  mc: string,
  fetchServerBlock: (machine: string) => Promise<{ success?: boolean; block?: unknown } | null | undefined>
): Promise<boolean> {
  const normMc = String(mc || "").trim().toUpperCase();
  if (!normMc) return false;
  try {
    if (localStorage.getItem(`dji_machine_block_${normMc}`)) {
      return true;
    }
    if (isLocalSimHost()) {
      const simRaw = localStorage.getItem(LOCAL_SIM_ACTIVE_KEY);
      if (simRaw) {
        const parsed = JSON.parse(simRaw);
        const blk = parsed?.activeBlock;
        if (blk?.isSimulatedLocal && String(blk?.nomorMc || "").trim().toUpperCase() === normMc) {
          return true;
        }
      }
    }
  } catch {}
  if (typeof navigator !== "undefined" && navigator.onLine) {
    try {
      const res = await fetchServerBlock(normMc);
      if (res?.success && res.block) return true;
    } catch {}
  }
  return false;
}
