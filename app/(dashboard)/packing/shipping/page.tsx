"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  getPackingHistory,
  markPackingBatchesShipped,
  unmarkPackingBatchesShipped,
  PackingBatchRecord,
} from "@/actions/packing-actions";
import {
  Truck,
  Search,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  Cpu,
  Scissors,
  History,
  User,
  Users,
  Check,
  X,
  Boxes,
  CheckCheck,
  ChevronDown,
  FileText,
  RefreshCw,
  QrCode,
  ScanBarcode,
  Send,
  Undo2,
  Tag,
  Package,
  ArrowLeft,
  Layers,
  List,
  Scale,
  RotateCcw,
  Plus,
  Clock,
  Play,
  Pause,
} from "lucide-react";
import { REGISTERED_MACHINES } from "@/lib/constants";
import { getShiftDate, getJakartaDateTimeString } from "@/lib/shift-utils";
import QrScannerModal, {
  ParsedDjiQr,
  QrScanFeedback,
  parseDjiQrPayload,
} from "@/components/modals/QrScannerModal";
import { playShiftBeepOnce, registerShiftAudioUnlock } from "@/lib/shift-alert-sound";

// Daftar petugas inspek standar pabrik (sama seperti di halaman Packing)
const QC_INSPECTOR_NAMES = [
  "Nurdin",
  "Hendra",
  "Taufik",
  "Oting",
  "Andri",
  "Atin",
];

const SHIPPING_TIMER_STORAGE_KEY = "dji_shipping_muat_timer_v1";

interface PersistedMuatTimerDraft {
  running: boolean;
  startedAtMs: number | null;
  accumulatedSec: number;
  startTime: string;
  finishTime: string;
}

const formatDuration = (totalSeconds: number) => {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
};

const formatHumanDuration = (totalSeconds: number) => {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  if (safe < 60) return `${safe} dtk`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}d` : `${mins} mnt`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}j ${remMins}m` : `${hrs} jam`;
};

const getCurrentWibHHMM = () => {
  return getJakartaDateTimeString(new Date()).slice(11, 16);
};

const computeSecondsFromHHMM = (startStr: string, finishStr: string): number => {
  if (!startStr || !finishStr) return 0;
  const [sh, sm] = startStr.split(":").map(Number);
  const [fh, fm] = finishStr.split(":").map(Number);
  if ([sh, sm, fh, fm].some((n) => Number.isNaN(n))) return 0;
  let diffMin = fh * 60 + fm - (sh * 60 + sm);
  if (diffMin < 0) diffMin += 24 * 60;
  return Math.max(0, diffMin * 60);
};

interface ShippingBatchGroup {
  groupKey: string;
  tanggal_pengiriman: string;
  no_surat_jalan: string;
  petugas_inspeksi: string;
  petugas_pengiriman: string;
  catatan_pengiriman: string;
  shipped_at: string;
  start_muat?: string | null;
  finish_muat?: string | null;
  elapsed_seconds_muat?: number | null;
  items: PackingBatchRecord[];
  machines: string[];
  totalBeratKg: number;
  totalPanelCount: number;
  totalMeterCount: number;
}

export default function PackingShippingPage() {
  const { user } = useAuth();

  // Tab utama di halaman Pengiriman: Siap Kirim vs Riwayat Pengiriman
  const [activeTab, setActiveTab] = useState<"ready" | "history">("ready");

  // Seluruh data batch yang sudah selesai packing
  const [records, setRecords] = useState<PackingBatchRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Filter Siap Kirim
  const [readySearch, setReadySearch] = useState("");
  const [readyMesinFilter, setReadyMesinFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Form Pengiriman
  const [shippingDate, setShippingDate] = useState<string>(() => getShiftDate(new Date()));
  const [noSuratJalan, setNoSuratJalan] = useState("");
  const [petugasInspeksiList, setPetugasInspeksiList] = useState<string[]>([]);
  const [customPetugasAngkutInput, setCustomPetugasAngkutInput] = useState("");
  const [petugasPengiriman, setPetugasPengiriman] = useState("");
  const [catatanPengiriman, setCatatanPengiriman] = useState("");
  const [showOptionalShippingFields, setShowOptionalShippingFields] = useState(false);
  const [isSubmittingShipping, setIsSubmittingShipping] = useState(false);

  // Stopwatch Muat Barang (otomatis jalan saat pilih / scan potongan)
  const [muatStartTime, setMuatStartTime] = useState<string>("");
  const [muatFinishTime, setMuatFinishTime] = useState<string>("");
  const [muatTimerRunning, setMuatTimerRunning] = useState(false);
  const [muatStartedAtMs, setMuatStartedAtMs] = useState<number | null>(null);
  const [muatAccumulatedSec, setMuatAccumulatedSec] = useState<number>(0);
  const [muatElapsedSeconds, setMuatElapsedSeconds] = useState<number>(0);
  const hasHydratedTimerRef = useRef(false);

  // Scan Barcode / QR
  const [usbScanInput, setUsbScanInput] = useState("");
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);
  const [recentlyScannedId, setRecentlyScannedId] = useState<string | null>(null);

  // Filter & Tampilan Riwayat Pengiriman
  const [historyFilters, setHistoryFilters] = useState({
    tanggal: "",
    nomor_mc: "",
    potongan_ke: "",
    search: "",
  });
  const [historyViewMode, setHistoryViewMode] = useState<"detail" | "grouped">("detail");
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(new Set());
  const [unmarkingId, setUnmarkingId] = useState<string | null>(null);
  const [confirmUnmarkTarget, setConfirmUnmarkTarget] = useState<PackingBatchRecord | null>(null);

  // Toast
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const toastTimerRef = useRef<NodeJS.Timeout | null>(null);

  const showToast = useCallback((type: "success" | "error", message: string) => {
    setToast({ type, message });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }, []);

  const fetchRecords = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await getPackingHistory({});
      if (res.success && res.data) {
        setRecords(res.data);
        const validReadyIds = new Set(
          res.data.filter((item) => !item.is_shipped).map((item) => item.id)
        );
        setSelectedIds((prev) => {
          const filtered = new Set(Array.from(prev).filter((id) => validReadyIds.has(id)));
          return filtered.size === prev.size ? prev : filtered;
        });
      }
    } catch (err) {
      console.error("Failed loading shipping records:", err);
      showToast("error", "Gagal memuat data pengiriman.");
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchRecords();
    const cleanupAudio = registerShiftAudioUnlock();
    return () => {
      cleanupAudio();
    };
  }, [fetchRecords]);

  // Pulihkan stopwatch muat barang dari localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SHIPPING_TIMER_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedMuatTimerDraft>;
        const acc = Math.max(0, Number(parsed.accumulatedSec) || 0);
        const running = Boolean(parsed.running && parsed.startedAtMs);
        const startMs = running ? Number(parsed.startedAtMs) : null;
        setMuatAccumulatedSec(acc);
        setMuatStartedAtMs(startMs);
        setMuatTimerRunning(running);
        setMuatStartTime(parsed.startTime || "");
        setMuatFinishTime(parsed.finishTime || "");
        if (running && startMs) {
          setMuatElapsedSeconds(acc + Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
        } else {
          setMuatElapsedSeconds(acc);
        }
      }
    } catch {}
    hasHydratedTimerRef.current = true;
  }, []);

  // Simpan stopwatch muat barang ke localStorage
  useEffect(() => {
    if (!hasHydratedTimerRef.current) return;
    try {
      const draft: PersistedMuatTimerDraft = {
        running: muatTimerRunning,
        startedAtMs: muatStartedAtMs,
        accumulatedSec: muatAccumulatedSec,
        startTime: muatStartTime,
        finishTime: muatFinishTime,
      };
      localStorage.setItem(SHIPPING_TIMER_STORAGE_KEY, JSON.stringify(draft));
    } catch {}
  }, [muatTimerRunning, muatStartedAtMs, muatAccumulatedSec, muatStartTime, muatFinishTime]);

  // Tick stopwatch berbasis timestamp (kebal pindah tab / layar mati)
  useEffect(() => {
    if (!muatTimerRunning || !muatStartedAtMs) return;
    const syncElapsed = () => {
      const liveSec =
        muatAccumulatedSec + Math.max(0, Math.floor((Date.now() - muatStartedAtMs) / 1000));
      setMuatElapsedSeconds(liveSec);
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
  }, [muatTimerRunning, muatStartedAtMs, muatAccumulatedSec]);

  const handleStartMuatTimer = () => {
    const nowMs = Date.now();
    if (!muatStartTime) {
      setMuatStartTime(getCurrentWibHHMM());
    }
    setMuatFinishTime("");
    setMuatStartedAtMs(nowMs);
    setMuatTimerRunning(true);
  };

  const handlePauseMuatTimer = () => {
    if (muatTimerRunning && muatStartedAtMs) {
      const currentTotal =
        muatAccumulatedSec + Math.max(0, Math.floor((Date.now() - muatStartedAtMs) / 1000));
      setMuatAccumulatedSec(currentTotal);
      setMuatElapsedSeconds(currentTotal);
    }
    setMuatStartedAtMs(null);
    setMuatTimerRunning(false);
  };

  const handleResetMuatTimer = () => {
    setMuatTimerRunning(false);
    setMuatStartedAtMs(null);
    setMuatAccumulatedSec(0);
    setMuatElapsedSeconds(0);
    setMuatStartTime("");
    setMuatFinishTime("");
    try {
      localStorage.removeItem(SHIPPING_TIMER_STORAGE_KEY);
    } catch {}
  };

  const autoStartMuatTimerIfStandby = () => {
    if (!muatTimerRunning && muatElapsedSeconds === 0 && !muatStartTime) {
      const nowMs = Date.now();
      setMuatStartTime(getCurrentWibHHMM());
      setMuatFinishTime("");
      setMuatStartedAtMs(nowMs);
      setMuatTimerRunning(true);
    }
  };

  const hasInitializedInspectorRef = useRef(false);

  // Default Petugas Inspek jika nama user login cocok dengan daftar petugas
  useEffect(() => {
    if (hasInitializedInspectorRef.current) return;
    if (user?.fullName && petugasInspeksiList.length === 0) {
      const match = QC_INSPECTOR_NAMES.find(
        (name) => name.toLowerCase() === user.fullName.toLowerCase()
      );
      if (match) {
        hasInitializedInspectorRef.current = true;
        setPetugasInspeksiList([match]);
      }
    }
  }, [user, petugasInspeksiList.length]);

  const handleTogglePetugasInspeksi = (name: string) => {
    hasInitializedInspectorRef.current = true;
    setPetugasInspeksiList((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
    );
  };

  const handleAddCustomPetugasAngkut = () => {
    const clean = customPetugasAngkutInput.trim();
    if (!clean) return;
    hasInitializedInspectorRef.current = true;
    const matchedStd = QC_INSPECTOR_NAMES.find(
      (n) => n.toLowerCase() === clean.toLowerCase()
    );
    const finalName = matchedStd || clean;
    setPetugasInspeksiList((prev) =>
      prev.some((p) => p.toLowerCase() === finalName.toLowerCase())
        ? prev
        : [...prev, finalName]
    );
    setCustomPetugasAngkutInput("");
  };

  const customPetugasAngkutSelected = useMemo(
    () =>
      petugasInspeksiList.filter(
        (name) => !QC_INSPECTOR_NAMES.some((std) => std.toLowerCase() === name.toLowerCase())
      ),
    [petugasInspeksiList]
  );

  // Pemisahan Siap Kirim vs Sudah Dikirim
  const readyToShipAll = useMemo(
    () => records.filter((r) => !r.is_shipped),
    [records]
  );

  const shippedAll = useMemo(() => {
    return records
      .filter((r) => r.is_shipped)
      .sort((a, b) => {
        const dateA = a.tanggal_pengiriman || "";
        const dateB = b.tanggal_pengiriman || "";
        if (dateA !== dateB) return dateB.localeCompare(dateA);
        const tsA = a.shipped_at || a.created_at || "";
        const tsB = b.shipped_at || b.created_at || "";
        return tsB.localeCompare(tsA);
      });
  }, [records]);

  // Filter daftar Siap Kirim
  const filteredReadyItems = useMemo(() => {
    return readyToShipAll.filter((item) => {
      if (readyMesinFilter && item.nomor_mc !== readyMesinFilter) {
        return false;
      }
      if (readySearch.trim()) {
        const q = readySearch.toLowerCase();
        const fields = [
          item.nomor_mc,
          item.design_id,
          String(item.potongan_ke),
          item.no_customer || "",
          item.no_order_barang || "",
          item.tanggal_packing || "",
          item.petugas_packing || "",
        ];
        if (!fields.some((f) => f.toLowerCase().includes(q))) {
          return false;
        }
      }
      return true;
    });
  }, [readyToShipAll, readyMesinFilter, readySearch]);

  // Filter Riwayat Pengiriman
  const filteredShippedItems = useMemo(() => {
    return shippedAll.filter((item) => {
      if (historyFilters.tanggal && item.tanggal_pengiriman !== historyFilters.tanggal) {
        return false;
      }
      if (historyFilters.nomor_mc && item.nomor_mc !== historyFilters.nomor_mc) {
        return false;
      }
      if (historyFilters.potongan_ke.trim()) {
        const pFilter = historyFilters.potongan_ke.trim().toLowerCase();
        if (!String(item.potongan_ke).toLowerCase().includes(pFilter)) {
          return false;
        }
      }
      if (historyFilters.search.trim()) {
        const q = historyFilters.search.toLowerCase();
        const fields = [
          item.nomor_mc,
          item.design_id,
          String(item.potongan_ke),
          item.no_customer || "",
          item.no_order_barang || "",
          item.no_surat_jalan || "",
          item.petugas_inspeksi || "",
          item.petugas_pengiriman || "",
          item.catatan_pengiriman || "",
        ];
        if (!fields.some((f) => f.toLowerCase().includes(q))) {
          return false;
        }
      }
      return true;
    });
  }, [shippedAll, historyFilters]);

  // Kelompokkan Riwayat Pengiriman per Pengiriman (Tgl Pengiriman + No. Surat Jalan + Petugas)
  const shippingGroups = useMemo<ShippingBatchGroup[]>(() => {
    const map = new Map<string, ShippingBatchGroup>();
    filteredShippedItems.forEach((rec) => {
      const tgl = rec.tanggal_pengiriman || "-";
      const sj = rec.no_surat_jalan || "";
      const insp = rec.petugas_inspeksi || "";
      const pet = rec.petugas_pengiriman || "";
      const cat = rec.catatan_pengiriman || "";
      const batchTs = rec.shipped_at ? rec.shipped_at.slice(0, 16) : "";
      const key = `${tgl}__${sj}__${insp}__${pet}__${batchTs}`;

      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          groupKey: key,
          tanggal_pengiriman: tgl,
          no_surat_jalan: sj,
          petugas_inspeksi: insp,
          petugas_pengiriman: pet,
          catatan_pengiriman: cat,
          shipped_at: rec.shipped_at || rec.created_at || "",
          start_muat: rec.start_muat || null,
          finish_muat: rec.finish_muat || null,
          elapsed_seconds_muat: rec.elapsed_seconds_muat ?? null,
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
  }, [filteredShippedItems]);

  // KPI Riwayat Pengiriman
  const historyStats = useMemo(() => {
    const todayOperational = getShiftDate(new Date());
    const todayItems = shippedAll.filter((item) => item.tanggal_pengiriman === todayOperational);

    let totalBeratKg = 0;
    let totalPanel = 0;
    let totalMeter = 0;
    filteredShippedItems.forEach((item) => {
      totalBeratKg += Number(item.berat_kain || 0);
      if (item.is_meteran) {
        totalMeter += Number(item.total_panel || 0);
      } else {
        totalPanel += Number(item.total_panel || 0);
      }
    });

    return {
      todayCount: todayItems.length,
      filteredCount: filteredShippedItems.length,
      groupCount: shippingGroups.length,
      totalBeratKg,
      totalPanel,
      totalMeter,
    };
  }, [shippedAll, filteredShippedItems, shippingGroups]);

  // Ringkasan Siap Kirim terpilih
  const selectedList = useMemo(
    () => readyToShipAll.filter((item) => selectedIds.has(item.id)),
    [readyToShipAll, selectedIds]
  );

  const selectedTotals = useMemo(() => {
    let totalBeratKg = 0;
    let totalPanels = 0;
    let totalMeters = 0;
    selectedList.forEach((item) => {
      totalBeratKg += Number(item.berat_kain || 0);
      if (item.is_meteran) {
        totalMeters += Number(item.total_panel || 0);
      } else {
        totalPanels += Number(item.total_panel || 0);
      }
    });
    return { totalBeratKg, totalPanels, totalMeters };
  }, [selectedList]);

  // ==================== HANDLERS ====================
  const handleToggleItem = (id: string) => {
    const isAdding = !selectedIds.has(id);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (isAdding) {
      autoStartMuatTimerIfStandby();
    }
  };

  const handleSelectAll = (itemsToSelect: PackingBatchRecord[]) => {
    if (itemsToSelect.length === 0) return;
    const allSelected = itemsToSelect.every((i) => selectedIds.has(i.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        itemsToSelect.forEach((i) => next.delete(i.id));
      } else {
        itemsToSelect.forEach((i) => next.add(i.id));
      }
      return next;
    });
    if (!allSelected) {
      autoStartMuatTimerIfStandby();
    }
  };

  const handleSelectByScannedQr = (parsed: ParsedDjiQr): QrScanFeedback => {
    const mcTarget = String(parsed.nomor_mc || "").trim().toUpperCase();
    const potTarget = parsed.potongan_ke ? Number(parsed.potongan_ke) : null;
    const pcsTarget = parsed.pcs_index ? Number(parsed.pcs_index) : null;
    const designTarget = String(parsed.design_id || "").trim().toUpperCase();

    const matches = readyToShipAll.filter((item) => {
      const itemMc = String(item.nomor_mc || "").trim().toUpperCase();
      if (mcTarget && itemMc !== mcTarget) return false;
      if (potTarget !== null && !Number.isNaN(potTarget) && Number(item.potongan_ke) !== potTarget) {
        return false;
      }
      if (
        !mcTarget &&
        designTarget &&
        String(item.design_id || "").trim().toUpperCase() !== designTarget
      ) {
        return false;
      }
      return true;
    });

    const label = [
      mcTarget || designTarget || "Label",
      potTarget !== null && !Number.isNaN(potTarget) ? `Ke-${potTarget}` : null,
      pcsTarget !== null && !Number.isNaN(pcsTarget) ? `PCS #${pcsTarget}` : null,
    ]
      .filter(Boolean)
      .join(" ");

    if (matches.length === 0) {
      const alreadyShipped = shippedAll.find((item) => {
        const itemMc = String(item.nomor_mc || "").trim().toUpperCase();
        if (mcTarget && itemMc !== mcTarget) return false;
        if (potTarget !== null && !Number.isNaN(potTarget) && Number(item.potongan_ke) !== potTarget) {
          return false;
        }
        if (
          !mcTarget &&
          designTarget &&
          String(item.design_id || "").trim().toUpperCase() !== designTarget
        ) {
          return false;
        }
        return true;
      });
      if (alreadyShipped) {
        const warnMsg = `${alreadyShipped.nomor_mc} Ke-${alreadyShipped.potongan_ke} sudah dikirim (${alreadyShipped.tanggal_pengiriman || "-"}).`;
        showToast("error", warnMsg);
        return { status: "warning", message: warnMsg };
      }
      const msg = `${label} tidak ditemukan di daftar Siap Kirim (belum di-packing).`;
      showToast("error", msg);
      return { status: "error", message: `${label} tidak ada di Siap Kirim` };
    }

    const narrowed =
      pcsTarget !== null && !Number.isNaN(pcsTarget)
        ? matches.filter((m) => Number(m.pcs_index || 1) === pcsTarget)
        : matches;

    const pool = narrowed.length > 0 ? narrowed : matches;
    const targetItem = pool.find((m) => !selectedIds.has(m.id)) || pool[0];

    if (selectedIds.has(targetItem.id)) {
      const warnMsg = `${targetItem.nomor_mc} Ke-${targetItem.potongan_ke}${
        targetItem.pcs_index > 1 ? ` #${targetItem.pcs_index}` : ""
      } sudah dicentang untuk dikirim.`;
      showToast("error", warnMsg);
      return { status: "warning", message: warnMsg };
    }

    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.add(targetItem.id);
      return next;
    });
    autoStartMuatTimerIfStandby();

    if (activeTab !== "ready") {
      setActiveTab("ready");
    }
    if (readyMesinFilter && readyMesinFilter !== targetItem.nomor_mc) {
      setReadyMesinFilter("");
    }
    if (readySearch) {
      setReadySearch("");
    }

    setRecentlyScannedId(targetItem.id);
    setTimeout(() => {
      document.getElementById(`shipping-card-${targetItem.id}`)?.scrollIntoView({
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
    } (${targetItem.design_id}) masuk daftar kirim!`;
    showToast("success", okMsg);
    return { status: "ok", message: okMsg };
  };

  const handleUsbBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = usbScanInput.trim();
    if (!raw) return;
    const parsed = parseDjiQrPayload(raw);
    if (!parsed.nomor_mc && !parsed.potongan_ke && !parsed.design_id) {
      showToast("error", "Format barcode/QR tidak dikenali. Scan label atau ketik misal R1/642.");
      setUsbScanInput("");
      return;
    }
    handleSelectByScannedQr(parsed);
    setUsbScanInput("");
  };

  const handleConfirmShipping = async () => {
    if (selectedIds.size === 0) {
      showToast("error", "Pilih atau scan minimal 1 potongan siap kirim terlebih dahulu.");
      return;
    }
    if (!shippingDate) {
      showToast("error", "Tanggal Pengiriman wajib diisi.");
      return;
    }
    if (petugasInspeksiList.length === 0) {
      showToast("error", "Pilih minimal 1 nama Petugas Angkut / Muat Barang terlebih dahulu.");
      return;
    }

    setIsSubmittingShipping(true);
    try {
      const finalElapsedSec =
        muatTimerRunning && muatStartedAtMs
          ? muatAccumulatedSec + Math.max(0, Math.floor((Date.now() - muatStartedAtMs) / 1000))
          : muatElapsedSeconds;
      const startStr = muatStartTime || getCurrentWibHHMM();
      const finishStr = muatFinishTime || getCurrentWibHHMM();
      const effectiveElapsed =
        finalElapsedSec > 0 ? finalElapsedSec : computeSecondsFromHHMM(startStr, finishStr);

      const ids = Array.from(selectedIds);
      const res = await markPackingBatchesShipped({
        ids,
        tanggalPengiriman: shippingDate,
        petugasInspeksi: petugasInspeksiList.join(", "),
        petugasPengiriman: petugasPengiriman || undefined,
        noSuratJalan: noSuratJalan || undefined,
        catatanPengiriman: catatanPengiriman || undefined,
        startMuat: startStr,
        finishMuat: finishStr,
        elapsedSecondsMuat: effectiveElapsed,
      });

      if (res.success) {
        setSelectedIds(new Set());
        setNoSuratJalan("");
        setCatatanPengiriman("");
        handleResetMuatTimer();
        await fetchRecords();
        showToast(
          "success",
          `${res.updatedCount || ids.length} potongan ditandai Sudah Dikirim (${shippingDate}) & Tgl Pengiriman terisi otomatis di Laporan Potong Kain.`
        );
      } else {
        showToast("error", res.error || "Gagal menyimpan data pengiriman.");
      }
    } catch (err: any) {
      showToast("error", err?.message || "Terjadi kesalahan saat menyimpan pengiriman.");
    } finally {
      setIsSubmittingShipping(false);
    }
  };

  const handleExecuteUnmarkShipping = async () => {
    if (!confirmUnmarkTarget) return;
    const id = confirmUnmarkTarget.id;
    setUnmarkingId(id);
    try {
      const res = await unmarkPackingBatchesShipped([id]);
      if (res.success) {
        setConfirmUnmarkTarget(null);
        await fetchRecords();
        showToast(
          "success",
          `${confirmUnmarkTarget.nomor_mc} Ke-${confirmUnmarkTarget.potongan_ke} dikembalikan ke daftar Siap Kirim.`
        );
      } else {
        showToast("error", res.error || "Gagal membatalkan status pengiriman.");
      }
    } catch (err: any) {
      showToast("error", err?.message || "Terjadi kesalahan sistem.");
    } finally {
      setUnmarkingId(null);
    }
  };

  const toggleExpandGroup = (groupKey: string) => {
    setExpandedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto pb-28 animate-fadeIn px-2.5 sm:px-4 md:px-6">
      {/* Toast Notification */}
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

      {/* Unified Header & Controls Card */}
      <div className="bg-white/95 backdrop-blur-sm rounded-2xl p-4 sm:p-6 shadow-sm hover:shadow-md transition-shadow duration-300 border border-slate-200/80 relative mb-4 sm:mb-6">
        <div className="absolute top-0 left-6 right-6 h-[3px] bg-gradient-to-r from-emerald-400 via-teal-500 to-[#0070bc] rounded-full opacity-80" />

        {/* Header Top */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-emerald-600 via-teal-600 to-[#0070bc] text-white flex items-center justify-center shadow-lg shadow-emerald-600/25 shrink-0 ring-4 ring-emerald-50">
              <Truck className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.2]" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-2xl font-black text-slate-800 tracking-tight">
                  Siap Kirim &amp; Riwayat Pengiriman
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200/80 uppercase tracking-wide">
                  Tahap Lanjutan Packing
                </span>
              </div>
              <p className="text-xs sm:text-sm font-semibold text-slate-500 mt-0.5">
                Pilih atau scan barcode potongan kain yang sudah beres packing untuk mengisi otomatis kolom <strong>TGL PENGIRIMAN</strong> Laporan Potong Kain.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-stretch lg:self-auto">
            <Link
              href="/packing"
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-extrabold text-slate-600 flex items-center gap-1.5 transition-all whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#0070bc]" />
              <span>Antrian Packing</span>
            </Link>

            {/* Tab Switcher */}
            <div className="flex items-center gap-1.5 bg-slate-100/80 p-1.5 rounded-xl border border-slate-200/80 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setActiveTab("ready")}
                className={`px-3.5 py-2 rounded-lg text-xs font-black transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                  activeTab === "ready"
                    ? "bg-white text-emerald-700 shadow-xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <Boxes className="w-3.5 h-3.5" />
                <span>Siap Kirim</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                    readyToShipAll.length > 0
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {readyToShipAll.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("history")}
                className={`px-3.5 py-2 rounded-lg text-xs font-black transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                  activeTab === "history"
                    ? "bg-white text-[#0070bc] shadow-xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Riwayat Pengiriman</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-sky-100 text-[#0070bc]">
                  {shippedAll.length}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Sub-Controls di dalam Header Card */}
        {activeTab === "ready" ? (
          <div className="pt-5 space-y-4">
            {/* Search, Filter & Refresh */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2.5 flex-1">
                <div className="relative flex-1 sm:max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={readySearch}
                    onChange={(e) => setReadySearch(e.target.value)}
                    placeholder="Cari mesin, desain, pot, customer, tgl packing..."
                    className="h-10 pl-9 pr-3.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 outline-none text-xs font-bold text-slate-800 w-full transition-all"
                  />
                </div>

                <div className="relative">
                  <select
                    value={readyMesinFilter}
                    onChange={(e) => setReadyMesinFilter(e.target.value)}
                    className="h-10 pl-3.5 pr-8 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#0070bc] outline-none text-xs font-bold text-slate-800 cursor-pointer appearance-none"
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

                {(readySearch || readyMesinFilter) && (
                  <button
                    type="button"
                    onClick={() => {
                      setReadySearch("");
                      setReadyMesinFilter("");
                    }}
                    className="h-10 px-3 rounded-xl text-xs font-bold text-rose-500 hover:bg-rose-50 flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={fetchRecords}
                disabled={isLoading}
                className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
                <span>Refresh Data</span>
              </button>
            </div>

            {/* Scanner Bar USB & Kamera QR */}
            <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5 p-3 rounded-2xl bg-gradient-to-r from-emerald-50/80 via-sky-50/60 to-white border border-emerald-200/70">
              <form onSubmit={handleUsbBarcodeSubmit} className="relative flex-1 flex items-center gap-2">
                <div className="relative flex-1">
                  <ScanBarcode className="w-4 h-4 text-emerald-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={usbScanInput}
                    onChange={(e) => setUsbScanInput(e.target.value)}
                    placeholder="Scan QR/Barcode atau ketik R1/642 + Enter"
                    className="h-10 pl-10 pr-3.5 rounded-xl border border-emerald-200 bg-white focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 outline-none text-xs font-bold text-slate-800 w-full transition-all"
                  />
                </div>
                <button
                  type="submit"
                  className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black cursor-pointer shrink-0 transition-all"
                >
                  Scan / Pilih
                </button>
              </form>

              <button
                type="button"
                onClick={() => setIsQrScannerOpen(true)}
                className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-sm shadow-emerald-200 flex items-center justify-center gap-2 cursor-pointer transition-all shrink-0"
              >
                <QrCode className="w-4 h-4" />
                <span>Kamera Scan QR / Barcode</span>
              </button>
            </div>
          </div>
        ) : (
          /* FILTER RIWAYAT PENGIRIMAN */
          <div className="pt-5">
            <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3 flex-wrap gap-2">
              <span className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-[#0070bc]" />
                Filter Riwayat Pengiriman
              </span>

              <div className="flex items-center gap-2">
                {(historyFilters.tanggal ||
                  historyFilters.nomor_mc ||
                  historyFilters.potongan_ke ||
                  historyFilters.search) && (
                  <button
                    type="button"
                    onClick={() =>
                      setHistoryFilters({ tanggal: "", nomor_mc: "", potongan_ke: "", search: "" })
                    }
                    className="text-[11px] font-bold text-rose-500 hover:text-rose-600 flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Filter
                  </button>
                )}

                <button
                  type="button"
                  onClick={fetchRecords}
                  disabled={isLoading}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoading ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Tanggal Pengiriman</span>
                </label>
                <input
                  type="date"
                  value={historyFilters.tanggal}
                  onChange={(e) =>
                    setHistoryFilters({ ...historyFilters, tanggal: e.target.value })
                  }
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
                    onChange={(e) =>
                      setHistoryFilters({ ...historyFilters, nomor_mc: e.target.value })
                    }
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
                  placeholder="Contoh: 642..."
                  className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-xs font-bold text-slate-800 shadow-xs w-full"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-[#0070bc]" />
                  <span>No. SJ / Customer / Desain</span>
                </label>
                <input
                  type="text"
                  value={historyFilters.search}
                  onChange={(e) =>
                    setHistoryFilters({ ...historyFilters, search: e.target.value })
                  }
                  placeholder="Cari No. SJ, customer, petugas..."
                  className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-xs font-bold text-slate-800 shadow-xs w-full"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ===================== TAB 1: SIAP KIRIM ===================== */}
      {activeTab === "ready" && (
        <div className="space-y-6 animate-fadeIn">
          {/* Panel Form Pengiriman */}
          <div className="bg-white/95 backdrop-blur-sm p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80 relative overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-600 shrink-0">
                  <Send className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm sm:text-base font-black text-slate-800">
                    Form Konfirmasi Pengiriman
                  </h2>
                  <p className="text-[11px] font-medium text-slate-500">
                    Centang potongan di bawah (atau scan barcode), lalu simpan tanggal pengirimannya.
                  </p>
                </div>
              </div>

              {filteredReadyItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectAll(filteredReadyItems)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/50 text-xs font-extrabold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer transition-all shrink-0"
                >
                  <CheckCheck className="w-4 h-4 text-emerald-600" />
                  <span>
                    {filteredReadyItems.every((i) => selectedIds.has(i.id))
                      ? "Batal Pilih Semua"
                      : `Pilih Semua (${filteredReadyItems.length})`}
                  </span>
                </button>
              )}
            </div>

            {/* Stopwatch Muat Barang Realtime */}
            <div className="mt-4 p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 text-white border border-slate-800/80 space-y-3">
              {/* Baris Atas: Judul + Status di kiri, Angka Stopwatch di kanan */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-300 shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-black uppercase tracking-wider text-slate-300 leading-tight">
                      Stopwatch Muat Barang
                    </div>
                    <div className="mt-1">
                      {muatTimerRunning ? (
                        <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 animate-pulse inline-flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                          Berjalan
                        </span>
                      ) : muatElapsedSeconds > 0 ? (
                        <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black bg-sky-500/20 text-sky-300 border border-sky-500/30 inline-flex items-center">
                          Dijeda
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black bg-slate-800 text-slate-400 border border-slate-700 inline-flex items-center">
                          Auto saat pilih / scan
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="text-2xl sm:text-3xl font-black font-mono tracking-wider text-sky-300 tabular-nums leading-none shrink-0">
                  {formatDuration(muatElapsedSeconds)}
                </div>
              </div>

              {/* Baris Bawah: Kontrol tombol di kiri, Input Mulai & Selesai sejajar di kanan */}
              <div className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div className="flex items-center gap-2">
                  {!muatTimerRunning ? (
                    <button
                      type="button"
                      onClick={handleStartMuatTimer}
                      className="flex-1 sm:flex-none justify-center h-9 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-black text-xs flex items-center gap-1.5 cursor-pointer transition-all"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>{muatElapsedSeconds > 0 ? "Lanjutkan" : "Mulai"}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handlePauseMuatTimer}
                      className="flex-1 sm:flex-none justify-center h-9 px-4 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-500/30 font-black text-xs flex items-center gap-1.5 cursor-pointer transition-all"
                    >
                      <Pause className="w-3.5 h-3.5 fill-current" />
                      <span>Jeda</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleResetMuatTimer}
                    className="h-9 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                    title="Reset Stopwatch Muat"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:w-64 lg:w-72 shrink-0">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Mulai (WIB)
                    </label>
                    <input
                      type="time"
                      value={muatStartTime}
                      onChange={(e) => setMuatStartTime(e.target.value)}
                      className="h-9 px-2.5 rounded-lg border border-slate-700 bg-slate-900/90 text-white text-xs font-bold w-full outline-none focus:border-sky-400"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Selesai (WIB)
                    </label>
                    <input
                      type="time"
                      value={muatFinishTime}
                      onChange={(e) => setMuatFinishTime(e.target.value)}
                      className="h-9 px-2.5 rounded-lg border border-slate-700 bg-slate-900/90 text-white text-xs font-bold w-full outline-none focus:border-sky-400"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-3.5 pt-4">
              {/* Baris Utama: Tanggal Pengiriman + Toggle Opsional + Tombol Kirim */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div className="space-y-1.5 sm:w-56 shrink-0">
                  <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Tanggal Pengiriman</span>
                    <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={shippingDate}
                    onChange={(e) => setShippingDate(e.target.value)}
                    className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 bg-slate-50/70 focus:bg-white outline-none transition-all text-xs font-bold text-slate-800 w-full"
                  />
                </div>

                <div className="flex items-center gap-2 flex-1 sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setShowOptionalShippingFields((prev) => !prev)}
                    className={`h-11 px-3.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer transition-all flex-1 sm:flex-none ${
                      showOptionalShippingFields ||
                      noSuratJalan.trim() ||
                      petugasPengiriman.trim() ||
                      catatanPengiriman.trim()
                        ? "border-sky-300 bg-sky-50/70 text-[#0070bc]"
                        : "border-slate-200 bg-slate-50/70 hover:bg-slate-100/80 text-slate-600"
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>Info Tambahan</span>
                    {(noSuratJalan.trim() || petugasPengiriman.trim() || catatanPengiriman.trim()) && (
                      <span className="w-2 h-2 rounded-full bg-[#0070bc]" />
                    )}
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        showOptionalShippingFields ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={handleConfirmShipping}
                    disabled={isSubmittingShipping || selectedIds.size === 0}
                    className="h-11 px-4 sm:px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-black shadow-md shadow-emerald-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 transition-all"
                  >
                    {isSubmittingShipping ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span>Kirim ({selectedIds.size})</span>
                  </button>
                </div>
              </div>

              {/* Field Opsional (Tersembunyi secara default) */}
              {showOptionalShippingFields && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/60 animate-fadeIn">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5 text-[#0070bc]" />
                      <span>No. Surat Jalan</span>
                      <span className="text-[10px] text-slate-400 font-normal lowercase">(opsional)</span>
                    </label>
                    <input
                      type="text"
                      value={noSuratJalan}
                      onChange={(e) => setNoSuratJalan(e.target.value)}
                      placeholder="Contoh: SJ-2026-001"
                      className="h-10 px-3 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 bg-white outline-none transition-all text-xs font-bold text-slate-800 w-full"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Supir / Ekspedisi</span>
                      <span className="text-[10px] text-slate-400 font-normal lowercase">(opsional)</span>
                    </label>
                    <input
                      type="text"
                      value={petugasPengiriman}
                      onChange={(e) => setPetugasPengiriman(e.target.value)}
                      placeholder="Nama supir / ekspedisi..."
                      className="h-10 px-3 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 bg-white outline-none transition-all text-xs font-bold text-slate-800 w-full"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-slate-400" />
                      <span>Catatan Kirim</span>
                      <span className="text-[10px] text-slate-400 font-normal lowercase">(opsional)</span>
                    </label>
                    <input
                      type="text"
                      value={catatanPengiriman}
                      onChange={(e) => setCatatanPengiriman(e.target.value)}
                      placeholder="Catatan pengiriman..."
                      className="h-10 px-3 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 bg-white outline-none transition-all text-xs font-medium text-slate-800 w-full"
                    />
                  </div>
                </div>
              )}

              {/* Multi-pilih Petugas Angkut / Muat Barang */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#0070bc]" />
                    <span>Petugas Angkut / Muat Barang</span>
                    <span className="text-rose-500">*</span>
                    <span className="text-[10px] text-slate-400 font-normal lowercase">
                      (wajib • bisa pilih lebih dari 1)
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    {petugasInspeksiList.length > 0 && (
                      <>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-sky-50 text-[#0070bc] border border-sky-200">
                          {petugasInspeksiList.length} Petugas Dipilih
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            hasInitializedInspectorRef.current = true;
                            setPetugasInspeksiList([]);
                          }}
                          className="text-[11px] font-bold text-rose-500 hover:text-rose-600 cursor-pointer"
                        >
                          Hapus Pilihan
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                  <div className="grid grid-cols-3 lg:flex lg:flex-wrap items-center gap-1.5 lg:gap-2">
                    {QC_INSPECTOR_NAMES.map((name) => {
                      const isChecked = petugasInspeksiList.includes(name);
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => handleTogglePetugasInspeksi(name)}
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

                    {customPetugasAngkutSelected.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => handleTogglePetugasInspeksi(name)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center lg:justify-start gap-1.5 cursor-pointer border bg-[#0070bc] text-white border-[#0070bc] shadow-xs"
                        title="Klik untuk hapus"
                      >
                        <span className="truncate">{name}</span>
                        <X className="w-3 h-3 shrink-0" />
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 pt-1 border-t border-slate-200/70">
                    <input
                      type="text"
                      value={customPetugasAngkutInput}
                      onChange={(e) => setCustomPetugasAngkutInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddCustomPetugasAngkut();
                        }
                      }}
                      placeholder="Tambah nama petugas angkut lain (opsional)..."
                      className="h-9 px-3 rounded-lg border border-slate-200 bg-white focus:border-[#0070bc] focus:ring-2 focus:ring-sky-500/10 outline-none text-xs font-semibold text-slate-800 flex-1"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomPetugasAngkut}
                      disabled={!customPetugasAngkutInput.trim()}
                      className="h-9 px-3 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-all shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Grid Potongan Siap Kirim */}
          <div className="bg-white/95 backdrop-blur-sm p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80">
            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-14 text-slate-400 gap-3">
                <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
                <p className="text-xs font-bold">Memuat daftar potongan siap kirim...</p>
              </div>
            ) : filteredReadyItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center gap-2.5 bg-slate-50/60 rounded-2xl border border-dashed border-slate-200">
                <Boxes className="w-9 h-9 text-slate-300" />
                <h3 className="text-sm font-black text-slate-700">
                  {readyToShipAll.length === 0
                    ? "Belum Ada Potongan Siap Kirim"
                    : "Tidak Ada Potongan Sesuai Filter"}
                </h3>
                <p className="text-xs text-slate-500 max-w-md">
                  {readyToShipAll.length === 0
                    ? "Potongan yang sudah selesai di-pack pada halaman Antrian & Tracking Packing akan otomatis muncul di sini."
                    : "Coba ubah kata kunci pencarian atau filter mesin."}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                {filteredReadyItems.map((item) => {
                  const isSelected = selectedIds.has(item.id);
                  const isPulsed = recentlyScannedId === item.id;
                  return (
                    <div
                      key={item.id}
                      id={`shipping-card-${item.id}`}
                      onClick={() => handleToggleItem(item.id)}
                      className={`group p-3.5 rounded-2xl border-2 transition-all cursor-pointer select-none flex flex-col justify-between gap-2.5 ${
                        isPulsed
                          ? "border-emerald-500 bg-emerald-50/90 ring-4 ring-emerald-200/70 scale-[1.01]"
                          : isSelected
                          ? "border-emerald-500 bg-emerald-50/60 shadow-sm"
                          : "border-slate-200/90 bg-white hover:border-emerald-300 hover:shadow-sm"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="px-2 py-0.5 bg-slate-900 text-sky-300 font-black rounded-lg text-[11px]">
                            {item.nomor_mc}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-black text-[11px]">
                            Ke-{item.potongan_ke}
                          </span>
                          {item.pcs_index > 1 && (
                            <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-black text-[10px]">
                              #{item.pcs_index}
                            </span>
                          )}
                        </div>

                        <div
                          className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all shrink-0 ${
                            isSelected
                              ? "bg-emerald-600 border-emerald-600 text-white"
                              : "border-slate-300 bg-white group-hover:border-emerald-400"
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </div>
                      </div>

                      <div>
                        <div
                          className="text-xs sm:text-sm font-black text-slate-800 truncate"
                          title={item.design_id}
                        >
                          {item.design_id}
                        </div>
                        {(item.no_customer || item.no_order_barang) && (
                          <div className="text-[11px] font-bold text-[#0070bc] truncate mt-0.5">
                            Cust: {item.no_customer || "-"}
                            {item.no_order_barang ? ` • Order: ${item.no_order_barang}` : ""}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1 border-t border-slate-100 pt-2">
                        <div className="text-[11px] font-bold text-slate-600 flex items-center justify-between gap-1">
                          <span>
                            {item.total_panel !== undefined
                              ? `${item.total_panel} ${item.is_meteran ? "Mtr" : "Pnl"}`
                              : "-"}
                          </span>
                          {item.berat_kain && item.berat_kain > 0 ? (
                            <span className="text-slate-800 font-black">{item.berat_kain} Kg</span>
                          ) : null}
                        </div>

                        {item.final_grade_a !== undefined && (
                          <div className="flex items-center gap-2 text-[10.5px] font-extrabold">
                            <span className="text-emerald-700">A:{item.final_grade_a}</span>
                            {(item.final_grade_b || 0) > 0 && (
                              <span className="text-amber-600">B:{item.final_grade_b}</span>
                            )}
                            {(item.final_grade_bs || 0) > 0 && (
                              <span className="text-rose-600">BS:{item.final_grade_bs}</span>
                            )}
                          </div>
                        )}

                        <div className="text-[10px] text-slate-400 font-semibold flex items-center justify-between gap-1">
                          <span>Pack: {item.tanggal_packing} ({item.petugas_packing})</span>
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-extrabold text-[9.5px] border border-amber-200/70">
                            Siap Kirim
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sticky Bottom Action Bar */}
          {selectedIds.size > 0 && (
            <div className="fixed bottom-4 sm:bottom-5 left-1/2 -translate-x-1/2 z-40 bg-slate-900/95 backdrop-blur-md text-white w-[calc(100%-1.5rem)] max-w-xl md:w-auto md:max-w-[calc(100vw-3rem)] px-4 sm:px-5 py-3 rounded-2xl md:rounded-full shadow-2xl border border-slate-700/70 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-5 animate-in slide-in-from-bottom-5">
              <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap sm:flex-nowrap min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                <span className="text-xs font-black whitespace-nowrap">
                  {selectedIds.size} Siap Kirim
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
                <span className="text-[11px] font-bold text-emerald-300 whitespace-nowrap">
                  Tgl: {shippingDate || "-"}
                </span>
              </div>

              <button
                type="button"
                onClick={handleConfirmShipping}
                disabled={isSubmittingShipping}
                className="px-4 sm:px-5 py-2.5 sm:py-2 rounded-xl md:rounded-full bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 active:scale-95 text-white font-black text-xs shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-50"
              >
                {isSubmittingShipping ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>Tandai Sudah Dikirim</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ===================== TAB 2: RIWAYAT PENGIRIMAN ===================== */}
      {activeTab === "history" && (
        <div className="space-y-6 animate-fadeIn">
          {/* KPI Pengiriman */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white/95 backdrop-blur-sm p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
                <Truck className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Dikirim Hari Ini
                </p>
                <h3 className="text-2xl font-black text-slate-800">
                  {historyStats.todayCount}{" "}
                  <span className="text-xs font-semibold text-slate-400">Potongan</span>
                </h3>
              </div>
            </div>

            <div className="bg-white/95 backdrop-blur-sm p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-[#0070bc] shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Total Terkirim (Filter)
                </p>
                <h3 className="text-2xl font-black text-slate-800">
                  {historyStats.filteredCount}{" "}
                  <span className="text-xs font-semibold text-slate-400">
                    Potongan ({historyStats.groupCount} Pengiriman)
                  </span>
                </h3>
              </div>
            </div>

            <div className="bg-white/95 backdrop-blur-sm p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
                <Scale className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Total Berat Terkirim
                </p>
                <h3 className="text-2xl font-black text-slate-800">
                  {historyStats.totalBeratKg.toFixed(1)}{" "}
                  <span className="text-xs font-semibold text-slate-400">Kg</span>
                </h3>
              </div>
            </div>

            <div className="bg-white/95 backdrop-blur-sm p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600 shrink-0">
                <Package className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Total Ukuran Terkirim
                </p>
                <h3 className="text-xl font-black text-slate-800">
                  {[
                    historyStats.totalPanel > 0 ? `${historyStats.totalPanel} Pnl` : "",
                    historyStats.totalMeter > 0 ? `${historyStats.totalMeter} Mtr` : "",
                  ]
                    .filter(Boolean)
                    .join(" / ") || "0"}
                </h3>
              </div>
            </div>
          </div>

          {/* Container Riwayat Pengiriman */}
          <div className="bg-white/95 backdrop-blur-sm p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-[#0070bc]" />
                <h2 className="text-sm sm:text-base font-black text-slate-800">
                  Daftar Riwayat Pengiriman
                </h2>
              </div>

              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/80 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setHistoryViewMode("detail")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-all ${
                    historyViewMode === "detail"
                      ? "bg-white text-slate-800 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <List className="w-3.5 h-3.5 text-[#0070bc]" />
                  <span>Tabel Detail</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryViewMode("grouped")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-all ${
                    historyViewMode === "grouped"
                      ? "bg-white text-slate-800 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Per Surat Jalan / Batch</span>
                </button>
              </div>
            </div>

            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-14 text-slate-400 gap-3">
                <Loader2 className="w-7 h-7 animate-spin text-[#0070bc]" />
                <p className="text-xs font-bold">Memuat riwayat pengiriman...</p>
              </div>
            ) : filteredShippedItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center gap-2.5 bg-slate-50/60 rounded-2xl border border-dashed border-slate-200">
                <Truck className="w-9 h-9 text-slate-300" />
                <h3 className="text-sm font-black text-slate-700">
                  {shippedAll.length === 0
                    ? "Belum Ada Riwayat Pengiriman"
                    : "Tidak Ada Data Sesuai Filter"}
                </h3>
                <p className="text-xs text-slate-500 max-w-md">
                  {shippedAll.length === 0
                    ? "Pilih potongan di tab Siap Kirim lalu tandai Sudah Dikirim untuk mencatat riwayat pengiriman."
                    : "Coba ubah tanggal, mesin, atau kata kunci pencarian."}
                </p>
              </div>
            ) : historyViewMode === "detail" ? (
              <div className="overflow-x-auto no-scrollbar rounded-xl border border-slate-200">
                <table className="w-full min-w-[880px] text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider">
                        Tgl Pengiriman
                      </th>
                      <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider">
                        No. SJ &amp; Petugas
                      </th>
                      <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider">
                        Mesin / Potongan
                      </th>
                      <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider">
                        Desain
                      </th>
                      <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider">
                        Customer / Order
                      </th>
                      <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider">
                        Ukuran / Berat
                      </th>
                      <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider">
                        Grade Final
                      </th>
                      <th className="py-3 px-3.5 font-black text-[10px] uppercase tracking-wider text-center">
                        Aksi
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700 font-semibold">
                    {filteredShippedItems.map((record) => (
                      <tr key={record.id} className="hover:bg-emerald-50/30 transition-colors">
                        <td className="py-3 px-3.5">
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-black text-[11px] inline-flex items-center gap-1 whitespace-nowrap">
                            <Calendar className="w-3 h-3" />
                            {record.tanggal_pengiriman || "-"}
                          </span>
                          <div className="text-[10px] text-slate-400 mt-1">
                            Pack: {record.tanggal_packing}
                            {record.elapsed_seconds_muat && record.elapsed_seconds_muat > 0
                              ? ` • Muat: ${formatHumanDuration(record.elapsed_seconds_muat)}`
                              : ""}
                          </div>
                        </td>
                        <td className="py-3 px-3.5">
                          <div className="text-xs font-extrabold text-slate-800">
                            {record.no_surat_jalan ? `SJ: ${record.no_surat_jalan}` : "Tanpa No. SJ"}
                          </div>
                          <div className="text-[10.5px] text-slate-500 space-x-1">
                            {record.petugas_inspeksi && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-50 text-[#0070bc] font-bold">
                                Angkut: {record.petugas_inspeksi}
                              </span>
                            )}
                            <span>{record.petugas_pengiriman || "-"}</span>
                            {record.catatan_pengiriman ? `• ${record.catatan_pengiriman}` : ""}
                          </div>
                        </td>
                        <td className="py-3 px-3.5">
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 bg-slate-900 text-sky-300 font-black rounded-md text-[11px]">
                              {record.nomor_mc}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-black text-[11px]">
                              Ke-{record.potongan_ke}
                            </span>
                            {record.pcs_index > 1 && (
                              <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-black text-[10px]">
                                #{record.pcs_index}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3.5 font-extrabold text-slate-800">
                          {record.design_id}
                        </td>
                        <td className="py-3 px-3.5">
                          <div className="text-xs font-bold text-slate-700">
                            {record.no_customer || "-"}
                          </div>
                          {record.no_order_barang && (
                            <div className="text-[10px] text-slate-400">
                              Order: {record.no_order_barang}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3.5">
                          <div className="text-xs font-bold">
                            {record.total_panel !== undefined
                              ? `${record.total_panel} ${record.is_meteran ? "Mtr" : "Pnl"}`
                              : "-"}
                            {record.berat_kain && record.berat_kain > 0
                              ? ` • ${record.berat_kain} Kg`
                              : ""}
                          </div>
                        </td>
                        <td className="py-3 px-3.5">
                          {record.final_grade_a !== undefined ? (
                            <div className="flex items-center gap-2 text-[11px] font-extrabold">
                              <span className="text-emerald-700">A:{record.final_grade_a}</span>
                              {(record.final_grade_b || 0) > 0 && (
                                <span className="text-amber-600">B:{record.final_grade_b}</span>
                              )}
                              {(record.final_grade_bs || 0) > 0 && (
                                <span className="text-rose-600">BS:{record.final_grade_bs}</span>
                              )}
                            </div>
                          ) : (
                            "-"
                          )}
                        </td>
                        <td className="py-3 px-3.5 text-center">
                          <button
                            type="button"
                            onClick={() => setConfirmUnmarkTarget(record)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-amber-300 hover:bg-amber-50 text-slate-600 hover:text-amber-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-all"
                            title="Batalkan pengiriman dan kembalikan ke Siap Kirim"
                          >
                            <Undo2 className="w-3 h-3" />
                            <span>Batalkan</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              /* Grouped View per Pengiriman / No. Surat Jalan */
              <div className="space-y-3.5">
                {shippingGroups.map((group) => {
                  const isExpanded = expandedGroupKeys.has(group.groupKey);
                  return (
                    <div
                      key={group.groupKey}
                      className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs"
                    >
                      <div
                        onClick={() => toggleExpandGroup(group.groupKey)}
                        className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/80 transition-colors"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-black text-xs inline-flex items-center gap-1.5">
                              <Calendar className="w-3.5 h-3.5" />
                              {group.tanggal_pengiriman}
                            </span>
                            <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-[#0070bc] font-black text-xs">
                              {group.no_surat_jalan
                                ? `SJ: ${group.no_surat_jalan}`
                                : "Tanpa No. SJ"}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-black">
                              {group.items.length} Potongan
                            </span>
                            {group.elapsed_seconds_muat && group.elapsed_seconds_muat > 0 && (
                              <span className="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-black inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {formatHumanDuration(group.elapsed_seconds_muat)}
                                {group.start_muat && group.finish_muat
                                  ? ` (${group.start_muat}–${group.finish_muat})`
                                  : ""}
                              </span>
                            )}
                            {group.machines.map((mc) => (
                              <span
                                key={mc}
                                className="px-2 py-0.5 bg-slate-100 text-slate-700 font-black rounded-md text-[10px]"
                              >
                                {mc}
                              </span>
                            ))}
                          </div>

                          <div className="flex items-center gap-2 flex-wrap text-xs font-semibold text-slate-600">
                            {group.petugas_inspeksi && (
                              <span className="px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-[#0070bc] font-extrabold text-[11px]">
                                Angkut: {group.petugas_inspeksi}
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1">
                              <User className="w-3.5 h-3.5 text-emerald-600" />
                              <strong className="text-slate-800">
                                {group.petugas_pengiriman || "Ekspedisi tidak dicatat"}
                              </strong>
                            </span>
                            {group.totalPanelCount > 0 && (
                              <span>• {group.totalPanelCount} Panel</span>
                            )}
                            {group.totalMeterCount > 0 && (
                              <span>• {group.totalMeterCount} Meter</span>
                            )}
                            {group.totalBeratKg > 0 && (
                              <span className="font-bold text-slate-800">
                                • {group.totalBeratKg.toFixed(1)} Kg
                              </span>
                            )}
                            {group.catatan_pengiriman && (
                              <span className="text-slate-500 italic">
                                • &ldquo;{group.catatan_pengiriman}&rdquo;
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 shrink-0">
                          <span className="text-[11px] font-bold text-slate-400">
                            {isExpanded ? "Sembunyikan" : "Lihat Rincian"}
                          </span>
                          <div
                            className={`p-1.5 rounded-xl bg-slate-100 text-slate-500 transition-transform duration-200 ${
                              isExpanded ? "rotate-180 text-[#0070bc] bg-sky-50" : ""
                            }`}
                          >
                            <ChevronDown className="w-4 h-4" />
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-slate-100 bg-slate-50/70 p-3 sm:p-4">
                          <div className="overflow-x-auto no-scrollbar rounded-xl border border-slate-200 bg-white">
                            <table className="w-full min-w-[640px] text-left text-xs border-collapse">
                              <thead>
                                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                                  <th className="py-2.5 px-3 font-black text-[10px] uppercase">
                                    Mesin / Potongan
                                  </th>
                                  <th className="py-2.5 px-3 font-black text-[10px] uppercase">
                                    Desain
                                  </th>
                                  <th className="py-2.5 px-3 font-black text-[10px] uppercase">
                                    Customer
                                  </th>
                                  <th className="py-2.5 px-3 font-black text-[10px] uppercase">
                                    Ukuran / Berat
                                  </th>
                                  <th className="py-2.5 px-3 font-black text-[10px] uppercase text-center">
                                    Aksi
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 text-slate-700 font-semibold">
                                {group.items.map((record) => (
                                  <tr key={record.id} className="hover:bg-slate-50">
                                    <td className="py-2.5 px-3">
                                      <div className="flex items-center gap-1.5">
                                        <span className="px-2 py-0.5 bg-slate-900 text-sky-300 font-black rounded-md text-[11px]">
                                          {record.nomor_mc}
                                        </span>
                                        <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-black text-[11px]">
                                          Ke-{record.potongan_ke}
                                        </span>
                                        {record.pcs_index > 1 && (
                                          <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-black text-[10px]">
                                            #{record.pcs_index}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-3 font-extrabold text-slate-800">
                                      {record.design_id}
                                    </td>
                                    <td className="py-2.5 px-3">
                                      {record.no_customer || "-"}
                                    </td>
                                    <td className="py-2.5 px-3">
                                      {record.total_panel !== undefined
                                        ? `${record.total_panel} ${record.is_meteran ? "Mtr" : "Pnl"}`
                                        : "-"}
                                      {record.berat_kain && record.berat_kain > 0
                                        ? ` • ${record.berat_kain} Kg`
                                        : ""}
                                    </td>
                                    <td className="py-2.5 px-3 text-center">
                                      <button
                                        type="button"
                                        onClick={() => setConfirmUnmarkTarget(record)}
                                        className="px-2.5 py-1 rounded-lg border border-slate-200 hover:border-amber-300 hover:bg-amber-50 text-slate-600 hover:text-amber-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Undo2 className="w-3 h-3" />
                                        <span>Batalkan</span>
                                      </button>
                                    </td>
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
        </div>
      )}

      {/* Modal Konfirmasi Batalkan Pengiriman */}
      {confirmUnmarkTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-100 flex flex-col gap-4">
            <div className="flex items-center gap-3 text-amber-600">
              <div className="w-10 h-10 rounded-2xl bg-amber-50 flex items-center justify-center shrink-0">
                <Undo2 className="w-5 h-5 text-amber-600" />
              </div>
              <h3 className="text-base font-black text-slate-800">
                Batalkan Status Pengiriman?
              </h3>
            </div>
            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              Potongan <strong>{confirmUnmarkTarget.nomor_mc}</strong>{" "}
              <strong>Ke-{confirmUnmarkTarget.potongan_ke}</strong> (
              <strong>{confirmUnmarkTarget.design_id}</strong>) akan dikembalikan dari{" "}
              <em>Sudah Dikirim ({confirmUnmarkTarget.tanggal_pengiriman})</em> ke daftar{" "}
              <strong>Siap Kirim</strong>, dan kolom TGL PENGIRIMAN di Laporan Potong Kain akan dikosongkan.
            </p>
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmUnmarkTarget(null)}
                disabled={Boolean(unmarkingId)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-extrabold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handleExecuteUnmarkShipping}
                disabled={Boolean(unmarkingId)}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black shadow-md shadow-amber-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {unmarkingId ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Undo2 className="w-3.5 h-3.5" />
                )}
                Ya, Kembalikan ke Siap Kirim
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Scan QR / Barcode Kamera */}
      <QrScannerModal
        isOpen={isQrScannerOpen}
        onClose={() => setIsQrScannerOpen(false)}
        onScanSuccess={handleSelectByScannedQr}
        title="Scan QR / Barcode Siap Kirim"
        subtitle="Scan label potongan kain yang siap dikirim untuk otomatis mencentang daftar pengiriman"
        continuous={true}
        continuousActionLabel={`Selesai (${selectedIds.size} Siap Kirim)`}
      />
    </div>
  );
}
