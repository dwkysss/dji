import { createAdminClient } from "@/lib/supabase/server";
import { getShiftDate, getShiftName, parseAsWibDate } from "@/lib/shift-utils";
import { escapeTelegramHtml } from "@/lib/telegram-notifier";
import { auditMonthlySheetConsistency } from "@/lib/sheet-audit";

export type AnomalySeverity = "critical" | "warning" | "info";

export interface ProductionAnomaly {
  key: string;
  ruleId: string;
  severity: AnomalySeverity;
  machine: string;
  potonganKe?: number | null;
  designId?: string | null;
  opDate: string;
  shift?: string;
  operatorName?: string;
  title: string;
  detail: string;
  fixUrl: string;
  detectedAt: string;
}

export interface AnomalyScanSummary {
  scannedAt: string;
  daysBack: number;
  startDate: string;
  endDate: string;
  totalRowsScanned: number;
  anomalies: ProductionAnomaly[];
  counts: {
    critical: number;
    warning: number;
    info: number;
    total: number;
  };
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const dt = parseAsWibDate(ymd);
  const moved = new Date(dt.getTime() + deltaDays * 86400 * 1000);
  return moved.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}

function parseNum(v: any): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}

function hasFilledValue(v: any): boolean {
  if (v === null || v === undefined) return false;
  const s = String(v).trim();
  return s !== "" && s !== "-" && s !== "—";
}

function getOpName(row: any): string {
  return (
    row?.operators?.nama_operator ||
    (row?.pic && String(row.pic).trim() !== "-" ? String(row.pic).trim() : "") ||
    row?.created_by_name ||
    "-"
  );
}

function getGroupCode(row: any): string {
  const g = row?.groups?.nama_grup;
  if (g) return String(g).trim().toUpperCase();
  if (row?.group_id === 1) return "A";
  if (row?.group_id === 2) return "B";
  if (row?.group_id === 3) return "C";
  return "-";
}

function formatWibShort(ts: string): string {
  try {
    const dt = parseAsWibDate(ts);
    if (isNaN(dt.getTime())) return ts;
    return (
      new Intl.DateTimeFormat("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
        .format(dt)
        .replace(".", ":") + " WIB"
    );
  } catch {
    return ts;
  }
}

function buildFixUrl(row: {
  nomor_mc: string;
  potongan_ke?: number | null;
  design_id?: string | null;
  tgl: string;
  isMechanic?: boolean;
}): string {
  const mc = encodeURIComponent(row.nomor_mc || "");
  if (row.isMechanic) {
    const d = parseAsWibDate(row.tgl);
    const m = d.getMonth() + 1;
    const y = d.getFullYear();
    return `/reports/monthly-machine?mc=${mc}&month=${m}&year=${y}`;
  }
  const pot = row.potongan_ke ?? "";
  const des = encodeURIComponent(row.design_id || "");
  return `/shift-history/detail?mc=${mc}&potongan=${pot}&design=${des}&tgl=${row.tgl}&batchId=${mc}_${pot}`;
}

/**
 * Memindai data produksi N hari terakhir untuk mendeteksi anomali input operator,
 * ketidaksesuaian cut-off/shift, downtime tidak wajar, & backlog sinkronisasi sheet.
 */
export async function scanProductionAnomalies(options?: {
  daysBack?: number;
  includeSheetBacklog?: boolean;
}): Promise<{ success: boolean; data?: AnomalyScanSummary; error?: string }> {
  try {
    const supabase = await createAdminClient();
    const nowMs = Date.now();
    const todayOp = getShiftDate(new Date(nowMs));
    const daysBack = Math.min(14, Math.max(1, options?.daysBack ?? 3));
    const startDate = addDaysYmd(todayOp, -(daysBack - 1));
    const nextCalendarDate = addDaysYmd(todayOp, 1);

    // Paginasi per 1000 baris agar tidak terpotong limit default PostgREST/Supabase (1000 baris)
    const allRows: any[] = [];
    const PAGE_SIZE = 1000;
    const MAX_ROWS = 10000;
    for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
      const { data: chunk, error } = await supabase
        .from("production_headers")
        .select(`
          id, tgl, tanggal_jam, nomor_mc, design_id, potongan_ke, panel_no, pcs,
          operator_id, group_id, pic, created_by_name,
          rpm, pick, course, no_order_barang, no_customer, status_matching,
          jenis_benang_dasar, liner, heavy, shadow, pinggiran,
          meter_awal, meter_akhir, total_produksi_meter, total_downtime_detik,
          downtime_events, is_synced_to_sheet,
          operators(nama_operator, shift),
          groups(nama_grup),
          production_details(id, pcs_index, kategori_masalah, detail_masalah, keterangan_cacat, meter_kain, is_deleted)
        `)
        .or(`and(tgl.gte."${startDate}",tgl.lte."${nextCalendarDate}"),and(tanggal_jam.gte."${startDate} 07:10:00",tanggal_jam.lte."${nextCalendarDate} 07:09:59")`)
        .not("id", "ilike", "dummy%")
        .order("tanggal_jam", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) {
        return { success: false, error: error.message };
      }
      if (!chunk || chunk.length === 0) break;
      allRows.push(...chunk);
      if (chunk.length < PAGE_SIZE) break;
    }

    const anomaliesMap = new Map<string, ProductionAnomaly>();

    const pushAnomaly = (a: ProductionAnomaly) => {
      if (!anomaliesMap.has(a.key)) {
        anomaliesMap.set(a.key, a);
      }
    };

    const detectedAt = new Date(nowMs).toISOString();

    // Group by machine & machine+potongan for sequential checks
    const byMachine = new Map<string, any[]>();
    const byMcPot = new Map<string, any[]>();

    for (const r of allRows) {
      const mc = String(r.nomor_mc || "").trim().toUpperCase();
      if (!mc) continue;

      if (!byMachine.has(mc)) byMachine.set(mc, []);
      byMachine.get(mc)!.push(r);

      if (r.potongan_ke !== null && r.potongan_ke !== undefined) {
        const mpKey = `${mc}__${r.potongan_ke}`;
        if (!byMcPot.has(mpKey)) byMcPot.set(mpKey, []);
        byMcPot.get(mpKey)!.push(r);
      }

      const opDate = r.tanggal_jam ? getShiftDate(r.tanggal_jam) : (r.tgl || todayOp);
      if (opDate < startDate || opDate > todayOp) continue;

      const opName = getOpName(r);
      const grp = getGroupCode(r);
      const shiftStr = r.tanggal_jam ? `${getShiftName(r.tanggal_jam)} (${grp})` : `Grup ${grp}`;
      const tsMs = r.tanggal_jam ? parseAsWibDate(r.tanggal_jam).getTime() : 0;

      // 1. FUTURE_TIMESTAMP (> 20 menit di masa depan)
      if (tsMs > nowMs + 20 * 60 * 1000 && !String(r.id || "").startsWith("mekanik-")) {
        pushAnomaly({
          key: `FUTURE_TS::${mc}::${r.id}`,
          ruleId: "FUTURE_TIMESTAMP",
          severity: "warning",
          machine: mc,
          potonganKe: r.potongan_ke,
          designId: r.design_id,
          opDate,
          shift: shiftStr,
          operatorName: opName,
          title: "Waktu Input Di Masa Depan",
          detail: `Timestamp baris (${formatWibShort(r.tanggal_jam)}) lebih maju dari jam server saat ini.`,
          fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: r.potongan_ke, design_id: r.design_id, tgl: opDate }),
          detectedAt,
        });
      }

      // 2. CUTOFF_TGL_MISMATCH (tgl di DB tidak sama dengan getShiftDate(tanggal_jam))
      if (r.tgl && r.tanggal_jam && r.panel_no !== "Downtime Mekanik (Direct)") {
        const expectedTgl = getShiftDate(r.tanggal_jam);
        if (r.tgl !== expectedTgl) {
          pushAnomaly({
            key: `CUTOFF_MISMATCH::${mc}::${r.id}`,
            ruleId: "CUTOFF_MISMATCH",
            severity: "warning",
            machine: mc,
            potonganKe: r.potongan_ke,
            designId: r.design_id,
            opDate: expectedTgl,
            shift: shiftStr,
            operatorName: opName,
            title: "Tanggal Cut-off 07:10 WIB Tidak Cocok",
            detail: `Jam input ${formatWibShort(r.tanggal_jam)} seharusnya masuk tanggal operasional ${expectedTgl}, namun tercatat sebagai ${r.tgl}.`,
            fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: r.potongan_ke, design_id: r.design_id, tgl: expectedTgl }),
            detectedAt,
          });
        }
      }

      // 3. METERAN: Counter mundur / Lonjakan produksi tidak wajar
      if (r.panel_no === "METERAN") {
        const mAwal = parseNum(r.meter_awal);
        const mAkhir = parseNum(r.meter_akhir);
        const totMeter = parseNum(r.total_produksi_meter);

        if (mAwal !== null && mAkhir !== null && mAkhir < mAwal) {
          pushAnomaly({
            key: `METER_BACKWARD::${mc}::${r.potongan_ke}::${r.id}`,
            ruleId: "METER_COUNTER_BACKWARD",
            severity: "critical",
            machine: mc,
            potonganKe: r.potongan_ke,
            designId: r.design_id,
            opDate,
            shift: shiftStr,
            operatorName: opName,
            title: "Counter Meter Mundur (Akhir < Awal)",
            detail: `Counter akhir (${mAkhir}m) lebih kecil dari counter awal (${mAwal}m). Kemungkinan salah ketik angka meter.`,
            fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: r.potongan_ke, design_id: r.design_id, tgl: opDate }),
            detectedAt,
          });
        }

        const effectiveDiff =
          mAwal !== null && mAkhir !== null ? mAkhir - mAwal : (totMeter ?? 0);

        if (effectiveDiff > 350) {
          pushAnomaly({
            key: `EXTREME_METER_JUMP::${mc}::${r.potongan_ke}::${r.id}`,
            ruleId: "EXTREME_METER_JUMP",
            severity: "warning",
            machine: mc,
            potonganKe: r.potongan_ke,
            designId: r.design_id,
            opDate,
            shift: shiftStr,
            operatorName: opName,
            title: `Lonjakan Produksi Meter (${effectiveDiff}m)`,
            detail: `Produksi 1 baris mencapai +${effectiveDiff}m (${mAwal ?? 0}m -> ${mAkhir ?? 0}m). Cek apakah salah ketik angka atau lupa input START.`,
            fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: r.potongan_ke, design_id: r.design_id, tgl: opDate }),
            detectedAt,
          });
        }
      }

      // 4. DOWNTIME MEKANIK / BLOCK MESIN: Belum Lapor atau durasi > 8 jam dalam 1 shift
      if (r.panel_no === "Downtime Mekanik (Direct)") {
        let evs: any[] = [];
        try {
          evs = typeof r.downtime_events === "string"
            ? JSON.parse(r.downtime_events)
            : Array.isArray(r.downtime_events)
              ? r.downtime_events
              : [];
        } catch {
          evs = [];
        }

        const isDraft = evs.some((e: any) => e?.isDraft && !e?.isResolved);
        const dtSec = Number(r.total_downtime_detik) || 0;
        const ageHours = tsMs > 0 ? (nowMs - tsMs) / 3600000 : 0;

        if (!isDraft && (opName === "Belum Lapor" || evs.some((e: any) => e?.needsAdminReview)) && ageHours >= 2) {
          pushAnomaly({
            key: `BLOCK_UNFILLED::${mc}::${r.id}`,
            ruleId: "BLOCK_SHIFT_UNFILLED",
            severity: "warning",
            machine: mc,
            potonganKe: r.potongan_ke,
            designId: r.design_id,
            opDate,
            shift: shiftStr,
            operatorName: opName,
            title: "Shift Mesin Mati Belum Lapor Operator",
            detail: `Segmen mesin mati ${opDate} (${shiftStr}) berdurasi ${Math.round(dtSec / 3600)}j masih berstatus "Belum Lapor".`,
            fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: r.potongan_ke, design_id: r.design_id, tgl: opDate, isMechanic: true }),
            detectedAt,
          });
        }

        if (!isDraft && dtSec > 28920) {
          pushAnomaly({
            key: `DOWNTIME_OVER_8H::${mc}::${r.id}`,
            ruleId: "DOWNTIME_OVER_8H",
            severity: "critical",
            machine: mc,
            potonganKe: r.potongan_ke,
            designId: r.design_id,
            opDate,
            shift: shiftStr,
            operatorName: opName,
            title: "Durasi Downtime 1 Shift Melebihi 8 Jam",
            detail: `Tercatat ${(dtSec / 3600).toFixed(1)} jam dalam 1 header (${opDate} ${shiftStr}), melebihi batas maksimal 8 jam/shift.`,
            fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: r.potongan_ke, design_id: r.design_id, tgl: opDate, isMechanic: true }),
            detectedAt,
          });
        }
      } else {
        // Non-block row dengan downtime tunggal > 4 jam
        const dtSec = Number(r.total_downtime_detik) || 0;
        if (dtSec > 14400 && r.panel_no !== "BERHENTI") {
          pushAnomaly({
            key: `HIGH_PANEL_DT::${mc}::${r.id}`,
            ruleId: "LONG_SILENT_DOWNTIME",
            severity: "warning",
            machine: mc,
            potonganKe: r.potongan_ke,
            designId: r.design_id,
            opDate,
            shift: shiftStr,
            operatorName: opName,
            title: `Downtime Tinggi Pada 1 Input (${(dtSec / 3600).toFixed(1)} Jam)`,
            detail: `Panel/sesi ${r.panel_no || "-"} mencatat downtime ${(dtSec / 3600).toFixed(1)} jam tanpa status Block Mesin.`,
            fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: r.potongan_ke, design_id: r.design_id, tgl: opDate }),
            detectedAt,
          });
        }
      }

    }

    // 6. Per-Potongan checks (Missing START 0, Missing FINISH antar operator, & Duplicate/High-defect Panel)
    for (const [mpKey, groupRows] of byMcPot.entries()) {
      const [mc, potStr] = mpKey.split("__");
      const potNum = parseInt(potStr, 10);
      const sorted = [...groupRows].sort((a, b) =>
        String(a.tanggal_jam || "").localeCompare(String(b.tanggal_jam || ""))
      );
      const firstInRange = sorted.some((r) => {
        const d = r.tanggal_jam ? getShiftDate(r.tanggal_jam) : (r.tgl || "");
        return d >= startDate && d <= todayOp;
      });
      if (!firstInRange) continue;

      const isMeterBatch = sorted.some((r) => r.panel_no === "METERAN");

      if (isMeterBatch) {
        // Bangun timeline per sesi operator (berurutan waktu)
        type OpSession = {
          opKey: string;
          opName: string;
          grp: string;
          opDate: string;
          hasStart: boolean;
          hasFinish: boolean;
          minStart: number | null;
          maxEnd: number | null;
          firstTs: string;
          lastTs: string;
          designId: string | null;
        };

        const sessions: OpSession[] = [];
        for (const r of sorted) {
          if (r.panel_no !== "METERAN") continue;
          const opName = getOpName(r);
          if (!opName || opName === "-") continue;
          const grp = getGroupCode(r);
          const opDate = r.tanggal_jam ? getShiftDate(r.tanggal_jam) : (r.tgl || todayOp);
          const opKey = `${opName.toLowerCase()}__${grp}`;

          const mA = parseNum(r.meter_awal);
          const mE = parseNum(r.meter_akhir);
          const hasStart = mA !== null && mA >= 0 && (r.production_details || []).some((d: any) => String(d.keterangan_cacat || "").toUpperCase() === "START") || (mA !== null && mE === null);
          const hasFinish = mE !== null;

          let lastSess = sessions[sessions.length - 1];
          if (!lastSess || lastSess.opKey !== opKey) {
            lastSess = {
              opKey,
              opName,
              grp,
              opDate,
              hasStart: false,
              hasFinish: false,
              minStart: null,
              maxEnd: null,
              firstTs: r.tanggal_jam || "",
              lastTs: r.tanggal_jam || "",
              designId: r.design_id || null,
            };
            sessions.push(lastSess);
          }

          if (hasStart || mA !== null) {
            lastSess.hasStart = true;
            if (mA !== null && (lastSess.minStart === null || mA < lastSess.minStart)) {
              lastSess.minStart = mA;
            }
          }
          if (hasFinish && mE !== null) {
            lastSess.hasFinish = true;
            if (lastSess.maxEnd === null || mE > lastSess.maxEnd) {
              lastSess.maxEnd = mE;
            }
          }
          if (r.tanggal_jam) lastSess.lastTs = r.tanggal_jam;
        }

        for (let i = 0; i < sessions.length; i++) {
          const cur = sessions[i];
          const prev = i > 0 ? sessions[i - 1] : null;
          const next = i < sessions.length - 1 ? sessions[i + 1] : null;

          // Kasus persis Rissa A: sesi punya FINISH > 20m, meter_awal 0/null, padahal operator sebelumnya finish > 0m
          if (
            cur.hasFinish &&
            cur.maxEnd !== null &&
            cur.maxEnd > 20 &&
            (cur.minStart === null || cur.minStart === 0) &&
            prev?.maxEnd &&
            prev.maxEnd > 0
          ) {
            pushAnomaly({
              key: `MISSING_START_ZERO::${mc}::${potNum}::${cur.opKey}::${cur.opDate}`,
              ruleId: "MISSING_START_ZERO",
              severity: "critical",
              machine: mc,
              potonganKe: potNum,
              designId: cur.designId,
              opDate: cur.opDate,
              shift: `Grup ${cur.grp}`,
              operatorName: cur.opName,
              title: "START 0m Padahal Ada Operator Sebelumnya",
              detail: `${cur.opName} (Grup ${cur.grp}) tercatat FINISH ${cur.maxEnd}m dari START 0m, padahal ${prev.opName} sebelumnya finish di ${prev.maxEnd}m.`,
              fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: potNum, design_id: cur.designId, tgl: cur.opDate }),
              detectedAt,
            });
          }

          // Kasus operator A lupa input FINISH padahal operator B sudah lanjut setelahnya (> 45 menit)
          if (!cur.hasFinish && next) {
            const nextMs = next.firstTs ? parseAsWibDate(next.firstTs).getTime() : 0;
            const curMs = cur.lastTs ? parseAsWibDate(cur.lastTs).getTime() : 0;
            if (nextMs - curMs > 45 * 60 * 1000) {
              pushAnomaly({
                key: `MISSING_FINISH::${mc}::${potNum}::${cur.opKey}::${cur.opDate}`,
                ruleId: "MISSING_FINISH_OP",
                severity: "warning",
                machine: mc,
                potonganKe: potNum,
                designId: cur.designId,
                opDate: cur.opDate,
                shift: `Grup ${cur.grp}`,
                operatorName: cur.opName,
                title: "Operator Belum Input FINISH Sebelum Oplos",
                detail: `${cur.opName} (Grup ${cur.grp}) belum mencatat FINISH sebelum digantikan oleh ${next.opName} (Grup ${next.grp}).`,
                fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: potNum, design_id: cur.designId, tgl: cur.opDate }),
                detectedAt,
              });
            }
          }
        }

        // Cek kesinambungan counter meter antar baris berurutan (gap / counter terbalik karena salah jam)
        // Gunakan tie-breaker meter_awal/meter_akhir untuk baris pada menit yang sama (<= 2 menit)
        // agar dua input cepat di jam yang sama (misal 07:09: 158->243 dan 243->244) tidak tertukar urutannya.
        const isCountdownMc = mc.startsWith("T");
        const meterRowsWithRange = sorted
          .filter(
            (r) =>
              r.panel_no === "METERAN" &&
              parseNum(r.meter_awal) !== null &&
              parseNum(r.meter_akhir) !== null
          )
          .sort((a, b) => {
            const tA = a.tanggal_jam ? parseAsWibDate(a.tanggal_jam).getTime() : 0;
            const tB = b.tanggal_jam ? parseAsWibDate(b.tanggal_jam).getTime() : 0;
            if (Math.abs(tA - tB) <= 2 * 60 * 1000) {
              const sA = Number(a.meter_awal);
              const sB = Number(b.meter_awal);
              if (sA !== sB) return isCountdownMc ? sB - sA : sA - sB;
              const eA = Number(a.meter_akhir);
              const eB = Number(b.meter_akhir);
              if (eA !== eB) return isCountdownMc ? eB - eA : eA - eB;
            }
            return tA - tB;
          });
        for (let i = 1; i < meterRowsWithRange.length; i++) {
          const prev = meterRowsWithRange[i - 1];
          const cur = meterRowsWithRange[i];
          const prevEnd = Number(prev.meter_akhir);
          const curStart = Number(cur.meter_awal);
          if (curStart !== prevEnd) {
            const diff = isCountdownMc ? prevEnd - curStart : curStart - prevEnd;
            const curDate = cur.tanggal_jam ? getShiftDate(cur.tanggal_jam) : (cur.tgl || todayOp);
            const curOp = getOpName(cur);
            const curGrp = getGroupCode(cur);
            const isBackward = diff < 0;
            pushAnomaly({
              key: `METER_GAP::${mc}::${potNum}::${cur.id}`,
              ruleId: isBackward ? "METER_SEQUENCE_BACKWARD" : "METER_SEQUENCE_GAP",
              severity: isBackward ? "critical" : "warning",
              machine: mc,
              potonganKe: potNum,
              designId: cur.design_id,
              opDate: curDate,
              shift: cur.tanggal_jam ? `${getShiftName(cur.tanggal_jam)} (${curGrp})` : `Grup ${curGrp}`,
              operatorName: curOp,
              title: isBackward
                ? `Urutan Counter Meter Mundur (${prevEnd}m → ${curStart}m)`
                : `Selisih Counter Meter Antar Sesi (+${diff}m)`,
              detail: isBackward
                ? `Sesi ${curOp} jam ${formatWibShort(cur.tanggal_jam)} mulai di ${curStart}m, lebih kecil dari finish sebelumnya (${prevEnd}m oleh ${getOpName(prev)}). Cek jam/angka meter.`
                : `Sesi ${curOp} jam ${formatWibShort(cur.tanggal_jam)} mulai di ${curStart}m, melompat ${diff}m dari finish sebelumnya (${prevEnd}m).`,
              fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: potNum, design_id: cur.design_id, tgl: curDate }),
              detectedAt,
            });
          }
        }
      }

      // 6b. INCOMPLETE_HEADER_DATA: Cek kelengkapan Spesifikasi Produksi & Material Benang per Potongan
      if (potNum > 0) {
        const repRow =
          [...sorted].reverse().find((r) => r.panel_no !== "Downtime Mekanik (Direct)") ||
          sorted[sorted.length - 1];
        const repDate = repRow?.tanggal_jam ? getShiftDate(repRow.tanggal_jam) : (repRow?.tgl || todayOp);
        const repDesign =
          sorted.map((r) => r.design_id).find((v) => hasFilledValue(v)) || null;
        const repGrp = getGroupCode(repRow);
        const repShift = repRow?.tanggal_jam
          ? `${getShiftName(repRow.tanggal_jam)} (${repGrp})`
          : `Grup ${repGrp}`;
        const repOp = getOpName(repRow);

        const hasDesign = sorted.some((r) => hasFilledValue(r.design_id));
        const hasRpm = sorted.some((r) => {
          const n = parseNum(r.rpm);
          return n !== null && n > 0;
        });
        const hasPick = sorted.some((r) => hasFilledValue(r.pick));
        const hasCourse = sorted.some((r) => {
          const n = parseNum(r.course);
          return n !== null && n > 0;
        });
        const hasOrder = sorted.some((r) => hasFilledValue(r.no_order_barang));
        const hasCustomer = sorted.some((r) => hasFilledValue(r.no_customer));

        const hasBenangDasar = sorted.some((r) => hasFilledValue(r.jenis_benang_dasar));
        const hasLiner = sorted.some((r) => hasFilledValue(r.liner));
        const hasHeavy = sorted.some((r) => hasFilledValue(r.heavy));
        const hasShadow = sorted.some((r) => hasFilledValue(r.shadow));
        const hasPinggiran = sorted.some((r) => hasFilledValue(r.pinggiran));

        const missingCore: string[] = [];
        if (!hasDesign) missingCore.push("Design");
        if (!hasRpm) missingCore.push("RPM");
        if (!hasPick) missingCore.push("Pick");
        if (!hasCourse) missingCore.push("Course");
        if (!hasOrder) missingCore.push("No. Order Barang");
        if (!hasCustomer) missingCore.push("No. Customer");
        if (!hasBenangDasar) missingCore.push("Jenis Benang Dasar");

        const missingSecondaryYarn: string[] = [];
        if (!hasLiner) missingSecondaryYarn.push("Liner");
        if (!hasHeavy) missingSecondaryYarn.push("Heavy");
        if (!hasShadow) missingSecondaryYarn.push("Shadow");
        if (!hasPinggiran) missingSecondaryYarn.push("Pinggiran");

        const allSecondaryYarnEmpty = missingSecondaryYarn.length === 4;
        if (missingCore.length > 0 || allSecondaryYarnEmpty) {
          const missingFields = [...missingCore, ...missingSecondaryYarn];
          pushAnomaly({
            key: `INCOMPLETE_HEADER::${mc}::${potNum}`,
            ruleId: "INCOMPLETE_HEADER_DATA",
            severity: "warning",
            machine: mc,
            potonganKe: potNum,
            designId: repDesign,
            opDate: repDate,
            shift: repShift,
            operatorName: repOp,
            title: `Header Produksi Belum Lengkap (${missingFields.length} Kolom Kosong)`,
            detail: `Potongan ${potNum}${repDesign ? ` (${repDesign})` : ""} belum melengkapi: ${missingFields.join(", ")}.`,
            fixUrl: buildFixUrl({
              nomor_mc: mc,
              potongan_ke: potNum,
              design_id: repDesign,
              tgl: repDate,
            }),
            detectedAt,
          });
        }
      }
    }

    // 7. POTONGAN_BACKWARD: Nomor potongan turun drastis pada mesin yang sama secara berurutan
    for (const [mc, mcRows] of byMachine.entries()) {
      const validPots = mcRows
        .filter((r) => typeof r.potongan_ke === "number" && r.potongan_ke > 0 && r.panel_no !== "Downtime Mekanik (Direct)")
        .sort((a, b) => String(a.tanggal_jam || "").localeCompare(String(b.tanggal_jam || "")));
      for (let i = 1; i < validPots.length; i++) {
        const prev = validPots[i - 1];
        const cur = validPots[i];
        // Toleransi -1 jika masih selang-seling tutup potongan sebelumnya, tapi kalau turun > 2 pasti salah input
        if (prev.potongan_ke - cur.potongan_ke >= 3) {
          const opDate = cur.tanggal_jam ? getShiftDate(cur.tanggal_jam) : (cur.tgl || todayOp);
          if (opDate < startDate || opDate > todayOp) continue;
          pushAnomaly({
            key: `POT_BACKWARD::${mc}::${prev.potongan_ke}->${cur.potongan_ke}::${opDate}`,
            ruleId: "POTONGAN_BACKWARD",
            severity: "warning",
            machine: mc,
            potonganKe: cur.potongan_ke,
            designId: cur.design_id,
            opDate,
            shift: cur.tanggal_jam ? `${getShiftName(cur.tanggal_jam)} (${getGroupCode(cur)})` : undefined,
            operatorName: getOpName(cur),
            title: "Nomor Potongan Melompat Mundur",
            detail: `Potongan tercatat turun dari ${prev.potongan_ke} (${formatWibShort(prev.tanggal_jam)}) menjadi ${cur.potongan_ke} (${formatWibShort(cur.tanggal_jam)}).`,
            fixUrl: buildFixUrl({ nomor_mc: mc, potongan_ke: cur.potongan_ke, design_id: cur.design_id, tgl: opDate }),
            detectedAt,
          });
        }
      }
    }

    // 8. Audit Kesesuaian Google Sheet (100% Read-Only via CSV)
    if (options?.includeSheetBacklog !== false) {
      const sheetAudit = await auditMonthlySheetConsistency({ daysBack });
      if (sheetAudit.success) {
        for (const sa of sheetAudit.anomalies) {
          pushAnomaly(sa);
        }
      } else if (sheetAudit.error) {
        console.warn("[Anomaly Detector] Audit Google Sheet dilewati:", sheetAudit.error);
      }
    }

    const severityRank: Record<AnomalySeverity, number> = {
      critical: 0,
      warning: 1,
      info: 2,
    };

    const anomalies = Array.from(anomaliesMap.values()).sort((a, b) => {
      const sDiff = severityRank[a.severity] - severityRank[b.severity];
      if (sDiff !== 0) return sDiff;
      return b.opDate.localeCompare(a.opDate) || a.machine.localeCompare(b.machine);
    });

    const counts = {
      critical: anomalies.filter((a) => a.severity === "critical").length,
      warning: anomalies.filter((a) => a.severity === "warning").length,
      info: anomalies.filter((a) => a.severity === "info").length,
      total: anomalies.length,
    };

    return {
      success: true,
      data: {
        scannedAt: detectedAt,
        daysBack,
        startDate,
        endDate: todayOp,
        totalRowsScanned: allRows.length,
        anomalies,
        counts,
      },
    };
  } catch (err: any) {
    console.error("Exception in scanProductionAnomalies:", err);
    return { success: false, error: err?.message || "Gagal memindai anomali produksi." };
  }
}

export function formatAnomaliesForTelegram(params: {
  anomalies: ProductionAnomaly[];
  baseUrl?: string;
  title?: string;
  scannedRange?: string;
}): string {
  const { anomalies, baseUrl, title, scannedRange } = params;
  const cleanBase = (baseUrl || "https://djiprod.tech").replace(/\/$/, "");
  const headerTitle = title || "DETEKSI ANOMALI PRODUKSI DJI";
  const timeWib =
    new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .format(new Date())
      .replace(".", ":") + " WIB";

  const criticalCount = anomalies.filter((a) => a.severity === "critical").length;
  const warningCount = anomalies.filter((a) => a.severity === "warning").length;
  const infoCount = anomalies.filter((a) => a.severity === "info").length;

  const lines: string[] = [
    `<b>🚨 ${escapeTelegramHtml(headerTitle)}</b>`,
    `🕒 ${escapeTelegramHtml(timeWib)}${scannedRange ? ` • Rentang: ${escapeTelegramHtml(scannedRange)}` : ""}`,
    `Ringkasan: <b>${criticalCount} Kritis</b> | <b>${warningCount} Peringatan</b> | <b>${infoCount} Info</b>`,
    "",
  ];

  anomalies.forEach((a, idx) => {
    const icon = a.severity === "critical" ? "🔴" : a.severity === "warning" ? "🟡" : "🔵";
    const fullUrl = `${cleanBase}${a.fixUrl}`;
    const potStr = a.potonganKe ? ` • Pot. ${a.potonganKe}` : "";
    const opStr = a.operatorName && a.operatorName !== "-" ? ` • ${a.operatorName}` : "";
    lines.push(
      `${idx + 1}. ${icon} <b>[${escapeTelegramHtml(a.machine)}${escapeTelegramHtml(potStr)}] ${escapeTelegramHtml(a.title)}</b>`,
      `   📅 ${escapeTelegramHtml(a.opDate)}${a.shift ? ` (${escapeTelegramHtml(a.shift)})` : ""}${escapeTelegramHtml(opStr)}`,
      `   ℹ️ ${escapeTelegramHtml(a.detail)}`,
      `   👉 <a href="${escapeTelegramHtml(fullUrl)}">Buka &amp; Perbaiki</a>`,
      ""
    );
  });

  return lines.join("\n").trim();
}
