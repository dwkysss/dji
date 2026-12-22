import { z } from "zod";
import { getMcpReadOnlySupabase } from "@/lib/mcp/supabase-readonly";
import {
  getShiftDate,
  getShiftName,
  normalizeGroupName,
  formatDurationSmart,
  formatHHMM,
  parseAsWibDate,
} from "@/lib/shift-utils";
import {
  isBsAwalAkhir,
  hasRealDefect,
  isPanelGagalCacatAja,
} from "@/lib/mending-grade-utils";
import { getDefectMeterLength } from "@/lib/defect-format-utils";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: true;
    destructiveHint: false;
    idempotentHint: true;
    openWorldHint: false;
  };
  execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const PROBLEM_CATEGORY_LABELS: Record<string, string> = {
  A: "Benang Timbul / Putus",
  B: "Jarum / Jacquard / Pattern",
  C: "Loading / Ganti Desain",
  D: "Benang Dasar / Warping",
  E: "Elektrik & Servo Drive",
  F: "Mekanik & Perawatan Mesin",
  G: "Lain-lain / Mati Listrik",
};

function addDaysYmd(ymd: string, deltaDays: number): string {
  const base = parseAsWibDate(ymd);
  const shifted = new Date(base.getTime() + deltaDays * 86400 * 1000);
  const wib = new Date(shifted.getTime() + 7 * 3600 * 1000);
  return wib.toISOString().slice(0, 10);
}

function diffDaysInclusive(startYmd: string, endYmd: string): number {
  const s = new Date(`${startYmd}T00:00:00Z`).getTime();
  const e = new Date(`${endYmd}T00:00:00Z`).getTime();
  return Math.floor((e - s) / 86400000) + 1;
}

function clampLimit(val: number | undefined, defaultVal: number, maxVal: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return defaultVal;
  return Math.max(1, Math.min(maxVal, Math.floor(val)));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isMeterMachine(
  nomorMc: string,
  configMap: Map<string, { input_type: string; default_pcs: number }>,
  headerMeterVal?: number | null
): boolean {
  const mc = (nomorMc || "").toUpperCase().trim();
  const cfg = configMap.get(mc);
  if (cfg) {
    const t = (cfg.input_type || "").toUpperCase();
    if (t === "METER" || t === "METERAN") return true;
    if (t === "PANEL") return false;
  }
  if (mc === "R11" || mc === "R12" || mc === "R13" || mc === "T2A") return true;
  if (Number(headerMeterVal || 0) > 0) return true;
  return false;
}

async function fetchMachineConfigMap() {
  const supabase = getMcpReadOnlySupabase();
  const { data } = await supabase
    .from("machine_configs")
    .select("nomor_mc, default_pcs, input_type")
    .in("input_type", ["PANEL", "METER", "METERAN"]);

  const map = new Map<string, { input_type: string; default_pcs: number }>();
  for (const row of data || []) {
    const mc = String(row.nomor_mc || "").toUpperCase().trim();
    if (!mc || mc.includes(":") || mc.includes("_")) continue;
    map.set(mc, {
      input_type: String(row.input_type || "PANEL").toUpperCase(),
      default_pcs: Number(row.default_pcs) > 0 ? Number(row.default_pcs) : 1,
    });
  }
  return map;
}

function resolveOperationalDate(header: {
  tgl?: string | null;
  tanggal_jam?: string | null;
}): string {
  if (header.tanggal_jam) {
    return getShiftDate(header.tanggal_jam);
  }
  if (header.tgl) {
    return String(header.tgl).slice(0, 10);
  }
  return getShiftDate(new Date());
}

function resolveOperatorName(header: any): string {
  const rel = header.operators;
  const fromRel = Array.isArray(rel) ? rel[0]?.nama_operator : rel?.nama_operator;
  return String(fromRel || header.pic || header.created_by_name || "Tidak Diketahui").trim();
}

function resolveGroupName(header: any): "A" | "B" | "C" {
  const grpRel = header.groups;
  const fromGrp = Array.isArray(grpRel) ? grpRel[0]?.nama_grup : grpRel?.nama_grup;
  const opRel = header.operators;
  const opShift = Array.isArray(opRel) ? opRel[0]?.shift : opRel?.shift;
  return normalizeGroupName(fromGrp || header.group_id, opShift, "A");
}

function isDummyDowntimeHeader(header: any): boolean {
  const pNo = String(header.panel_no || "").toUpperCase();
  if (pNo.includes("DOWNTIME") || pNo.includes("MEKANIK") || pNo.includes("BERHENTI")) {
    return true;
  }
  const meterVal = Number(header.total_produksi_meter || 0);
  const details = Array.isArray(header.production_details)
    ? header.production_details.filter((d: any) => !d.is_deleted)
    : [];
  const hasProdDetail = details.some((d: any) => Number(d.jml_hasil_produksi || 0) > 0);
  if (meterVal <= 0 && !hasProdDetail && Number(header.total_downtime_detik || 0) > 0) {
    return true;
  }
  return false;
}

function classifyDetailGrade(detail: any): "GRADE A" | "GRADE B" | "BS" | "UNGRADED" {
  const status = String(
    detail.status_final_mending || detail.status_mending || detail.status_inspeksi || ""
  )
    .toUpperCase()
    .trim();
  if (status.includes("BS")) return "BS";
  if (status.includes("GRADE B") || status === "B") return "GRADE B";
  if (status.includes("GRADE A") || status === "A" || status === "OK" || status === "LOLOS") {
    return "GRADE A";
  }
  return "UNGRADED";
}

function isDetailDefect(detail: any, header: any): boolean {
  if (!detail || detail.is_deleted) return false;
  if (isBsAwalAkhir({ ...detail, panel_no: header.panel_no })) return false;
  if (isPanelGagalCacatAja(detail)) return false;
  return hasRealDefect(detail);
}

/**
 * Paginated read-only fetch of production_headers + non-PII production_details
 * for a given operational date window (with ±1 day padding for Shift 3 07:10 WIB cut-off).
 */
async function fetchProductionHeadersForWindow(params: {
  startDate: string;
  endDate: string;
  machine?: string;
  maxRows?: number;
}) {
  const supabase = getMcpReadOnlySupabase();
  const queryStart = addDaysYmd(params.startDate, -1);
  const queryEnd = addDaysYmd(params.endDate, 1);
  const maxRows = params.maxRows ?? 6000;
  const pageSize = 1000;

  let allRows: any[] = [];
  let from = 0;

  while (allRows.length < maxRows) {
    let q = supabase
      .from("production_headers")
      .select(
        `
        id,
        tgl,
        tanggal_jam,
        operator_id,
        group_id,
        design_id,
        course,
        rpm,
        potongan_ke,
        panel_no,
        pcs,
        tanggal_potong,
        nomor_mc,
        meter_awal,
        meter_akhir,
        total_produksi_meter,
        total_downtime_detik,
        created_by_name,
        pic,
        operator_backup,
        operators (id, nama_operator, shift),
        groups (id, nama_grup),
        production_details (
          id,
          pcs_index,
          jml_hasil_produksi,
          indikator_stop,
          kategori_masalah,
          detail_masalah,
          keterangan_cacat,
          meter_kain,
          status_inspeksi,
          status_mending,
          status_final_mending,
          is_deleted
        )
      `
      )
      .gte("tgl", queryStart)
      .lte("tgl", queryEnd)
      .order("tanggal_jam", { ascending: true })
      .range(from, from + pageSize - 1);

    if (params.machine) {
      q = q.ilike("nomor_mc", params.machine.trim());
    }

    const { data, error } = await q;
    if (error) {
      throw new Error(`Database query failed: ${error.message}`);
    }
    if (!data || data.length === 0) break;

    allRows = allRows.concat(data);
    if (data.length < pageSize) break;
    from += pageSize;
  }

  // Strictly filter by operational shift date (07:10 WIB cut-off)
  return allRows.filter((h) => {
    const opDate = resolveOperationalDate(h);
    return opDate >= params.startDate && opDate <= params.endDate;
  });
}

// ============================================================================
// TOOL 1: get_daily_machine_report
// ============================================================================
const dailyMachineSchema = z.object({
  date: z
    .string()
    .regex(DATE_REGEX, "Format date harus YYYY-MM-DD")
    .optional(),
  machine: z.string().max(20).optional(),
  shift_group: z.enum(["A", "B", "C"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

async function executeDailyMachineReport(rawArgs: Record<string, unknown>) {
  const args = dailyMachineSchema.parse(rawArgs);
  const targetDate = args.date || getShiftDate(new Date());
  const limit = clampLimit(args.limit, 30, 100);

  const [configMap, headers] = await Promise.all([
    fetchMachineConfigMap(),
    fetchProductionHeadersForWindow({
      startDate: targetDate,
      endDate: targetDate,
      machine: args.machine,
    }),
  ]);

  type MachineAgg = {
    nomor_mc: string;
    machine_type: "PANEL" | "METERAN";
    default_pcs: number;
    designs: Set<string>;
    potongan_list: Set<number>;
    total_panel_valid: number;
    total_panel_bs: number;
    total_meter: number;
    total_defects: number;
    total_downtime_seconds: number;
    last_activity_ts: string;
    last_activity_operator: string;
    last_activity_group: string;
    by_group: Record<
      string,
      {
        operators: Set<string>;
        first_input_ts: string;
        last_input_ts: string;
        panel_valid: number;
        panel_bs: number;
        meter: number;
        defects: number;
        downtime_seconds: number;
      }
    >;
  };

  const machineMap = new Map<string, MachineAgg>();

  for (const h of headers) {
    const group = resolveGroupName(h);
    if (args.shift_group && group !== args.shift_group) continue;

    const mc = String(h.nomor_mc || "UNKNOWN").toUpperCase().trim();
    const isMeter = isMeterMachine(mc, configMap, h.total_produksi_meter);
    const cfg = configMap.get(mc);
    const defaultPcs = cfg?.default_pcs ?? (isMeter ? 3 : 1);

    if (!machineMap.has(mc)) {
      machineMap.set(mc, {
        nomor_mc: mc,
        machine_type: isMeter ? "METERAN" : "PANEL",
        default_pcs: defaultPcs,
        designs: new Set(),
        potongan_list: new Set(),
        total_panel_valid: 0,
        total_panel_bs: 0,
        total_meter: 0,
        total_defects: 0,
        total_downtime_seconds: 0,
        last_activity_ts: "",
        last_activity_operator: "",
        last_activity_group: "",
        by_group: {},
      });
    }

    const agg = machineMap.get(mc)!;
    const opName = resolveOperatorName(h);
    const tsStr = String(h.tanggal_jam || "");
    if (tsStr && (!agg.last_activity_ts || tsStr >= agg.last_activity_ts)) {
      agg.last_activity_ts = tsStr;
      agg.last_activity_operator = opName;
      agg.last_activity_group = group;
    }
    if (h.design_id) agg.designs.add(String(h.design_id).trim());
    if (h.potongan_ke) agg.potongan_list.add(Number(h.potongan_ke));

    if (!agg.by_group[group]) {
      agg.by_group[group] = {
        operators: new Set(),
        first_input_ts: tsStr,
        last_input_ts: tsStr,
        panel_valid: 0,
        panel_bs: 0,
        meter: 0,
        defects: 0,
        downtime_seconds: 0,
      };
    }
    const gAgg = agg.by_group[group];
    gAgg.operators.add(opName);
    if (tsStr) {
      if (!gAgg.first_input_ts || tsStr < gAgg.first_input_ts) gAgg.first_input_ts = tsStr;
      if (!gAgg.last_input_ts || tsStr > gAgg.last_input_ts) gAgg.last_input_ts = tsStr;
    }

    const dtSec = Math.max(0, Number(h.total_downtime_detik || 0));
    agg.total_downtime_seconds += dtSec;
    gAgg.downtime_seconds += dtSec;

    const details = Array.isArray(h.production_details)
      ? h.production_details.filter((d: any) => !d.is_deleted)
      : [];

    if (isMeter) {
      const meterVal = Math.max(0, Number(h.total_produksi_meter || 0));
      agg.total_meter += meterVal;
      gAgg.meter += meterVal;

      for (const d of details) {
        if (isDetailDefect(d, h)) {
          const defectLen = getDefectMeterLength(d);
          agg.total_defects += defectLen;
          gAgg.defects += defectLen;
        }
      }
    } else if (!isDummyDowntimeHeader(h)) {
      if (isBsAwalAkhir(h)) {
        const bsCount = Math.max(1, details.length || Number(h.pcs || 1));
        agg.total_panel_bs += bsCount;
        gAgg.panel_bs += bsCount;
      } else if (details.length > 0) {
        for (const d of details) {
          const qty = Number(d.jml_hasil_produksi || 0);
          if (isBsAwalAkhir({ ...d, panel_no: h.panel_no })) {
            agg.total_panel_bs += Math.max(1, qty || 1);
            gAgg.panel_bs += Math.max(1, qty || 1);
          } else {
            const validQty = qty > 0 ? qty : 1;
            agg.total_panel_valid += validQty;
            gAgg.panel_valid += validQty;
            if (isDetailDefect(d, h)) {
              agg.total_defects += 1;
              gAgg.defects += 1;
            }
          }
        }
      } else {
        const fallbackQty = Math.max(1, Number(h.pcs || 1));
        agg.total_panel_valid += fallbackQty;
        gAgg.panel_valid += fallbackQty;
      }
    }
  }

  const allMachines = Array.from(machineMap.values()).sort((a, b) =>
    a.nomor_mc.localeCompare(b.nomor_mc, undefined, { numeric: true })
  );

  const machines = allMachines.slice(0, limit).map((m) => {
    const groups: Record<string, unknown> = {};
    for (const [grp, g] of Object.entries(m.by_group)) {
      groups[grp] = {
        operators: Array.from(g.operators),
        first_input_wib: g.first_input_ts ? `${formatHHMM(g.first_input_ts)} WIB` : null,
        last_input_wib: g.last_input_ts ? `${formatHHMM(g.last_input_ts)} WIB` : null,
        output: m.machine_type === "METERAN" ? round2(g.meter) : g.panel_valid,
        unit: m.machine_type === "METERAN" ? "meter" : "panel",
        panel_bs: g.panel_bs,
        defects: round2(g.defects),
        downtime_seconds: g.downtime_seconds,
        downtime_formatted: formatDurationSmart(g.downtime_seconds),
      };
    }

    const primaryOutput =
      m.machine_type === "METERAN" ? m.total_meter : m.total_panel_valid;
    const defectRatePct =
      primaryOutput > 0 ? round2((m.total_defects / primaryOutput) * 100) : 0;

    return {
      nomor_mc: m.nomor_mc,
      machine_type: m.machine_type,
      default_pcs: m.default_pcs,
      current_active_operator: m.last_activity_operator || null,
      current_active_group: m.last_activity_group || null,
      last_activity_wib: m.last_activity_ts ? `${formatHHMM(m.last_activity_ts)} WIB` : null,
      designs: Array.from(m.designs),
      potongan_list: Array.from(m.potongan_list).sort((a, b) => a - b),
      total_output: round2(primaryOutput),
      unit: m.machine_type === "METERAN" ? "meter" : "panel",
      total_panel_bs: m.total_panel_bs,
      total_defects: round2(m.total_defects),
      defect_rate_pct: defectRatePct,
      total_downtime_seconds: m.total_downtime_seconds,
      total_downtime_formatted: formatDurationSmart(m.total_downtime_seconds),
      by_group: groups,
    };
  });

  const summary = {
    operational_date: targetDate,
    shift_cutoff_rule: "07:10 WIB - 07:10 WIB (hari operasional pabrik)",
    filters: {
      machine: args.machine || "ALL",
      shift_group: args.shift_group || "ALL",
    },
    active_machines_count: allMachines.length,
    returned_machines_count: machines.length,
    total_panel_valid: allMachines.reduce((s, m) => s + m.total_panel_valid, 0),
    total_panel_bs: allMachines.reduce((s, m) => s + m.total_panel_bs, 0),
    total_meter: round2(allMachines.reduce((s, m) => s + m.total_meter, 0)),
    total_defects: round2(allMachines.reduce((s, m) => s + m.total_defects, 0)),
    total_downtime_seconds: allMachines.reduce((s, m) => s + m.total_downtime_seconds, 0),
    total_downtime_formatted: formatDurationSmart(
      allMachines.reduce((s, m) => s + m.total_downtime_seconds, 0)
    ),
  };

  return { summary, machines };
}

// ============================================================================
/**
 * Fast parallel chunked fetch specifically for monthly reports:
 * splits the month into 6-day windows fetched concurrently with minimal columns
 * (avoids 10+ sequential 1000-row round-trips and drops unused joins/columns).
 */
async function fetchMonthlyHeadersFast(params: {
  startDate: string;
  endDate: string;
  machine?: string;
  includeOperatorsAndGroups: boolean;
}) {
  const supabase = getMcpReadOnlySupabase();
  const queryStart = addDaysYmd(params.startDate, -1);
  const queryEnd = addDaysYmd(params.endDate, 1);

  const selectCols = params.includeOperatorsAndGroups
    ? `
      id,
      tgl,
      tanggal_jam,
      group_id,
      design_id,
      panel_no,
      pcs,
      nomor_mc,
      total_produksi_meter,
      total_downtime_detik,
      created_by_name,
      pic,
      operators (nama_operator, shift),
      groups (nama_grup),
      production_details (
        jml_hasil_produksi,
        indikator_stop,
        kategori_masalah,
        detail_masalah,
        keterangan_cacat,
        meter_kain,
        is_deleted
      )
    `
    : `
      id,
      tgl,
      tanggal_jam,
      design_id,
      panel_no,
      pcs,
      nomor_mc,
      total_produksi_meter,
      total_downtime_detik,
      production_details (
        jml_hasil_produksi,
        indikator_stop,
        kategori_masalah,
        detail_masalah,
        keterangan_cacat,
        meter_kain,
        is_deleted
      )
    `;

  // Split date range into 6-day slices to run in parallel
  const slices: Array<{ from: string; to: string }> = [];
  let cursor = queryStart;
  while (cursor <= queryEnd) {
    const sliceEnd = addDaysYmd(cursor, 5);
    slices.push({
      from: cursor,
      to: sliceEnd < queryEnd ? sliceEnd : queryEnd,
    });
    cursor = addDaysYmd(cursor, 6);
  }

  const fetchSlice = async (slice: { from: string; to: string }) => {
    const pageSize = 1000;
    let rows: any[] = [];
    let offset = 0;
    while (rows.length < 4000) {
      let q = supabase
        .from("production_headers")
        .select(selectCols)
        .gte("tgl", slice.from)
        .lte("tgl", slice.to)
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);

      if (params.machine) {
        q = q.ilike("nomor_mc", params.machine.trim());
      }

      const { data, error } = await q;
      if (error) {
        throw new Error(`Database query failed: ${error.message}`);
      }
      if (!data || data.length === 0) break;
      rows = rows.concat(data);
      if (data.length < pageSize) break;
      offset += pageSize;
    }
    return rows;
  };

  const sliceResults = await Promise.all(slices.map(fetchSlice));
  const seen = new Set<string>();
  const filtered: any[] = [];
  for (const list of sliceResults) {
    for (const h of list) {
      const idKey = String(h.id ?? "");
      if (idKey && seen.has(idKey)) continue;
      if (idKey) seen.add(idKey);
      const opDate = resolveOperationalDate(h);
      if (opDate >= params.startDate && opDate <= params.endDate) {
        filtered.push(h);
      }
    }
  }
  return filtered;
}

const monthlyReportCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();
const MONTHLY_CACHE_TTL_MS = 60_000;

// ============================================================================
// TOOL 2: get_monthly_machine_report
// ============================================================================
const monthlyMachineSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2020).max(2100),
  machine: z.string().max(20).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

async function executeMonthlyMachineReport(rawArgs: Record<string, unknown>) {
  const args = monthlyMachineSchema.parse(rawArgs);
  const { month, year } = args;
  const mStr = String(month).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  const startDate = `${year}-${mStr}-01`;
  const endDate = `${year}-${mStr}-${String(lastDay).padStart(2, "0")}`;
  const limit = clampLimit(args.limit, 31, 50);

  const cacheKey = `${year}-${mStr}::${(args.machine || "ALL").toUpperCase().trim()}::${limit}`;
  const cached = monthlyReportCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }

  const [configMap, headers] = await Promise.all([
    fetchMachineConfigMap(),
    fetchMonthlyHeadersFast({
      startDate,
      endDate,
      machine: args.machine,
      includeOperatorsAndGroups: Boolean(args.machine),
    }),
  ]);

  if (args.machine) {
    // Detailed day-by-day breakdown for 1 specific machine
    const mc = args.machine.toUpperCase().trim();
    const isMeter = isMeterMachine(mc, configMap);
    const cfg = configMap.get(mc);
    const defaultPcs = cfg?.default_pcs ?? (isMeter ? 3 : 1);

    type DayAgg = {
      date: string;
      day: number;
      designs: Set<string>;
      production: number;
      raw_defects: number;
      downtime_seconds: number;
      by_group: Record<
        string,
        {
          operators: Set<string>;
          production: number;
          raw_defects: number;
          downtime_seconds: number;
        }
      >;
    };

    const dayMap = new Map<string, DayAgg>();

    for (const h of headers) {
      const opDate = resolveOperationalDate(h);
      const dayNum = parseInt(opDate.slice(8, 10), 10);
      const group = resolveGroupName(h);

      if (!dayMap.has(opDate)) {
        dayMap.set(opDate, {
          date: opDate,
          day: dayNum,
          designs: new Set(),
          production: 0,
          raw_defects: 0,
          downtime_seconds: 0,
          by_group: {},
        });
      }

      const dAgg = dayMap.get(opDate)!;
      if (h.design_id) dAgg.designs.add(String(h.design_id).trim());
      if (!dAgg.by_group[group]) {
        dAgg.by_group[group] = {
          operators: new Set(),
          production: 0,
          raw_defects: 0,
          downtime_seconds: 0,
        };
      }
      const gAgg = dAgg.by_group[group];
      gAgg.operators.add(resolveOperatorName(h));

      const dtSec = Math.max(0, Number(h.total_downtime_detik || 0));
      dAgg.downtime_seconds += dtSec;
      gAgg.downtime_seconds += dtSec;

      const details = Array.isArray(h.production_details)
        ? h.production_details.filter((d: any) => !d.is_deleted)
        : [];

      if (isMeter) {
        const meterVal = Math.max(0, Number(h.total_produksi_meter || 0));
        dAgg.production += meterVal;
        gAgg.production += meterVal;
        for (const d of details) {
          if (isDetailDefect(d, h)) {
            const dLen = getDefectMeterLength(d);
            dAgg.raw_defects += dLen;
            gAgg.raw_defects += dLen;
          }
        }
      } else if (!isDummyDowntimeHeader(h) && !isBsAwalAkhir(h)) {
        // Aturan Laporan Bulanan: kolom produksi TIDAK menyertakan panel BS
        if (details.length > 0) {
          for (const d of details) {
            if (isBsAwalAkhir({ ...d, panel_no: h.panel_no })) continue;
            const qty = Number(d.jml_hasil_produksi || 0) || 1;
            dAgg.production += qty;
            gAgg.production += qty;
            if (isDetailDefect(d, h)) {
              dAgg.raw_defects += 1;
              gAgg.raw_defects += 1;
            }
          }
        } else {
          const qty = Math.max(1, Number(h.pcs || 1));
          dAgg.production += qty;
          gAgg.production += qty;
        }
      }
    }

    const sortedDays = Array.from(dayMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    const daily_rows = sortedDays.slice(0, limit).map((d) => {
      // Aturan Laporan Bulanan mesin meteran: cacat = Math.round(rawDefects / pcs)
      const adjustedDefects = isMeter
        ? Math.round(d.raw_defects / defaultPcs)
        : d.raw_defects;

      const groups: Record<string, unknown> = {};
      for (const [grp, g] of Object.entries(d.by_group)) {
        groups[grp] = {
          operators: Array.from(g.operators),
          production: round2(g.production),
          defects: isMeter
            ? Math.round(g.raw_defects / defaultPcs)
            : g.raw_defects,
          downtime_formatted: formatDurationSmart(g.downtime_seconds),
        };
      }

      return {
        date: d.date,
        designs: Array.from(d.designs),
        production: round2(d.production),
        defects: adjustedDefects,
        downtime_seconds: d.downtime_seconds,
        downtime_formatted: formatDurationSmart(d.downtime_seconds),
        by_group: groups,
      };
    });

    const totalProd = sortedDays.reduce((s, d) => s + d.production, 0);
    const totalRawDef = sortedDays.reduce((s, d) => s + d.raw_defects, 0);
    const totalAdjDef = isMeter
      ? Math.round(totalRawDef / defaultPcs)
      : totalRawDef;
    const totalDt = sortedDays.reduce((s, d) => s + d.downtime_seconds, 0);

    const singleResult = {
      mode: "single_machine_daily_breakdown",
      period: { month, year, start_date: startDate, end_date: endDate },
      machine: mc,
      machine_type: isMeter ? "METERAN" : "PANEL",
      unit: isMeter ? "meter" : "panel",
      default_pcs: defaultPcs,
      note: isMeter
        ? `Mesin meteran (${defaultPcs} PCS): jumlah cacat bulanan dibagi ${defaultPcs} PCS dengan pembulatan standar.`
        : "Laporan bulanan panel: kolom produksi tidak menyertakan panel BS.",
      summary: {
        active_days: sortedDays.length,
        total_production: round2(totalProd),
        total_defects: totalAdjDef,
        defect_rate_pct: totalProd > 0 ? round2((totalAdjDef / totalProd) * 100) : 0,
        total_downtime_seconds: totalDt,
        total_downtime_formatted: formatDurationSmart(totalDt),
      },
      daily_rows,
    };
    if (monthlyReportCache.size > 30) monthlyReportCache.clear();
    monthlyReportCache.set(cacheKey, {
      expiresAt: Date.now() + MONTHLY_CACHE_TTL_MS,
      payload: singleResult,
    });
    return singleResult;
  }

  // All-machines monthly comparison
  type MonthlyMcAgg = {
    nomor_mc: string;
    machine_type: "PANEL" | "METERAN";
    default_pcs: number;
    active_days: Set<string>;
    designs: Set<string>;
    production: number;
    raw_defects: number;
    downtime_seconds: number;
  };

  const mcMap = new Map<string, MonthlyMcAgg>();

  for (const h of headers) {
    const mc = String(h.nomor_mc || "UNKNOWN").toUpperCase().trim();
    const isMeter = isMeterMachine(mc, configMap, h.total_produksi_meter);
    const cfg = configMap.get(mc);
    const defaultPcs = cfg?.default_pcs ?? (isMeter ? 3 : 1);

    if (!mcMap.has(mc)) {
      mcMap.set(mc, {
        nomor_mc: mc,
        machine_type: isMeter ? "METERAN" : "PANEL",
        default_pcs: defaultPcs,
        active_days: new Set(),
        designs: new Set(),
        production: 0,
        raw_defects: 0,
        downtime_seconds: 0,
      });
    }

    const agg = mcMap.get(mc)!;
    agg.active_days.add(resolveOperationalDate(h));
    if (h.design_id) agg.designs.add(String(h.design_id).trim());
    agg.downtime_seconds += Math.max(0, Number(h.total_downtime_detik || 0));

    const details = Array.isArray(h.production_details)
      ? h.production_details.filter((d: any) => !d.is_deleted)
      : [];

    if (isMeter) {
      agg.production += Math.max(0, Number(h.total_produksi_meter || 0));
      for (const d of details) {
        if (isDetailDefect(d, h)) {
          agg.raw_defects += getDefectMeterLength(d);
        }
      }
    } else if (!isDummyDowntimeHeader(h) && !isBsAwalAkhir(h)) {
      if (details.length > 0) {
        for (const d of details) {
          if (isBsAwalAkhir({ ...d, panel_no: h.panel_no })) continue;
          agg.production += Number(d.jml_hasil_produksi || 0) || 1;
          if (isDetailDefect(d, h)) agg.raw_defects += 1;
        }
      } else {
        agg.production += Math.max(1, Number(h.pcs || 1));
      }
    }
  }

  const allMachines = Array.from(mcMap.values()).sort((a, b) =>
    a.nomor_mc.localeCompare(b.nomor_mc, undefined, { numeric: true })
  );

  const machines = allMachines.slice(0, limit).map((m) => {
    const adjustedDefects =
      m.machine_type === "METERAN"
        ? Math.round(m.raw_defects / m.default_pcs)
        : m.raw_defects;
    return {
      nomor_mc: m.nomor_mc,
      machine_type: m.machine_type,
      unit: m.machine_type === "METERAN" ? "meter" : "panel",
      default_pcs: m.default_pcs,
      active_days: m.active_days.size,
      designs_count: m.designs.size,
      designs: Array.from(m.designs).slice(0, 10),
      total_production: round2(m.production),
      total_defects: adjustedDefects,
      defect_rate_pct:
        m.production > 0 ? round2((adjustedDefects / m.production) * 100) : 0,
      total_downtime_seconds: m.downtime_seconds,
      total_downtime_formatted: formatDurationSmart(m.downtime_seconds),
    };
  });

  const allResult = {
    mode: "all_machines_monthly_summary",
    period: { month, year, start_date: startDate, end_date: endDate },
    summary: {
      total_machines: allMachines.length,
      returned_machines: machines.length,
      total_panel_production: allMachines
        .filter((m) => m.machine_type === "PANEL")
        .reduce((s, m) => s + m.production, 0),
      total_meter_production: round2(
        allMachines
          .filter((m) => m.machine_type === "METERAN")
          .reduce((s, m) => s + m.production, 0)
      ),
      total_downtime_formatted: formatDurationSmart(
        allMachines.reduce((s, m) => s + m.downtime_seconds, 0)
      ),
    },
    machines,
  };
  if (monthlyReportCache.size > 30) monthlyReportCache.clear();
  monthlyReportCache.set(cacheKey, {
    expiresAt: Date.now() + MONTHLY_CACHE_TTL_MS,
    payload: allResult,
  });
  return allResult;
}

// ============================================================================
// TOOL 3: get_operator_daily_performance
// ============================================================================
const operatorDailySchema = z.object({
  date: z
    .string()
    .regex(DATE_REGEX, "Format date harus YYYY-MM-DD")
    .optional(),
  end_date: z
    .string()
    .regex(DATE_REGEX, "Format end_date harus YYYY-MM-DD")
    .optional(),
  operator_name: z.string().max(80).optional(),
  machine: z.string().max(20).optional(),
  shift_group: z.enum(["A", "B", "C"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

async function executeOperatorDailyPerformance(rawArgs: Record<string, unknown>) {
  const args = operatorDailySchema.parse(rawArgs);
  const startDate = args.date || getShiftDate(new Date());
  const endDate = args.end_date || startDate;

  if (endDate < startDate) {
    throw new Error("end_date tidak boleh lebih awal dari date.");
  }
  if (diffDaysInclusive(startDate, endDate) > 31) {
    throw new Error("Rentang tanggal maksimal untuk tool ini adalah 31 hari.");
  }

  const limit = clampLimit(args.limit, 30, 100);
  const opSearch = args.operator_name?.trim().toLowerCase();

  const [configMap, headers] = await Promise.all([
    fetchMachineConfigMap(),
    fetchProductionHeadersForWindow({
      startDate,
      endDate,
      machine: args.machine,
      maxRows: 8000,
    }),
  ]);

  type OpAgg = {
    operator_name: string;
    groups: Set<string>;
    shifts: Set<string>;
    machines: Set<string>;
    active_days: Set<string>;
    first_input_ts: string;
    last_input_ts: string;
    panel_valid: number;
    panel_bs: number;
    meter_output: number;
    defects_panel: number;
    defects_meter: number;
    downtime_seconds: number;
    grade_a: number;
    grade_b: number;
    grade_bs: number;
    grade_ungraded: number;
    entries_count: number;
  };

  const opMap = new Map<string, OpAgg>();
  const latestOperatorPerMachine = new Map<string, { operator: string; ts: string }>();

  for (const h of headers) {
    const group = resolveGroupName(h);
    if (args.shift_group && group !== args.shift_group) continue;

    const opName = resolveOperatorName(h);
    if (opSearch && !opName.toLowerCase().includes(opSearch)) continue;

    const mc = String(h.nomor_mc || "UNKNOWN").toUpperCase().trim();
    const isMeter = isMeterMachine(mc, configMap, h.total_produksi_meter);
    const opDate = resolveOperationalDate(h);
    const shift = h.tanggal_jam ? getShiftName(h.tanggal_jam) : "Shift 1";
    const tsStr = String(h.tanggal_jam || "");

    const prevLatest = latestOperatorPerMachine.get(mc);
    if (tsStr && (!prevLatest || tsStr >= prevLatest.ts)) {
      latestOperatorPerMachine.set(mc, { operator: opName, ts: tsStr });
    }

    if (!opMap.has(opName)) {
      opMap.set(opName, {
        operator_name: opName,
        groups: new Set(),
        shifts: new Set(),
        machines: new Set(),
        active_days: new Set(),
        first_input_ts: tsStr,
        last_input_ts: tsStr,
        panel_valid: 0,
        panel_bs: 0,
        meter_output: 0,
        defects_panel: 0,
        defects_meter: 0,
        downtime_seconds: 0,
        grade_a: 0,
        grade_b: 0,
        grade_bs: 0,
        grade_ungraded: 0,
        entries_count: 0,
      });
    }

    const agg = opMap.get(opName)!;
    if (tsStr) {
      if (!agg.first_input_ts || tsStr < agg.first_input_ts) agg.first_input_ts = tsStr;
      if (!agg.last_input_ts || tsStr > agg.last_input_ts) agg.last_input_ts = tsStr;
    }
    agg.groups.add(group);
    agg.shifts.add(shift);
    agg.machines.add(mc);
    agg.active_days.add(opDate);
    agg.entries_count += 1;
    agg.downtime_seconds += Math.max(0, Number(h.total_downtime_detik || 0));

    const details = Array.isArray(h.production_details)
      ? h.production_details.filter((d: any) => !d.is_deleted)
      : [];

    if (isMeter) {
      agg.meter_output += Math.max(0, Number(h.total_produksi_meter || 0));
      for (const d of details) {
        if (isDetailDefect(d, h)) {
          agg.defects_meter += getDefectMeterLength(d);
        }
        const g = classifyDetailGrade(d);
        if (g === "GRADE A") agg.grade_a += 1;
        else if (g === "GRADE B") agg.grade_b += 1;
        else if (g === "BS") agg.grade_bs += 1;
        else agg.grade_ungraded += 1;
      }
    } else if (!isDummyDowntimeHeader(h)) {
      if (isBsAwalAkhir(h)) {
        agg.panel_bs += Math.max(1, details.length || Number(h.pcs || 1));
      } else if (details.length > 0) {
        for (const d of details) {
          const qty = Number(d.jml_hasil_produksi || 0) || 1;
          if (isBsAwalAkhir({ ...d, panel_no: h.panel_no })) {
            agg.panel_bs += qty;
          } else {
            agg.panel_valid += qty;
            if (isDetailDefect(d, h)) agg.defects_panel += 1;
          }
          const g = classifyDetailGrade(d);
          if (g === "GRADE A") agg.grade_a += 1;
          else if (g === "GRADE B") agg.grade_b += 1;
          else if (g === "BS") agg.grade_bs += 1;
          else agg.grade_ungraded += 1;
        }
      } else {
        agg.panel_valid += Math.max(1, Number(h.pcs || 1));
      }
    }
  }

  const allOps = Array.from(opMap.values()).sort(
    (a, b) =>
      b.panel_valid + b.meter_output - (a.panel_valid + a.meter_output)
  );

  const operators = allOps.slice(0, limit).map((o) => {
    const gradedTotal = o.grade_a + o.grade_b + o.grade_bs;
    const currentlyActiveMachines = Array.from(latestOperatorPerMachine.entries())
      .filter(([, v]) => v.operator === o.operator_name)
      .map(([mc]) => mc)
      .sort();

    return {
      operator_name: o.operator_name,
      groups: Array.from(o.groups).sort(),
      shifts: Array.from(o.shifts).sort(),
      machines: Array.from(o.machines).sort(),
      currently_active_on_machines: currentlyActiveMachines,
      first_input_wib: o.first_input_ts ? `${formatHHMM(o.first_input_ts)} WIB` : null,
      last_input_wib: o.last_input_ts ? `${formatHHMM(o.last_input_ts)} WIB` : null,
      entries_count: o.entries_count,
      active_days: o.active_days.size,
      panel_valid: o.panel_valid,
      panel_bs: o.panel_bs,
      meter_output: round2(o.meter_output),
      defects_panel: o.defects_panel,
      defects_meter: round2(o.defects_meter),
      panel_defect_rate_pct:
        o.panel_valid > 0 ? round2((o.defects_panel / o.panel_valid) * 100) : 0,
      meter_defect_rate_pct:
        o.meter_output > 0 ? round2((o.defects_meter / o.meter_output) * 100) : 0,
      downtime_seconds: o.downtime_seconds,
      downtime_formatted: formatDurationSmart(o.downtime_seconds),
      grades: {
        grade_a: o.grade_a,
        grade_b: o.grade_b,
        grade_bs: o.grade_bs,
        ungraded: o.grade_ungraded,
        quality_score_pct:
          gradedTotal > 0 ? round2((o.grade_a / gradedTotal) * 100) : null,
      },
    };
  });

  return {
    period: { start_date: startDate, end_date: endDate },
    filters: {
      operator_name: args.operator_name || "ALL",
      machine: args.machine || "ALL",
      shift_group: args.shift_group || "ALL",
    },
    summary: {
      total_operators_matched: allOps.length,
      returned_operators: operators.length,
      total_panel_valid: allOps.reduce((s, o) => s + o.panel_valid, 0),
      total_meter_output: round2(allOps.reduce((s, o) => s + o.meter_output, 0)),
      total_defects_panel: allOps.reduce((s, o) => s + o.defects_panel, 0),
      total_defects_meter: round2(allOps.reduce((s, o) => s + o.defects_meter, 0)),
      total_downtime_formatted: formatDurationSmart(
        allOps.reduce((s, o) => s + o.downtime_seconds, 0)
      ),
    },
    operators,
  };
}

// ============================================================================
// TOOL 4: get_downtime_and_problem_analytics
// ============================================================================
const downtimeAnalyticsSchema = z.object({
  start_date: z.string().regex(DATE_REGEX).optional(),
  end_date: z.string().regex(DATE_REGEX).optional(),
  machine: z.string().max(20).optional(),
  category: z.enum(["A", "B", "C", "D", "E", "F", "G"]).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

async function executeDowntimeAndProblemAnalytics(rawArgs: Record<string, unknown>) {
  const args = downtimeAnalyticsSchema.parse(rawArgs);
  const today = getShiftDate(new Date());
  const endDate = args.end_date || today;
  const startDate = args.start_date || addDaysYmd(endDate, -6);

  if (endDate < startDate) {
    throw new Error("end_date tidak boleh lebih awal dari start_date.");
  }
  if (diffDaysInclusive(startDate, endDate) > 90) {
    throw new Error("Rentang tanggal maksimal untuk analisis downtime adalah 90 hari.");
  }

  const limit = clampLimit(args.limit, 20, 50);
  const supabase = getMcpReadOnlySupabase();

  // Fetch headers in window to map header_id -> nomor_mc & opDate
  const headers = await fetchProductionHeadersForWindow({
    startDate,
    endDate,
    machine: args.machine,
    maxRows: 8000,
  });

  const headerLookup = new Map<string, { nomor_mc: string; opDate: string }>();
  const headerIds: string[] = [];
  for (const h of headers) {
    headerLookup.set(h.id, {
      nomor_mc: String(h.nomor_mc || "UNKNOWN").toUpperCase().trim(),
      opDate: resolveOperationalDate(h),
    });
    headerIds.push(h.id);
  }

  // Fetch downtime_records in chunks of 200 header IDs
  const downtimeRows: any[] = [];
  for (let i = 0; i < headerIds.length; i += 200) {
    const chunk = headerIds.slice(i, i + 200);
    let q = supabase
      .from("downtime_records")
      .select("id, header_id, kategori, detail, durasi_detik, blok, dikerjakan_oleh")
      .in("header_id", chunk);

    if (args.category) {
      q = q.ilike("kategori", `${args.category}%`);
    }

    const { data, error } = await q;
    if (error) {
      throw new Error(`Gagal query downtime_records: ${error.message}`);
    }
    if (data) downtimeRows.push(...data);
  }

  const categoryAgg = new Map<string, { count: number; seconds: number }>();
  const detailAgg = new Map<
    string,
    { kategori: string; detail: string; count: number; seconds: number; machines: Set<string> }
  >();
  const machineAgg = new Map<string, { count: number; seconds: number }>();

  let totalSeconds = 0;

  for (const row of downtimeRows) {
    const meta = headerLookup.get(row.header_id);
    const mc = meta?.nomor_mc || "UNKNOWN";
    const katRaw = String(row.kategori || "G").trim().toUpperCase();
    const katCode = katRaw.charAt(0) || "G";
    const detailText = String(row.detail || "Tidak disebutkan").trim();
    const sec = Math.max(0, Number(row.durasi_detik || 0));

    totalSeconds += sec;

    const cPrev = categoryAgg.get(katCode) || { count: 0, seconds: 0 };
    cPrev.count += 1;
    cPrev.seconds += sec;
    categoryAgg.set(katCode, cPrev);

    const dKey = `${katCode}::${detailText.toLowerCase()}`;
    const dPrev = detailAgg.get(dKey) || {
      kategori: katCode,
      detail: detailText,
      count: 0,
      seconds: 0,
      machines: new Set(),
    };
    dPrev.count += 1;
    dPrev.seconds += sec;
    dPrev.machines.add(mc);
    detailAgg.set(dKey, dPrev);

    const mPrev = machineAgg.get(mc) || { count: 0, seconds: 0 };
    mPrev.count += 1;
    mPrev.seconds += sec;
    machineAgg.set(mc, mPrev);
  }

  const by_category = Array.from(categoryAgg.entries())
    .map(([code, v]) => ({
      category_code: code,
      category_name: PROBLEM_CATEGORY_LABELS[code] || "Lainnya",
      occurrences: v.count,
      total_seconds: v.seconds,
      total_minutes: round2(v.seconds / 60),
      duration_formatted: formatDurationSmart(v.seconds),
      share_pct: totalSeconds > 0 ? round2((v.seconds / totalSeconds) * 100) : 0,
    }))
    .sort((a, b) => b.total_seconds - a.total_seconds);

  const top_problems = Array.from(detailAgg.values())
    .sort((a, b) => b.seconds - a.seconds || b.count - a.count)
    .slice(0, limit)
    .map((d) => ({
      category_code: d.kategori,
      detail: d.detail,
      occurrences: d.count,
      total_seconds: d.seconds,
      duration_formatted: formatDurationSmart(d.seconds),
      affected_machines: Array.from(d.machines).sort(),
    }));

  const top_machines = Array.from(machineAgg.entries())
    .sort((a, b) => b[1].seconds - a[1].seconds)
    .slice(0, limit)
    .map(([mc, v]) => ({
      nomor_mc: mc,
      downtime_events: v.count,
      total_seconds: v.seconds,
      total_minutes: round2(v.seconds / 60),
      duration_formatted: formatDurationSmart(v.seconds),
    }));

  return {
    period: { start_date: startDate, end_date: endDate },
    filters: {
      machine: args.machine || "ALL",
      category: args.category || "ALL",
    },
    summary: {
      total_events: downtimeRows.length,
      total_downtime_seconds: totalSeconds,
      total_downtime_hours: round2(totalSeconds / 3600),
      total_downtime_formatted: formatDurationSmart(totalSeconds),
    },
    by_category,
    top_problems,
    top_machines,
  };
}

// ============================================================================
// TOOL 5: get_qc_mending_inspection_report
// ============================================================================
const qcMendingSchema = z.object({
  date_from: z.string().regex(DATE_REGEX).optional(),
  date_to: z.string().regex(DATE_REGEX).optional(),
  machine: z.string().max(20).optional(),
  stage_status: z
    .enum(["all", "pending_mending", "pending_final", "completed"])
    .optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

async function executeQcMendingReport(rawArgs: Record<string, unknown>) {
  const args = qcMendingSchema.parse(rawArgs);
  const today = getShiftDate(new Date());
  const dateTo = args.date_to || today;
  const dateFrom = args.date_from || addDaysYmd(dateTo, -6);

  if (dateTo < dateFrom) {
    throw new Error("date_to tidak boleh lebih awal dari date_from.");
  }
  if (diffDaysInclusive(dateFrom, dateTo) > 60) {
    throw new Error("Rentang tanggal maksimal untuk laporan QC/Mending adalah 60 hari.");
  }

  const limit = clampLimit(args.limit, 30, 100);
  const stageStatus = args.stage_status || "all";
  const supabase = getMcpReadOnlySupabase();

  let qcQuery = supabase
    .from("qc_inspection_batches")
    .select(
      `
      id, nomor_mc, potongan_ke, pcs_index, design_id, berat_kain,
      tanggal_inspeksi, start_inspect, finish_inspect,
      petugas_inspeksi, petugas_inspeksi_2, petugas_inspeksi_3,
      inspeksi_ceklis, inspeksi_silang, elapsed_seconds
    `
    )
    .gte("tanggal_inspeksi", dateFrom)
    .lte("tanggal_inspeksi", dateTo)
    .order("tanggal_inspeksi", { ascending: false })
    .limit(500);

  if (args.machine) {
    qcQuery = qcQuery.ilike("nomor_mc", args.machine.trim());
  }

  const { data: qcBatches, error: qcErr } = await qcQuery;
  if (qcErr) throw new Error(`Gagal query qc_inspection_batches: ${qcErr.message}`);

  const batches = qcBatches || [];
  const potonganList = Array.from(
    new Set(batches.map((b: any) => Number(b.potongan_ke)).filter(Boolean))
  );

  let mendingBatches: any[] = [];
  let finalBatches: any[] = [];

  if (potonganList.length > 0) {
    let mQ = supabase
      .from("mending_batches")
      .select(
        `
        nomor_mc, potongan_ke, pcs_index, tanggal_mending, petugas_mending,
        total_panel, mending_grade_a, mending_grade_b, mending_grade_bs, elapsed_seconds
      `
      )
      .in("potongan_ke", potonganList)
      .limit(1000);

    let fQ = supabase
      .from("final_inspection_batches")
      .select(
        `
        nomor_mc, potongan_ke, pcs_index, tanggal_final,
        petugas_final, petugas_final_2, petugas_final_3,
        total_panel, final_grade_a, final_grade_b, final_grade_bs, berat_kain, elapsed_seconds
      `
      )
      .in("potongan_ke", potonganList)
      .limit(1000);

    if (args.machine) {
      mQ = mQ.ilike("nomor_mc", args.machine.trim());
      fQ = fQ.ilike("nomor_mc", args.machine.trim());
    }

    const [mRes, fRes] = await Promise.all([mQ, fQ]);
    mendingBatches = mRes.data || [];
    finalBatches = fRes.data || [];
  }

  const keyOf = (mc: any, pot: any, pcs: any) =>
    `${String(mc || "").toUpperCase()}#${Number(pot || 0)}#${Number(pcs || 1)}`;

  const mendingMap = new Map<string, any>();
  for (const m of mendingBatches) {
    mendingMap.set(keyOf(m.nomor_mc, m.potongan_ke, m.pcs_index), m);
  }
  const finalMap = new Map<string, any>();
  for (const f of finalBatches) {
    finalMap.set(keyOf(f.nomor_mc, f.potongan_ke, f.pcs_index), f);
  }

  const combined = batches.map((q: any) => {
    const k = keyOf(q.nomor_mc, q.potongan_ke, q.pcs_index);
    const m = mendingMap.get(k);
    const f = finalMap.get(k);

    const status = f
      ? "completed"
      : m
      ? "pending_final"
      : "pending_mending";

    const inspectors = [q.petugas_inspeksi, q.petugas_inspeksi_2, q.petugas_inspeksi_3]
      .filter(Boolean)
      .map((s) => String(s).trim());

    const finalInspectors = f
      ? [f.petugas_final, f.petugas_final_2, f.petugas_final_3]
          .filter(Boolean)
          .map((s) => String(s).trim())
      : [];

    return {
      nomor_mc: String(q.nomor_mc || "").toUpperCase(),
      design_id: q.design_id || "-",
      potongan_ke: Number(q.potongan_ke || 0),
      pcs_index: Number(q.pcs_index || 1),
      stage_status: status,
      berat_kain_kg: Number(f?.berat_kain ?? q.berat_kain ?? 0) || null,
      qc_inspect: {
        date: q.tanggal_inspeksi,
        petugas: inspectors,
        ceklis: Number(q.inspeksi_ceklis || 0),
        silang: Number(q.inspeksi_silang || 0),
        duration: formatDurationSmart(q.elapsed_seconds),
      },
      mending: m
        ? {
            date: m.tanggal_mending,
            petugas: m.petugas_mending,
            total_panel: Number(m.total_panel || 0),
            grade_a: Number(m.mending_grade_a || 0),
            grade_b: Number(m.mending_grade_b || 0),
            grade_bs: Number(m.mending_grade_bs || 0),
            duration: formatDurationSmart(m.elapsed_seconds),
          }
        : null,
      final_inspection: f
        ? {
            date: f.tanggal_final,
            petugas: finalInspectors,
            total_panel: Number(f.total_panel || 0),
            grade_a: Number(f.final_grade_a || 0),
            grade_b: Number(f.final_grade_b || 0),
            grade_bs: Number(f.final_grade_bs || 0),
            duration: formatDurationSmart(f.elapsed_seconds),
          }
        : null,
    };
  });

  const filtered =
    stageStatus === "all"
      ? combined
      : combined.filter((row) => row.stage_status === stageStatus);

  return {
    period: { date_from: dateFrom, date_to: dateTo },
    filters: { machine: args.machine || "ALL", stage_status: stageStatus },
    summary: {
      total_qc_batches: combined.length,
      pending_mending: combined.filter((r) => r.stage_status === "pending_mending").length,
      pending_final: combined.filter((r) => r.stage_status === "pending_final").length,
      completed_final: combined.filter((r) => r.stage_status === "completed").length,
      returned_rows: Math.min(filtered.length, limit),
    },
    batches: filtered.slice(0, limit),
  };
}

// ============================================================================
// TOOL 6: get_shift_monthly_summary
// ============================================================================
const shiftMonthlySchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2020).max(2100),
  shift_group: z.enum(["ALL", "A", "B", "C"]).optional(),
  machine: z.string().max(20).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

async function executeShiftMonthlySummary(rawArgs: Record<string, unknown>) {
  const args = shiftMonthlySchema.parse(rawArgs);
  const { month, year } = args;
  const targetGroup = args.shift_group || "ALL";
  const limit = clampLimit(args.limit, 15, 50);

  const mStr = String(month).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  const startDate = `${year}-${mStr}-01`;
  const endDate = `${year}-${mStr}-${String(lastDay).padStart(2, "0")}`;

  const [configMap, headers] = await Promise.all([
    fetchMachineConfigMap(),
    fetchProductionHeadersForWindow({
      startDate,
      endDate,
      machine: args.machine,
      maxRows: 12000,
    }),
  ]);

  type GroupSummary = {
    group: string;
    active_days: Set<string>;
    operators: Set<string>;
    machines: Set<string>;
    panel_valid: number;
    panel_bs: number;
    meter_output: number;
    defects_panel: number;
    defects_meter: number;
    downtime_seconds: number;
    grade_a: number;
    grade_b: number;
    grade_bs: number;
  };

  const groupMap = new Map<string, GroupSummary>();
  const opOutputMap = new Map<string, { group: string; panel: number; meter: number; defects: number }>();

  for (const h of headers) {
    const grp = resolveGroupName(h);
    if (targetGroup !== "ALL" && grp !== targetGroup) continue;

    if (!groupMap.has(grp)) {
      groupMap.set(grp, {
        group: grp,
        active_days: new Set(),
        operators: new Set(),
        machines: new Set(),
        panel_valid: 0,
        panel_bs: 0,
        meter_output: 0,
        defects_panel: 0,
        defects_meter: 0,
        downtime_seconds: 0,
        grade_a: 0,
        grade_b: 0,
        grade_bs: 0,
      });
    }

    const gAgg = groupMap.get(grp)!;
    const mc = String(h.nomor_mc || "UNKNOWN").toUpperCase().trim();
    const isMeter = isMeterMachine(mc, configMap, h.total_produksi_meter);
    const opName = resolveOperatorName(h);

    gAgg.active_days.add(resolveOperationalDate(h));
    gAgg.operators.add(opName);
    gAgg.machines.add(mc);
    gAgg.downtime_seconds += Math.max(0, Number(h.total_downtime_detik || 0));

    const opKey = `${grp}::${opName}`;
    if (!opOutputMap.has(opKey)) {
      opOutputMap.set(opKey, { group: grp, panel: 0, meter: 0, defects: 0 });
    }
    const opAgg = opOutputMap.get(opKey)!;

    const details = Array.isArray(h.production_details)
      ? h.production_details.filter((d: any) => !d.is_deleted)
      : [];

    if (isMeter) {
      const mVal = Math.max(0, Number(h.total_produksi_meter || 0));
      gAgg.meter_output += mVal;
      opAgg.meter += mVal;
      for (const d of details) {
        if (isDetailDefect(d, h)) {
          const dLen = getDefectMeterLength(d);
          gAgg.defects_meter += dLen;
          opAgg.defects += dLen;
        }
        const grade = classifyDetailGrade(d);
        if (grade === "GRADE A") gAgg.grade_a += 1;
        else if (grade === "GRADE B") gAgg.grade_b += 1;
        else if (grade === "BS") gAgg.grade_bs += 1;
      }
    } else if (!isDummyDowntimeHeader(h)) {
      if (isBsAwalAkhir(h)) {
        gAgg.panel_bs += Math.max(1, details.length || Number(h.pcs || 1));
      } else if (details.length > 0) {
        for (const d of details) {
          const qty = Number(d.jml_hasil_produksi || 0) || 1;
          if (isBsAwalAkhir({ ...d, panel_no: h.panel_no })) {
            gAgg.panel_bs += qty;
          } else {
            gAgg.panel_valid += qty;
            opAgg.panel += qty;
            if (isDetailDefect(d, h)) {
              gAgg.defects_panel += 1;
              opAgg.defects += 1;
            }
          }
          const grade = classifyDetailGrade(d);
          if (grade === "GRADE A") gAgg.grade_a += 1;
          else if (grade === "GRADE B") gAgg.grade_b += 1;
          else if (grade === "BS") gAgg.grade_bs += 1;
        }
      } else {
        const qty = Math.max(1, Number(h.pcs || 1));
        gAgg.panel_valid += qty;
        opAgg.panel += qty;
      }
    }
  }

  const groups = Array.from(groupMap.values())
    .sort((a, b) => a.group.localeCompare(b.group))
    .map((g) => {
      const graded = g.grade_a + g.grade_b + g.grade_bs;
      return {
        shift_group: g.group,
        active_days: g.active_days.size,
        operators_count: g.operators.size,
        machines_count: g.machines.size,
        panel_valid: g.panel_valid,
        panel_bs: g.panel_bs,
        meter_output: round2(g.meter_output),
        defects_panel: g.defects_panel,
        defects_meter: round2(g.defects_meter),
        panel_defect_rate_pct:
          g.panel_valid > 0 ? round2((g.defects_panel / g.panel_valid) * 100) : 0,
        meter_defect_rate_pct:
          g.meter_output > 0 ? round2((g.defects_meter / g.meter_output) * 100) : 0,
        quality_score_grade_a_pct:
          graded > 0 ? round2((g.grade_a / graded) * 100) : null,
        downtime_seconds: g.downtime_seconds,
        downtime_formatted: formatDurationSmart(g.downtime_seconds),
      };
    });

  const top_operators = Array.from(opOutputMap.entries())
    .map(([key, v]) => ({
      operator_name: key.split("::")[1],
      shift_group: v.group,
      panel_output: v.panel,
      meter_output: round2(v.meter),
      defects: round2(v.defects),
    }))
    .sort((a, b) => b.panel_output + b.meter_output - (a.panel_output + a.meter_output))
    .slice(0, limit);

  return {
    period: { month, year, start_date: startDate, end_date: endDate },
    filters: { shift_group: targetGroup, machine: args.machine || "ALL" },
    groups,
    top_operators,
  };
}

// ============================================================================
// TOOL 7: get_factory_master_overview
// ============================================================================
const masterOverviewSchema = z.object({
  section: z.enum(["all", "machines", "operators", "designs", "plans"]).optional(),
  search: z.string().max(80).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

async function executeFactoryMasterOverview(rawArgs: Record<string, unknown>) {
  const args = masterOverviewSchema.parse(rawArgs);
  const section = args.section || "all";
  const search = args.search?.trim().toLowerCase();
  const limit = clampLimit(args.limit, 50, 100);
  const supabase = getMcpReadOnlySupabase();

  const result: Record<string, unknown> = {
    current_operational_date: getShiftDate(new Date()),
    current_shift: getShiftName(new Date()),
    shift_rules: {
      shift_1: "07:10 - 15:10 WIB",
      shift_2: "15:10 - 23:10 WIB",
      shift_3: "23:10 - 07:10 WIB (melewati tengah malam, masuk tanggal operasional sebelumnya)",
    },
  };

  if (section === "all" || section === "machines") {
    const { data } = await supabase
      .from("machine_configs")
      .select("nomor_mc, input_type, default_pcs")
      .in("input_type", ["PANEL", "METER", "METERAN"])
      .order("nomor_mc", { ascending: true })
      .limit(200);
    let rows = (data || []).filter((r: any) => {
      const mc = String(r.nomor_mc || "").trim();
      return mc.length > 0 && !mc.includes(":") && !mc.includes("_");
    });
    if (search) {
      rows = rows.filter((r: any) =>
        String(r.nomor_mc || "").toLowerCase().includes(search)
      );
    }
    result.machines = rows.slice(0, limit);
  }

  if (section === "all" || section === "operators") {
    let q = supabase
      .from("operators")
      .select("id, nama_operator, shift")
      .order("nama_operator", { ascending: true })
      .limit(limit);
    if (search) {
      q = q.ilike("nama_operator", `%${search}%`);
    }
    const { data } = await q;
    result.operators = data || [];
  }

  if (section === "all" || section === "designs") {
    let q = supabase
      .from("designs")
      .select("id, nama_design")
      .order("nama_design", { ascending: true })
      .limit(limit);
    if (search) {
      q = q.ilike("nama_design", `%${search}%`);
    }
    const { data } = await q;
    result.designs = data || [];
  }

  if (section === "all" || section === "plans") {
    let q = supabase
      .from("production_plans")
      .select(
        "nomor_mc, potongan_ke, design_id, pcs_count, rpm, course, pick, no_order_barang, updated_at"
      )
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (search) {
      q = q.or(`nomor_mc.ilike.%${search}%,design_id.ilike.%${search}%`);
    }
    const { data } = await q;
    result.production_plans = data || [];
  }

  return result;
}

// ============================================================================
// REGISTRY OF ALL READ-ONLY MCP TOOLS
// ============================================================================
export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "get_daily_machine_report",
    description:
      "Laporan harian produksi per mesin untuk satu tanggal operasional pabrik (aturan cut-off 07:10 WIB - 07:10 WIB). Menampilkan output panel/meter, panel BS, jumlah cacat, defect rate %, downtime, desain aktif, potongan kain, serta breakdown per grup (A, B, C) dan operator.",
    inputSchema: {
      type: "object",
      properties: {
        date: {
          type: "string",
          description:
            "Tanggal operasional format YYYY-MM-DD (default: hari operasional aktif saat ini).",
        },
        machine: {
          type: "string",
          description: "Filter kode mesin spesifik, misal 'R1', 'R11', 'T2A' (opsional).",
        },
        shift_group: {
          type: "string",
          enum: ["A", "B", "C"],
          description: "Filter grup shift tertentu: A, B, atau C (opsional).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          default: 30,
          description: "Batas maksimal jumlah mesin yang dikembalikan (default 30, maks 100).",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    execute: executeDailyMachineReport,
  },
  {
    name: "get_monthly_machine_report",
    description:
      "Laporan bulanan mesin pabrik DJI. Jika parameter `machine` diisi, mengembalikan rincian harian (tanggal 1-31) per grup A/B/C untuk mesin tersebut. Jika `machine` kosong, mengembalikan rekap perbandingan seluruh mesin dalam bulan tersebut. Mengikuti aturan pabrik: produksi bulanan tidak menyertakan panel BS, dan cacat mesin meteran dibagi jumlah PCS mesin dengan pembulatan standar.",
    inputSchema: {
      type: "object",
      properties: {
        month: {
          type: "integer",
          minimum: 1,
          maximum: 12,
          description: "Bulan laporan (1-12).",
        },
        year: {
          type: "integer",
          minimum: 2020,
          maximum: 2100,
          description: "Tahun laporan (misal 2026).",
        },
        machine: {
          type: "string",
          description:
            "Kode mesin spesifik untuk rincian harian (misal 'R1', 'R11'). Kosongkan untuk rekap semua mesin.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 31,
          description: "Batas maksimal baris harian/mesin yang dikembalikan (default 31, maks 50).",
        },
      },
      required: ["month", "year"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    execute: executeMonthlyMachineReport,
  },
  {
    name: "get_operator_daily_performance",
    description:
      "Melihat hasil kerja masing-masing operator pada satu hari operasional tertentu (atau rentang maksimal 31 hari). Menampilkan output panel/meter, panel BS, jumlah cacat, defect rate %, downtime, mesin yang dioperasikan, grup/shift, serta distribusi grade (A, B, BS).",
    inputSchema: {
      type: "object",
      properties: {
        date: {
          type: "string",
          description: "Tanggal awal operasional format YYYY-MM-DD (default: hari ini).",
        },
        end_date: {
          type: "string",
          description:
            "Tanggal akhir operasional format YYYY-MM-DD untuk rentang periode maks 31 hari (opsional, default sama dengan date).",
        },
        operator_name: {
          type: "string",
          description: "Filter nama operator (pencarian sebagian, case-insensitive, opsional).",
        },
        machine: {
          type: "string",
          description: "Filter kode mesin tertentu (opsional).",
        },
        shift_group: {
          type: "string",
          enum: ["A", "B", "C"],
          description: "Filter grup shift A, B, atau C (opsional).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          default: 30,
          description: "Batas maksimal jumlah operator yang dikembalikan (default 30, maks 100).",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    execute: executeOperatorDailyPerformance,
  },
  {
    name: "get_downtime_and_problem_analytics",
    description:
      "Analisis Pareto downtime dan penyebab mesin berhenti berdasarkan kategori masalah (A-G) dalam rentang tanggal (default 7 hari terakhir, maks 90 hari). Menampilkan total jam berhenti, breakdown per kategori, top detail masalah, dan top mesin dengan downtime tertinggi.",
    inputSchema: {
      type: "object",
      properties: {
        start_date: {
          type: "string",
          description: "Tanggal awal YYYY-MM-DD (default: 7 hari terakhir).",
        },
        end_date: {
          type: "string",
          description: "Tanggal akhir YYYY-MM-DD (default: hari operasional aktif).",
        },
        machine: {
          type: "string",
          description: "Filter kode mesin tertentu (opsional).",
        },
        category: {
          type: "string",
          enum: ["A", "B", "C", "D", "E", "F", "G"],
          description:
            "Filter kode kategori masalah: A (Benang Timbul/Putus), B (Jarum/Jacquard), C (Loading/Desain), D (Benang Dasar), E (Elektrik/Servo), F (Mekanik), G (Lain-lain).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 20,
          description: "Batas maksimal top masalah & top mesin yang dikembalikan (default 20, maks 50).",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    execute: executeDowntimeAndProblemAnalytics,
  },
  {
    name: "get_qc_mending_inspection_report",
    description:
      "Laporan progres dan hasil QC Inspect, Mending, dan Final Inspection per potongan kain. Menampilkan status tahap (pending_mending, pending_final, completed), hasil grade A/B/BS, berat kain, petugas, dan durasi pengerjaan.",
    inputSchema: {
      type: "object",
      properties: {
        date_from: {
          type: "string",
          description: "Tanggal awal inspeksi QC format YYYY-MM-DD (default: 7 hari terakhir).",
        },
        date_to: {
          type: "string",
          description: "Tanggal akhir inspeksi QC format YYYY-MM-DD (default: hari ini).",
        },
        machine: {
          type: "string",
          description: "Filter kode mesin tertentu (opsional).",
        },
        stage_status: {
          type: "string",
          enum: ["all", "pending_mending", "pending_final", "completed"],
          default: "all",
          description: "Filter status tahap QC/Mending/Final (default: all).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          default: 30,
          description: "Batas maksimal batch yang dikembalikan (default 30, maks 100).",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    execute: executeQcMendingReport,
  },
  {
    name: "get_shift_monthly_summary",
    description:
      "Ringkasan perbandingan performa Grup/Shift (A, B, C) dalam 1 bulan: total output panel & meter, defect rate %, quality score (% Grade A), total downtime, serta daftar top operator pada periode tersebut.",
    inputSchema: {
      type: "object",
      properties: {
        month: {
          type: "integer",
          minimum: 1,
          maximum: 12,
          description: "Bulan laporan (1-12).",
        },
        year: {
          type: "integer",
          minimum: 2020,
          maximum: 2100,
          description: "Tahun laporan (misal 2026).",
        },
        shift_group: {
          type: "string",
          enum: ["ALL", "A", "B", "C"],
          default: "ALL",
          description: "Filter grup shift tertentu atau ALL untuk membandingkan semua grup.",
        },
        machine: {
          type: "string",
          description: "Filter kode mesin tertentu (opsional).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 15,
          description: "Batas maksimal top operator yang dikembalikan (default 15, maks 50).",
        },
      },
      required: ["month", "year"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    execute: executeShiftMonthlySummary,
  },
  {
    name: "get_factory_master_overview",
    description:
      "Mengambil data master referensi pabrik DJI (daftar mesin beserta tipe PANEL/METERAN & default PCS, daftar operator aktif & shift-nya, daftar desain, dan rencana produksi aktif) serta tanggal & shift operasional saat ini.",
    inputSchema: {
      type: "object",
      properties: {
        section: {
          type: "string",
          enum: ["all", "machines", "operators", "designs", "plans"],
          default: "all",
          description: "Bagian master data yang ingin diambil (default: all).",
        },
        search: {
          type: "string",
          description: "Kata kunci pencarian opsional untuk memfilter mesin, operator, atau desain.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          default: 50,
          description: "Batas maksimal item per bagian (default 50, maks 100).",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    execute: executeFactoryMasterOverview,
  },
];

export const MCP_TOOL_MAP = new Map<string, McpToolDefinition>(
  MCP_TOOLS.map((t) => [t.name, t])
);
