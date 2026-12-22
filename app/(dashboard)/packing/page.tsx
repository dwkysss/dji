"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  getAvailablePackingQueue,
  saveBatchPackingSession,
  getPackingHistory,
  deletePackingBatch,
  deletePackingSession,
  PackingQueueItem,
  PackingBatchRecord,
} from "@/actions/packing-actions";
import {
  Package,
  Search,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Play,
  Pause,
  RotateCcw,
  User,
  Calendar,
  Cpu,
  Scissors,
  History,
  Timer,
  Trash2,
  Check,
  X,
  ListChecks,
  Boxes,
  CheckCheck,
  ChevronDown,
  Users,
  FileText,
  RefreshCw,
  QrCode,
  Truck,
  Plus,
} from "lucide-react";
import { REGISTERED_MACHINES } from "@/lib/constants";
import { getShiftDate, getJakartaDateTimeString } from "@/lib/shift-utils";
import QrScannerModal, {
  ParsedDjiQr,
  QrScanFeedback,
} from "@/components/modals/QrScannerModal";
import { playShiftBeepOnce, registerShiftAudioUnlock } from "@/lib/shift-alert-sound";

// Daftar petugas packing standar pabrik
const QC_INSPECTOR_NAMES = [
  "Nurdin",
  "Hendra",
  "Taufik",
  "Oting",
  "Andri",
  "Atin",
];

const PACKING_DRAFT_STORAGE_KEY = "dji_packing_active_session_v1";

interface PersistedPackingDraft {
  running: boolean;
  startedAtMs: number | null;
  accumulatedSec: number;
  startTime: string;
  finishTime: string;
  petugasList?: string[];
  petugas1?: string;
  petugas2?: string;
  keterangan: string;
  selectedIds: number[];
}

interface PackingSessionGroup {
  sessionKey: string;
  sessionId: string | null;
  tanggal_packing: string;
  start_packing: string;
  finish_packing: string;
  elapsed_seconds: number;
  petugas_packing: string;
  petugas_packing_2?: string | null;
  keterangan_packing?: string | null;
  created_at: string;
  items: PackingBatchRecord[];
  machines: string[];
  totalBeratKg: number;
  totalPanelCount: number;
  totalMeterCount: number;
}

type DeleteTarget =
  | { mode: "single"; record: PackingBatchRecord }
  | { mode: "session"; session: PackingSessionGroup };

// Format detik ke HH:MM:SS
const formatDuration = (totalSeconds: number) => {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
};

// Format durasi ramah dibaca
const formatHumanDuration = (totalSeconds: number) => {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  if (safe < 60) return `${safe} dtk`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins < 60) {
    return secs > 0 ? `${mins}m ${secs}d` : `${mins} mnt`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}j ${remMins}m` : `${hrs} jam`;
};

// Ambil jam WIB saat ini dalam format HH:mm
const getCurrentWibHHMM = () => {
  return getJakartaDateTimeString(new Date()).slice(11, 16);
};

// Hitung selisih detik dari input jam manual HH:mm (mendukung pergantian tengah malam)
const computeSecondsFromHHMM = (startStr: string, finishStr: string): number => {
  if (!startStr || !finishStr) return 0;
  const [sh, sm] = startStr.split(":").map(Number);
  const [fh, fm] = finishStr.split(":").map(Number);
  if ([sh, sm, fh, fm].some((n) => Number.isNaN(n))) return 0;
  let diffMin = fh * 60 + fm - (sh * 60 + sm);
  if (diffMin < 0) diffMin += 24 * 60;
  return Math.max(0, diffMin * 60);
};

export default function PackingPage() {
  const { user } = useAuth();
  const canDeletePacking = ["admin", "superadmin", "manager", "kepala_shift"].includes(
    (user?.role || "").toLowerCase()
  );

  // Navigasi tab
  const [activeTab, setActiveTab] = useState<"queue" | "history">("queue");

  // Data antrian & riwayat
  const [queueItems, setQueueItems] = useState<PackingQueueItem[]>([]);
  const [isLoadingQueue, setIsLoadingQueue] = useState(true);
  const [readyToShipCount, setReadyToShipCount] = useState<number>(0);
  const [historyItems, setHistoryItems] = useState<PackingBatchRecord[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  // Filter antrian
  const [queueSearch, setQueueSearch] = useState("");
  const [filterMesin, setFilterMesin] = useState("");

  // Filter riwayat
  const [historyFilters, setHistoryFilters] = useState({
    tanggal: "",
    nomor_mc: "",
    potongan_ke: "",
    petugas: "",
  });

  // ==================== STOPWATCH BERBASIS TIMESTAMP ====================
  const [startTime, setStartTime] = useState<string>("");
  const [finishTime, setFinishTime] = useState<string>("");
  const [timerRunning, setTimerRunning] = useState(false);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [accumulatedSec, setAccumulatedSec] = useState<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  // ==================== PETUGAS & CATATAN ====================
  const [petugasList, setPetugasList] = useState<string[]>([]);
  const [customPetugasInput, setCustomPetugasInput] = useState<string>("");
  const [keterangan, setKeterangan] = useState<string>("");
  const hasInitializedPetugasRef = useRef(false);

  // ==================== SELEKSI POTONGAN & SCAN BARCODE ====================
  const [selectedQueueIds, setSelectedQueueIds] = useState<Set<number>>(new Set());
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);
  const [recentlyScannedId, setRecentlyScannedId] = useState<number | null>(null);

  // ==================== MODAL & NOTIFIKASI UI ====================
  const [isSummaryModalOpen, setIsSummaryModalOpen] = useState(false);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Expand/collapse sesi & konfirmasi hapus pada riwayat
  const [expandedSessionKeys, setExpandedSessionKeys] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const hasHydratedDraftRef = useRef(false);
  const toastTimerRef = useRef<NodeJS.Timeout | null>(null);

  const showToast = useCallback((type: "success" | "error", message: string) => {
    setToast({ type, message });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }, []);

  // Pulihkan sesi stopwatch & seleksi dari localStorage saat mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PACKING_DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedPackingDraft>;
        const acc = Math.max(0, Number(parsed.accumulatedSec) || 0);
        const running = Boolean(parsed.running && parsed.startedAtMs);
        const startMs = running ? Number(parsed.startedAtMs) : null;

        setAccumulatedSec(acc);
        setStartedAtMs(startMs);
        setTimerRunning(running);
        setStartTime(parsed.startTime || "");
        setFinishTime(parsed.finishTime || "");
        if (Array.isArray(parsed.petugasList) && parsed.petugasList.length > 0) {
          hasInitializedPetugasRef.current = true;
          setPetugasList(
            Array.from(
              new Set(parsed.petugasList.map((n) => String(n || "").trim()).filter(Boolean))
            )
          );
        } else {
          const legacyList = [parsed.petugas1, parsed.petugas2]
            .map((n) => String(n || "").trim())
            .filter(Boolean);
          if (legacyList.length > 0) {
            hasInitializedPetugasRef.current = true;
            setPetugasList(Array.from(new Set(legacyList)));
          }
        }
        if (parsed.keterangan) setKeterangan(parsed.keterangan);
        if (Array.isArray(parsed.selectedIds)) {
          setSelectedQueueIds(new Set(parsed.selectedIds.map(Number).filter((n) => !Number.isNaN(n))));
        }

        if (running && startMs) {
          setElapsedSeconds(acc + Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
        } else {
          setElapsedSeconds(acc);
        }
      }
    } catch {}
    hasHydratedDraftRef.current = true;
  }, []);

  // Simpan perubahan sesi aktif ke localStorage
  useEffect(() => {
    if (!hasHydratedDraftRef.current) return;
    try {
      const draft: PersistedPackingDraft = {
        running: timerRunning,
        startedAtMs,
        accumulatedSec,
        startTime,
        finishTime,
        petugasList,
        keterangan,
        selectedIds: Array.from(selectedQueueIds),
      };
      localStorage.setItem(PACKING_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {}
  }, [
    timerRunning,
    startedAtMs,
    accumulatedSec,
    startTime,
    finishTime,
    petugasList,
    keterangan,
    selectedQueueIds,
  ]);

  // Sinkronisasi real-time stopwatch berbasis timestamp (kebal layar mati / pindah tab)
  useEffect(() => {
    if (!timerRunning || !startedAtMs) return;

    const syncElapsed = () => {
      const liveSec = accumulatedSec + Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000));
      setElapsedSeconds(liveSec);
    };

    syncElapsed();
    const interval = setInterval(syncElapsed, 1000);
    const handleResume = () => {
      if (document.visibilityState === "visible") syncElapsed();
    };
    window.addEventListener("focus", syncElapsed);
    document.addEventListener("visibilitychange", handleResume);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", syncElapsed);
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, [timerRunning, startedAtMs, accumulatedSec]);

  const fetchQueue = useCallback(async () => {
    setIsLoadingQueue(true);
    try {
      const res = await getAvailablePackingQueue();
      if (res.success && res.data) {
        setQueueItems(res.data);
        const validIds = new Set(res.data.map((i) => i.id));
        setSelectedQueueIds((prev) => {
          const filtered = new Set(Array.from(prev).filter((id) => validIds.has(id)));
          return filtered.size === prev.size ? prev : filtered;
        });
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoadingQueue(false);
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    setIsLoadingHistory(true);
    try {
      const res = await getPackingHistory(historyFilters);
      if (res.success && res.data) {
        setHistoryItems(res.data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoadingHistory(false);
    }
  }, [historyFilters]);

  const fetchReadyToShipCount = useCallback(async () => {
    try {
      const res = await getPackingHistory({});
      if (res.success && res.data) {
        setReadyToShipCount(res.data.filter((item) => !item.is_shipped).length);
      }
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    fetchQueue();
    fetchReadyToShipCount();
    const cleanupAudio = registerShiftAudioUnlock();
    return () => {
      cleanupAudio();
    };
  }, [fetchQueue, fetchReadyToShipCount]);

  // Default Petugas Packing dari user login bila belum ada di draft
  useEffect(() => {
    if (hasInitializedPetugasRef.current) return;
    if (user?.fullName && petugasList.length === 0) {
      const match = QC_INSPECTOR_NAMES.find(
        (name) => name.toLowerCase() === user.fullName.toLowerCase()
      );
      if (match) {
        hasInitializedPetugasRef.current = true;
        setPetugasList([match]);
      }
    }
  }, [user, petugasList.length]);

  // Muat riwayat saat tab dibuka atau filter berubah
  useEffect(() => {
    if (activeTab === "history") {
      fetchHistory();
    }
  }, [activeTab, fetchHistory]);

  const handleTogglePetugasPacking = (name: string) => {
    hasInitializedPetugasRef.current = true;
    setPetugasList((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
    );
  };

  const handleAddCustomPetugas = () => {
    const clean = customPetugasInput.trim();
    if (!clean) return;
    hasInitializedPetugasRef.current = true;
    const matchedStd = QC_INSPECTOR_NAMES.find(
      (n) => n.toLowerCase() === clean.toLowerCase()
    );
    const finalName = matchedStd || clean;
    setPetugasList((prev) =>
      prev.some((p) => p.toLowerCase() === finalName.toLowerCase())
        ? prev
        : [...prev, finalName]
    );
    setCustomPetugasInput("");
  };

  // ==================== KONTROL STOPWATCH ====================
  const handleStartTimer = () => {
    const nowMs = Date.now();
    if (!startTime) {
      setStartTime(getCurrentWibHHMM());
    }
    setFinishTime("");
    setStartedAtMs(nowMs);
    setTimerRunning(true);
  };

  const handlePauseTimer = () => {
    if (timerRunning && startedAtMs) {
      const currentTotal = accumulatedSec + Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000));
      setAccumulatedSec(currentTotal);
      setElapsedSeconds(currentTotal);
    }
    setStartedAtMs(null);
    setTimerRunning(false);
  };

  const handleRequestResetTimer = () => {
    if (elapsedSeconds > 0 || startTime || finishTime) {
      setIsResetConfirmOpen(true);
      return;
    }
    executeResetTimer();
  };

  const executeResetTimer = () => {
    setTimerRunning(false);
    setStartedAtMs(null);
    setAccumulatedSec(0);
    setElapsedSeconds(0);
    setStartTime("");
    setFinishTime("");
    setIsResetConfirmOpen(false);
  };

  // ==================== SELEKSI POTONGAN & BARCODE SCAN ====================
  const autoStartTimerIfStandby = () => {
    if (!timerRunning && elapsedSeconds === 0 && !startTime) {
      const nowMs = Date.now();
      setStartTime(getCurrentWibHHMM());
      setFinishTime("");
      setStartedAtMs(nowMs);
      setTimerRunning(true);
    }
  };

  const handleToggleCard = (id: number) => {
    const isAdding = !selectedQueueIds.has(id);
    setSelectedQueueIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    if (isAdding) {
      autoStartTimerIfStandby();
    }
  };

  const handleSelectByScannedQr = (parsed: ParsedDjiQr): QrScanFeedback => {
    const mcTarget = String(parsed.nomor_mc || "").trim().toUpperCase();
    const potTarget = parsed.potongan_ke ? Number(parsed.potongan_ke) : null;
    const pcsTarget = parsed.pcs_index ? Number(parsed.pcs_index) : null;
    const designTarget = String(parsed.design_id || "").trim().toUpperCase();

    const matches = queueItems.filter((item) => {
      const itemMc = String(item.nomor_mc || "").trim().toUpperCase();
      if (mcTarget && itemMc !== mcTarget) return false;
      if (potTarget !== null && Number(item.potongan_ke) !== potTarget) return false;
      if (!mcTarget && designTarget && String(item.design_id || "").trim().toUpperCase() !== designTarget) {
        return false;
      }
      return true;
    });

    const label = [
      mcTarget || designTarget || "Label",
      potTarget !== null ? `Ke-${potTarget}` : null,
      pcsTarget !== null ? `PCS #${pcsTarget}` : null,
    ]
      .filter(Boolean)
      .join(" ");

    if (matches.length === 0) {
      const msg = `${label} tidak ditemukan di antrian siap pack (belum Final atau sudah di-pack).`;
      showToast("error", msg);
      return { status: "error", message: `${label} tidak ada di antrian` };
    }

    const narrowed =
      pcsTarget !== null
        ? matches.filter((m) => Number(m.pcs_index || 1) === pcsTarget)
        : matches;

    const pool = narrowed.length > 0 ? narrowed : matches;
    const targetItem = pool.find((m) => !selectedQueueIds.has(m.id)) || pool[0];

    if (selectedQueueIds.has(targetItem.id)) {
      const warnMsg = `${targetItem.nomor_mc} Ke-${targetItem.potongan_ke}${
        targetItem.pcs_index > 1 ? ` #${targetItem.pcs_index}` : ""
      } sudah terpilih.`;
      showToast("error", warnMsg);
      return { status: "warning", message: warnMsg };
    }

    setSelectedQueueIds((prev) => {
      const next = new Set(prev);
      next.add(targetItem.id);
      return next;
    });
    autoStartTimerIfStandby();

    // Pastikan kartu terlihat bila sedang ada filter aktif
    if (filterMesin && filterMesin !== targetItem.nomor_mc) {
      setFilterMesin("");
    }
    if (queueSearch) {
      setQueueSearch("");
    }

    setRecentlyScannedId(targetItem.id);
    setTimeout(() => {
      document.getElementById(`packing-card-${targetItem.id}`)?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 80);
    setTimeout(() => {
      setRecentlyScannedId((cur) => (cur === targetItem.id ? null : cur));
    }, 1800);

    void playShiftBeepOnce();

    const okMsg = `${targetItem.nomor_mc} Ke-${targetItem.potongan_ke}${
      targetItem.pcs_index > 1 ? ` #${targetItem.pcs_index}` : ""
    } (${targetItem.design_id}) terpilih!`;
    showToast("success", okMsg);
    return { status: "ok", message: okMsg };
  };

  const handleSelectAll = (itemsToSelect: PackingQueueItem[]) => {
    const allSelected = itemsToSelect.every((i) => selectedQueueIds.has(i.id));
    setSelectedQueueIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        itemsToSelect.forEach((i) => next.delete(i.id));
      } else {
        itemsToSelect.forEach((i) => next.add(i.id));
      }
      return next;
    });
    if (!allSelected && itemsToSelect.length > 0) {
      autoStartTimerIfStandby();
    }
  };

  // Hitung durasi efektif (pakai stopwatch jika > 0, fallback selisih jam mulai–selesai manual)
  const effectiveDurationSeconds = useMemo(() => {
    if (elapsedSeconds > 0) return elapsedSeconds;
    return computeSecondsFromHHMM(startTime, finishTime);
  }, [elapsedSeconds, startTime, finishTime]);

  // Buka Modal Ringkasan
  const handleOpenSummaryModal = () => {
    if (selectedQueueIds.size === 0) {
      showToast("error", "Pilih minimal satu kotak potongan kain yang telah di-pack!");
      return;
    }
    if (petugasList.length === 0) {
      showToast("error", "Pilih minimal 1 nama Petugas Packing terlebih dahulu!");
      return;
    }

    if (timerRunning) {
      handlePauseTimer();
    }
    if (!startTime) {
      setStartTime(getCurrentWibHHMM());
    }
    if (!finishTime) {
      setFinishTime(getCurrentWibHHMM());
    }
    setErrorMessage(null);
    setIsSummaryModalOpen(true);
  };

  // Simpan sesi packing
  const handleConfirmSave = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const operationalDateStr = getShiftDate(new Date());
      const startStr = startTime || getCurrentWibHHMM();
      const finishStr = finishTime || getCurrentWibHHMM();
      const finalElapsed =
        elapsedSeconds > 0 ? elapsedSeconds : computeSecondsFromHHMM(startStr, finishStr);

      const selectedItemsList = queueItems
        .filter((item) => selectedQueueIds.has(item.id))
        .map((item) => ({
          final_inspection_batch_id: item.id,
          nomor_mc: item.nomor_mc,
          design_id: item.design_id,
          potongan_ke: item.potongan_ke,
          pcs_index: item.pcs_index,
        }));

      const res = await saveBatchPackingSession({
        selected_items: selectedItemsList,
        tanggal_packing: operationalDateStr,
        petugas_packing: petugasList[0],
        petugas_packing_2:
          petugasList.length > 1 ? petugasList.slice(1).join(", ") : undefined,
        start_packing: startStr,
        finish_packing: finishStr,
        elapsed_seconds: finalElapsed,
        pause_seconds: 0,
        keterangan_packing: keterangan || undefined,
      });

      if (res.success) {
        setTimerRunning(false);
        setStartedAtMs(null);
        setAccumulatedSec(0);
        setElapsedSeconds(0);
        setStartTime("");
        setFinishTime("");
        setKeterangan("");
        setSelectedQueueIds(new Set());
        setIsSummaryModalOpen(false);
        try {
          localStorage.removeItem(PACKING_DRAFT_STORAGE_KEY);
        } catch {}

        showToast(
          "success",
          `Packing selesai! ${selectedItemsList.length} potongan kain berhasil disimpan & masuk daftar Siap Kirim.`
        );
        fetchQueue();
        fetchReadyToShipCount();
      } else {
        setErrorMessage(res.error || "Gagal menyimpan data packing.");
      }
    } catch (err: any) {
      setErrorMessage(err.message || "Terjadi kesalahan sistem.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Hapus / batalkan 1 item atau 1 sesi penuh
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (!canDeletePacking) {
      showToast("error", "Akses ditolak: akun inspeksi/operator tidak dapat menghapus data packing.");
      setDeleteTarget(null);
      return;
    }
    setIsDeleting(true);
    try {
      const res =
        deleteTarget.mode === "session" && deleteTarget.session.sessionId
          ? await deletePackingSession(deleteTarget.session.sessionId)
          : await deletePackingBatch(
              deleteTarget.mode === "single"
                ? deleteTarget.record.id
                : deleteTarget.session.items[0].id
            );

      if (res.success) {
        setDeleteTarget(null);
        fetchHistory();
        fetchQueue();
        fetchReadyToShipCount();
        showToast(
          "success",
          deleteTarget.mode === "session"
            ? "Seluruh sesi packing berhasil dibatalkan dan dikembalikan ke antrian."
            : "Data packing berhasil dibatalkan dan dikembalikan ke antrian."
        );
      } else {
        showToast("error", res.error || "Gagal menghapus data packing.");
      }
    } catch (err) {
      console.error(err);
      showToast("error", "Terjadi kesalahan saat membatalkan data packing.");
    } finally {
      setIsDeleting(false);
    }
  };

  // Deteksi potongan multi-PCS agar kartu selalu jelas menampilkan #PCS bila perlu
  const multiPcsBatchKeys = useMemo(() => {
    const counts = new Map<string, number>();
    queueItems.forEach((item) => {
      const k = `${item.nomor_mc}_${item.design_id}_${item.potongan_ke}`;
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    const keys = new Set<string>();
    counts.forEach((count, k) => {
      if (count > 1) keys.add(k);
    });
    return keys;
  }, [queueItems]);

  // Filter antrian
  const filteredQueue = useMemo(() => {
    return queueItems.filter((item) => {
      if (filterMesin && item.nomor_mc !== filterMesin) {
        return false;
      }
      if (queueSearch.trim()) {
        const q = queueSearch.toLowerCase();
        const matchMc = item.nomor_mc.toLowerCase().includes(q);
        const matchDesign = item.design_id.toLowerCase().includes(q);
        const matchPot = String(item.potongan_ke).includes(q);
        if (!matchMc && !matchDesign && !matchPot) return false;
      }
      return true;
    });
  }, [queueItems, filterMesin, queueSearch]);

  // Ringkasan potongan terpilih (Antrian Packing)
  const selectedItemsList = useMemo(() => {
    return queueItems.filter((item) => selectedQueueIds.has(item.id));
  }, [queueItems, selectedQueueIds]);

  const selectedTotals = useMemo(() => {
    let totalBeratKg = 0;
    let totalPanels = 0;
    let totalMeters = 0;
    selectedItemsList.forEach((item) => {
      totalBeratKg += Number(item.berat_kain || 0);
      if (item.is_meteran) {
        totalMeters += Number(item.total_panel || 0);
      } else {
        totalPanels += Number(item.total_panel || 0);
      }
    });
    return { totalBeratKg, totalPanels, totalMeters };
  }, [selectedItemsList]);

  // Kelompokkan riwayat menjadi daftar Sesi Packing
  const packingSessions = useMemo<PackingSessionGroup[]>(() => {
    const map = new Map<string, PackingSessionGroup>();

    historyItems.forEach((rec) => {
      const key = rec.session_id || `single_${rec.id}`;
      const cleanNote =
        rec.clean_keterangan_packing !== undefined
          ? rec.clean_keterangan_packing
          : rec.keterangan_packing || "";
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          sessionKey: key,
          sessionId: rec.session_id || null,
          tanggal_packing: rec.tanggal_packing,
          start_packing: rec.start_packing,
          finish_packing: rec.finish_packing,
          elapsed_seconds: Number(rec.elapsed_seconds || 0),
          petugas_packing: rec.petugas_packing,
          petugas_packing_2: rec.petugas_packing_2,
          keterangan_packing: cleanNote,
          created_at: rec.created_at,
          items: [rec],
          machines: [rec.nomor_mc],
          totalBeratKg: Number(rec.berat_kain || 0),
          totalPanelCount: rec.is_meteran ? 0 : Number(rec.total_panel || 0),
          totalMeterCount: rec.is_meteran ? Number(rec.total_panel || 0) : 0,
        });
      } else {
        existing.items.push(rec);
        if (!existing.machines.includes(rec.nomor_mc)) {
          existing.machines.push(rec.nomor_mc);
        }
        existing.totalBeratKg += Number(rec.berat_kain || 0);
        if (rec.is_meteran) {
          existing.totalMeterCount += Number(rec.total_panel || 0);
        } else {
          existing.totalPanelCount += Number(rec.total_panel || 0);
        }
      }
    });

    return Array.from(map.values());
  }, [historyItems]);

  // KPI Riwayat Packing (dihitung per sesi unik untuk jam kerja & rata-rata, dan per potongan untuk output)
  const historyStats = useMemo(() => {
    const todayOperational = getShiftDate(new Date());
    const todayItems = historyItems.filter((h) => h.tanggal_packing === todayOperational);
    const todaySessions = packingSessions.filter((s) => s.tanggal_packing === todayOperational);

    const totalPacked = historyItems.length;
    const todayPacked = todayItems.length;
    const totalSessions = packingSessions.length;

    const totalSeconds = packingSessions.reduce((acc, s) => acc + (s.elapsed_seconds || 0), 0);
    const avgSeconds = totalSessions > 0 ? Math.round(totalSeconds / totalSessions) : 0;

    return {
      totalPacked,
      todayPacked,
      totalSessions,
      todaySessionsCount: todaySessions.length,
      avgDuration: formatHumanDuration(avgSeconds),
      totalDuration: formatHumanDuration(totalSeconds),
    };
  }, [historyItems, packingSessions]);

  const toggleExpandSession = (sessionKey: string) => {
    setExpandedSessionKeys((prev) => {
      const next = new Set(prev);
      if (next.has(sessionKey)) next.delete(sessionKey);
      else next.add(sessionKey);
      return next;
    });
  };

  const customSelectedPetugas = useMemo(
    () =>
      petugasList.filter(
        (name) => !QC_INSPECTOR_NAMES.some((std) => std.toLowerCase() === name.toLowerCase())
      ),
    [petugasList]
  );

  return (
    <div className="w-full max-w-[1600px] mx-auto pb-28 animate-fadeIn px-2.5 sm:px-4 md:px-6">
      {/* Toast Notification (Success / Error) */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-5 py-3.5 rounded-2xl shadow-xl flex items-center gap-3 animate-in fade-in slide-in-from-bottom-5 max-w-sm ${
            toast.type === "error"
              ? "bg-rose-600 text-white"
              : "bg-emerald-600 text-white"
          }`}
        >
          {toast.type === "error" ? (
            <AlertTriangle className="w-5 h-5 shrink-0" />
          ) : (
            <CheckCircle2 className="w-5 h-5 shrink-0" />
          )}
          <span className="text-xs font-bold leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-1 hover:bg-white/20 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter Card with Integrated Header & Controls */}
      <div className="bg-white/95 backdrop-blur-sm rounded-2xl p-4 sm:p-6 shadow-sm hover:shadow-md transition-shadow duration-300 border border-slate-200/80 relative mb-4 sm:mb-6">
        <div className="absolute top-0 left-6 right-6 h-[3px] bg-gradient-to-r from-sky-400 via-[#0070bc] to-indigo-500 rounded-full opacity-80" />

        {/* Header Section */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 sm:w-11 sm:h-11 lg:w-12 lg:h-12 rounded-2xl bg-gradient-to-br from-[#0070bc] via-sky-600 to-blue-700 text-white flex items-center justify-center shadow-lg shadow-[#0070bc]/25 shrink-0 ring-4 ring-sky-50 transition-transform duration-300 hover:scale-105">
              <Package className="w-5 h-5 sm:w-5 sm:h-5 lg:w-6 lg:h-6 stroke-[2.2]" />
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl lg:text-2xl font-black text-slate-800 tracking-tight">
                  Pengerjaan &amp; Tracking Packing
                </h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-sky-50 text-[#0070bc] border border-sky-200/80 uppercase tracking-wide">
                  Sesi Keseluruhan
                </span>
              </div>
              <p className="text-xs sm:text-[13px] lg:text-sm font-semibold text-slate-500 mt-0.5">
                Jalankan stopwatch saat pengerjaan packing, lalu klik kotak potongan kain yang selesai dikerjakan.
              </p>
            </div>
          </div>

          {/* Tab Buttons + Shortcut Siap Kirim */}
          <div className="flex items-center justify-between sm:justify-start lg:justify-end gap-2 flex-wrap self-stretch lg:self-auto">
            <Link
              href="/packing/shipping"
              className="px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-700 text-xs font-black transition-all flex items-center gap-1.5 whitespace-nowrap shadow-2xs"
            >
              <Truck className="w-3.5 h-3.5" />
              <span>Siap Kirim &amp; Pengiriman</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                  readyToShipCount > 0
                    ? "bg-emerald-600 text-white"
                    : "bg-emerald-200/70 text-emerald-800"
                }`}
              >
                {readyToShipCount}
              </span>
            </Link>

            <div className="flex items-center gap-1 bg-slate-100/80 p-1 rounded-xl border border-slate-200/80 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setActiveTab("queue")}
                className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  activeTab === "queue"
                    ? "bg-white text-slate-800 shadow-xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <Clock className="w-3.5 h-3.5 text-[#0070bc]" />
                <span>Antrian &amp; Stopwatch</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-[#0070bc] text-white">
                  {queueItems.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("history")}
                className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  activeTab === "history"
                    ? "bg-white text-slate-800 shadow-xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <History className="w-3.5 h-3.5 text-[#0070bc]" />
                <span>Riwayat Packing</span>
              </button>
            </div>
          </div>
        </div>

        {/* Content Section inside Unified Card based on Active Tab */}
        {activeTab === "queue" && (
          <div className="pt-4">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 lg:gap-6 items-stretch">
              {/* Kolom Stopwatch Realtime (5 Kolom — side-by-side mulai ukuran tablet) */}
              <div className="sm:col-span-5 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 rounded-2xl p-4 lg:p-5 text-white shadow-lg border border-slate-800/80 flex flex-col justify-between relative overflow-hidden">
                <div className="absolute -top-10 -right-10 w-32 h-32 bg-sky-500/10 rounded-full blur-2xl pointer-events-none" />

                <div className="flex items-center justify-between gap-1.5 mb-2 relative z-10">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Clock className="w-3.5 h-3.5 lg:w-4 lg:h-4 text-sky-400 shrink-0" />
                    <span className="text-[10px] lg:text-[11px] font-black uppercase tracking-wider lg:tracking-widest text-slate-300 whitespace-nowrap">
                      Stopwatch<span className="hidden md:inline"> Realtime</span>
                    </span>
                  </div>
                  {timerRunning ? (
                    <span className="px-2 py-0.5 rounded-full text-[9.5px] lg:text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 animate-pulse flex items-center gap-1 shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                      Berjalan
                    </span>
                  ) : elapsedSeconds > 0 ? (
                    <span className="px-2 py-0.5 rounded-full text-[9.5px] lg:text-[10px] font-black bg-sky-500/20 text-sky-300 border border-sky-500/30 shrink-0">
                      Dijeda
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[9.5px] lg:text-[10px] font-black bg-slate-800 text-slate-400 border border-slate-700 shrink-0">
                      Standby
                    </span>
                  )}
                </div>

                <div className="text-4xl sm:text-[26px] md:text-4xl lg:text-5xl font-black font-mono tracking-wider text-sky-300 py-2 text-center drop-shadow-[0_0_15px_rgba(56,189,248,0.3)] relative z-10 tabular-nums">
                  {formatDuration(elapsedSeconds)}
                </div>

                {/* Kontrol Stopwatch */}
                <div className="flex flex-wrap items-center justify-center gap-1.5 lg:gap-2 pt-3 border-t border-slate-800/80 mt-2 relative z-10">
                  {!timerRunning ? (
                    <button
                      type="button"
                      onClick={handleStartTimer}
                      className="flex-1 md:flex-none justify-center px-3 lg:px-5 py-2 lg:py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 active:scale-95 text-slate-950 font-black text-[11px] lg:text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-md shadow-emerald-500/20 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                      <span>
                        {elapsedSeconds > 0 ? "Lanjut" : "Mulai"}
                        <span className="hidden md:inline">
                          {elapsedSeconds > 0 ? "kan" : " Stopwatch"}
                        </span>
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handlePauseTimer}
                      className="flex-1 md:flex-none justify-center px-3 lg:px-5 py-2 lg:py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-500/30 font-black text-[11px] lg:text-xs flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                    >
                      <Pause className="w-3.5 h-3.5 fill-current shrink-0" />
                      <span>
                        Jeda<span className="hidden md:inline"> (Pause)</span>
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleRequestResetTimer}
                    className="px-2.5 lg:px-4 py-2 lg:py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-[11px] lg:text-xs flex items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer border border-slate-700 shrink-0"
                    title="Reset Timer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>

              {/* Kolom Form Waktu & Petugas (7 Kolom — side-by-side mulai ukuran tablet) */}
              <div className="sm:col-span-7 grid grid-cols-2 gap-3 lg:gap-4 content-between">
                <div className="space-y-1">
                  <label className="text-[10px] lg:text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1 whitespace-nowrap">
                    <Clock className="w-3.5 h-3.5 text-[#0070bc] shrink-0" />
                    <span>
                      <span className="hidden md:inline">Waktu </span>Mulai (WIB)
                    </span>
                  </label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="h-10 lg:h-11 px-2.5 lg:px-3 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-xs font-bold text-slate-800 shadow-xs w-full"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] lg:text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1 whitespace-nowrap">
                    <Clock className="w-3.5 h-3.5 text-[#0070bc] shrink-0" />
                    <span>
                      <span className="hidden md:inline">Waktu </span>Selesai (WIB)
                    </span>
                  </label>
                  <input
                    type="time"
                    value={finishTime}
                    onChange={(e) => setFinishTime(e.target.value)}
                    className="h-10 lg:h-11 px-2.5 lg:px-3 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-xs font-bold text-slate-800 shadow-xs w-full"
                  />
                </div>

                <div className="col-span-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="text-[10.5px] lg:text-[11px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#0070bc]" />
                      <span>Petugas Packing</span>
                      <span className="text-rose-500">*</span>
                      <span className="text-[10px] text-slate-400 font-normal lowercase hidden md:inline">
                        (wajib • bisa pilih lebih dari 1)
                      </span>
                    </label>

                    <div className="flex items-center gap-2">
                      {petugasList.length > 0 && (
                        <>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-sky-50 text-[#0070bc] border border-sky-200">
                            {petugasList.length} Dipilih
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              hasInitializedPetugasRef.current = true;
                              setPetugasList([]);
                            }}
                            className="text-[11px] font-bold text-rose-500 hover:text-rose-600 cursor-pointer"
                          >
                            Hapus
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="p-2 lg:p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                    <div className="grid grid-cols-3 lg:flex lg:flex-wrap items-center gap-1.5 lg:gap-2">
                      {QC_INSPECTOR_NAMES.map((name) => {
                        const isChecked = petugasList.includes(name);
                        return (
                          <button
                            key={name}
                            type="button"
                            onClick={() => handleTogglePetugasPacking(name)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center lg:justify-start gap-1.5 cursor-pointer border ${
                              isChecked
                                ? "bg-[#0070bc] text-white border-[#0070bc] shadow-xs"
                                : "bg-white text-slate-700 border-slate-200 hover:border-sky-300 hover:bg-sky-50/60"
                            }`}
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                isChecked
                                  ? "bg-white/20 border-white/60 text-white"
                                  : "border-slate-300 bg-slate-50"
                              }`}
                            >
                              {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            </span>
                            <span className="truncate">{name}</span>
                          </button>
                        );
                      })}

                      {customSelectedPetugas.map((name) => (
                        <button
                          key={name}
                          type="button"
                          onClick={() => handleTogglePetugasPacking(name)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center lg:justify-start gap-1.5 cursor-pointer border bg-[#0070bc] text-white border-[#0070bc] shadow-xs"
                          title="Klik untuk hapus"
                        >
                          <span className="truncate">{name}</span>
                          <X className="w-3 h-3 shrink-0" />
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200/70">
                      <input
                        type="text"
                        value={customPetugasInput}
                        onChange={(e) => setCustomPetugasInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddCustomPetugas();
                          }
                        }}
                        placeholder="Tambah nama petugas lain (opsional)..."
                        className="h-8 lg:h-9 px-2.5 lg:px-3 rounded-lg border border-slate-200 bg-white focus:border-[#0070bc] focus:ring-2 focus:ring-sky-500/10 outline-none text-xs font-semibold text-slate-800 flex-1 min-w-0"
                      />
                      <button
                        type="button"
                        onClick={handleAddCustomPetugas}
                        disabled={!customPetugasInput.trim()}
                        className="h-8 lg:h-9 px-2.5 lg:px-3 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-all shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Tambah</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="col-span-2 space-y-1">
                  <label className="text-[10.5px] lg:text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-slate-400" />
                    <span>Catatan / Keterangan Packing</span>
                    <span className="text-[10px] text-slate-400 font-normal lowercase">(opsional)</span>
                  </label>
                  <input
                    type="text"
                    value={keterangan}
                    onChange={(e) => setKeterangan(e.target.value)}
                    placeholder="Contoh: Polybag tebal, label barcode lengkap, dll..."
                    className="h-10 lg:h-11 px-3 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-xs font-medium text-slate-800 shadow-xs w-full"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === "history" && (
          /* TAB 2: FILTER RIWAYAT PACKING */
          <div className="pt-5">
            <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
              <span className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-[#0070bc]" />
                Filter Riwayat Packing
              </span>
              {(historyFilters.tanggal ||
                historyFilters.nomor_mc ||
                historyFilters.potongan_ke ||
                historyFilters.petugas) && (
                <button
                  type="button"
                  onClick={() =>
                    setHistoryFilters({ tanggal: "", nomor_mc: "", potongan_ke: "", petugas: "" })
                  }
                  className="text-[11px] font-bold text-rose-500 hover:text-rose-600 flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Filter
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#0070bc]" />
                  <span>Tanggal Packing</span>
                </label>
                <input
                  type="date"
                  value={historyFilters.tanggal}
                  onChange={(e) => setHistoryFilters({ ...historyFilters, tanggal: e.target.value })}
                  className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-xs font-bold text-slate-800 shadow-xs w-full"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Mesin</span>
                </label>
                <div className="relative">
                  <select
                    value={historyFilters.nomor_mc}
                    onChange={(e) => setHistoryFilters({ ...historyFilters, nomor_mc: e.target.value })}
                    className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-xs font-bold text-slate-800 shadow-xs w-full cursor-pointer appearance-none"
                  >
                    <option value="">-- Semua Mesin --</option>
                    {REGISTERED_MACHINES.map((m) => (
                      <option key={m} value={m}>
                        Mesin {m}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Scissors className="w-3.5 h-3.5 text-rose-500" />
                  <span>Potongan Ke</span>
                </label>
                <input
                  type="text"
                  value={historyFilters.potongan_ke}
                  onChange={(e) =>
                    setHistoryFilters({ ...historyFilters, potongan_ke: e.target.value })
                  }
                  placeholder="Contoh: 345..."
                  className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-xs font-bold text-slate-800 shadow-xs w-full"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-[#0070bc]" />
                  <span>Petugas Packing</span>
                </label>
                <div className="relative">
                  <select
                    value={historyFilters.petugas}
                    onChange={(e) => setHistoryFilters({ ...historyFilters, petugas: e.target.value })}
                    className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-xs font-bold text-slate-800 shadow-xs w-full cursor-pointer appearance-none"
                  >
                    <option value="">-- Semua Petugas --</option>
                    {QC_INSPECTOR_NAMES.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ===================== TAB 1: ANTRIAN & STOPWATCH ===================== */}
      {activeTab === "queue" && (
        <div className="space-y-6 animate-fadeIn">
          <div className="bg-white/95 backdrop-blur-sm p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80 hover:shadow-md transition-shadow relative overflow-hidden">
            <div className="absolute top-0 left-6 right-6 h-[3px] bg-gradient-to-r from-sky-400 via-[#0070bc] to-indigo-500 rounded-full opacity-80" />

            {/* Header & Filter Bar */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4 mb-5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#0070bc] via-sky-600 to-blue-700 text-white flex items-center justify-center shadow-md shadow-[#0070bc]/20 shrink-0 ring-4 ring-sky-50">
                  <Boxes className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider">
                    Daftar Kain Siap Packing
                  </h3>
                  <p className="text-xs text-slate-500 font-semibold mt-0.5">
                    Klik kotak potongan kain yang telah selesai Anda pack.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto">
                {/* Primary Action: Scan QR / Barcode Kamera */}
                <button
                  type="button"
                  onClick={() => setIsQrScannerOpen(true)}
                  className="h-10 px-3.5 rounded-xl bg-gradient-to-r from-[#0070bc] to-[#005a96] hover:from-[#005a96] hover:to-[#004777] active:scale-95 text-white font-extrabold text-xs shadow-sm shadow-[#0070bc]/20 transition-all flex items-center gap-2 cursor-pointer shrink-0"
                >
                  <QrCode className="w-4 h-4" />
                  <span>Scan QR / Barcode</span>
                </button>

                <div className="relative flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={queueSearch}
                    onChange={(e) => setQueueSearch(e.target.value)}
                    placeholder="Cari mesin / desain / potongan..."
                    className="h-10 pl-9 pr-3 rounded-xl bg-slate-50/70 border border-slate-200 hover:border-slate-300 focus:bg-white focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 text-xs font-medium outline-none transition-all w-full sm:w-48"
                  />
                </div>

                <div className="relative">
                  <select
                    value={filterMesin}
                    onChange={(e) => setFilterMesin(e.target.value)}
                    className="h-10 pl-3 pr-8 rounded-xl bg-slate-50/70 border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 text-xs font-bold text-slate-700 outline-none cursor-pointer appearance-none"
                  >
                    <option value="">Semua Mesin</option>
                    {REGISTERED_MACHINES.map((m) => (
                      <option key={m} value={m}>
                        Mesin {m}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 w-3.5 h-3.5" />
                </div>

                <button
                  type="button"
                  onClick={fetchQueue}
                  disabled={isLoadingQueue}
                  className="h-10 px-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
                  title="Muat ulang daftar siap pack"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingQueue ? "animate-spin text-[#0070bc]" : ""}`} />
                </button>

                {filteredQueue.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleSelectAll(filteredQueue)}
                    className="h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 font-extrabold text-xs transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    {filteredQueue.every((i) => selectedQueueIds.has(i.id))
                      ? "Batal Semua"
                      : "Pilih Semua"}
                  </button>
                )}

                <span className="h-10 px-3.5 bg-sky-50 text-[#0070bc] border border-sky-200/80 rounded-xl text-xs font-black shadow-2xs flex items-center">
                  {selectedQueueIds.size} / {filteredQueue.length} Terpilih
                </span>
              </div>
            </div>

            {/* Grid Potongan Kain */}
            {isLoadingQueue ? (
              <div className="py-16 flex flex-col items-center justify-center text-center">
                <Loader2 className="w-8 h-8 text-[#0070bc] animate-spin mb-3" />
                <p className="text-xs font-bold text-slate-600">Memuat Potongan Siap Pack...</p>
              </div>
            ) : filteredQueue.length === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center text-center">
                <div className="w-16 h-16 bg-sky-50 rounded-2xl flex items-center justify-center mb-3 border border-sky-100 text-[#0070bc]">
                  <Package className="w-8 h-8" />
                </div>
                <h4 className="text-sm font-black text-slate-700">Tidak Ada Potongan Tersedia</h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Semua potongan yang lulus Final Inspek sudah di-pack.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {filteredQueue.map((item) => {
                  const isSelected = selectedQueueIds.has(item.id);
                  const batchKey = `${item.nomor_mc}_${item.design_id}_${item.potongan_ke}`;
                  const showPcsBadge =
                    item.pcs_index > 1 || multiPcsBatchKeys.has(batchKey);

                  return (
                    <div
                      id={`packing-card-${item.id}`}
                      key={item.id}
                      onClick={() => handleToggleCard(item.id)}
                      className={`relative p-3.5 rounded-2xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-2 ${
                        recentlyScannedId === item.id
                          ? "bg-emerald-50 border-2 border-emerald-500 ring-4 ring-emerald-400/30 shadow-lg scale-[1.03]"
                          : isSelected
                          ? "bg-sky-50/80 border-2 border-[#0070bc] shadow-md shadow-[#0070bc]/10 scale-[1.02]"
                          : "bg-white border-slate-200 hover:border-[#0070bc] hover:shadow-md hover:scale-[1.01]"
                      }`}
                    >
                      {isSelected && (
                        <div className="absolute top-2 right-2 w-5 h-5 rounded-full bg-[#0070bc] text-white flex items-center justify-center shadow-xs">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </div>
                      )}

                      {/* Header Badge (Mesin, Potongan, PCS) */}
                      <div className="flex items-center gap-1 flex-wrap pr-5">
                        <span className="px-2 py-0.5 bg-[#0070bc] text-white font-black rounded-md text-[10px] shadow-2xs">
                          {item.nomor_mc}
                        </span>
                        <span className="px-2 py-0.5 bg-sky-50 border border-sky-200/80 text-[#0070bc] font-black rounded-md text-[10px]">
                          Ke-{item.potongan_ke}
                        </span>
                        {showPcsBadge && (
                          <span className="px-1.5 py-0.5 bg-indigo-50 border border-indigo-200 text-indigo-700 font-black rounded-md text-[10px]">
                            #{item.pcs_index}
                          </span>
                        )}
                      </div>

                      {/* Desain */}
                      <div
                        className="font-black text-slate-800 text-xs tracking-tight truncate"
                        title={item.design_id}
                      >
                        {item.design_id}
                      </div>

                      {/* Info Ukuran, Berat, & Grade */}
                      <div className="space-y-1 border-t border-slate-100 pt-1.5">
                        <div className="text-[10px] font-bold text-slate-600 flex items-center justify-between gap-1">
                          <span>
                            {item.total_panel} {item.is_meteran ? "Mtr" : "Pnl"}
                          </span>
                          {item.berat_kain > 0 && (
                            <span className="text-slate-700 font-extrabold">
                              {item.berat_kain} Kg
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-1 text-[10px] font-extrabold">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-emerald-700">A:{item.final_grade_a}</span>
                            {item.final_grade_b > 0 && (
                              <span className="text-amber-600">B:{item.final_grade_b}</span>
                            )}
                            {item.final_grade_bs > 0 && (
                              <span className="text-rose-600">BS:{item.final_grade_bs}</span>
                            )}
                          </div>
                        </div>

                        <div
                          className="text-[9.5px] text-slate-400 font-medium truncate"
                          title={`Final: ${item.tanggal_final || "-"} (${item.petugas_final})`}
                        >
                          {item.tanggal_final || "-"} • {item.petugas_final}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* STICKY BOTTOM ACTION BAR */}
          {selectedQueueIds.size > 0 && (
            <div className="fixed bottom-4 sm:bottom-5 left-1/2 -translate-x-1/2 z-40 bg-slate-900/95 backdrop-blur-md text-white w-[calc(100%-1.5rem)] max-w-xl md:w-auto md:max-w-[calc(100vw-3rem)] px-4 sm:px-5 py-3 rounded-2xl md:rounded-full shadow-2xl border border-slate-700/70 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-5 animate-in slide-in-from-bottom-5">
              <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap sm:flex-nowrap min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-400 animate-pulse shrink-0" />
                <span className="text-xs font-black whitespace-nowrap">
                  {selectedQueueIds.size} Dipilih
                </span>
                <span className="text-[11px] font-bold text-slate-300 whitespace-nowrap">
                  •{" "}
                  {[
                    selectedTotals.totalPanels > 0 ? `${selectedTotals.totalPanels} Pnl` : "",
                    selectedTotals.totalMeters > 0 ? `${selectedTotals.totalMeters} Mtr` : "",
                    selectedTotals.totalBeratKg > 0
                      ? `${selectedTotals.totalBeratKg.toFixed(1)} Kg`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" / ") || "-"}
                </span>
                {effectiveDurationSeconds > 0 && (
                  <span className="text-[11px] sm:text-xs font-mono text-sky-300 whitespace-nowrap">
                    ({formatDuration(effectiveDurationSeconds)})
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleOpenSummaryModal}
                className="px-4 sm:px-5 py-2.5 sm:py-2 rounded-xl md:rounded-full bg-gradient-to-r from-sky-500 to-[#0070bc] hover:from-sky-400 hover:to-sky-600 active:scale-95 text-white font-black text-xs shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Check className="w-4 h-4 stroke-[3]" />
                <span>Simpan Packing</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ===================== TAB 2: RIWAYAT PACKING (PER SESI) ===================== */}
      {activeTab === "history" && (
        <div className="space-y-6 animate-fadeIn">
          {/* KPI STATS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white/95 backdrop-blur-sm p-5 rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md transition-all flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-[#0070bc] shrink-0">
                <Package className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Dipack Hari Ini
                </p>
                <h3 className="text-2xl font-black text-slate-800">
                  {historyStats.todayPacked}{" "}
                  <span className="text-xs font-semibold text-slate-400">
                    Potongan ({historyStats.todaySessionsCount} Sesi)
                  </span>
                </h3>
              </div>
            </div>

            <div className="bg-white/95 backdrop-blur-sm p-5 rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md transition-all flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Total Selesai Dipack
                </p>
                <h3 className="text-2xl font-black text-slate-800">
                  {historyStats.totalPacked}{" "}
                  <span className="text-xs font-semibold text-slate-400">
                    Potongan ({historyStats.totalSessions} Sesi)
                  </span>
                </h3>
              </div>
            </div>

            <div className="bg-white/95 backdrop-blur-sm p-5 rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md transition-all flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shrink-0">
                <Clock className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Rata-rata Waktu Sesi
                </p>
                <h3 className="text-2xl font-black text-slate-800">{historyStats.avgDuration}</h3>
              </div>
            </div>

            <div className="bg-white/95 backdrop-blur-sm p-5 rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md transition-all flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
                <Timer className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Total Jam Kerja Packing
                </p>
                <h3 className="text-2xl font-black text-slate-800">{historyStats.totalDuration}</h3>
              </div>
            </div>
          </div>

          {/* DAFTAR SESI PACKING (EXPANDABLE CARDS) */}
          {isLoadingHistory ? (
            <div className="bg-white/95 backdrop-blur-sm rounded-2xl p-16 shadow-sm border border-slate-200/80 flex flex-col items-center justify-center text-center">
              <Loader2 className="w-10 h-10 text-[#0070bc] animate-spin mb-4" />
              <h3 className="text-lg font-black text-slate-800 mb-1">Memuat Riwayat Packing...</h3>
            </div>
          ) : packingSessions.length === 0 ? (
            <div className="bg-white/95 backdrop-blur-sm rounded-2xl p-16 shadow-sm border border-slate-200/80 flex flex-col items-center justify-center text-center">
              <div className="w-20 h-20 bg-sky-50 rounded-2xl flex items-center justify-center mb-4 border border-sky-100 shadow-inner">
                <History className="w-10 h-10 text-sky-400" />
              </div>
              <h3 className="text-lg font-black text-slate-700 mb-1">Belum Ada Riwayat Packing</h3>
              <p className="text-slate-500 text-xs max-w-md mx-auto font-medium">
                Pengerjaan packing yang telah selesai akan otomatis tercatat dan dikelompokkan per sesi di sini.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {packingSessions.map((session) => {
                const isExpanded = expandedSessionKeys.has(session.sessionKey);
                return (
                  <div
                    key={session.sessionKey}
                    className="bg-white/95 backdrop-blur-sm rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md transition-all overflow-hidden"
                  >
                    {/* Header Baris Sesi Packing */}
                    <div
                      onClick={() => toggleExpandSession(session.sessionKey)}
                      className="p-4 sm:px-5 sm:py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer hover:bg-sky-50/30 transition-colors"
                    >
                      <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200/80 text-[#0070bc] flex items-center justify-center shrink-0">
                          <Boxes className="w-5 h-5" />
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-black text-slate-800 text-xs sm:text-sm">
                              {session.tanggal_packing}
                            </span>
                            <span className="text-[11px] font-mono font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                              {session.start_packing} – {session.finish_packing} WIB
                            </span>
                            <span className="px-2.5 py-0.5 rounded-full bg-[#0070bc] text-white text-[10px] font-black">
                              {session.items.length} Potongan
                            </span>
                            {session.machines.map((mc) => (
                              <span
                                key={mc}
                                className="px-2 py-0.5 bg-slate-900 text-sky-300 font-black rounded-md text-[10px]"
                              >
                                {mc}
                              </span>
                            ))}
                          </div>

                          <div className="flex items-center gap-2 flex-wrap text-xs font-semibold text-slate-600">
                            <span className="inline-flex items-center gap-1">
                              <User className="w-3.5 h-3.5 text-[#0070bc]" />
                              <strong className="text-slate-800">{session.petugas_packing}</strong>
                              {session.petugas_packing_2 && (
                                <span className="text-slate-500">
                                  + {session.petugas_packing_2}
                                </span>
                              )}
                            </span>
                            {(session.totalPanelCount > 0 ||
                              session.totalMeterCount > 0 ||
                              session.totalBeratKg > 0) && (
                              <span className="text-slate-400">•</span>
                            )}
                            {session.totalPanelCount > 0 && (
                              <span>{session.totalPanelCount} Panel</span>
                            )}
                            {session.totalMeterCount > 0 && (
                              <span>{session.totalMeterCount} Meter</span>
                            )}
                            {session.totalBeratKg > 0 && (
                              <span className="font-bold text-slate-700">
                                {session.totalBeratKg.toFixed(1)} Kg
                              </span>
                            )}
                            {session.keterangan_packing && (
                              <span className="text-slate-500 italic truncate max-w-xs">
                                • &ldquo;{session.keterangan_packing}&rdquo;
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between md:justify-end gap-2.5 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100">
                        <span className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-700 font-black text-xs rounded-xl inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          {formatHumanDuration(session.elapsed_seconds)}
                        </span>

                        {canDeletePacking && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteTarget({ mode: "session", session });
                            }}
                            className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-all cursor-pointer"
                            title="Batalkan Seluruh Sesi Packing"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}

                        <div
                          className={`p-1.5 rounded-xl bg-slate-100 text-slate-500 transition-transform duration-200 ${
                            isExpanded ? "rotate-180 text-[#0070bc] bg-sky-50" : ""
                          }`}
                        >
                          <ChevronDown className="w-4 h-4" />
                        </div>
                      </div>
                    </div>

                    {/* Rincian Potongan Di Dalam Sesi (Expanded) */}
                    {isExpanded && (
                      <div className="border-t border-slate-100 bg-slate-50/70 p-3 sm:px-5 sm:py-4">
                        <div className="overflow-x-auto no-scrollbar rounded-xl border border-slate-200/80 bg-white">
                          <table className="w-full min-w-[640px] text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                                <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                                  Mesin
                                </th>
                                <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                                  Potongan / PCS
                                </th>
                                <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                                  Desain
                                </th>
                                <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                                  Ukuran
                                </th>
                                <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                                  Berat
                                </th>
                                <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                                  Grade Final
                                </th>
                                <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider">
                                  Status Kirim
                                </th>
                                {canDeletePacking && (
                                  <th className="py-2.5 px-3.5 font-black text-[10px] uppercase tracking-wider text-center">
                                    Batalkan
                                  </th>
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-slate-700 font-semibold">
                              {session.items.map((record) => (
                                <tr key={record.id} className="hover:bg-sky-50/30 transition-colors">
                                  <td className="py-2.5 px-3.5">
                                    <span className="px-2.5 py-0.5 bg-slate-900 text-sky-300 font-black rounded-lg text-[11px]">
                                      {record.nomor_mc}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3.5">
                                    <div className="flex items-center gap-1.5">
                                      <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-black text-[11px]">
                                        Ke-{record.potongan_ke}
                                      </span>
                                      {record.pcs_index > 1 && (
                                        <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-black text-[10px]">
                                          PCS #{record.pcs_index}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3.5 font-extrabold text-slate-800">
                                    {record.design_id}
                                  </td>
                                  <td className="py-2.5 px-3.5">
                                    {record.total_panel !== undefined
                                      ? `${record.total_panel} ${record.is_meteran ? "Meter" : "Panel"}`
                                      : "-"}
                                  </td>
                                  <td className="py-2.5 px-3.5">
                                    {record.berat_kain && record.berat_kain > 0
                                      ? `${record.berat_kain} Kg`
                                      : "-"}
                                  </td>
                                  <td className="py-2.5 px-3.5">
                                    {record.final_grade_a !== undefined ? (
                                      <div className="flex items-center gap-2 text-[11px] font-extrabold">
                                        <span className="text-emerald-700">
                                          A:{record.final_grade_a}
                                        </span>
                                        {(record.final_grade_b || 0) > 0 && (
                                          <span className="text-amber-600">
                                            B:{record.final_grade_b}
                                          </span>
                                        )}
                                        {(record.final_grade_bs || 0) > 0 && (
                                          <span className="text-rose-600">
                                            BS:{record.final_grade_bs}
                                          </span>
                                        )}
                                      </div>
                                    ) : (
                                      "-"
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3.5">
                                    {record.is_shipped ? (
                                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-black text-[10px] inline-flex items-center gap-1 whitespace-nowrap">
                                        <Truck className="w-3 h-3" />
                                        Terkirim ({record.tanggal_pengiriman || "-"})
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-700 font-black text-[10px] whitespace-nowrap">
                                        Siap Kirim
                                      </span>
                                    )}
                                  </td>
                                  {canDeletePacking && (
                                    <td className="py-2.5 px-3.5 text-center">
                                      <button
                                        type="button"
                                        onClick={() => setDeleteTarget({ mode: "single", record })}
                                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                        title="Batalkan potongan ini dari sesi packing"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================== MODAL KONFIRMASI RESET STOPWATCH ===================== */}
      {isResetConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-100 flex flex-col gap-4">
            <div className="flex items-center gap-3 text-amber-600">
              <div className="w-10 h-10 rounded-2xl bg-amber-50 flex items-center justify-center shrink-0">
                <RotateCcw className="w-5 h-5 text-amber-600" />
              </div>
              <h3 className="text-base font-black text-slate-800">Reset Waktu Stopwatch?</h3>
            </div>
            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              Stopwatch dan input jam mulai/selesai akan dikembalikan ke <strong>00:00:00</strong>. Pilihan kotak potongan kain Anda tidak dihapus.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsResetConfirmOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-extrabold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={executeResetTimer}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black shadow-md shadow-amber-200 cursor-pointer"
              >
                Ya, Reset Timer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL RINGKASAN LAPORAN (SUMMARY MODAL) ===================== */}
      {isSummaryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-lg w-full p-4 sm:p-6 shadow-2xl border border-slate-100 animate-in zoom-in-95 duration-200 flex flex-col gap-4 sm:gap-5 max-h-[92vh] overflow-y-auto no-scrollbar">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500 text-white flex items-center justify-center shadow-md shadow-emerald-200">
                  <ListChecks className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-800">
                    Ringkasan Pengerjaan Packing
                  </h3>
                  <p className="text-xs text-slate-500 font-semibold">
                    Pastikan rincian potongan dan waktu pengerjaan sudah benar.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsSummaryModalOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMessage && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="space-y-4">
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-bold">Tanggal Operasional:</span>
                  <span className="font-mono font-black text-slate-800">
                    {getShiftDate(new Date())}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-bold">Waktu Mulai – Selesai:</span>
                  <span className="font-mono font-black text-slate-800">
                    {startTime || "-"} – {finishTime || "-"} WIB
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs border-t border-slate-200 pt-2">
                  <span className="text-slate-500 font-bold">
                    {elapsedSeconds > 0 ? "Total Durasi Stopwatch:" : "Estimasi Durasi (Dari Jam):"}
                  </span>
                  <span className="font-mono font-black text-emerald-700 text-sm">
                    {formatDuration(effectiveDurationSeconds)} (
                    {formatHumanDuration(effectiveDurationSeconds)})
                  </span>
                </div>
              </div>

              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1.5">
                <div className="text-xs flex items-start justify-between gap-3">
                  <span className="text-slate-500 font-bold shrink-0">
                    Petugas Packing ({petugasList.length}):
                  </span>
                  <span className="font-black text-slate-800 text-right">
                    {petugasList.join(", ")}
                  </span>
                </div>
                {keterangan && (
                  <div className="text-xs flex items-center justify-between border-t border-slate-200 pt-1.5">
                    <span className="text-slate-500 font-bold">Catatan:</span>
                    <span className="font-medium text-slate-700 italic">{keterangan}</span>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-[11px] font-black text-slate-600 uppercase tracking-wider">
                    Potongan yang Dipack ({selectedItemsList.length} Potongan):
                  </label>
                  <span className="text-[11px] font-bold text-[#0070bc]">
                    {[
                      selectedTotals.totalPanels > 0 ? `${selectedTotals.totalPanels} Panel` : "",
                      selectedTotals.totalMeters > 0 ? `${selectedTotals.totalMeters} Meter` : "",
                      selectedTotals.totalBeratKg > 0
                        ? `${selectedTotals.totalBeratKg.toFixed(1)} Kg`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" • ")}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto p-2 bg-slate-50 rounded-2xl border border-slate-200">
                  {selectedItemsList.map((item) => (
                    <div
                      key={item.id}
                      className="px-2.5 py-1 bg-white rounded-xl border border-slate-200 text-xs font-extrabold text-slate-800 flex items-center gap-1.5 shadow-2xs"
                    >
                      <span className="px-1.5 py-0.5 bg-slate-900 text-sky-300 rounded-md text-[10px]">
                        {item.nomor_mc}
                      </span>
                      <span>Ke-{item.potongan_ke}</span>
                      {item.pcs_index > 1 && (
                        <span className="text-[10px] text-indigo-600">#{item.pcs_index}</span>
                      )}
                      <span className="text-[10px] text-slate-400 font-medium">
                        ({item.design_id})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setIsSummaryModalOpen(false)}
                disabled={isSubmitting}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-50 transition-all cursor-pointer text-center"
              >
                Kembali
              </button>

              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={isSubmitting}
                className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black text-xs shadow-lg shadow-emerald-200 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4 stroke-[3]" />
                )}
                Konfirmasi &amp; Simpan Data
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== DELETE CONFIRMATION MODAL ===================== */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-100 flex flex-col gap-4 max-h-[90vh] overflow-y-auto no-scrollbar">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
              </div>
              <h3 className="text-base font-black text-slate-800">
                {deleteTarget.mode === "session"
                  ? "Batalkan Seluruh Sesi Packing?"
                  : "Batalkan Data Packing?"}
              </h3>
            </div>

            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              {deleteTarget.mode === "session" ? (
                <>
                  Apakah Anda yakin ingin membatalkan sesi packing{" "}
                  <strong>{deleteTarget.session.tanggal_packing}</strong> (Petugas:{" "}
                  <strong>{deleteTarget.session.petugas_packing}</strong>)? Sebanyak{" "}
                  <strong>{deleteTarget.session.items.length} potongan kain</strong> dalam sesi
                  ini akan dikembalikan ke antrian siap pack.
                </>
              ) : (
                <>
                  Apakah Anda yakin ingin menghapus data packing untuk Mesin{" "}
                  <strong>{deleteTarget.record.nomor_mc}</strong> Potongan{" "}
                  <strong>Ke-{deleteTarget.record.potongan_ke}</strong>? Potongan kain ini akan
                  dikembalikan ke antrian siap pack.
                </>
              )}
            </p>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 sm:gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-extrabold text-slate-600 hover:bg-slate-50 cursor-pointer text-center"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black shadow-md shadow-rose-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                Ya, Batalkan Data
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ===================== MODAL SCAN QR / BARCODE KAMERA (PACKING) ===================== */}
      <QrScannerModal
        isOpen={isQrScannerOpen}
        onClose={() => setIsQrScannerOpen(false)}
        onScanSuccess={handleSelectByScannedQr}
        title="Scan QR / Barcode Packing"
        subtitle="Arahkan kamera ke label kain untuk langsung mencentang potongan"
        continuous={true}
        continuousActionLabel={`Selesai (${selectedQueueIds.size} Terpilih)`}
      />
    </div>
  );
}
