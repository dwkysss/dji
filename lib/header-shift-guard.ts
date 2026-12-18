import {
  getShiftBoundarySegments,
  getShiftDate,
  getShiftName,
  normalizeGroupName,
} from "@/lib/shift-utils";

export const HEADER_SHIFT_META_KEY = "dji_header_shift_meta";

/** Masa tenggang setelah jam pergantian shift (10 menit: 07:20, 15:20, 23:20 WIB) sebelum header dibuka otomatis. */
export const AUTO_SHIFT_GRACE_MS = 10 * 60 * 1000;

export interface HeaderShiftMeta {
  slotKey: string;
  groupName: "A" | "B" | "C";
  confirmedAt: number;
  pendingOperatorSelection?: boolean;
}

/** Mengembalikan identitas slot shift operasional saat ini, misalnya "2026-12-18::Shift 2". */
export function getCurrentShiftSlotKey(nowMs: number = Date.now()): string {
  return `${getShiftDate(nowMs)}::${getShiftName(nowMs)}`;
}

/**
 * Mengembalikan slot shift acuan setelah dikurangi masa tenggang 10 menit.
 * Contoh: pukul 15:15 masih terhitung slot Shift 1 (memberi waktu serah terima),
 * baru terhitung masuk Shift 2 tepat pukul 15:20 WIB.
 */
export function getGraceAdjustedShiftSlotKey(
  nowMs: number = Date.now(),
  graceMs: number = AUTO_SHIFT_GRACE_MS
): string {
  return getCurrentShiftSlotKey(nowMs - graceMs);
}

/**
 * Menghitung grup shift tujuan ketika waktu telah melewati satu atau lebih batas shift (07:10 / 15:10 / 23:10 WIB)
 * sejak konfirmasi terakhir, mengikuti rotasi siklik A -> B -> C -> A.
 */
export function computeTargetGroupAfterCrossedShifts(
  previousConfirmedAt: number,
  baseGroup: string,
  nowMs: number = Date.now()
): "A" | "B" | "C" {
  const normBase = normalizeGroupName(baseGroup) || "A";
  const safeStart = Math.min(previousConfirmedAt, nowMs);
  const segments = getShiftBoundarySegments(safeStart, nowMs, normBase);
  if (segments.length === 0) return normBase;
  return segments[segments.length - 1].shiftGroup;
}

export function readHeaderShiftMeta(): HeaderShiftMeta | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(HEADER_SHIFT_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.slotKey || !parsed?.confirmedAt) return null;
    return {
      slotKey: String(parsed.slotKey),
      groupName: normalizeGroupName(parsed.groupName) || "A",
      confirmedAt: Number(parsed.confirmedAt),
      pendingOperatorSelection: Boolean(parsed.pendingOperatorSelection),
    };
  } catch {
    return null;
  }
}

export function writeHeaderShiftMeta(meta: HeaderShiftMeta): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(HEADER_SHIFT_META_KEY, JSON.stringify(meta));
  } catch {}
}

/** Menandai bahwa header grup + operator untuk slot shift aktif sudah dikonfirmasi. */
export function confirmHeaderShiftSlot(groupName: string, nowMs: number = Date.now()): void {
  const normGroup = normalizeGroupName(groupName) || "A";
  writeHeaderShiftMeta({
    slotKey: getCurrentShiftSlotKey(nowMs),
    groupName: normGroup,
    confirmedAt: nowMs,
    pendingOperatorSelection: false,
  });
}

/** Menghapus identitas operator aktif dari storage lokal saat terjadi pergantian shift otomatis. */
export function clearStoredOperatorForShiftTransition(
  nextGroupId: string,
  draftStorageKey?: string
): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem("dji_active_operator_id");
    localStorage.removeItem("dji_active_operator_name");

    const rawHeader = localStorage.getItem("dji_form_header");
    if (rawHeader) {
      const parsedHeader = JSON.parse(rawHeader);
      parsedHeader.groupId = nextGroupId;
      parsedHeader.operatorId = "";
      parsedHeader.operatorName = "";
      localStorage.setItem("dji_form_header", JSON.stringify(parsedHeader));
    }

    if (draftStorageKey) {
      const rawDraft = localStorage.getItem(draftStorageKey);
      if (rawDraft) {
        const parsedDraft = JSON.parse(rawDraft);
        parsedDraft.groupId = nextGroupId;
        parsedDraft.operatorId = "";
        localStorage.setItem(draftStorageKey, JSON.stringify(parsedDraft));
      }
    }
  } catch {}
}
