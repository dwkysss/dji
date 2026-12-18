"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  searchEmployeeHistory,
} from "@/actions/employee-actions";
import { REGISTERED_MACHINES } from "@/lib/constants";
import { getShiftDate, formatDurationSmart } from "@/lib/shift-utils";
import CompactHeaderCard from "@/components/forms/CompactHeaderCard";
import {
  Search,
  Loader2,
  RefreshCw,
  Calendar,
  Package,
  Filter,
  X,
  Eye,
  Clock,
  User,
  Hash,
  Box,
  ClipboardList,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Edit,
  HelpCircle,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  Cpu,
  Scissors,
  QrCode,
  Printer,
} from "lucide-react";
import { useRouter } from "next/navigation";
import DateRangePicker from "@/components/ui/DateRangePicker";
import QrScannerModal, { ParsedDjiQr } from "@/components/modals/QrScannerModal";
import ProductionPlanBarcodeModal, { PlanBarcodeData } from "@/components/modals/ProductionPlanBarcodeModal";
import BatchA4BarcodeModal from "@/components/modals/BatchA4BarcodeModal";
import {
  readActiveSimulatedEntry,
  readFinalizedSimulatedBatches,
  clearAllLocalSimulations,
} from "@/lib/local-sim-block";

// Helper Fallbacks (if DB fetch fails)
const FALLBACK_OPERATORS = [
  // Shift A
  { id: 1, name: "Rohmat", shift: "A" },
  { id: 2, name: "M.Alwi", shift: "A" },
  { id: 3, name: "Anwar", shift: "A" },
  { id: 4, name: "Jaya", shift: "A" },
  { id: 5, name: "Riki S", shift: "A" },
  { id: 6, name: "Sandi M", shift: "A" },
  { id: 7, name: "Padlan", shift: "A" },
  { id: 8, name: "Rissa A", shift: "A" },
  { id: 9, name: "Devi K", shift: "A" },
  { id: 10, name: "Novi S", shift: "A" },
  { id: 11, name: "Udin", shift: "A" },
  // Shift B
  { id: 12, name: "Irfan", shift: "B" },
  { id: 13, name: "Anton", shift: "B" },
  { id: 14, name: "Ahmad S", shift: "B" },
  { id: 15, name: "Saepudin", shift: "B" },
  { id: 16, name: "Parid", shift: "B" },
  { id: 17, name: "Noval", shift: "B" },
  { id: 18, name: "Sigit", shift: "B" },
  { id: 19, name: "Rani Y", shift: "B" },
  { id: 20, name: "Yanti P", shift: "B" },
  { id: 21, name: "Irma P", shift: "B" },
  { id: 22, name: "Aris W", shift: "B" },
  // Shift C
  { id: 23, name: "Tubagus", shift: "C" },
  { id: 24, name: "Andri Y", shift: "C" },
  { id: 25, name: "Royana", shift: "C" },
  { id: 26, name: "Komara", shift: "C" },
  { id: 27, name: "Sopian", shift: "C" },
  { id: 28, name: "Iki S", shift: "C" },
  { id: 29, name: "Hardi", shift: "C" },
  { id: 30, name: "Rini D", shift: "C" },
  { id: 31, name: "Neneng", shift: "C" },
  { id: 32, name: "Rina R", shift: "C" },
  { id: 33, name: "Farhan", shift: "C" },
];
const FALLBACK_DESIGNS = [
  { id: 1, name: "TCD 5826 XA" },
  { id: 2, name: "DL 5675 CO" },
  { id: 3, name: "DL 5167 CO" },
  { id: 4, name: "DL 5169 CO" },
  { id: 5, name: "DL 6460 CR" },
  { id: 6, name: "DL 5162 CO" },
  { id: 7, name: "DL 5168 CO" },
];
const FALLBACK_GROUPS = [
  { id: 1, name: "A" },
  { id: 2, name: "B" },
  { id: 3, name: "C" },
];

const HISTORY_TOUR_STEPS = [
  {
    target: "history-header",
    title: "Riwayat Input Produksi",
    description:
      "Halaman ini dipakai untuk mencari, mengecek, dan membuka kembali laporan produksi yang sudah dikirim.",
  },
  {
    target: "history-filter-card",
    title: "Filter Pencarian",
    description:
      "Mulai dari tanggal produksi dan nomor mesin. Setelah filter diisi, tekan Cari Data untuk mengambil riwayat.",
  },
  {
    target: "history-advanced-toggle",
    title: "Filter Lanjutan",
    description:
      "Buka filter tambahan untuk mencari berdasarkan operator, grup shift, design, potongan, atau nomor customer.",
  },
  {
    target: "history-results",
    title: "Hasil Riwayat",
    description:
      "Hasil pencarian muncul di sini. Jika belum ada hasil, area ini menampilkan status siap mencari atau data kosong.",
  },
  {
    target: "history-results",
    title: "Detail dan Edit",
    description:
      "Klik baris laporan atau ikon mata untuk membuka detail. Di modal detail, gunakan tombol Edit Data jika perlu memperbaiki laporan.",
  },
];

export default function EmployeeHistoryPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [filters, setFilters] = useState<{
    date: string;
    startDate: string;
    endDate: string;
    nomor_mc: string;
    group_id: string;
    operator_ids: string[];
    design_id: string;
    potongan_ke: string;
    tanggal_potong: string;
    no_customer: string;
  }>({
    date: "",
    startDate: "",
    endDate: "",
    nomor_mc: "",
    group_id: "",
    operator_ids: [],
    design_id: "",
    potongan_ke: "",
    tanggal_potong: "",
    no_customer: "",
  });

  const [data, setData] = useState<any[]>([]);
  const [activeBlocks, setActiveBlocks] = useState<any[]>([]);
  const [currentPage, setCurrentPage] = useState(1);

  // Khusus localhost: gabungkan simulasi aktif maupun hasil unblock lokal dari localStorage
  const mergeLocalSimulation = (serverData: any[], serverBlocks: any[], activeFilters?: any) => {
    const activeSim = readActiveSimulatedEntry();
    const finalizedSims = readFinalizedSimulatedBatches();
    if (!activeSim && finalizedSims.length === 0) {
      return { mergedData: serverData, mergedBlocks: serverBlocks };
    }

    const mcFilter = String(activeFilters?.nomor_mc || "").trim().toUpperCase();
    const potFilter = String(activeFilters?.potongan_ke || "").trim();
    const startFilter = activeFilters?.startDate || activeFilters?.date || "";
    const endFilter = activeFilters?.endDate || startFilter;

    let mergedBlocks = [...serverBlocks];
    if (activeSim) {
      const simMc = String(activeSim.activeBlockBanner?.nomor_mc || "").trim().toUpperCase();
      if (!mcFilter || mcFilter === simMc) {
        mergedBlocks = [
          activeSim.activeBlockBanner,
          ...serverBlocks.filter(
            (b: any) => String(b.nomor_mc || "").trim().toUpperCase() !== simMc
          ),
        ];
      }
    }

    const simBatchesToMerge: any[] = [];
    if (activeSim?.batch) {
      simBatchesToMerge.push(activeSim.batch);
    }
    for (const fBatch of finalizedSims) {
      if (fBatch) simBatchesToMerge.push(fBatch);
    }

    let mergedData = [...serverData];
    const extraRows: any[] = [];

    for (const simBatch of simBatchesToMerge) {
      const simMc = String(simBatch.nomor_mc || "").trim().toUpperCase();
      const simPot = String(simBatch.potongan_ke || "");
      if (mcFilter && mcFilter !== simMc) continue;
      if (potFilter && potFilter !== simPot) continue;

      const sDate = simBatch.start_date || simBatch.tgl;
      const eDate = simBatch.end_date || simBatch.tgl;
      const overlaps =
        !startFilter || !endFilter ? true : sDate <= endFilter && eDate >= startFilter;
      if (!overlaps) continue;

      const existsIdx = simBatch.is_active_block
        ? mergedData.findIndex(
            (b: any) =>
              !b.is_simulated_local &&
              String(b.nomor_mc || "").trim().toUpperCase() === simMc &&
              String(b.potongan_ke || "") === simPot
          )
        : -1;

      if (existsIdx >= 0) {
        mergedData[existsIdx] = {
          ...mergedData[existsIdx],
          batch_id: simBatch.batch_id,
          is_active_block: true,
          is_simulated_local: true,
          mechanic_stop_summary: simBatch.mechanic_stop_summary,
          machine_stop_reason: simBatch.machine_stop_reason,
          total_downtime_detik: Math.max(
            mergedData[existsIdx].total_downtime_detik || 0,
            simBatch.total_downtime_detik
          ),
        };
      } else {
        extraRows.push({
          ...simBatch,
          tgl: endFilter && endFilter <= eDate ? endFilter : simBatch.tgl,
        });
      }
    }

    return {
      mergedData: [...extraRows, ...mergedData],
      mergedBlocks,
    };
  };

  const handleClearLocalSimulation = () => {
    clearAllLocalSimulations();
    setActiveBlocks((prev) => prev.filter((b: any) => !b.is_simulated_local));
    setData((prev) => prev.filter((b: any) => !b.is_simulated_local));
  };
  const [perPage, setPerPage] = useState(20);
  const [sortBy, setSortBy] = useState<"time" | "downtime" | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [isLoading, setIsLoading] = useState(true);
  const [hasSearched, setHasSearched] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [totalCount, setTotalCount] = useState(0);
  const [isTourOpen, setIsTourOpen] = useState(false);
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);
  const [barcodeModalPlan, setBarcodeModalPlan] = useState<PlanBarcodeData | null>(null);
  const [isBarcodeModalOpen, setIsBarcodeModalOpen] = useState(false);
  const [selectedBatchKeys, setSelectedBatchKeys] = useState<Set<string>>(new Set());
  const [batchA4Plans, setBatchA4Plans] = useState<PlanBarcodeData[]>([]);
  const [isBatchA4Open, setIsBatchA4Open] = useState(false);
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [tourRect, setTourRect] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);


  // Dropdown States
  const [operators, setOperators] = useState<any[]>(FALLBACK_OPERATORS);
  const [designs, setDesigns] = useState<any[]>(FALLBACK_DESIGNS);
  const [groups, setGroups] = useState<any[]>(FALLBACK_GROUPS);

  // Load from session storage on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const today = getShiftDate(new Date());
      const cachedFilters = sessionStorage.getItem("dji_history_filters");

      let initialFilters = { ...filters };
      if (cachedFilters) {
        try {
          const parsed = JSON.parse(cachedFilters);
          initialFilters = { ...parsed };
          if (!initialFilters.startDate) {
            initialFilters.startDate = initialFilters.date || today;
          }
          if (!initialFilters.endDate) {
            initialFilters.endDate = initialFilters.date || today;
          }
          if (!initialFilters.operator_ids) {
            initialFilters.operator_ids = [];
          }
        } catch (e) { }
      } else {
        initialFilters.date = today;
        initialFilters.startDate = today;
        initialFilters.endDate = today;
      }
      setFilters(initialFilters);

      // Force auto-search on mount to get first page of data for today
      (async () => {
        setIsLoading(true);
        try {
          const payload = {
            ...initialFilters,
            startDate: initialFilters.startDate || initialFilters.date,
            endDate: initialFilters.endDate || initialFilters.date,
            page: 1,
            perPage,
            sortBy,
            sortDir,
          };
          const res = await searchEmployeeHistory(payload);
          if (res.success && res.data) {
            const { mergedData, mergedBlocks } = mergeLocalSimulation(
              res.data,
              (res as any).activeBlocks || [],
              initialFilters
            );
            setData(mergedData);
            setActiveBlocks(mergedBlocks);
            setTotalCount(
              (res.total || 0) + Math.max(0, mergedData.length - res.data.length)
            );
            setHasSearched(true);
            sessionStorage.setItem("dji_history_data", JSON.stringify(res.data));
            sessionStorage.setItem("dji_history_searched", "true");
          }
        } catch (err) {
          console.error("Auto-search failed", err);
        } finally {
          setIsLoading(false);
        }
      })();

      // Load dropdowns from Supabase
      async function loadDbData() {
        try {
          const { createClient } = await import("@/lib/supabase/client");
          const supabase = createClient();

          if (
            !process.env.NEXT_PUBLIC_SUPABASE_URL ||
            process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder")
          ) {
            setOperators(FALLBACK_OPERATORS);
            setDesigns(FALLBACK_DESIGNS);
            setGroups(FALLBACK_GROUPS);
            return;
          }

          const { data: opData } = await supabase
            .from("operators")
            .select("id, nama_operator");
          if (opData && opData.length > 0) {
            // Kita gunakan fallback dulu karena minta sesuai shift A,B,C
            // setOperators(opData.map((o: any) => ({ id: o.id, name: o.nama_operator })));
          } else {
            setOperators(FALLBACK_OPERATORS);
          }

          const { data: dsData } = await supabase
            .from("designs")
            .select("id, nama_design");
          if (dsData && dsData.length > 0)
            setDesigns(
              dsData.map((d: any) => ({ id: d.id, name: d.nama_design })),
            );
          else setDesigns(FALLBACK_DESIGNS);

          const { data: gpData } = await supabase
            .from("groups")
            .select("id, nama_grup");
          if (gpData && gpData.length > 0)
            setGroups(
              gpData.map((g: any) => ({ id: g.id, name: g.nama_grup })),
            );
          else setGroups(FALLBACK_GROUPS);
        } catch (e) {
          console.warn("Gagal fetch dropdowns, gunakan fallback", e);
          setOperators(FALLBACK_OPERATORS);
          setDesigns(FALLBACK_DESIGNS);
          setGroups(FALLBACK_GROUPS);
        }
      }

      loadDbData();
    }
  }, []);

  useEffect(() => {
    if (!isTourOpen) return;

    const currentStep = HISTORY_TOUR_STEPS[tourStepIndex];
    const element = document.querySelector(
      `[data-tour="${currentStep.target}"]`,
    );

    const updateTourRect = () => {
      if (!element) {
        setTourRect(null);
        return;
      }

      const rect = element.getBoundingClientRect();
      setTourRect({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      });
    };

    if (element) {
      element.scrollIntoView({
        behavior: "smooth",
        block: "center",
        inline: "nearest",
      });
    }

    const timeoutId = window.setTimeout(updateTourRect, 220);
    window.addEventListener("resize", updateTourRect);
    window.addEventListener("scroll", updateTourRect, true);

    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener("resize", updateTourRect);
      window.removeEventListener("scroll", updateTourRect, true);
    };
  }, [isTourOpen, tourStepIndex]);

  const closeTour = () => {
    setIsTourOpen(false);
    setTourStepIndex(0);
  };

  const currentTourStep = HISTORY_TOUR_STEPS[tourStepIndex];
  const isLastTourStep = tourStepIndex === HISTORY_TOUR_STEPS.length - 1;
  const viewportHeight =
    typeof window !== "undefined" ? window.innerHeight : 768;
  const viewportWidth =
    typeof window !== "undefined" ? window.innerWidth : 1024;
  const tourCardTop = tourRect
    ? Math.min(
      Math.max(tourRect.top + tourRect.height + 16, 16),
      Math.max(viewportHeight - 260, 16),
    )
    : 96;
  const tourCardLeft = tourRect
    ? Math.min(Math.max(tourRect.left, 16), Math.max(viewportWidth - 368, 16))
    : 16;

  const handleSearch = async (e?: React.FormEvent, customFilters?: any) => {
    if (e) e.preventDefault();
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const activeFilters = customFilters || filters;
      sessionStorage.setItem("dji_history_filters", JSON.stringify(activeFilters));
      setCurrentPage(1);
      const searchPayload = {
        ...activeFilters,
        date: activeFilters.startDate,
        startDate: activeFilters.startDate,
        endDate: activeFilters.endDate || activeFilters.startDate,
        page: 1,
        perPage,
        sortBy,
        sortDir,
      };
      const res = await searchEmployeeHistory(searchPayload);
      if (res.success && res.data) {
        const { mergedData, mergedBlocks } = mergeLocalSimulation(
          res.data,
          (res as any).activeBlocks || [],
          activeFilters
        );
        setData(mergedData);
        setActiveBlocks(mergedBlocks);
        setTotalCount(
          (res.total || 0) + Math.max(0, mergedData.length - res.data.length)
        );
        setHasSearched(true);
        sessionStorage.setItem("dji_history_data", JSON.stringify(res.data));
        sessionStorage.setItem("dji_history_searched", "true");
      } else {
        setErrorMsg(res.error || "Gagal mengambil data riwayat.");
      }
    } catch (err: any) {
      setErrorMsg("Terjadi kesalahan jaringan.");
    } finally {
      setIsLoading(false);
    }
  };

  // Fetch page when pagination or sorting changes (after user has searched)
  useEffect(() => {
    if (!hasSearched) return;
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      try {
        const searchPayload = {
          ...filters,
          date: filters.startDate,
          startDate: filters.startDate,
          endDate: filters.endDate || filters.startDate,
          page: currentPage,
          perPage,
          sortBy,
          sortDir,
        };
        const res = await searchEmployeeHistory(searchPayload);
        if (cancelled) return;
        if (res.success && res.data) {
          const { mergedData, mergedBlocks } = mergeLocalSimulation(
            res.data,
            (res as any).activeBlocks || [],
            filters
          );
          setData(mergedData);
          setActiveBlocks(mergedBlocks);
          setTotalCount(
            (res.total || 0) + Math.max(0, mergedData.length - res.data.length)
          );
        } else {
          setErrorMsg(res.error || "Gagal mengambil data riwayat.");
        }
      } catch (err) {
        if (!cancelled) setErrorMsg("Terjadi kesalahan jaringan.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentPage, perPage, sortBy, sortDir]);

  const handleQrScan = (parsed: ParsedDjiQr) => {
    const nextFilters = {
      ...filters,
      date: "",
      startDate: "",
      endDate: "",
      nomor_mc: parsed.nomor_mc || "",
      potongan_ke: parsed.potongan_ke || "",
      design_id: !parsed.potongan_ke && parsed.design_id ? parsed.design_id : "",
      group_id: "",
      operator_ids: [] as string[],
      no_customer: "",
    };
    setFilters(nextFilters);
    handleSearch(undefined, nextFilters);
  };

  const handleRowClick = async (batch: any) => {
    const searchParams = new URLSearchParams({
      mc: batch.nomor_mc || "",
      potongan: batch.potongan_ke || "",
    });
    if (batch.design_id) searchParams.set("design", batch.design_id);
    if (batch.tgl) searchParams.set("tgl", batch.tgl);
    if (batch.batch_id) searchParams.set("batchId", batch.batch_id);

    router.push(`/history/detail?${searchParams.toString()}`);
  };

  const closeModal = () => {
    // Not used anymore since we moved to a dedicated detail page
  };


  // Use server-side pagination/sorting. `data` holds current page items.
  const totalPages = Math.max(1, Math.ceil(totalCount / perPage));

  // Reset to page 1 when filters, perPage, or sort change
  useEffect(() => setCurrentPage(1), [filters.startDate, filters.endDate, filters.nomor_mc, filters.group_id, filters.design_id, filters.potongan_ke, filters.no_customer, perPage, sortBy, sortDir]);

  const pagedData = data;

  const getBatchRowKey = (batch: any) =>
    batch?.nomor_mc && batch?.potongan_ke
      ? `${String(batch.nomor_mc).trim().toUpperCase()}__${batch.potongan_ke}`
      : "";

  const toPlanBarcodeData = (batch: any): PlanBarcodeData => ({
    nomor_mc: String(batch.nomor_mc || "").trim().toUpperCase(),
    potongan_ke: Number(batch.potongan_ke) || 0,
    design_id: batch.design_id || "-",
    no_customer: batch.no_customer || "-",
    no_order_barang: batch.no_order_barang || "-",
    pcs_count: Number(batch.pcs_count) || 1,
    input_type: batch.is_meter ? "METER" : "PANEL",
  });

  const selectableKeysInPage = useMemo(() => {
    const keys: string[] = [];
    const seen = new Set<string>();
    pagedData.forEach((b: any) => {
      const k = getBatchRowKey(b);
      if (k && !seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    });
    return keys;
  }, [pagedData]);

  const allPageSelected =
    selectableKeysInPage.length > 0 &&
    selectableKeysInPage.every((k) => selectedBatchKeys.has(k));

  const toggleSelectBatch = (key: string) => {
    if (!key) return;
    setSelectedBatchKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAllPage = () => {
    setSelectedBatchKeys((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        selectableKeysInPage.forEach((k) => next.delete(k));
      } else {
        selectableKeysInPage.forEach((k) => next.add(k));
      }
      return next;
    });
  };

  const handleOpenBatchA4 = () => {
    const seen = new Set<string>();
    const chosen: PlanBarcodeData[] = [];
    pagedData.forEach((b: any) => {
      const k = getBatchRowKey(b);
      if (k && selectedBatchKeys.has(k) && !seen.has(k)) {
        seen.add(k);
        chosen.push(toPlanBarcodeData(b));
      }
    });
    if (chosen.length === 0) return;
    setBatchA4Plans(chosen);
    setIsBatchA4Open(true);
  };

  return (
    <div className="w-full max-w-6xl mx-auto pb-10">
      {/* Filter Card with Integrated Header */}
      <div
        data-tour="history-filter-card"
        className="bg-white/95 backdrop-blur-sm rounded-2xl p-4 sm:p-6 shadow-sm hover:shadow-md transition-shadow duration-300 border border-slate-200/80 relative mb-4 sm:mb-6"
      >
        <div className="absolute top-0 left-6 right-6 h-[3px] bg-gradient-to-r from-sky-400 via-[#0070bc] to-indigo-500 rounded-full opacity-80" />

        {/* Header Section inside Card */}
        <div
          data-tour="history-header"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 pb-4 sm:pb-5 border-b border-slate-100"
        >
          <div className="flex items-center gap-3 sm:gap-3.5">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-gradient-to-br from-[#0070bc] via-sky-600 to-blue-700 text-white flex items-center justify-center shadow-lg shadow-[#0070bc]/25 shrink-0 ring-4 ring-sky-50 transition-transform duration-300 hover:scale-105">
              <RefreshCw className="w-5 h-5 sm:w-6 sm:h-6 animate-[spin_12s_linear_infinite]" />
            </div>
            <div className="flex flex-col min-w-0">
              <h1 className="text-lg sm:text-2xl font-black text-slate-800 tracking-tight truncate">
                Riwayat Input Produksi
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 font-medium mt-0.5 line-clamp-2">
                Tinjau riwayat input produksi dan lakukan koreksi data panel jika diperlukan.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setIsQrScannerOpen(true)}
              className="h-9 sm:h-10 px-3.5 sm:px-4 rounded-xl bg-[#0070bc] hover:bg-[#005a96] active:scale-[0.98] text-white text-xs font-bold shadow-xs transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer shrink-0"
            >
              <QrCode className="w-4 h-4" />
              <span>Scan QR</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTourStepIndex(0);
                setIsTourOpen(true);
              }}
              className="h-9 sm:h-10 px-3.5 sm:px-4 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-xs font-bold shadow-xs hover:shadow-sm transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer shrink-0"
            >
              <HelpCircle className="w-4 h-4 text-[#0070bc]" />
              Tutorial
            </button>
          </div>
        </div>

        <form onSubmit={handleSearch} className="flex flex-col gap-4 mt-5">
          <div
            data-tour="history-primary-filters"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end"
          >
            {/* TANGGAL PRODUKSI / RENTANG */}
            <div className="flex flex-col gap-1.5 w-full">
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-sky-500" />
                  <span>Tanggal Produksi</span>
                </span>
                {(filters.startDate || filters.nomor_mc || filters.potongan_ke) && (
                  <button
                    type="button"
                    onClick={() => {
                      const resetFilters = {
                        date: "",
                        startDate: "",
                        endDate: "",
                        nomor_mc: "",
                        group_id: "",
                        operator_ids: [] as string[],
                        design_id: "",
                        potongan_ke: "",
                        tanggal_potong: "",
                        no_customer: "",
                      };
                      setFilters(resetFilters);
                      sessionStorage.removeItem("dji_history_filters");
                      handleSearch(undefined, resetFilters);
                    }}
                    className="text-[10px] font-bold text-rose-500 hover:text-rose-600 flex items-center gap-1 transition-colors hover:underline cursor-pointer normal-case"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    Reset
                  </button>
                )}
              </label>
              <DateRangePicker
                startDate={filters.startDate}
                endDate={filters.endDate}
                onChange={(start, end) => {
                  setFilters((prev) => ({
                    ...prev,
                    startDate: start,
                    endDate: end,
                    date: start,
                  }));
                }}
                placeholder="Pilih Tanggal / Rentang..."
              />
            </div>

            {/* NOMOR MESIN */}
            <div className="flex flex-col gap-1.5 w-full">
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-indigo-500" />
                <span>Nomor Mesin</span>
              </label>
              <div className="relative">
                <select
                  value={filters.nomor_mc}
                  onChange={(e) =>
                    setFilters({ ...filters, nomor_mc: e.target.value })
                  }
                  className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-sm font-semibold text-slate-700 shadow-xs w-full cursor-pointer appearance-none"
                >
                  <option value="">-- Pilih Mesin --</option>
                  {REGISTERED_MACHINES.map((mc) => (
                    <option key={mc} value={mc}>
                      Mesin {mc}
                    </option>
                  ))}
                </select>
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-400">
                  <ChevronDown className="w-4 h-4" />
                </div>
              </div>
            </div>

            {/* POTONGAN KE */}
            <div className="flex flex-col gap-1.5 w-full">
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <Scissors className="w-3.5 h-3.5 text-amber-500" />
                <span>Potongan Ke</span>
              </label>
              <input
                type="number"
                value={filters.potongan_ke}
                onChange={(e) =>
                  setFilters({ ...filters, potongan_ke: e.target.value })
                }
                className="h-11 px-3.5 rounded-xl border border-slate-200 hover:border-slate-300 focus:border-[#0070bc] focus:ring-4 focus:ring-sky-500/10 focus:bg-white bg-slate-50/70 outline-none transition-all text-sm font-semibold text-slate-700 placeholder:text-slate-400 placeholder:font-normal shadow-xs w-full"
                placeholder="Cari Potongan..."
              />
            </div>

            {/* BUTTON SUBMIT */}
            <button
              type="submit"
              disabled={isLoading}
              className="h-11 px-6 rounded-xl bg-gradient-to-r from-[#0070bc] to-[#005a96] hover:from-[#005a96] hover:to-[#004777] active:scale-[0.98] disabled:opacity-50 text-white text-sm font-extrabold transition-all duration-200 flex items-center justify-center gap-2 shadow-md shadow-[#0070bc]/25 hover:shadow-lg hover:shadow-[#0070bc]/35 cursor-pointer w-full group"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Mencari...</span>
                </>
              ) : (
                <>
                  <Search className="w-4 h-4 transition-transform duration-200 group-hover:scale-110" />
                  <span>Cari Data</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Error Alert */}
      {errorMsg && (
        <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-600 font-medium">
          {errorMsg}
        </div>
      )}

      {/* Banner Simulasi Lokal jika ada baris simulasi */}
      {data.some((b: any) => b.is_simulated_local) && (
        <div className="mb-4 px-4 py-2.5 rounded-2xl bg-violet-50 border border-violet-200 flex flex-wrap items-center justify-between gap-2 text-xs text-violet-900">
          <div className="flex items-center gap-2 font-bold">
            <span className="px-2 py-0.5 rounded-md bg-violet-600 text-white text-[10px] font-black uppercase">
              Simulasi Lokal
            </span>
            <span>
              Baris simulasi tersimpan aman di browser (tidak masuk database). Klik baris untuk melihat detail pecahan per shift.
            </span>
          </div>
          <button
            type="button"
            onClick={handleClearLocalSimulation}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-violet-100 border border-violet-300 text-violet-800 font-extrabold text-[11px] transition-colors cursor-pointer"
          >
            Hapus Simulasi
          </button>
        </div>
      )}

      {/* Table Container */}
      <div data-tour="history-results">
        {isLoading ? (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-16 text-center flex flex-col items-center justify-center gap-3 animate-fadeIn">
            <Loader2 className="w-8 h-8 text-[#0070bc] animate-spin" />
            <h3 className="text-sm font-bold text-slate-800">
              Memuat Riwayat Produksi...
            </h3>
            <p className="text-xs text-slate-400 max-w-sm">
              Sedang mengambil data riwayat input dari server.
            </p>
          </div>
        ) : hasSearched ? (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden animate-fadeIn">
            {data.length === 0 ? (
              <div className="p-10 flex flex-col items-center justify-center text-center">
                <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mb-3">
                  <Package className="w-8 h-8 text-slate-300" />
                </div>
                <h3 className="text-sm font-bold text-slate-700">
                  Tidak ada riwayat.
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-sm">
                  Belum ada data produksi yang sesuai dengan filter pencarian
                  Anda.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto no-scrollbar">
                {selectedBatchKeys.size > 0 && (
                  <div className="px-4 py-2.5 bg-emerald-50/90 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-emerald-800 tabular-nums">
                      {selectedBatchKeys.size} potongan dipilih untuk cetak QR A4
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedBatchKeys(new Set())}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-white/80 transition-colors cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={handleOpenBatchA4}
                        className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Cetak QR A4 ({selectedBatchKeys.size})</span>
                      </button>
                    </div>
                  </div>
                )}
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">
                      <th className="px-2 py-2 pl-3 text-center w-9">
                        <input
                          type="checkbox"
                          checked={allPageSelected}
                          onChange={toggleSelectAllPage}
                          title="Pilih semua potongan di halaman ini"
                          className="w-3.5 h-3.5 rounded accent-[#0070bc] cursor-pointer align-middle"
                        />
                      </th>
                      <th className="px-2 py-2">Tanggal</th>
                      <th
                        className="px-4 py-2.5 cursor-pointer"
                        onClick={() => {
                          if (sortBy === "time")
                            setSortDir(sortDir === "asc" ? "desc" : "asc");
                          else {
                            setSortBy("time");
                            setSortDir("desc");
                          }
                        }}
                      >
                        <div className="flex items-center gap-1">
                          Waktu
                          {sortBy === "time" ? (
                            sortDir === "asc" ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )
                          ) : null}
                        </div>
                      </th>
                      <th className="px-2 py-2">Mesin</th>
                      <th className="px-2 py-2">Design</th>
                      <th className="px-2 py-2 text-center">Potongan</th>
                      <th className="px-2 py-2 text-center">Qty</th>
                      <th
                        className="px-2 py-2 cursor-pointer text-center"
                        onClick={() => {
                          if (sortBy === "downtime")
                            setSortDir(sortDir === "asc" ? "desc" : "asc");
                          else {
                            setSortBy("downtime");
                            setSortDir("desc");
                          }
                        }}
                      >
                        <div className="flex items-center gap-1 justify-center">
                          Downtime
                          {sortBy === "downtime" ? (
                            sortDir === "asc" ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )
                          ) : null}
                        </div>
                      </th>
                      <th className="px-2 py-2 pr-3 text-right">QR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[11px] font-medium text-slate-700">
                    {pagedData.map((batch: any, idx) => {
                      let jam = "-";
                      if (batch.waktu_input_terakhir) {
                        const dateObj = new Date(batch.waktu_input_terakhir);
                        if (!isNaN(dateObj.getTime())) {
                          jam = dateObj.toLocaleTimeString("id-ID", {
                            hour: "2-digit",
                            minute: "2-digit",
                          });
                        } else {
                          jam = batch.waktu_input_terakhir.split(/[ T]/)[1] || "-";
                        }
                      }

                      const operatorName = batch.operators_list || "-";

                      const formatDurationNice = (totalSec: number | string) =>
                        formatDurationSmart(totalSec, { zeroText: "-" });
                      const rowKey = getBatchRowKey(batch);
                      const isRowSelected = Boolean(rowKey && selectedBatchKeys.has(rowKey));

                      return (
                        <tr
                          key={idx}
                          onClick={() => handleRowClick(batch)}
                          className={`cursor-pointer transition-colors group ${
                            isRowSelected ? "bg-sky-50/80" : "hover:bg-sky-50/50"
                          }`}
                        >
                          <td
                            className="px-2 py-2 pl-3 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {rowKey ? (
                              <input
                                type="checkbox"
                                checked={isRowSelected}
                                onChange={() => toggleSelectBatch(rowKey)}
                                className="w-3.5 h-3.5 rounded accent-[#0070bc] cursor-pointer align-middle"
                              />
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            <span className="font-bold text-slate-800">
                              {batch.tgl || "-"}
                            </span>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            <span className="text-slate-600">
                              {jam}
                            </span>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            <span className="font-bold text-[#0070bc]">
                              {batch.nomor_mc || "-"}
                            </span>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            {batch.design_id || "-"}
                          </td>
                          <td className="px-2 py-2 text-center whitespace-nowrap font-bold text-slate-700">
                            {batch.potongan_ke ? `Ke-${batch.potongan_ke}` : "-"}
                          </td>
                          <td className="px-2 py-2 text-center whitespace-nowrap">
                            {batch.total_panels === 0 && batch.total_meter === 0 ? (
                              batch.is_active_block ? (
                                <span
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-300"
                                  title={`Sedang Mati / Diblok: ${batch.mechanic_stop_summary || batch.machine_stop_reason || "Dalam Perbaikan"}`}
                                >
                                  <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse shrink-0" />
                                  Sedang Mati
                                </span>
                              ) : batch.has_machine_stop ? (
                                <div className="inline-flex items-center gap-1 justify-center">
                                  <span
                                    className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200"
                                    title={`Mesin Mati: ${batch.mechanic_stop_summary || batch.machine_stop_reason || "Downtime Mekanik"}`}
                                  >
                                    Mesin Mati
                                  </span>
                                  {batch.has_unfilled_shift_report && (
                                    <span
                                      className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-200 shrink-0"
                                      title="Ada shift yang belum mengisi laporan kendala"
                                    >
                                      Belum Lapor
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-fuchsia-100 text-fuchsia-700">
                                  Downtime Khusus
                                </span>
                              )
                            ) : (
                              <div className="inline-flex items-center gap-1.5 justify-center">
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-700">
                                  {batch.is_meter ? `${batch.total_meter || 0} Meter` : `${batch.total_panels} Panel`}
                                </span>
                                {batch.is_active_block && (
                                  <span
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-rose-100 text-rose-700 border border-rose-300"
                                    title={`Mesin sedang diblok: ${batch.mechanic_stop_summary || batch.machine_stop_reason || "Dalam Perbaikan"}`}
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse shrink-0" />
                                    Sedang Mati
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-2 text-center whitespace-nowrap">
                            {batch.is_active_block ? (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-300"
                                title="Mesin sedang berhenti / diblok saat ini"
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse shrink-0" />
                                Aktif • {formatDurationNice(batch.total_downtime_detik)}
                              </span>
                            ) : batch.has_machine_stop ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200" title="Durasi Mesin Berhenti Total">
                                {formatDurationNice(batch.total_downtime_detik || 28800)}
                              </span>
                            ) : batch.total_downtime_detik > 0 ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-700">
                                {formatDurationNice(batch.total_downtime_detik)}
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td
                            className="px-2 py-2 pr-3 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {rowKey ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setBarcodeModalPlan(toPlanBarcodeData(batch));
                                  setIsBarcodeModalOpen(true);
                                }}
                                className="h-7 px-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:border-emerald-300 hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 text-[10.5px] font-bold transition-colors cursor-pointer"
                                title="Generate / Cetak QR Potongan"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                <span>QR</span>
                              </button>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 sm:p-4 border-t border-slate-100 bg-slate-50">
                  <div className="text-xs text-slate-600 text-center sm:text-left">
                    Menampilkan{" "}
                    {totalCount === 0
                      ? 0
                      : (currentPage - 1) * perPage + 1}{" "}
                    - {Math.min(currentPage * perPage, totalCount)}{" "}
                    dari {totalCount}
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-center">
                    <select
                      value={perPage}
                      onChange={(e) => setPerPage(Number(e.target.value))}
                      className="h-8 sm:h-9 px-2 rounded-lg bg-white border border-slate-200 text-xs cursor-pointer"
                    >
                      {[10, 20, 50, 100].map((n) => (
                        <option key={n} value={n}>
                          {n} / hal
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage <= 1}
                      className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg bg-white border border-slate-200 text-xs font-bold disabled:opacity-50 cursor-pointer"
                    >
                      Prev
                    </button>
                    <span className="text-xs font-bold text-slate-600 px-1">
                      {currentPage} / {totalPages}
                    </span>
                    <button
                      onClick={() =>
                        setCurrentPage((p) => Math.min(totalPages, p + 1))
                      }
                      disabled={currentPage >= totalPages}
                      className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg bg-white border border-slate-200 text-xs font-bold disabled:opacity-50 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="p-10 flex flex-col items-center justify-center text-center bg-white rounded-2xl shadow-sm border border-slate-200 border-dashed">
            <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mb-3">
              <Search className="w-8 h-8 text-slate-300" />
            </div>
            <h3 className="text-sm font-bold text-slate-700">
              Siap Mencari Data
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              Gunakan filter di atas untuk mencari riwayat spesifik yang Anda
              butuhkan.
            </p>
          </div>
        )}
      </div>

      <QrScannerModal
        isOpen={isQrScannerOpen}
        onClose={() => setIsQrScannerOpen(false)}
        onScanSuccess={handleQrScan}
        title="Scan QR Riwayat Produksi"
      />

      <ProductionPlanBarcodeModal
        isOpen={isBarcodeModalOpen}
        onClose={() => setIsBarcodeModalOpen(false)}
        plan={barcodeModalPlan}
      />

      <BatchA4BarcodeModal
        isOpen={isBatchA4Open}
        onClose={() => setIsBatchA4Open(false)}
        plans={batchA4Plans}
      />
    </div>
  );
}
