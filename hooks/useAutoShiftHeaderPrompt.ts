import { useCallback, useEffect, useRef } from "react";
import { UseFormSetValue } from "react-hook-form";
import {
  AUTO_SHIFT_GRACE_MS,
  clearStoredOperatorForShiftTransition,
  computeTargetGroupAfterCrossedShifts,
  confirmHeaderShiftSlot,
  getCurrentShiftSlotKey,
  getGraceAdjustedShiftSlotKey,
  readHeaderShiftMeta,
  writeHeaderShiftMeta,
} from "@/lib/header-shift-guard";
import { getShiftDate, normalizeGroupName } from "@/lib/shift-utils";
import { playShiftBeepOnce, registerShiftAudioUnlock } from "@/lib/shift-alert-sound";

interface GroupItem {
  id: string | number;
  name: string;
}

interface UseAutoShiftHeaderPromptOptions {
  isEdit?: boolean;
  groups: GroupItem[];
  currentGroupId: string;
  currentGroupName: string;
  currentOperatorId: string;
  draftStorageKey: string;
  setValue: UseFormSetValue<any>;
  onTriggerShiftPrompt: () => void;
}

/**
 * Memantau pergantian batas shift + masa tenggang 10 menit (07:20 / 15:20 / 23:20 WIB).
 * Jika sudah lewat >10 menit dari pergantian shift dan header belum diperbarui:
 * 1. Grup otomatis digeser ke grup berikutnya (A -> B -> C -> A).
 * 2. Nama operator dikosongkan agar tidak memakai nama shift sebelumnya.
 * 3. Modal Konfigurasi Header langsung dibuka & menyorot pilihan Nama Operator.
 */
export function useAutoShiftHeaderPrompt({
  isEdit,
  groups,
  currentGroupId,
  currentGroupName,
  currentOperatorId,
  draftStorageKey,
  setValue,
  onTriggerShiftPrompt,
}: UseAutoShiftHeaderPromptOptions) {
  const promptedInSessionSlotRef = useRef<string | null>(null);
  const latestStateRef = useRef({
    groups,
    currentGroupId,
    currentGroupName,
    currentOperatorId,
    onTriggerShiftPrompt,
  });

  latestStateRef.current = {
    groups,
    currentGroupId,
    currentGroupName,
    currentOperatorId,
    onTriggerShiftPrompt,
  };

  const evaluateShiftTransition = useCallback(() => {
    if (isEdit || typeof window === "undefined") return;

    const {
      groups: curGroups,
      currentGroupId: curGrpId,
      currentGroupName: curGrpName,
      currentOperatorId: curOpId,
      onTriggerShiftPrompt: triggerPrompt,
    } = latestStateRef.current;

    if (!curGroups || curGroups.length === 0) return;

    const nowMs = Date.now();
    const graceNowMs = nowMs - AUTO_SHIFT_GRACE_MS;
    const effectiveSlotKey = getGraceAdjustedShiftSlotKey(nowMs);
    const meta = readHeaderShiftMeta();

    // Seed metadata awal jika tablet belum pernah menyimpan penanda shift sebelumnya
    if (!meta) {
      let inferredPrevTime: number | null = null;
      let inferredGroupName = curGrpName;
      try {
        const rawHeader = localStorage.getItem("dji_form_header");
        if (rawHeader) {
          const parsedHeader = JSON.parse(rawHeader);
          if (parsedHeader?.groupId) {
            const matchedGrp = curGroups.find((g) => String(g.id) === String(parsedHeader.groupId));
            if (matchedGrp?.name) inferredGroupName = normalizeGroupName(matchedGrp.name) || inferredGroupName;
          }
          const savedAtMs = Number(parsedHeader?.savedAt);
          if (savedAtMs && savedAtMs < graceNowMs && getCurrentShiftSlotKey(savedAtMs) !== effectiveSlotKey) {
            inferredPrevTime = savedAtMs;
          }
        }
        if (!inferredPrevTime) {
          const rawDraft = localStorage.getItem(draftStorageKey);
          if (rawDraft) {
            const parsedDraft = JSON.parse(rawDraft);
            if (parsedDraft?.groupId) {
              const matchedGrp = curGroups.find((g) => String(g.id) === String(parsedDraft.groupId));
              if (matchedGrp?.name) inferredGroupName = normalizeGroupName(matchedGrp.name) || inferredGroupName;
            }
            if (parsedDraft?.tanggalProduksi && parsedDraft.tanggalProduksi < getShiftDate(graceNowMs)) {
              const dt = new Date(`${parsedDraft.tanggalProduksi}T12:00:00+07:00`).getTime();
              if (!isNaN(dt)) inferredPrevTime = dt;
            }
          }
        }
      } catch {}

      if (!inferredPrevTime) {
        if (curOpId) {
          confirmHeaderShiftSlot(inferredGroupName, nowMs);
        }
        return;
      }

      const nextGroup = computeTargetGroupAfterCrossedShifts(inferredPrevTime, inferredGroupName, nowMs);
      const nextGroupObj = curGroups.find((g) => normalizeGroupName(g.name) === nextGroup);
      const nextGroupId = nextGroupObj ? String(nextGroupObj.id) : curGrpId;

      if (nextGroupObj && String(nextGroupObj.id) !== String(curGrpId)) {
        setValue("groupId", nextGroupId, { shouldDirty: true, shouldValidate: true });
      }
      setValue("operatorId", "", { shouldDirty: true, shouldValidate: false });
      clearStoredOperatorForShiftTransition(nextGroupId, draftStorageKey);
      writeHeaderShiftMeta({
        slotKey: effectiveSlotKey,
        groupName: nextGroup,
        confirmedAt: nowMs,
        pendingOperatorSelection: true,
      });
      promptedInSessionSlotRef.current = effectiveSlotKey;
      void playShiftBeepOnce();
      triggerPrompt();
      return;
    }

    // Kasus 1: Sudah lewat >10 menit dari batas shift sejak konfirmasi/pembaruan terakhir
    // (pastikan juga confirmedAt memang sebelum waktu efektif agar pembaruan di masa tenggang tidak terpicu ulang)
    if (meta.slotKey !== effectiveSlotKey && meta.confirmedAt < graceNowMs) {
      const baseGroup = meta.groupName || normalizeGroupName(curGrpName) || "A";
      const nextGroup = computeTargetGroupAfterCrossedShifts(meta.confirmedAt, baseGroup, nowMs);
      const nextGroupObj = curGroups.find((g) => normalizeGroupName(g.name) === nextGroup);
      const nextGroupId = nextGroupObj ? String(nextGroupObj.id) : curGrpId;

      if (nextGroupObj && String(nextGroupObj.id) !== String(curGrpId)) {
        setValue("groupId", nextGroupId, { shouldDirty: true, shouldValidate: true });
      }
      setValue("operatorId", "", { shouldDirty: true, shouldValidate: false });
      clearStoredOperatorForShiftTransition(nextGroupId, draftStorageKey);

      writeHeaderShiftMeta({
        slotKey: effectiveSlotKey,
        groupName: nextGroup,
        confirmedAt: nowMs,
        pendingOperatorSelection: true,
      });
      promptedInSessionSlotRef.current = effectiveSlotKey;
      void playShiftBeepOnce();
      triggerPrompt();
      return;
    }

    // Kasus 2: Masih di slot shift baru & operator belum sempat dipilih (misal halaman di-refresh sebelum pilih nama)
    if (meta.pendingOperatorSelection && !curOpId && promptedInSessionSlotRef.current !== effectiveSlotKey) {
      const targetGroupObj = curGroups.find((g) => normalizeGroupName(g.name) === meta.groupName);
      if (targetGroupObj && String(targetGroupObj.id) !== String(curGrpId)) {
        setValue("groupId", String(targetGroupObj.id), { shouldDirty: true, shouldValidate: true });
      }
      promptedInSessionSlotRef.current = effectiveSlotKey;
      void playShiftBeepOnce();
      triggerPrompt();
    }
  }, [isEdit, draftStorageKey, setValue]);

  // Evaluasi saat mount (setelah hydration form selesai), berkala tiap 10 detik, dan saat tab kembali aktif
  useEffect(() => {
    if (isEdit) return;
    const cleanupAudioUnlock = registerShiftAudioUnlock();
    evaluateShiftTransition();

    const interval = setInterval(evaluateShiftTransition, 10_000);
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        evaluateShiftTransition();
      }
    };
    window.addEventListener("focus", evaluateShiftTransition);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    return () => {
      cleanupAudioUnlock();
      clearInterval(interval);
      window.removeEventListener("focus", evaluateShiftTransition);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [isEdit, evaluateShiftTransition]);

  const confirmCurrentShiftSelection = useCallback((groupName: string) => {
    if (isEdit) return;
    promptedInSessionSlotRef.current = null;
    confirmHeaderShiftSlot(groupName);
  }, [isEdit]);

  return {
    confirmCurrentShiftSelection,
    evaluateShiftTransition,
  };
}
