"use client";

import React, { useState, useEffect, useRef } from "react";
import { useFieldArray, Control, UseFormSetValue, UseFormWatch } from "react-hook-form";
import { Play, Square, Timer, AlertTriangle, Plus, X, Trash2, Box, CheckCircle2, RefreshCw, FileText, Lock, User, ClipboardList, Info, Edit3, Link2, Lightbulb, Pin, Layers, Zap, ChevronDown, ChevronUp } from "lucide-react";
import { ContinuousFormInput } from "@/lib/schemas";
import {
  submitMechanicDowntime,
  cancelMechanicDowntime,
  getActiveMachineBlock,
  syncMachineBlockMetadata,
  syncBlockShiftSegments,
  saveBlockShiftReport,
  MachineBlockShiftReport,
} from "@/actions/mechanic-actions";
import { getProblemDetailsGrouped, getModularProblemDefinitions } from "@/actions/problem-detail-actions";
import { getBlockRequiredDefects } from "@/actions/machine-config-actions";
import WifiDowntimeTrigger from "./WifiDowntimeTrigger";
import { useWifiContext } from "@/lib/wifi-context";
import { getShiftName, getShiftDate, getShiftBoundarySegments, formatDurationSmart, parseAsWibDate } from "@/lib/shift-utils";
import { getFlexibleProblemDetail } from "@/lib/canonical-problem-utils";
import { GROUPED_PROBLEM_DETAILS, PROBLEM_DETAILS, DEFAULT_MODULAR_DEFINITIONS } from "@/lib/constants";
import { getProblemGroupMapping } from "@/actions/problem-detail-actions";
import { useAuth } from "@/lib/auth-context";
import { useInputTheme } from "@/lib/input-theme-context";
import { saveFinalizedSimulatedBatch } from "@/lib/local-sim-block";
import { cn } from "@/lib/utils";

const PROBLEM_CATEGORIES = [
  { id: "A", name: "Kode A: Masalah dan Perbaikan Benang", shortLabel: "Masalah Benang" },
  { id: "B", name: "Kode B: Perbaikan Jarum dan Element Rajutan (Mechanical)", shortLabel: "Jarum & Rajutan" },
  { id: "C", name: "Kode C: Pengaturan dan Design stup", shortLabel: "Setting & Desain" },
  { id: "D", name: "Kode D: Bahan Baku dan penggantian Benang", shortLabel: "Ganti Benang / Bahan" },
  { id: "E", name: "Kode E: Masalah Kelistrikan", shortLabel: "Kelistrikan / Servo" },
  { id: "F", name: "Kode F: Perawatan Mesin,Perbaikan Mekanik (maintenance)", shortLabel: "Mekanik / Servis" },
  { id: "G", name: "Kode G: Faktor Eksternal dan Non-Teknis", shortLabel: "Lainnya / Non-Teknis" },
];

export const getCanonicalProblemDetail = (catId: string, obj: string, act: string): string => {
  return getFlexibleProblemDetail(catId, obj, act);
};

const MODULAR_PROBLEM_DEFINITIONS = DEFAULT_MODULAR_DEFINITIONS;

interface DowntimeTrackerProps {
  control: any;
  watch: any;
  setValue?: any;
  showBlockInput?: boolean;
  showMeterInput?: boolean;
  defaultMeter?: string;
  defaultPcsIndex?: string;
  operators?: { id: number | string; name: string; shift?: string }[];
  allOperators?: { id: number | string; name: string; shift?: string }[];
  groups?: { id: number | string; name: string }[];
  currentOperatorName?: string;
  isEdit?: boolean;
  onRegisterTimerControls?: (controls: {
    isTimerRunning: boolean;
    onStartTimer: (source?: any) => void;
    onStopTimer: (source?: any) => void;
  }) => void;
  isPanelType?: boolean;
  viewMode?: "all" | "timer_only" | "events_only";
  onAutoSubmit?: () => void;
}

export default function DowntimeTracker({
  control,
  watch,
  setValue,
  showBlockInput,
  showMeterInput,
  defaultMeter,
  defaultPcsIndex,
  operators = [],
  allOperators,
  groups = [],
  currentOperatorName = "",
  isEdit = false,
  onRegisterTimerControls,
  isPanelType = false,
  viewMode = "all",
  onAutoSubmit,
}: DowntimeTrackerProps) {
  const { user } = useAuth();
  const { isDark } = useInputTheme();
  const isKepalaShiftOrAdmin = user?.role === "kepala_shift" || user?.role === "admin" || user?.role === "manager";

  const {
    connectionStatus,
    isSimulationMode,
    toggleSimulationMode,
    triggerM1Start,
    triggerM1Stop,
    triggerM2Start,
    triggerM2Stop,
  } = useWifiContext();
  const isWifiConnected = connectionStatus === "terhubung";

  const { fields, append, remove, update, replace } = useFieldArray({
    control,
    name: "downtimeEvents",
  });

  const currentDowntimeEvents = watch("downtimeEvents");

  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [timerStartRef, setTimerStartRef] = useState<number | null>(null);
  const [liveTimerSeconds, setLiveTimerSeconds] = useState(0);

  const timerSourceRef = useRef<string>("Manual");
  const [currentTimerSource, setCurrentTimerSource] = useState<string>("Manual");

  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [showGagalCacatModal, setShowGagalCacatModal] = useState(false);
  const [tempDuration, setTempDuration] = useState(0);
  const accumulatedSecRef = useRef<number>(0);
  const activeTimerStartRef = useRef<number | null>(null);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedDetails, setSelectedDetails] = useState<Record<string, string[]>>({});
  const [inputBloks, setInputBloks] = useState<Record<string, string>>({});
  const [perProblemBloks, setPerProblemBloks] = useState<Record<string, Record<string, string[]>>>({});
  const [inputMeters, setInputMeters] = useState<Record<string, string>>({});
  const [singleMeterInput, setSingleMeterInput] = useState<string>("");
  const [isPerPcsMeterMode, setIsPerPcsMeterMode] = useState<boolean>(false);
  const [selectedPcsKeList, setSelectedPcsKeList] = useState<string[]>([]);
  const [customizedPcsKeys, setCustomizedPcsKeys] = useState<Record<string, boolean>>({});
  const [leaderPcsKey, setLeaderPcsKey] = useState<string | null>(null);
  const [selectedUnclassifiedIds, setSelectedUnclassifiedIds] = useState<string[]>([]);
  const [batchClassifyIds, setBatchClassifyIds] = useState<string[]>([]);

  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [dikerjakanOleh, setDikerjakanOleh] = useState<string>("Operator");
  const [namaPenanganan, setNamaPenanganan] = useState<string>("");
  const [unresolvedDowntime, setUnresolvedDowntime] = useState<any>(null);
  const [isSavingMechanic, setIsSavingMechanic] = useState(false);
  const [isSavingEvent, setIsSavingEvent] = useState(false);
  const [dynamicGroupMapping, setDynamicGroupMapping] = useState<Record<string, { groupName: string; items: string[] }[]>>(GROUPED_PROBLEM_DETAILS);

  // Khusus Form Panel: State alokasi nomor panel jika operator terlambat submit
  const [targetPanelNo, setTargetPanelNo] = useState<string>("1");
  const [deferredToast, setDeferredToast] = useState<string | null>(null);

  // Persistent State: Tampilkan Semua Kategori (C - G) vs Prioritas A & B
  const [showAllCategories, setShowAllCategories] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("dji_show_all_categories");
      if (saved !== null) return saved === "true";
    }
    return false;
  });

  const handleToggleShowAllCategories = () => {
    setShowAllCategories((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("dji_show_all_categories", String(next));
      } catch (e) { }
      return next;
    });
  };

  // Persistent State: Mode Pemilihan Masalah (Instan vs Kombinasi vs Fleksibel Ringkas)
  const [problemSelectMode, setProblemSelectMode] = useState<"instant" | "modular" | "compact">(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("dji_problem_select_mode");
      if (saved === "modular" || saved === "instant" || saved === "compact") return saved;
    }
    return "instant";
  });

  // Active category tab for Mode Fleksibel Ringkas ("compact")
  const [compactActiveCat, setCompactActiveCat] = useState<string>("A");
  const [compactManualInput, setCompactManualInput] = useState<string>("");

  // State builder untuk Mode Kombinasi / Fleksibel per kategori
  const [modularBuilderState, setModularBuilderState] = useState<Record<string, { obj?: string; act?: string }>>({});

  const handleToggleProblemSelectMode = (mode: "instant" | "modular" | "compact") => {
    setProblemSelectMode(mode);
    try {
      localStorage.setItem("dji_problem_select_mode", mode);
    } catch (e) { }
  };

  useEffect(() => {
    if (typeof window !== "undefined" && !navigator.onLine) return;
    try {
      getProblemGroupMapping().then((res) => {
        if (res.success && res.mapping) {
          setDynamicGroupMapping(res.mapping);
        }
      }).catch(() => { });
    } catch (e) { }
  }, []);

  // Dynamic Modular Definitions (Objek + Aksi)
  const [modularDefinitions, setModularDefinitions] = useState(MODULAR_PROBLEM_DEFINITIONS);
  const [manualInputObjek, setManualInputObjek] = useState<Record<string, string>>({});
  const [manualInputAksi, setManualInputAksi] = useState<Record<string, string>>({});
  const [openCustomInputCats, setOpenCustomInputCats] = useState<Record<string, boolean>>({});

  const handleManualObjekChange = (catId: string, val: string) => {
    setManualInputObjek((prev) => ({ ...prev, [catId]: val }));
  };
  const handleManualAksiChange = (catId: string, val: string) => {
    setManualInputAksi((prev) => ({ ...prev, [catId]: val }));
  };

  useEffect(() => {
    if (typeof window !== "undefined" && !navigator.onLine) return;
    try {
      getModularProblemDefinitions().then((res) => {
        if (res.success && res.definitions) {
          setModularDefinitions((prev) => {
            const next = { ...prev };
            Object.keys(res.definitions).forEach((k) => {
              const cur = next[k] || { objects: [], actions: [] };
              next[k] = {
                objects: Array.from(new Set([...cur.objects, ...(res.definitions[k]?.objects || [])])),
                actions: Array.from(new Set([...cur.actions, ...(res.definitions[k]?.actions || [])])),
              };
            });
            return next;
          });
        }
      }).catch(() => { });
    } catch (e) { }
  }, []);

  // Sementara seluruh inputan nomor blok bersifat opsional (tidak ada yang diwajibkan dulu)
  const [requiredBlockDefects, setRequiredBlockDefects] = useState<string[]>([]);

  const isDefectRequiringBlock = (_defectName: string) => {
    return false;
  };
  const [blockValidationError, setBlockValidationError] = useState<string | null>(null);
  const [showBlockInfo, setShowBlockInfo] = useState(false);
  const [dynamicProblemDetails, setDynamicProblemDetails] = useState<Record<string, string[]>>(PROBLEM_DETAILS);
  const [manualInputDetails, setManualInputDetails] = useState<Record<string, string>>({});

  // State untuk mode masalah multi-PCS ("Sama Semua PCS" vs "Beda Tiap PCS")
  const [problemInputMode, setProblemInputMode] = useState<"same" | "per_pcs">("same");
  const [activePcsProblemTab, setActivePcsProblemTab] = useState<string>("1");
  const [perPcsProblems, setPerPcsProblems] = useState<Record<string, {
    categories: string[];
    details: Record<string, string[]>;
    bloks: Record<string, string>;
    manualDetails?: Record<string, string>;
  }>>({});

  // Helper getters untuk masalah pada tab aktif (atau mode sama)
  const currentCategories = problemInputMode === "per_pcs"
    ? (perPcsProblems[activePcsProblemTab]?.categories || [])
    : selectedCategories;

  const currentDetails = problemInputMode === "per_pcs"
    ? (perPcsProblems[activePcsProblemTab]?.details || {})
    : selectedDetails;

  const currentBloks = problemInputMode === "per_pcs"
    ? (perPcsProblems[activePcsProblemTab]?.bloks || {})
    : inputBloks;

  const currentManualDetails = problemInputMode === "per_pcs"
    ? (perPcsProblems[activePcsProblemTab]?.manualDetails || {})
    : manualInputDetails;

  const handleSetProblemInputMode = (mode: "same" | "per_pcs") => {
    setProblemInputMode(mode);
    if (mode === "per_pcs") {
      setPerPcsProblems((prev) => {
        const next = { ...prev };
        selectedPcsKeList.forEach((pcsKey) => {
          if (!next[pcsKey]) {
            next[pcsKey] = {
              categories: [...selectedCategories],
              details: JSON.parse(JSON.stringify(selectedDetails || {})),
              bloks: { ...inputBloks },
              manualDetails: { ...manualInputDetails },
            };
          }
        });
        return next;
      });
      if (!selectedPcsKeList.includes(activePcsProblemTab) && selectedPcsKeList.length > 0) {
        setActivePcsProblemTab(selectedPcsKeList[0]);
      }
    }
  };

  const handleCategoryToggle = (catId: string, isChecked: boolean) => {
    if (problemInputMode === "per_pcs") {
      setPerPcsProblems((prev) => {
        const curPcs = prev[activePcsProblemTab] || { categories: [], details: {}, bloks: {}, manualDetails: {} };
        let newCats = [...curPcs.categories];
        let newDets = { ...curPcs.details };
        let newBlks = { ...curPcs.bloks };

        if (isChecked) {
          if (!newCats.includes(catId)) newCats.push(catId);
        } else {
          newCats = newCats.filter((c) => c !== catId);
          delete newDets[catId];
          delete newBlks[catId];
          const pcsCatKey = `${activePcsProblemTab}_${catId}`;
          setPerProblemBloks((prevBlk) => {
            if (!prevBlk[pcsCatKey]) return prevBlk;
            const next = { ...prevBlk };
            delete next[pcsCatKey];
            return next;
          });
        }
        return {
          ...prev,
          [activePcsProblemTab]: {
            ...curPcs,
            categories: newCats,
            details: newDets,
            bloks: newBlks,
          },
        };
      });
    } else {
      if (isChecked) {
        setSelectedCategories((prev) => [...prev, catId]);
      } else {
        setSelectedCategories((prev) => prev.filter((c) => c !== catId));
        setSelectedDetails((prev) => {
          const next = { ...prev };
          delete next[catId];
          return next;
        });
        setInputBloks((prev) => {
          const next = { ...prev };
          delete next[catId];
          return next;
        });
        setPerProblemBloks((prevBlk) => {
          if (!prevBlk[catId]) return prevBlk;
          const next = { ...prevBlk };
          delete next[catId];
          return next;
        });
      }
    }
  };

  const handleDetailToggle = (catId: string, detail: string, isChecked: boolean) => {
    if (problemInputMode === "per_pcs") {
      if (!isChecked) {
        const pcsCatKey = `${activePcsProblemTab}_${catId}`;
        setPerProblemBloks((prevBlk) => {
          if (!prevBlk[pcsCatKey] || !prevBlk[pcsCatKey][detail]) return prevBlk;
          const nextCat = { ...prevBlk[pcsCatKey] };
          delete nextCat[detail];
          return { ...prevBlk, [pcsCatKey]: nextCat };
        });
      }
      setPerPcsProblems((prev) => {
        const curPcs = prev[activePcsProblemTab] || { categories: [], details: {}, bloks: {}, manualDetails: {} };
        const curDets = curPcs.details[catId] || [];
        const nextDets = isChecked
          ? [...curDets, detail]
          : curDets.filter((d) => d !== detail);
        return {
          ...prev,
          [activePcsProblemTab]: {
            ...curPcs,
            details: {
              ...curPcs.details,
              [catId]: nextDets,
            },
          },
        };
      });
    } else {
      if (!isChecked) {
        setPerProblemBloks((prevBlk) => {
          if (!prevBlk[catId] || !prevBlk[catId][detail]) return prevBlk;
          const nextCat = { ...prevBlk[catId] };
          delete nextCat[detail];
          return { ...prevBlk, [catId]: nextCat };
        });
      }
      setSelectedDetails((prev) => {
        const current = prev[catId] || [];
        return {
          ...prev,
          [catId]: isChecked ? [...current, detail] : current.filter((d) => d !== detail),
        };
      });
    }
  };

  const handleBlockListChange = (catId: string, joinedBlok: string) => {
    setBlockValidationError(null);
    if (problemInputMode === "per_pcs") {
      setPerPcsProblems((prev) => {
        const curPcs = prev[activePcsProblemTab] || { categories: [], details: {}, bloks: {}, manualDetails: {} };
        return {
          ...prev,
          [activePcsProblemTab]: {
            ...curPcs,
            bloks: {
              ...curPcs.bloks,
              [catId]: joinedBlok,
            },
          },
        };
      });
    } else {
      setInputBloks((prev) => ({ ...prev, [catId]: joinedBlok }));
    }
  };

  const handleRemoveCustomDetail = (catId: string, customDetail: string) => {
    if (problemInputMode === "per_pcs") {
      const pcsCatKey = `${activePcsProblemTab}_${catId}`;
      setPerProblemBloks((prevBlk) => {
        if (!prevBlk[pcsCatKey] || !prevBlk[pcsCatKey][customDetail]) return prevBlk;
        const nextCat = { ...prevBlk[pcsCatKey] };
        delete nextCat[customDetail];
        return { ...prevBlk, [pcsCatKey]: nextCat };
      });
      setPerPcsProblems((prev) => {
        const curPcs = prev[activePcsProblemTab] || { categories: [], details: {}, bloks: {}, manualDetails: {} };
        const curDets = curPcs.details[catId] || [];
        return {
          ...prev,
          [activePcsProblemTab]: {
            ...curPcs,
            details: {
              ...curPcs.details,
              [catId]: curDets.filter((d) => d !== customDetail),
            },
          },
        };
      });
    } else {
      setPerProblemBloks((prevBlk) => {
        if (!prevBlk[catId] || !prevBlk[catId][customDetail]) return prevBlk;
        const nextCat = { ...prevBlk[catId] };
        delete nextCat[customDetail];
        return { ...prevBlk, [catId]: nextCat };
      });
      setSelectedDetails((prev) => ({
        ...prev,
        [catId]: (prev[catId] || []).filter((d) => d !== customDetail),
      }));
    }
  };

  const handleModularObjectClick = (catId: string, obj: string) => {
    const cur = modularBuilderState[catId] || {};
    const isDeselect = cur.obj === obj;
    const newObj = isDeselect ? undefined : obj;

    // Jika Aksi sudah dipilih sebelumnya, dan sekarang Objek dipilih -> Bentuk masalah & RESET tombol ke putih netral!
    if (newObj && cur.act) {
      const combined = getCanonicalProblemDetail(catId, newObj, cur.act);
      if (!currentCategories.includes(catId)) {
        handleCategoryToggle(catId, true);
      }
      const currentSelected = currentDetails[catId] || [];
      if (!currentSelected.includes(combined)) {
        handleDetailToggle(catId, combined, true);
        const existingList = dynamicProblemDetails[catId] || [];
        if (!existingList.includes(combined)) {
          setDynamicProblemDetails((prev) => ({
            ...prev,
            [catId]: [...(prev[catId] || []), combined],
          }));
        }
      }
      // Reset pilihan builder ke putih netral setelah berhasil masuk ke Masalah Terpilih
      setModularBuilderState((prev) => ({
        ...prev,
        [catId]: { obj: undefined, act: undefined },
      }));
      return;
    }

    setModularBuilderState((prev) => ({
      ...prev,
      [catId]: { ...prev[catId], obj: newObj },
    }));
  };

  const handleModularActionClick = (catId: string, act: string) => {
    const cur = modularBuilderState[catId] || {};
    const currentObj = cur.obj;

    // Jika Objek belum dipilih, simpan aksi sementara (menunggu objek) atau batalkan jika diklik ulang
    if (!currentObj) {
      const isDeselect = cur.act === act;
      setModularBuilderState((prev) => ({
        ...prev,
        [catId]: { ...prev[catId], act: isDeselect ? undefined : act },
      }));
      return;
    }

    // Objek sudah ada dan sekarang Aksi dipilih -> Bentuk masalah & RESET tombol ke putih netral!
    const combined = getCanonicalProblemDetail(catId, currentObj, act);
    if (!currentCategories.includes(catId)) {
      handleCategoryToggle(catId, true);
    }
    const currentSelected = currentDetails[catId] || [];
    if (!currentSelected.includes(combined)) {
      handleDetailToggle(catId, combined, true);
      const existingList = dynamicProblemDetails[catId] || [];
      if (!existingList.includes(combined)) {
        setDynamicProblemDetails((prev) => ({
          ...prev,
          [catId]: [...(prev[catId] || []), combined],
        }));
      }
    }

    // Reset pilihan builder ke putih netral setelah berhasil masuk ke Masalah Terpilih
    setModularBuilderState((prev) => ({
      ...prev,
      [catId]: { obj: undefined, act: undefined },
    }));
  };

  const renderBlockInputForCategory = (
    catId: string,
    isRequired: boolean,
    isMissing: boolean,
    targetProblems: string[] = []
  ) => {
    const catKey = problemInputMode === "per_pcs" ? `${activePcsProblemTab}_${catId}` : catId;
    const problemList = targetProblems && targetProblems.length > 0 ? targetProblems : [""];

    const getProblemBlocks = (probName: string, pIdx: number): string[] => {
      const existing = perProblemBloks[catKey]?.[probName];
      if (existing && existing.length > 0) return existing;

      const currentBlokVal = currentBloks[catId] || "";
      if (currentBlokVal) {
        const tokens = currentBlokVal.split(",").map((s) => s.trim()).filter(Boolean);
        if (problemList.length <= 1) {
          return tokens.length > 0 ? tokens : [""];
        }
        if (pIdx < problemList.length - 1) {
          return tokens[pIdx] ? [tokens[pIdx]] : [""];
        } else {
          const rest = tokens.slice(pIdx);
          return rest.length > 0 ? rest : [""];
        }
      }
      return [""];
    };

    const syncBlocksToForm = (updatedMap: Record<string, string[]>) => {
      const allTokens: string[] = [];
      problemList.forEach((pName, pIdx) => {
        const list = updatedMap[pName] || getProblemBlocks(pName, pIdx);
        list.forEach((b) => {
          const cleaned = b.replace(/[^0-9]/g, "").slice(0, 2).trim();
          if (cleaned) allTokens.push(cleaned);
        });
      });
      handleBlockListChange(catId, allTokens.join(", "));
    };

    const updateProblemBlock = (probName: string, pIdx: number, bIdx: number, val: string) => {
      const cleaned = val.replace(/[^0-9]/g, "").slice(0, 2);
      const currentList = [...getProblemBlocks(probName, pIdx)];
      currentList[bIdx] = cleaned;
      const nextCatMap = {
        ...(perProblemBloks[catKey] || {}),
        [probName]: currentList,
      };
      setPerProblemBloks((prev) => ({
        ...prev,
        [catKey]: nextCatMap,
      }));
      syncBlocksToForm(nextCatMap);
    };

    const addProblemBlock = (probName: string, pIdx: number) => {
      const currentList = [...getProblemBlocks(probName, pIdx)];
      currentList.push("");
      const nextCatMap = {
        ...(perProblemBloks[catKey] || {}),
        [probName]: currentList,
      };
      setPerProblemBloks((prev) => ({
        ...prev,
        [catKey]: nextCatMap,
      }));
    };

    const removeProblemBlock = (probName: string, pIdx: number, bIdx: number) => {
      const currentList = getProblemBlocks(probName, pIdx).filter((_, i) => i !== bIdx);
      const nextList = currentList.length > 0 ? currentList : [""];
      const nextCatMap = {
        ...(perProblemBloks[catKey] || {}),
        [probName]: nextList,
      };
      setPerProblemBloks((prev) => ({
        ...prev,
        [catKey]: nextCatMap,
      }));
      syncBlocksToForm(nextCatMap);
    };

    // Cek apakah ada masalah wajib yang belum terisi nomor bloknya
    const missingAnyRequired = problemList.some((probName, pIdx) => {
      const isReq = probName ? isDefectRequiringBlock(probName) : isRequired;
      if (!isReq) return false;
      const blks = getProblemBlocks(probName, pIdx);
      return !blks.some((b) => b && b.trim() !== "");
    });
    const effectiveIsMissing = isMissing || missingAnyRequired;

    return (
      <div
        className={cn(
          "px-2.5 py-2 rounded-xl border transition-all animate-fadeIn",
          effectiveIsMissing
            ? isDark
              ? "bg-rose-950/40 border-rose-700/80 ring-1 ring-rose-900/60"
              : "bg-rose-50/80 border-rose-300 ring-1 ring-rose-200"
            : isDark
              ? "bg-slate-800/80 border-slate-700"
              : "bg-sky-50/70 border-sky-200/90"
        )}
      >
        <div className="flex items-center justify-between mb-1.5">
          <span
            className={cn(
              "text-[10px] font-black uppercase tracking-wide flex items-center gap-1",
              isDark ? "text-slate-300" : "text-slate-700"
            )}
          >
            <Box className="w-3.5 h-3.5 text-[#0070bc] dark:text-sky-400" />
            Lokasi / Nomor Blok {isRequired && <span className="text-rose-500 font-black">*</span>}
          </span>
          <div className="flex items-center gap-1.5">
            {problemList.filter(Boolean).length > 1 && (
              <span className="text-[9px] font-bold text-sky-600 dark:text-sky-400 bg-sky-100 dark:bg-sky-950/80 px-1.5 py-0.5 rounded-full border border-sky-200 dark:border-sky-800">
                {problemList.filter(Boolean).length} Masalah
              </span>
            )}
            {isRequired ? (
              <span className="bg-rose-600 text-white font-black text-[8.5px] px-2 py-0.5 rounded-full uppercase tracking-wider">
                Wajib
              </span>
            ) : (
              <span className={cn("font-semibold text-[9px]", isDark ? "text-slate-400" : "text-slate-400")}>
                Opsional
              </span>
            )}
          </div>
        </div>

        {/* Input Nomor Blok Kompak Per Masalah Terpilih (1 Baris Sejajar) */}
        <div className="space-y-1.5">
          {problemList.map((probName, pIdx) => {
            const probBlockList = getProblemBlocks(probName, pIdx);
            const isThisProbRequired = probName ? isDefectRequiringBlock(probName) : isRequired;
            const isProblemMissing = isThisProbRequired && !probBlockList.some((b) => b && b.trim() !== "");

            return (
              <div
                key={probName || `prob_${pIdx}`}
                className={cn(
                  "px-2.5 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 transition-all",
                  isDark ? "bg-slate-900/90 border-slate-700/80" : "bg-white border-sky-200/70",
                  isProblemMissing && "ring-1 ring-rose-400 border-rose-300 dark:border-rose-700"
                )}
              >
                {/* Label Masalah Kompak */}
                <div className="flex items-center gap-1 min-w-0">
                  <span className={cn("text-[11px] font-extrabold uppercase truncate", isDark ? "text-sky-300" : "text-sky-900")}>
                    {probName ? probName : "Nomor Blok"}
                  </span>
                  {isThisProbRequired && <span className="text-rose-500 font-black text-[11px]">*</span>}
                </div>

                {/* Input Nomor Blok & Tombol + Blok Sejajar */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {probBlockList.map((bVal, bIdx) => {
                    const isItemEmpty = isThisProbRequired && (!bVal || bVal.trim() === "");
                    return (
                      <div
                        key={bIdx}
                        className={cn(
                          "flex items-center gap-1 px-1.5 py-0.5 rounded-md border transition-all",
                          isDark ? "bg-slate-800/80 border-slate-700" : "bg-slate-50 border-slate-200",
                          isItemEmpty && "border-rose-400 bg-rose-50/60 dark:bg-rose-950/40"
                        )}
                      >
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {probBlockList.length > 1 ? `B${bIdx + 1}:` : "Blok:"}
                        </span>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={2}
                          value={bVal}
                          onChange={(e) => updateProblemBlock(probName, pIdx, bIdx, e.target.value)}
                          placeholder="No"
                          className={cn(
                            "w-11 h-7 px-1 rounded border text-center font-black font-mono text-[11px] focus:outline-none transition-all",
                            isDark
                              ? "bg-slate-900 text-slate-100 placeholder:text-slate-500"
                              : "bg-white text-slate-900 placeholder:text-slate-400",
                            isItemEmpty
                              ? "border-rose-400 focus:ring-2 focus:ring-rose-500"
                              : "border-slate-300 dark:border-slate-600 focus:ring-2 focus:ring-sky-500"
                          )}
                        />
                        {probBlockList.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeProblemBlock(probName, pIdx, bIdx)}
                            className="w-5 h-5 rounded hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-500 flex items-center justify-center cursor-pointer transition-colors"
                            title={`Hapus nomor blok ${bIdx + 1}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {/* Tombol + Blok Kompak */}
                  <button
                    type="button"
                    onClick={() => addProblemBlock(probName, pIdx)}
                    className={cn(
                      "h-7 px-2 rounded-md border border-dashed flex items-center justify-center gap-0.5 text-[10.5px] font-bold transition-all active:scale-95 cursor-pointer shrink-0",
                      isDark
                        ? "bg-slate-800 hover:bg-slate-700 border-sky-600 text-sky-300"
                        : "bg-sky-50 hover:bg-sky-100 border-sky-300 text-sky-700"
                    )}
                    title={`Tambah nomor blok tambahan untuk ${probName || "masalah ini"}`}
                  >
                    <Plus className="w-3 h-3" />
                    <span>Blok</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {effectiveIsMissing && (
          <p className="text-[10px] font-bold text-rose-600 dark:text-rose-400 mt-1.5">
            Admin menginstruksikan nomor blok wajib diisi untuk masalah ini.
          </p>
        )}
      </div>
    );
  };

  const handleManualDetailTextChange = (catId: string, value: string) => {
    if (problemInputMode === "per_pcs") {
      setPerPcsProblems((prev) => {
        const curPcs = prev[activePcsProblemTab] || { categories: [], details: {}, bloks: {}, manualDetails: {} };
        return {
          ...prev,
          [activePcsProblemTab]: {
            ...curPcs,
            manualDetails: {
              ...(curPcs.manualDetails || {}),
              [catId]: value,
            },
          },
        };
      });
    } else {
      setManualInputDetails((prev) => ({ ...prev, [catId]: value }));
    }
  };

  const handleAddManualDetail = (catId: string) => {
    const objVal = (manualInputObjek[catId] || "").trim();
    const actVal = (manualInputAksi[catId] || "").trim();

    if (!objVal || !actVal) return;

    const text = getCanonicalProblemDetail(catId, objVal, actVal);
    if (!text) return;

    if (problemInputMode === "per_pcs") {
      setPerPcsProblems((prev) => {
        const curPcs = prev[activePcsProblemTab] || { categories: [], details: {}, bloks: {}, manualDetails: {} };
        const cats = curPcs.categories.includes(catId) ? curPcs.categories : [...curPcs.categories, catId];
        const dets = curPcs.details[catId] || [];
        const newDets = dets.includes(text) ? dets : [...dets, text];
        return {
          ...prev,
          [activePcsProblemTab]: {
            ...curPcs,
            categories: cats,
            details: {
              ...curPcs.details,
              [catId]: newDets,
            },
            manualDetails: {
              ...(curPcs.manualDetails || {}),
              [catId]: "",
            },
          },
        };
      });
    } else {
      if (!selectedCategories.includes(catId)) {
        setSelectedCategories((prev) => [...prev, catId]);
      }

      setSelectedDetails((prev) => {
        const current = prev[catId] || [];
        if (current.includes(text)) return prev;
        return {
          ...prev,
          [catId]: [...current, text],
        };
      });

      setManualInputDetails((prev) => ({
        ...prev,
        [catId]: "",
      }));
    }

    setManualInputObjek((prev) => ({ ...prev, [catId]: "" }));
    setManualInputAksi((prev) => ({ ...prev, [catId]: "" }));

    // SEMENTARA HANYA DI MEMORI LOKAL (JANGAN MASUK KE DATABASE)
    setDynamicProblemDetails((prev) => {
      const list = prev[catId] || [];
      if (list.includes(text)) return prev;
      return { ...prev, [catId]: [...list, text] };
    });
    if (objVal || actVal) {
      setModularDefinitions((prev) => {
        const cur = prev[catId] || { objects: [], actions: [] };
        return {
          ...prev,
          [catId]: {
            objects: objVal && !cur.objects.includes(objVal) ? [...cur.objects, objVal] : cur.objects,
            actions: actVal && !cur.actions.includes(actVal) ? [...cur.actions, actVal] : cur.actions,
          },
        };
      });
    }
  };

  useEffect(() => {
    if (!showModal) {
      setModularDefinitions(DEFAULT_MODULAR_DEFINITIONS);
      setModularBuilderState({});
      setManualInputObjek({});
      setManualInputAksi({});
      setManualInputDetails({});
      return;
    }

    // Saat modal terbuka, selalu mulai dengan definisi modular standar bersih
    setModularDefinitions(DEFAULT_MODULAR_DEFINITIONS);
    setModularBuilderState({});
    setManualInputObjek({});
    setManualInputAksi({});
    setManualInputDetails({});

    if (typeof window !== "undefined" && !navigator.onLine) return;
    try {
      getProblemDetailsGrouped().then((res) => {
        if (res.success && res.grouped && Object.keys(res.grouped).length > 0) {
          setDynamicProblemDetails((prev) => ({
            ...prev,
            ...res.grouped,
          }));
        }
      }).catch(() => { });
    } catch (e) { }
  }, [showModal]);

  useEffect(() => {
    const loadRequiredDefects = async () => {
      try {
        const saved = localStorage.getItem("dji_required_block_defects");
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setRequiredBlockDefects(parsed);
          }
        }
      } catch (e) { }

      if (typeof window !== "undefined" && !navigator.onLine) return;
      try {
        const res = await getBlockRequiredDefects();
        if (res.success && res.data && Array.isArray(res.data) && res.data.length > 0) {
          setRequiredBlockDefects(res.data);
          try {
            localStorage.setItem("dji_required_block_defects", JSON.stringify(res.data));
          } catch (e) { }
        }
      } catch (e) { }
    };

    loadRequiredDefects();
    window.addEventListener("storage_dji_required_block_defects", loadRequiredDefects);
    return () => window.removeEventListener("storage_dji_required_block_defects", loadRequiredDefects);
  }, [showModal]);

  // Machine Blocking (Approach A) State
  const targetMc = watch("nomorMc") || "";
  const normalizedTargetMc = String(targetMc || "").trim().toUpperCase();
  const activeDowntimeStartKey = normalizedTargetMc
    ? `dji_active_downtime_start_${normalizedTargetMc}`
    : "dji_active_downtime_start";
  const activeTimerSourceKey = normalizedTargetMc
    ? `dji_active_timer_source_${normalizedTargetMc}`
    : "dji_active_timer_source";
  const [activeBlock, setActiveBlock] = useState<any>(null);
  const [showHandoffModal, setShowHandoffModal] = useState(false);
  const [handoffNotes, setHandoffNotes] = useState("");
  const [handoffOperatorName, setHandoffOperatorName] = useState("");
  const [handoffOperatorId, setHandoffOperatorId] = useState("");
  const [handoffGroupId, setHandoffGroupId] = useState("1");
  const [handoffShift, setHandoffShift] = useState("A");
  const [handoffProblemCategory, setHandoffProblemCategory] = useState<string>("");
  const [handoffProblemDetails, setHandoffProblemDetails] = useState<string[]>([]);
  const [handoffProblemManual, setHandoffProblemManual] = useState<string>("");
  const prevHeaderSyncRef = useRef<{ groupId: string; operatorId: string } | null>(null);

  const resolvedGroups = React.useMemo(() => {
    if (groups && groups.length > 0) return groups;
    return [
      { id: "1", name: "A" },
      { id: "2", name: "B" },
      { id: "3", name: "C" },
    ];
  }, [groups]);

  const resolvedAllOperators = React.useMemo(() => {
    if (allOperators && allOperators.length > 0) return allOperators;
    return operators;
  }, [allOperators, operators]);

  const handoffSelectedGroupObj = resolvedGroups.find(
    (g) => String(g.id) === String(handoffGroupId) || g.name === String(handoffGroupId)
  );
  const handoffSelectedGroupName = handoffSelectedGroupObj?.name || "A";

  const handoffFilteredOperators = React.useMemo(() => {
    const filtered = resolvedAllOperators.filter(
      (op) => !op.shift || op.shift === handoffSelectedGroupName
    );
    return filtered.length > 0 ? filtered : resolvedAllOperators;
  }, [resolvedAllOperators, handoffSelectedGroupName]);

  const watchedHeaderGroupId = watch("groupId");
  const watchedHeaderOperatorId = watch("operatorId");

  // Sinkronisasi Arah 2: Jika Grup / Operator di Header berubah -> ikut update state Block Mesin & Modal Serah Terima
  useEffect(() => {
    // Hanya instance utama (timer_only / all) yang mengelola state Block Mesin agar tidak terjadi double log
    if (viewMode === "events_only") return;

    const curGroupId = watchedHeaderGroupId ? String(watchedHeaderGroupId) : "";
    const curOpId = watchedHeaderOperatorId ? String(watchedHeaderOperatorId) : "";

    if (!curGroupId && !curOpId) return;

    const prev = prevHeaderSyncRef.current;
    prevHeaderSyncRef.current = { groupId: curGroupId, operatorId: curOpId };

    // Selalu sinkronkan default state modal handoff
    if (curGroupId) setHandoffGroupId(curGroupId);
    if (curOpId) setHandoffOperatorId(curOpId);
    if (currentOperatorName) setHandoffOperatorName(currentOperatorName);

    // Hanya catat perubahan ke activeBlock jika user benar-benar mengganti di Header (bukan mount awal)
    if (!prev || (prev.groupId === curGroupId && prev.operatorId === curOpId)) return;
    if (!activeBlock || !currentOperatorName) return;

    // Baca versi terbaru dari localStorage untuk menghindari stale React state setelah Serah Terima
    let latestBlock = activeBlock;
    if (targetMc) {
      try {
        const storedRaw = localStorage.getItem(`dji_machine_block_${targetMc}`);
        if (storedRaw) latestBlock = JSON.parse(storedRaw);
      } catch {
        // fallback ke state
      }
    }

    const grpObj = resolvedGroups.find(
      (g) => String(g.id) === curGroupId || g.name === curGroupId
    );
    const grpName = grpObj?.name || curGroupId || "A";

    // Pastikan operator yang sedang terpilih memang sesuai dengan grup yang dipilih
    // (agar saat user baru mengganti dropdown Grup di Header tapi belum memilih Operator grup baru, tidak tercipta log siluman)
    const curOpObj = resolvedAllOperators.find(
      (o) =>
        (curOpId && String(o.id) === curOpId) ||
        String(o.name || "").trim().toLowerCase() === String(currentOperatorName || "").trim().toLowerCase()
    );
    if (!curOpObj || (curOpObj.shift && String(curOpObj.shift).toUpperCase() !== String(grpName).toUpperCase())) {
      return;
    }

    const logs = latestBlock.handoffLogs || [];
    const lastLog = logs[logs.length - 1];

    // Hindari duplikasi jika log terakhir sudah punya operator & shift yang sama
    if (
      lastLog &&
      lastLog.operatorName === currentOperatorName &&
      String(lastLog.shift) === String(grpName)
    ) {
      return;
    }

    const now = Date.now();
    const isoDate = new Date().toISOString().split("T")[0];
    const syncLog = {
      id: `log-hdr-${now}`,
      logType: "HANDOFF",
      startTime: now,
      operatorName: currentOperatorName,
      shift: grpName,
      timestamp: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      dateStr: new Date().toLocaleDateString("id-ID"),
      dateIso: isoDate,
      notes: `Serah terima shift ke ${currentOperatorName} (via Header)`,
    };

    const updated = {
      ...latestBlock,
      shift: grpName,
      handoffLogs: [...logs, syncLog],
    };
    setActiveBlock(updated);
    if (targetMc && !latestBlock.isSimulatedLocal) {
      localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(updated));
      syncMachineBlockMetadata({
        headerId: updated.draftHeaderId,
        nomorMc: targetMc,
        handoffLogs: updated.handoffLogs,
        shift: grpName,
        operatorId: curOpId,
        groupId: curGroupId,
      }).then((res) => {
        if (res.alreadyClosed) {
          localStorage.removeItem(`dji_machine_block_${targetMc}`);
          setActiveBlock(null);
        } else if (res.success && res.handoffLogs) {
          const synced = { ...updated, draftHeaderId: res.headerId || updated.draftHeaderId, handoffLogs: res.handoffLogs };
          setActiveBlock(synced);
          localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(synced));
        }
      }).catch(() => { });
    }
  }, [watchedHeaderGroupId, watchedHeaderOperatorId, currentOperatorName, viewMode]);
  const [blockLiveSeconds, setBlockLiveSeconds] = useState(0);
  const [isUnblockingBlock, setIsUnblockingBlock] = useState(false);
  const [frozenUnblockTimestamp, setFrozenUnblockTimestamp] = useState<number | null>(null);
  const [unblockOperatorName, setUnblockOperatorName] = useState("");
  const [unblockShift, setUnblockShift] = useState("A");
  const [showConfirmBlockModal, setShowConfirmBlockModal] = useState(false);
  const [showConfirmCancelModal, setShowConfirmCancelModal] = useState(false);
  const [showAddNoteModal, setShowAddNoteModal] = useState(false);
  const [showQuickUnblockModal, setShowQuickUnblockModal] = useState(false);
  const [quickUnblockMissingPrevCount, setQuickUnblockMissingPrevCount] = useState(0);
  const [quickUnblockSummaryText, setQuickUnblockSummaryText] = useState("");
  const [quickUnblockShiftKey, setQuickUnblockShiftKey] = useState("");
  const [shiftReportTarget, setShiftReportTarget] = useState<{
    shiftDate: string;
    shiftGroup: "A" | "B" | "C";
    shiftName: string;
    startTime: number;
    endTime: number;
  } | null>(null);
  const [shiftReportGroup, setShiftReportGroup] = useState<"A" | "B" | "C">("A");
  const [shiftReportOpId, setShiftReportOpId] = useState("");
  const [shiftReportOpName, setShiftReportOpName] = useState("");
  const [shiftReportKat, setShiftReportKat] = useState("D");
  const [shiftReportDetail, setShiftReportDetail] = useState("");
  const [shiftReportActivities, setShiftReportActivities] = useState<
    Array<{ id: string; kategori: string; detail: string; startHm: string; reportedAtMs?: number; locked?: boolean }>
  >([]);
  const [shiftReportError, setShiftReportError] = useState<string | null>(null);
  const [shiftReportToast, setShiftReportToast] = useState<{ type: "success" | "info"; message: string } | null>(null);
  const [isSavingShiftReport, setIsSavingShiftReport] = useState(false);
  const [isLocalDev, setIsLocalDev] = useState(false);
  const [simExtraHours, setSimExtraHours] = useState(0);
  const [simCustomHoursInput, setSimCustomHoursInput] = useState("2");
  const [showSimPasswordModal, setShowSimPasswordModal] = useState(false);
  const [simPasswordInput, setSimPasswordInput] = useState("");
  const [simPasswordError, setSimPasswordError] = useState<string | null>(null);
  const hasHydratedSimRef = useRef(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      // Aktif di browser (termasuk production) selama masa penyuluhan; data 100% lokal di localStorage
      setIsLocalDev(true);
      try {
        const raw = localStorage.getItem("dji_local_sim_active_block");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.activeBlock?.isSimulatedLocal) {
            const extra = Number(parsed.simExtraHours) || 0;
            setSimExtraHours(extra);
            setActiveBlock(parsed.activeBlock);
            const simNow = Date.now() + extra * 3600 * 1000;
            setBlockLiveSeconds(
              Math.max(0, Math.floor((simNow - parsed.activeBlock.startTime) / 1000))
            );
          }
        }
      } catch { }
      hasHydratedSimRef.current = true;
    }
  }, []);

  useEffect(() => {
    if (!isLocalDev || !hasHydratedSimRef.current || typeof window === "undefined") return;
    try {
      if (activeBlock?.isSimulatedLocal) {
        localStorage.setItem(
          "dji_local_sim_active_block",
          JSON.stringify({
            activeBlock,
            simExtraHours,
            designId: watch("designId") || "WLD 7075 AO",
            potonganKe: watch("potonganKe") || 1,
            savedAt: Date.now(),
          })
        );
      } else {
        localStorage.removeItem("dji_local_sim_active_block");
      }
    } catch { }
  }, [isLocalDev, activeBlock, simExtraHours]);

  const handleAdvanceSimulationHours = (addHours: number) => {
    if (!activeBlock?.isSimulatedLocal || isNaN(addHours) || addHours <= 0) return;
    setSimExtraHours((prev) => {
      const next = prev + addHours;
      const simNow = Date.now() + next * 3600 * 1000;
      setBlockLiveSeconds(Math.max(0, Math.floor((simNow - activeBlock.startTime) / 1000)));
      return next;
    });
  };

  const handleStartLocalBlockSimulation = () => {
    const now = Date.now();
    const startTimeMs = now - 60 * 60 * 1000; // Mulai dari 1 jam lalu (1 shift aktif), lalu bisa klik +Jam manual
    const startDateObj = new Date(startTimeMs);
    const startTimeStr = startDateObj.toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Jakarta",
    });
    const startDateStr = startDateObj.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" });
    const startIso = getShiftDate(startDateObj);
    const initialGrp: "A" | "B" | "C" = normalizeBlockShiftGroup(watch("groupId"), "B");

    const simBlock = {
      id: `sim-block-${startTimeMs}`,
      draftHeaderId: `sim-local-${startTimeMs}`,
      nomorMc: targetMc || watch("nomorMc") || "R1",
      startTime: startTimeMs,
      startTimeStr,
      startDateStr,
      dateIso: startIso,
      initialReporter: currentOperatorName || "Irma P",
      shift: initialGrp,
      isAutoBlocked: true,
      isSimulatedLocal: true,
      lastHeartbeatHour: 1,
      handoffLogs: [
        {
          id: `sim-log-${startTimeMs}`,
          startTime: startTimeMs,
          operatorName: currentOperatorName || "Irma P",
          shift: initialGrp,
          timestamp: startTimeStr,
          dateStr: startDateStr,
          dateIso: startIso,
          notes: `Simulasi Lokal: Mulai berhenti 1 jam lalu (Grup ${initialGrp})`,
        },
      ],
      shiftReports: {},
    };

    setSimExtraHours(0);
    setActiveBlock(simBlock);
    setBlockLiveSeconds(3600);
    setShiftReportToast({
      type: "info",
      message: "Simulasi aktif (1 jam). Klik +1/+4/+8 Jam untuk melihat baris shift muncul otomatis!",
    });
  };

  useEffect(() => {
    if (!shiftReportToast) return;
    const t = setTimeout(() => setShiftReportToast(null), 3500);
    return () => clearTimeout(t);
  }, [shiftReportToast]);

  const normalizeBlockShiftGroup = (raw?: string | number | null, fallback: "A" | "B" | "C" = "A"): "A" | "B" | "C" => {
    if (!raw) return fallback;
    const s = String(raw).toUpperCase().trim();
    if (s === "2" || s.includes("B")) return "B";
    if (s === "3" || s.includes("C")) return "C";
    if (s === "1" || s.includes("A")) return "A";
    return fallback;
  };

  // Shift awal blok selalu diprioritaskan dari log pembuka (bukan header shift yang bisa berganti di tengah jalan)
  const getInitialBlockShiftGroup = (block: any, fallback: "A" | "B" | "C" = "A"): "A" | "B" | "C" => {
    const logs: any[] = Array.isArray(block?.handoffLogs) ? block.handoffLogs : [];
    const firstInitialLog = logs.find((l) => l?.shift && l?.logType !== "HANDOFF");
    return normalizeBlockShiftGroup(firstInitialLog?.shift || block?.shift || watch("groupId"), fallback);
  };

  const formatEpochToWibHm = (ms: number): string => {
    try {
      return new Date(ms)
        .toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          timeZone: "Asia/Jakarta",
        })
        .replace(".", ":");
    } catch {
      return "07:10";
    }
  };

  const resolveHmInsideSegment = (hm: string, segStartMs: number, segEndMs: number): number => {
    const match = String(hm || "").match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return segStartMs;
    const hh = String(Math.min(23, Math.max(0, parseInt(match[1], 10)))).padStart(2, "0");
    const mm = String(Math.min(59, Math.max(0, parseInt(match[2], 10)))).padStart(2, "0");
    const startCalDate = new Date(segStartMs).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    const nextCalDate = new Date(segStartMs + 24 * 3600 * 1000).toLocaleDateString("en-CA", {
      timeZone: "Asia/Jakarta",
    });
    const cand1 = parseAsWibDate(`${startCalDate}T${hh}:${mm}:00`).getTime();
    const cand2 = parseAsWibDate(`${nextCalDate}T${hh}:${mm}:00`).getTime();

    if (cand1 >= segStartMs && cand1 <= segEndMs) return cand1;
    if (cand2 >= segStartMs && cand2 <= segEndMs) return cand2;
    const dist1 = Math.min(Math.abs(cand1 - segStartMs), Math.abs(cand1 - segEndMs));
    const dist2 = Math.min(Math.abs(cand2 - segStartMs), Math.abs(cand2 - segEndMs));
    const best = dist2 < dist1 ? cand2 : cand1;
    return Math.min(Math.max(best, segStartMs), segEndMs);
  };

  const formatShortHmDuration = (sec: number): string => {
    const safe = Math.max(0, Math.round(sec));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    if (h > 0 && m > 0) return `${h}j ${m}m`;
    if (h > 0) return `${h}j`;
    return `${Math.max(1, m)}m`;
  };

  const handleOpenShiftReportModal = (
    seg: {
      shiftDate: string;
      shiftGroup: "A" | "B" | "C";
      shiftName: string;
      startTime: number;
      endTime: number;
    },
    options?: { appendNewActivity?: boolean }
  ) => {
    const key = `${seg.shiftDate}::${seg.shiftGroup}`;
    const existing: MachineBlockShiftReport | undefined = activeBlock?.shiftReports?.[key];
    const segStartHm = formatEpochToWibHm(seg.startTime);
    setShiftReportGroup(seg.shiftGroup);
    setShiftReportError(null);

    let initActs: Array<{ id: string; kategori: string; detail: string; startHm: string; reportedAtMs?: number; locked?: boolean }> = [];

    if (existing) {
      setShiftReportOpId(existing.operatorId || "");
      setShiftReportOpName(existing.operatorName || "");
      setShiftReportKat(existing.kategori || "D");
      setShiftReportDetail(existing.detail || "");
      if (Array.isArray(existing.activities) && existing.activities.length > 0) {
        initActs = existing.activities.map((a, idx) => ({
          id: a.id || `act-${idx}-${Date.now()}`,
          kategori: a.kategori || "D",
          detail: a.detail || "",
          startHm: idx === 0 ? segStartHm : formatEpochToWibHm(a.startTimeMs || seg.startTime),
          reportedAtMs: a.reportedAtMs ?? existing.updatedAt,
        }));
      } else {
        initActs = [
          {
            id: `act-0-${Date.now()}`,
            kategori: existing.kategori || "D",
            detail: existing.detail || "",
            startHm: segStartHm,
            reportedAtMs: existing.updatedAt,
          },
        ];
      }
    } else {
      const curGroup = normalizeBlockShiftGroup(watch("groupId"), "A");
      const curOpId = String(watch("operatorId") || "");
      const curOpObj = resolvedAllOperators.find((o) => String(o.id) === curOpId);
      if (curGroup === seg.shiftGroup && curOpObj) {
        setShiftReportOpId(String(curOpObj.id));
        setShiftReportOpName(curOpObj.name);
      } else {
        setShiftReportOpId("");
        setShiftReportOpName("");
      }
      setShiftReportKat("D");
      setShiftReportDetail("");
      initActs = [
        {
          id: `act-0-${Date.now()}`,
          kategori: "D",
          detail: "",
          startHm: segStartHm,
        },
      ];
    }

    if (options?.appendNewActivity) {
      initActs = initActs.map((item) => ({ ...item, locked: true }));
      const nowMs = activeBlock?.isSimulatedLocal
        ? Date.now() + simExtraHours * 3600 * 1000
        : Date.now();
      const prevAct = initActs[initActs.length - 1];
      const prevStartMs = prevAct
        ? resolveHmInsideSegment(prevAct.startHm, seg.startTime, seg.endTime)
        : seg.startTime;
      // Prioritaskan jam saat kegiatan sebelumnya dilaporkan (reportedAtMs) agar durasi kegiatan baru
      // langsung menghitung dari selesainya laporan kegiatan sebelumnya hingga sekarang!
      const candidateMs =
        prevAct?.reportedAtMs &&
          prevAct.reportedAtMs > prevStartMs + 60_000 &&
          prevAct.reportedAtMs < seg.endTime - 60_000
          ? prevAct.reportedAtMs
          : nowMs;
      const suggestedMs = Math.min(
        Math.max(candidateMs, prevStartMs + 60_000),
        Math.max(prevStartMs + 60_000, seg.endTime - 60_000)
      );
      initActs.push({
        id: `act-${initActs.length}-${Date.now()}`,
        kategori: "B",
        detail: "",
        startHm: formatEpochToWibHm(suggestedMs),
        locked: false,
      });
    }

    setShiftReportActivities(initActs);
    setShiftReportTarget(seg);
  };

  const handleAddShiftActivity = () => {
    if (!shiftReportTarget) return;
    const segStart = shiftReportTarget.startTime;
    const segEnd = shiftReportTarget.endTime;
    const nowMs = activeBlock?.isSimulatedLocal
      ? Date.now() + simExtraHours * 3600 * 1000
      : Date.now();
    const isNowInside = nowMs > segStart + 60_000 && nowMs < segEnd - 60_000;
    const lastAct = shiftReportActivities[shiftReportActivities.length - 1];
    const lastStartMs = lastAct
      ? resolveHmInsideSegment(lastAct.startHm, segStart, segEnd)
      : segStart;
    const hasValidReportedAt =
      lastAct?.reportedAtMs &&
      lastAct.reportedAtMs > lastStartMs + 60_000 &&
      lastAct.reportedAtMs < segEnd - 60_000;
    const suggestedMs = hasValidReportedAt
      ? (lastAct.reportedAtMs as number)
      : isNowInside
        ? Math.max(nowMs, lastStartMs + 60_000)
        : Math.round((lastStartMs + segEnd) / 2);

    setShiftReportActivities((prev) => [
      ...prev,
      {
        id: `act-${prev.length}-${Date.now()}`,
        kategori: "B",
        detail: "",
        startHm: formatEpochToWibHm(
          Math.min(Math.max(suggestedMs, lastStartMs + 60_000), Math.max(lastStartMs + 60_000, segEnd - 60_000))
        ),
      },
    ]);
  };

  const handleSaveShiftReport = async () => {
    if (!activeBlock?.draftHeaderId || !shiftReportTarget) return;
    const opName = shiftReportOpName.trim();
    if (!opName) {
      setShiftReportError("Pilih nama operator yang bertugas pada shift ini terlebih dahulu.");
      return;
    }

    const activeList =
      shiftReportActivities.length > 0
        ? shiftReportActivities
        : [
          {
            id: `act-0-${Date.now()}`,
            kategori: shiftReportKat || "D",
            detail: shiftReportDetail,
            startHm: formatEpochToWibHm(shiftReportTarget.startTime),
          },
        ];

    const emptyIdx = activeList.findIndex((a) => !String(a.detail || "").trim());
    if (emptyIdx >= 0) {
      setShiftReportError(
        activeList.length > 1
          ? `Isi keterangan pada Kegiatan ${emptyIdx + 1} terlebih dahulu.`
          : "Isi keterangan kegiatan/kendala pada shift ini terlebih dahulu."
      );
      return;
    }

    const effectiveNowMs = activeBlock.isSimulatedLocal
      ? Date.now() + simExtraHours * 3600 * 1000
      : Date.now();

    const activitiesPayload = activeList.map((a, idx) => ({
      id: a.id || `act-${idx}-${Date.now()}`,
      kategori: a.kategori || "D",
      detail: a.detail.trim(),
      startTimeMs:
        idx === 0
          ? shiftReportTarget.startTime
          : resolveHmInsideSegment(
            a.startHm,
            shiftReportTarget.startTime,
            shiftReportTarget.endTime
          ),
      reportedAtMs: (a as any).reportedAtMs ?? effectiveNowMs,
    }));

    const primaryKat = activitiesPayload[0]?.kategori || "D";
    const summaryDetail =
      activitiesPayload.length > 1
        ? activitiesPayload.map((a) => `[${a.kategori}] ${a.detail}`).join(" ; ")
        : activitiesPayload[0].detail;

    setShiftReportError(null);

    const reportPayload: MachineBlockShiftReport = {
      shiftDate: shiftReportTarget.shiftDate,
      shiftGroup: shiftReportGroup,
      shiftName: shiftReportTarget.shiftName,
      operatorId: shiftReportOpId || undefined,
      operatorName: opName,
      kategori: primaryKat,
      detail: summaryDetail,
      activities: activitiesPayload,
      updatedAt: Date.now(),
    };

    // Mode Simulasi Lokal: update state lokal saja tanpa menulis ke Supabase
    if (activeBlock.isSimulatedLocal) {
      const key = `${shiftReportTarget.shiftDate}::${shiftReportGroup}`;
      const nextReports = {
        ...(activeBlock.shiftReports || {}),
        [key]: reportPayload,
      };
      setActiveBlock({ ...activeBlock, shiftReports: nextReports });
      setShiftReportTarget(null);
      setShiftReportToast({
        type: "success",
        message:
          activitiesPayload.length > 1
            ? `[Simulasi] Shift ${shiftReportGroup} (${opName}) tersimpan (${activitiesPayload.length} kegiatan).`
            : `[Simulasi] Laporan Shift ${shiftReportGroup} (${opName}) tersimpan di tampilan lokal.`,
      });
      return;
    }

    setIsSavingShiftReport(true);
    try {
      const targetMachine = targetMc || watch("nomorMc") || "R1";
      const initialShift = getInitialBlockShiftGroup(activeBlock, "A");
      const res = await saveBlockShiftReport({
        draftHeaderId: activeBlock.draftHeaderId,
        blockId: activeBlock.id,
        nomorMc: targetMachine,
        startTime: activeBlock.startTime,
        initialShiftGroup: initialShift,
        initialReporter: activeBlock.initialReporter,
        designId: watch("designId") || "",
        course: watch("course") || "",
        pick: watch("pick") || "",
        rpm: watch("rpm") || "",
        potonganKe: watch("potonganKe") || "",
        isAutoBlocked: Boolean(activeBlock.isAutoBlocked),
        heartbeatHour: activeBlock.lastHeartbeatHour || 1,
        handoffLogs: activeBlock.handoffLogs || [],
        report: reportPayload,
      });

      if (res.alreadyClosed) {
        if (typeof window !== "undefined") {
          localStorage.removeItem(`dji_machine_block_${targetMachine}`);
        }
        setActiveBlock(null);
        setBlockLiveSeconds(0);
        setShiftReportTarget(null);
        setShiftReportToast({
          type: "info",
          message: res.error || "Blokir mesin ini sudah diselesaikan dari perangkat lain.",
        });
        return;
      }

      if (!res.success) {
        setShiftReportError("Gagal menyimpan laporan shift: " + (res.error || "Unknown error"));
        return;
      }

      if (res.block) {
        setActiveBlock(res.block);
        if (typeof window !== "undefined") {
          localStorage.setItem(`dji_machine_block_${targetMachine}`, JSON.stringify(res.block));
        }
      }
      setShiftReportTarget(null);
      setShiftReportToast({
        type: "success",
        message: `Laporan Shift ${shiftReportGroup} (${opName}) berhasil disimpan.`,
      });
    } catch (err: any) {
      console.error("Gagal menyimpan laporan shift:", err);
      setShiftReportError("Terjadi kesalahan saat menyimpan laporan shift.");
    } finally {
      setIsSavingShiftReport(false);
    }
  };
  const [progressNoteText, setProgressNoteText] = useState("");
  const [showBlockSimPanel, setShowBlockSimPanel] = useState(false);

  const AUTO_BLOCK_THRESHOLD_SEC = 3600; // 1 Jam (60 Menit)
  const AUTO_BLOCK_WARNING_SEC = 1800; // 30 Menit (Early Warning)
  const isAutoBlockingRef = useRef(false);
  const isCreatingBlockRef = useRef(false);
  const isHeartbeatingRef = useRef(false);

  const executeAutoBlock = async (startTimeMs: number) => {
    if (isAutoBlockingRef.current || isCreatingBlockRef.current) return;
    isAutoBlockingRef.current = true;
    isCreatingBlockRef.current = true;

    try {
      const now = Date.now();
      const isoDate = new Date().toISOString().split("T")[0];
      const rawGroupId = watch("groupId") || "A";
      const grpObj = resolvedGroups.find(
        (g) => String(g.id) === String(rawGroupId) || g.name === String(rawGroupId)
      );
      const initialShift = grpObj?.name || (String(rawGroupId) === "2" ? "B" : String(rawGroupId) === "3" ? "C" : "A");
      const targetMachine = targetMc || watch("nomorMc") || "R1";
      const durationSec = Math.max(AUTO_BLOCK_THRESHOLD_SEC, Math.floor((now - startTimeMs) / 1000));

      // 1. Matikan dan bersihkan timer downtime normal agar tidak jalan di background
      activeTimerStartRef.current = null;
      setIsTimerRunning(false);
      setTimerStartRef(null);
      setLiveTimerSeconds(0);
      accumulatedSecRef.current = 0;
      setTempDuration(0);
      if (typeof window !== "undefined") {
        localStorage.removeItem(activeDowntimeStartKey);
    localStorage.removeItem(activeTimerSourceKey);
        localStorage.removeItem("dji_active_timer_source");
      }

      const startTimeStr = new Date(startTimeMs).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
      const startDateStr = new Date(startTimeMs).toLocaleDateString("id-ID");
      const initialHandoffLogs = [
        {
          id: `log-${startTimeMs}`,
          startTime: startTimeMs,
          operatorName: currentOperatorName || "Operator Aktif",
          shift: initialShift,
          timestamp: startTimeStr,
          dateStr: startDateStr,
          dateIso: isoDate,
          notes: "Auto-Block: Mesin berhenti > 1 jam tanpa input operator (Dalam Perbaikan)"
        }
      ];

      // 2. Buat state activeBlock dengan penanda isAutoBlocked
      const newBlock: any = {
        id: `block-${startTimeMs}`,
        nomorMc: targetMachine,
        startTime: startTimeMs,
        startTimeStr,
        startDateStr,
        dateIso: isoDate,
        initialReporter: currentOperatorName || "Operator",
        shift: initialShift,
        isAutoBlocked: true,
        lastHeartbeatHour: 1,
        handoffLogs: initialHandoffLogs,
      };

      setActiveBlock(newBlock);
      if (typeof window !== "undefined") {
        localStorage.setItem(`dji_machine_block_${targetMachine}`, JSON.stringify(newBlock));
      }

      // 3. Simpan draft laporan otomatis ke database via submitMechanicDowntime (Server-side anti-duplicate guard)
      const draftEvent = {
        id: `auto-draft-${startTimeMs}`,
        blockId: newBlock.id,
        startTime: startTimeMs,
        startTimeStr,
        startDateStr,
        dateIso: isoDate,
        initialReporter: newBlock.initialReporter,
        durasiDetik: durationSec,
        pcsKe: "Semua",
        dikerjakanOleh: `Perbaikan Khusus (${currentOperatorName || "Operator"})`,
        kategori: "F",
        detail: "[Auto-Block] Mesin Mati > 1 Jam (Menunggu Klasifikasi Lapangan)",
        shift: initialShift,
        notes: "Laporan otomatis sistem karena mesin berhenti lebih dari 1 jam.",
        isAutoBlocked: true,
        isDraft: true,
        lastHeartbeatHour: 1,
        handoffLogs: initialHandoffLogs,
      };

      const res: any = await submitMechanicDowntime({
        nomorMc: targetMachine,
        operatorId: watch("operatorId") || "",
        groupId: rawGroupId,
        designId: watch("designId") || "",
        tanggalProduksi: isoDate,
        potonganKe: watch("potonganKe") || "",
        downtimeEvent: draftEvent,
        createdTime: startTimeMs,
      });

      if (res.alreadyExists && res.existingBlock) {
        // Perangkat lain sudah lebih dulu membuat draft untuk mesin ini -> ikuti data server
        setActiveBlock(res.existingBlock);
        if (typeof window !== "undefined") {
          localStorage.setItem(`dji_machine_block_${targetMachine}`, JSON.stringify(res.existingBlock));
        }
      } else if (res.success && res.headerId) {
        newBlock.draftHeaderId = res.headerId;
        newBlock.lastHeartbeatHour = 1;
        setActiveBlock({ ...newBlock });
        if (typeof window !== "undefined") {
          localStorage.setItem(`dji_machine_block_${targetMachine}`, JSON.stringify(newBlock));
        }
      }
    } catch (err) {
      console.error("Gagal melakukan auto-block mesin:", err);
    } finally {
      isAutoBlockingRef.current = false;
      isCreatingBlockRef.current = false;
    }
  };

  // Live Heartbeat Update: Menyelaraskan segmen per shift (<= 8 jam per shift) sesuai rotasi grup asli mesin
  const executeHeartbeatUpdate = async (hour: number, _totalSeconds: number) => {
    if (!activeBlock?.draftHeaderId || activeBlock?.isSimulatedLocal || isHeartbeatingRef.current) return;
    isHeartbeatingRef.current = true;

    try {
      const targetMachine = targetMc || watch("nomorMc") || "R1";
      const rawGroupId = activeBlock.shift || watch("groupId") || "A";
      const initialShift = normalizeBlockShiftGroup(rawGroupId, "A");

      const res = await syncBlockShiftSegments({
        draftHeaderId: activeBlock.draftHeaderId,
        blockId: activeBlock.id,
        nomorMc: targetMachine,
        startTime: activeBlock.startTime,
        endTime: Date.now(),
        initialShiftGroup: initialShift,
        initialReporter: activeBlock.initialReporter,
        designId: watch("designId") || "",
        course: watch("course") || "",
        pick: watch("pick") || "",
        rpm: watch("rpm") || "",
        potonganKe: watch("potonganKe") || "",
        isAutoBlocked: Boolean(activeBlock.isAutoBlocked),
        heartbeatHour: hour,
        handoffLogs: activeBlock.handoffLogs || [],
        shiftReports: activeBlock.shiftReports || {},
        finalize: false,
      });

      if (res.alreadyClosed) {
        // Sudah diselesaikan atau dibatalkan dari perangkat lain -> bersihkan state lokal
        if (typeof window !== "undefined") {
          localStorage.removeItem(`dji_machine_block_${targetMachine}`);
        }
        setActiveBlock(null);
        setBlockLiveSeconds(0);
        return;
      }

      if (res.success && res.block) {
        setActiveBlock(res.block);
        if (typeof window !== "undefined") {
          localStorage.setItem(`dji_machine_block_${targetMachine}`, JSON.stringify(res.block));
        }
      }
    } catch (err) {
      console.error(`Gagal mengirim heartbeat update jam ke-${hour}:`, err);
    } finally {
      isHeartbeatingRef.current = false;
    }
  };

  // Sinkronisasi Lintas Perangkat (Single Source of Truth dari Supabase)
  useEffect(() => {
    if (!targetMc) return;
    let isCancelled = false;

    // 1. Muat cache lokal dulu agar tampilan instan & aman saat offline
    try {
      const saved = localStorage.getItem(`dji_machine_block_${targetMc}`);
      if (saved) {
        setActiveBlock(JSON.parse(saved));
      } else {
        setActiveBlock(null);
      }
    } catch (e) { }

    // 2. Fungsi sinkronisasi dari database Supabase
    const syncFromServer = async () => {
      if (isCancelled || isCreatingBlockRef.current) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;

      try {
        const res = await getActiveMachineBlock(targetMc);
        if (isCancelled || isCreatingBlockRef.current || !res.success) return;

        if (res.block) {
          // Server punya blokir aktif -> gunakan sebagai sumber kebenaran utama (kecuali sedang simulasi lokal)
          setActiveBlock((prev: any) => {
            if (prev?.isSimulatedLocal) return prev;
            // Hindari re-render tak perlu jika data identik
            if (
              prev &&
              prev.draftHeaderId === res.block!.draftHeaderId &&
              prev.startTime === res.block!.startTime &&
              prev.shift === res.block!.shift &&
              prev.lastHeartbeatHour === res.block!.lastHeartbeatHour &&
              (prev.handoffLogs?.length || 0) === (res.block!.handoffLogs?.length || 0) &&
              Object.keys(prev.shiftReports || {}).length === Object.keys(res.block!.shiftReports || {}).length
            ) {
              return prev;
            }
            return res.block;
          });
          localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(res.block));
        } else {
          // Server TIDAK punya blokir aktif -> jika lokal punya draftHeaderId, berarti sudah dibatalkan/diselesaikan perangkat lain!
          const localRaw = localStorage.getItem(`dji_machine_block_${targetMc}`);
          if (localRaw) {
            try {
              const localParsed = JSON.parse(localRaw);
              if (localParsed?.draftHeaderId) {
                localStorage.removeItem(`dji_machine_block_${targetMc}`);
                setActiveBlock((prev: any) => (prev?.isSimulatedLocal ? prev : null));
                setBlockLiveSeconds((prev) => prev);
              }
            } catch {
              localStorage.removeItem(`dji_machine_block_${targetMc}`);
              setActiveBlock((prev: any) => (prev?.isSimulatedLocal ? prev : null));
            }
          } else {
            setActiveBlock((prev: any) => (prev?.isSimulatedLocal ? prev : prev?.draftHeaderId ? null : prev));
          }
        }
      } catch (err) {
        // Biarkan cache lokal tetap aktif jika jaringan sedang bermasalah
      }
    };

    syncFromServer();

    const handleVisibilityOrFocus = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        syncFromServer();
      }
    };

    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    // Polling ringan tiap 15 detik saat layar aktif agar sinkron real-time antar Tablet & Laptop
    const pollInterval = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        syncFromServer();
      }
    }, 15000);

    return () => {
      isCancelled = true;
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      clearInterval(pollInterval);
    };
  }, [targetMc]);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (activeBlock && activeBlock.startTime) {
      const updateBlockTicker = () => {
        const effectiveNow = activeBlock.isSimulatedLocal
          ? Date.now() + simExtraHours * 3600 * 1000
          : Date.now();
        const sec = Math.floor((effectiveNow - activeBlock.startTime) / 1000);
        setBlockLiveSeconds(sec);

        // Jika sudah ada draftHeaderId, jalankan Live Heartbeat Update setiap bertambah 1 jam (jam ke-1, 2, 3, dst)
        if (activeBlock.draftHeaderId && !activeBlock.isSimulatedLocal) {
          const currentHour = Math.floor(sec / 3600);
          const lastHour = typeof activeBlock.lastHeartbeatHour === "number" ? activeBlock.lastHeartbeatHour : 0;
          if (currentHour > lastHour) {
            executeHeartbeatUpdate(currentHour, sec);
          }
        }
      };

      updateBlockTicker();
      interval = setInterval(updateBlockTicker, 1000);
    } else {
      setBlockLiveSeconds(0);
    }
    return () => clearInterval(interval);
  }, [activeBlock, simExtraHours]);

  const handleInitiateBlock = () => {
    if (!targetMc) {
      alert("Silakan pilih nomor mesin terlebih dahulu.");
      return;
    }
    setShowConfirmBlockModal(true);
  };

  const executeBlockMachine = async () => {
    if (isCreatingBlockRef.current) return;
    isCreatingBlockRef.current = true;

    try {
      const now = Date.now();
      const isoDate = new Date().toISOString().split("T")[0];
      const rawGroupId = watch("groupId") || "A";
      const grpObj = resolvedGroups.find(
        (g) => String(g.id) === String(rawGroupId) || g.name === String(rawGroupId)
      );
      const initialShift = grpObj?.name || (String(rawGroupId) === "2" ? "B" : String(rawGroupId) === "3" ? "C" : "A");

      // 1. Ambil waktu mulai stop jika timer downtime normal sedang berjalan (detik dipindahkan ke blok)
      const savedStartStr = typeof window !== "undefined" ? localStorage.getItem("dji_active_downtime_start") : null;
      const activeStart = activeTimerStartRef.current || (savedStartStr ? parseInt(savedStartStr) : null);
      const effectiveStartTime = (activeStart !== null && (now - activeStart) < 24 * 3600 * 1000) ? activeStart : now;
      const initialDurationSec = Math.max(0, Math.floor((now - effectiveStartTime) / 1000));

      // 2. Hentikan dan bersihkan timer downtime normal agar tidak jalan di background / tidak double
      activeTimerStartRef.current = null;
      setIsTimerRunning(false);
      setTimerStartRef(null);
      setLiveTimerSeconds(0);
      accumulatedSecRef.current = 0;
      setTempDuration(0);
      if (typeof window !== "undefined") {
        localStorage.removeItem(activeDowntimeStartKey);
    localStorage.removeItem(activeTimerSourceKey);
        localStorage.removeItem("dji_active_timer_source");
      }

      const startTimeStr = new Date(effectiveStartTime).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
      const startDateStr = new Date(effectiveStartTime).toLocaleDateString("id-ID");
      const initialHandoffLogs = [
        {
          id: `log-${now}`,
          startTime: effectiveStartTime,
          operatorName: currentOperatorName || "Operator Aktif",
          shift: initialShift,
          timestamp: startTimeStr,
          dateStr: startDateStr,
          dateIso: isoDate,
          notes: "Mulai Memblokir Mesin (Perbaikan Berlangsung)"
        }
      ];

      const newBlock: any = {
        id: `block-${now}`,
        nomorMc: targetMc,
        startTime: effectiveStartTime,
        startTimeStr,
        startDateStr,
        dateIso: isoDate,
        initialReporter: currentOperatorName || "Operator",
        shift: initialShift,
        isAutoBlocked: false,
        lastHeartbeatHour: 0,
        handoffLogs: initialHandoffLogs,
      };
      setActiveBlock(newBlock);
      if (typeof window !== "undefined") {
        localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(newBlock));
      }
      setShowConfirmBlockModal(false);

      // 3. Langsung buat draft di Supabase agar langsung sinkron ke Tablet B & Laptop
      const draftEvent = {
        id: `block-draft-${effectiveStartTime}`,
        blockId: newBlock.id,
        startTime: effectiveStartTime,
        startTimeStr,
        startDateStr,
        dateIso: isoDate,
        initialReporter: newBlock.initialReporter,
        durasiDetik: initialDurationSec,
        pcsKe: "Semua",
        dikerjakanOleh: `Perbaikan Khusus (${currentOperatorName || "Operator"})`,
        kategori: "F",
        detail: "[Blok Mesin] Mesin Sedang Dalam Perbaikan (Menunggu Klasifikasi Lapangan)",
        shift: initialShift,
        notes: "Mesin diblokir manual untuk perbaikan khusus.",
        isAutoBlocked: false,
        isDraft: true,
        lastHeartbeatHour: 0,
        handoffLogs: initialHandoffLogs,
      };

      const res: any = await submitMechanicDowntime({
        nomorMc: targetMc,
        operatorId: watch("operatorId") || "",
        groupId: rawGroupId,
        designId: watch("designId") || "",
        tanggalProduksi: isoDate,
        potonganKe: watch("potonganKe") || "",
        downtimeEvent: draftEvent,
        createdTime: effectiveStartTime,
      });

      if (res.alreadyExists && res.existingBlock) {
        // Jika perangkat lain sudah memblokir mesin ini lebih dulu -> ikuti state server
        setActiveBlock(res.existingBlock);
        if (typeof window !== "undefined") {
          localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(res.existingBlock));
        }
      } else if (res.success && res.headerId) {
        newBlock.draftHeaderId = res.headerId;
        setActiveBlock({ ...newBlock });
        if (typeof window !== "undefined") {
          localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(newBlock));
        }
      }
    } catch (err) {
      console.error("Gagal menyinkronkan blokir mesin ke database:", err);
    } finally {
      isCreatingBlockRef.current = false;
    }
  };

  const handleCancelBlock = () => {
    if (!activeBlock) return;
    setShowConfirmCancelModal(true);
  };

  const executeCancelBlock = async () => {
    const headerIdToCancel = activeBlock?.draftHeaderId;
    const mcToCancel = targetMc || activeBlock?.nomorMc;
    const wasSimulated = Boolean(activeBlock?.isSimulatedLocal);

    localStorage.removeItem(`dji_machine_block_${mcToCancel}`);
    setActiveBlock(null);
    setBlockLiveSeconds(0);
    setShowConfirmCancelModal(false);

    if (wasSimulated) {
      setSimExtraHours(0);
      setShiftReportToast({ type: "info", message: "Simulasi lokal dibatalkan." });
      return;
    }

    // Sinkronkan pembatalan ke database agar Tablet B / Laptop juga langsung bersih
    try {
      await cancelMechanicDowntime(headerIdToCancel, mcToCancel);
    } catch (err) {
      console.error("Gagal membatalkan draft blokir mesin di database:", err);
    }
  };

  const handleOpenHandoffModal = () => {
    const curGroupId = watch("groupId") ? String(watch("groupId")) : String(resolvedGroups[0]?.id || "1");
    const curOpId = watch("operatorId") ? String(watch("operatorId")) : "";
    setHandoffGroupId(curGroupId);
    setHandoffOperatorId(curOpId);
    setHandoffOperatorName(currentOperatorName || "");
    setShowHandoffModal(true);
  };

  // Listener global agar tombol peringatan "Buka Serah Terima Shift" (dari guard Lapor Mesin Mati) bisa langsung membuka modal Serah Terima
  useEffect(() => {
    if (viewMode === "events_only") return;
    const onOpenHandoff = () => {
      handleOpenHandoffModal();
    };
    window.addEventListener("dji:open-block-handoff", onOpenHandoff);
    return () => {
      window.removeEventListener("dji:open-block-handoff", onOpenHandoff);
    };
  }, [viewMode, currentOperatorName, resolvedGroups]);

  const handleAddHandoffLog = async () => {
    if (!activeBlock) return;
    const now = Date.now();
    const isoDate = new Date().toISOString().split("T")[0];

    const selectedOp =
      handoffFilteredOperators.find((op) => String(op.id) === String(handoffOperatorId)) ||
      handoffFilteredOperators.find((op) => op.name === handoffOperatorName) ||
      resolvedAllOperators.find((op) => op.name === handoffOperatorName);

    const targetOp = selectedOp?.name || handoffOperatorName || currentOperatorName || "Operator Aktif";
    const targetShiftName = handoffSelectedGroupName || "A";
    const targetGroupIdStr = String(handoffSelectedGroupObj?.id || handoffGroupId || "1");
    const targetOpIdStr = selectedOp ? String(selectedOp.id) : String(watch("operatorId") || "");

    // Bangun data masalah / kegiatan shift sebelumnya (jika diisi oleh operator saat Serah Terima Shift)
    const prevShiftMergedDetails = [...handoffProblemDetails];
    const trimmedHandoffManual = handoffProblemManual.trim();
    if (trimmedHandoffManual && !prevShiftMergedDetails.includes(trimmedHandoffManual)) {
      prevShiftMergedDetails.push(trimmedHandoffManual);
    }
    const resolvedPrevCat = handoffProblemCategory || (prevShiftMergedDetails.length > 0 ? "F" : "");
    const previousShiftProblems =
      resolvedPrevCat && prevShiftMergedDetails.length > 0
        ? [
          {
            kategori: resolvedPrevCat,
            details: prevShiftMergedDetails,
            pcsKe: "Semua",
          },
        ]
        : resolvedPrevCat
          ? [
            {
              kategori: resolvedPrevCat,
              details: [],
              pcsKe: "Semua",
            },
          ]
          : [];

    const prevShiftLabel = activeBlock.shift || "A";
    const prevShiftOperationalDate = getShiftDate(new Date(now - 60 * 1000));
    const problemSummaryText =
      previousShiftProblems.length > 0
        ? ` — Shift ${prevShiftLabel}: [Kode ${previousShiftProblems[0].kategori}] ${previousShiftProblems[0].details.length > 0
          ? previousShiftProblems[0].details.join(", ")
          : PROBLEM_CATEGORIES.find((c) => c.id === previousShiftProblems[0].kategori)?.name || ""
        }`
        : "";

    const newLog = {
      id: `log-${now}`,
      logType: "HANDOFF",
      startTime: now,
      operatorId: targetOpIdStr,
      operatorName: targetOp,
      shift: targetShiftName,
      previousShift: prevShiftLabel,
      previousShiftDate: prevShiftOperationalDate,
      previousShiftProblems: previousShiftProblems.length > 0 ? previousShiftProblems : undefined,
      timestamp: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      dateStr: new Date().toLocaleDateString("id-ID"),
      dateIso: isoDate,
      notes: `Serah terima shift ke ${targetOp} (Grup ${targetShiftName})${problemSummaryText}`
    };

    const updated = {
      ...activeBlock,
      shift: targetShiftName,
      handoffLogs: [...(activeBlock.handoffLogs || []), newLog]
    };

    // Tandai ref sebelum setValue agar useEffect Header->Block tidak membuat log dobel
    prevHeaderSyncRef.current = { groupId: targetGroupIdStr, operatorId: targetOpIdStr };

    setActiveBlock(updated);
    localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(updated));

    // Sinkronisasi Arah 1: Update Header (React Hook Form + localStorage dji_form_header)
    if (setValue) {
      setValue("groupId", targetGroupIdStr, { shouldDirty: true, shouldValidate: true });
      if (targetOpIdStr) {
        setValue("operatorId", targetOpIdStr, { shouldDirty: true, shouldValidate: true });
      }
    }
    try {
      if (targetOp) localStorage.setItem("dji_active_operator_name", targetOp);
      if (targetOpIdStr) localStorage.setItem("dji_active_operator_id", targetOpIdStr);
      const savedHeaderRaw = localStorage.getItem("dji_form_header");
      if (savedHeaderRaw) {
        const parsedHeader = JSON.parse(savedHeaderRaw);
        parsedHeader.groupId = targetGroupIdStr;
        if (targetOpIdStr) parsedHeader.operatorId = targetOpIdStr;
        localStorage.setItem("dji_form_header", JSON.stringify(parsedHeader));
      }
    } catch {
      // ignore localStorage parse error
    }

    setHandoffProblemCategory("");
    setHandoffProblemDetails([]);
    setHandoffProblemManual("");
    setShowHandoffModal(false);

    // Sinkronkan log serah terima shift ke database Supabase agar Tablet B / Laptop ikut update
    try {
      const syncRes = await syncMachineBlockMetadata({
        headerId: updated.draftHeaderId,
        nomorMc: targetMc,
        handoffLogs: updated.handoffLogs,
        shift: targetShiftName,
        operatorId: targetOpIdStr,
        groupId: targetGroupIdStr,
      });
      if (syncRes.alreadyClosed) {
        localStorage.removeItem(`dji_machine_block_${targetMc}`);
        setActiveBlock(null);
        alert("Perbaikan mesin ini sudah diselesaikan atau dibatalkan dari perangkat lain.");
      } else if (syncRes.success && syncRes.handoffLogs) {
        const merged = { ...updated, draftHeaderId: syncRes.headerId || updated.draftHeaderId, handoffLogs: syncRes.handoffLogs };
        setActiveBlock(merged);
        localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(merged));
      }
    } catch (err) {
      console.error("Gagal menyinkronkan log serah terima shift:", err);
    }
  };

  // ── HELPER SIMULASI UJI LINTAS SHIFT BLOCK MESIN ──
  const handleSimulateShiftBack1Hour = () => {
    if (!activeBlock) return;
    const shiftMs = 3600 * 1000;
    const newStart = (activeBlock.startTime || Date.now()) - shiftMs;
    const startDt = new Date(newStart);
    const updatedLogs = (activeBlock.handoffLogs || []).map((log: any) => {
      const t = (log.startTime || activeBlock.startTime || Date.now()) - shiftMs;
      const d = new Date(t);
      return {
        ...log,
        startTime: t,
        timestamp: d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
        dateStr: d.toLocaleDateString("id-ID"),
        dateIso: d.toISOString().split("T")[0],
      };
    });
    const updated = {
      ...activeBlock,
      startTime: newStart,
      startTimeStr: startDt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      startDateStr: startDt.toLocaleDateString("id-ID"),
      dateIso: startDt.toISOString().split("T")[0],
      handoffLogs: updatedLogs,
    };
    setActiveBlock(updated);
    setBlockLiveSeconds(Math.floor((Date.now() - newStart) / 1000));
    if (targetMc) {
      localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(updated));
    }
  };

  const handleSimulateScenarioHandoffAndProgress = () => {
    if (!activeBlock) return;
    const now = Date.now();
    const t0 = now - 150 * 60 * 1000; // 2 jam 30 menit lalu (Mulai Block - Grup A)
    const t1 = now - 105 * 60 * 1000; // 1 jam 45 menit lalu (Catat Progres 1 - Grup A)
    const t2 = now - 60 * 60 * 1000;  // 1 jam lalu (Serah Terima ke Grup B)
    const t3 = now - 25 * 60 * 1000;  // 25 menit lalu (Catat Progres 2 - Grup B)

    const opA = resolvedAllOperators.find((o) => o.shift === "A")?.name || "Rohmat";
    const opBObj = resolvedAllOperators.find((o) => o.shift === "B") || { id: "13", name: "Aris W", shift: "B" };
    const grpBObj = resolvedGroups.find((g) => g.name === "B") || { id: "2", name: "B" };

    const fmtLog = (ms: number, opName: string, shift: string, logType: string, notes: string) => {
      const d = new Date(ms);
      return {
        id: `sim-${logType}-${ms}`,
        logType,
        startTime: ms,
        operatorName: opName,
        shift,
        timestamp: d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
        dateStr: d.toLocaleDateString("id-ID"),
        dateIso: d.toISOString().split("T")[0],
        notes,
      };
    };

    const startDt = new Date(t0);
    const updated = {
      ...activeBlock,
      startTime: t0,
      startTimeStr: startDt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      startDateStr: startDt.toLocaleDateString("id-ID"),
      dateIso: startDt.toISOString().split("T")[0],
      initialReporter: opA,
      shift: "B",
      handoffLogs: [
        fmtLog(t0, opA, "A", "INITIAL", "Mulai Memblokir Mesin (Perbaikan Berlangsung)"),
        fmtLog(t1, opA, "A", "PROGRESS", "Pembongkaran komponen selesai, menunggu sparepart"),
        fmtLog(t2, opBObj.name, "B", "HANDOFF", `Serah terima shift ke ${opBObj.name} (Grup B)`),
        fmtLog(t3, opBObj.name, "B", "PROGRESS", "Pemasangan sparepart baru & tahap setting"),
      ],
    };

    prevHeaderSyncRef.current = { groupId: String(grpBObj.id), operatorId: String(opBObj.id) };
    setActiveBlock(updated);
    setBlockLiveSeconds(Math.floor((now - t0) / 1000));
    if (targetMc) {
      localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(updated));
    }
    if (setValue) {
      setValue("groupId", String(grpBObj.id), { shouldDirty: true });
      setValue("operatorId", String(opBObj.id), { shouldDirty: true });
    }
  };

  const handleSimulateScenarioAutoSplitBoundary = () => {
    if (!activeBlock) return;
    const now = Date.now();
    const wibNow = new Date(now + 7 * 3600 * 1000);
    const todayStr = wibNow.toISOString().slice(0, 10);
    const yesterdayStr = new Date(now + 7 * 3600 * 1000 - 24 * 3600 * 1000).toISOString().slice(0, 10);

    const candidateBoundaries = [
      new Date(`${yesterdayStr}T23:10:00+07:00`).getTime(),
      new Date(`${todayStr}T07:10:00+07:00`).getTime(),
      new Date(`${todayStr}T15:10:00+07:00`).getTime(),
      new Date(`${todayStr}T23:10:00+07:00`).getTime(),
    ].filter((b) => b < now - 5 * 60 * 1000);

    const lastBoundary = candidateBoundaries.length > 0
      ? Math.max(...candidateBoundaries)
      : now - 2 * 3600 * 1000;

    const t0 = lastBoundary - 75 * 60 * 1000;
    const tProg = lastBoundary - 30 * 60 * 1000;
    const startDt = new Date(t0);
    const progDt = new Date(tProg);
    const prevShiftName = getShiftName(t0);
    const prevShiftGroup = prevShiftName === "Shift 1" ? "A" : prevShiftName === "Shift 2" ? "B" : "C";
    const opPrev = resolvedAllOperators.find((o) => o.shift === prevShiftGroup)?.name || activeBlock.initialReporter || "Operator";

    const updated = {
      ...activeBlock,
      startTime: t0,
      startTimeStr: startDt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      startDateStr: startDt.toLocaleDateString("id-ID"),
      dateIso: startDt.toISOString().split("T")[0],
      initialReporter: opPrev,
      shift: prevShiftGroup,
      handoffLogs: [
        {
          id: `sim-init-${t0}`,
          logType: "INITIAL",
          startTime: t0,
          operatorName: opPrev,
          shift: prevShiftGroup,
          timestamp: startDt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
          dateStr: startDt.toLocaleDateString("id-ID"),
          dateIso: startDt.toISOString().split("T")[0],
          notes: "Mulai Memblokir Mesin (Perbaikan Berlangsung)",
        },
        {
          id: `sim-prog-${tProg}`,
          logType: "PROGRESS",
          startTime: tProg,
          operatorName: opPrev,
          shift: prevShiftGroup,
          timestamp: progDt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
          dateStr: progDt.toLocaleDateString("id-ID"),
          dateIso: progDt.toISOString().split("T")[0],
          notes: "Catatan progres di shift sebelumnya (tanpa klik Serah Terima)",
        },
      ],
    };

    setActiveBlock(updated);
    setBlockLiveSeconds(Math.floor((now - t0) / 1000));
    if (targetMc) {
      localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(updated));
    }
  };

  const simulatedSegmentsPreview = React.useMemo(() => {
    if (!activeBlock || !activeBlock.startTime) return { mode: "-", items: [] as any[] };
    const now = Date.now();
    const allLogs: any[] = Array.isArray(activeBlock.handoffLogs) ? activeBlock.handoffLogs : [];
    const isHandoff = (log: any, idx: number) => {
      if (idx === 0) return true;
      if (log?.logType === "PROGRESS") return false;
      if (log?.logType === "HANDOFF") return true;
      return String(log?.notes || "").toLowerCase().includes("serah terima");
    };
    const sLogs = allLogs.filter((l, i) => isHandoff(l, i));
    const pLogs = allLogs.filter((l, i) => !isHandoff(l, i));

    if (sLogs.length > 1) {
      const items = sLogs.map((curLog, i) => {
        const lStart = curLog.startTime || activeBlock.startTime;
        const nTime = i < sLogs.length - 1 && sLogs[i + 1]?.startTime ? sLogs[i + 1].startTime : now;
        const durSec = Math.max(1, Math.floor((nTime - lStart) / 1000));
        const segProgs = pLogs
          .filter((p) => {
            const pt = p.startTime || 0;
            return pt >= lStart && (i === sLogs.length - 1 ? pt <= nTime : pt < nTime);
          })
          .map((p) => p.notes);
        return {
          label: `Segmen #${i + 1} • Grup ${curLog.shift || "A"} (${curLog.operatorName || "Operator"})`,
          duration: formatDurationSmart(durSec),
          notes: segProgs.length > 0 ? `Progres: ${segProgs.join("; ")}` : curLog.notes,
        };
      });
      return { mode: "Split via Serah Terima Shift", items };
    }

    const boundarySegs = getShiftBoundarySegments(activeBlock.startTime, now);
    if (boundarySegs.length > 1) {
      const items = boundarySegs.map((seg, i) => {
        const isLast = i === boundarySegs.length - 1;
        const opName = isLast
          ? currentOperatorName || activeBlock.initialReporter || "Operator"
          : activeBlock.initialReporter || "Operator";
        return {
          label: `Segmen #${i + 1} • ${seg.shiftName} / Grup ${seg.shiftGroup} (${opName})`,
          duration: formatDurationSmart(seg.durationSec),
          notes: "Auto-Split Batas Jam Shift (07:10 / 15:10 / 23:10)",
        };
      });
      return { mode: "Auto-Split Batas Jam Shift Pabrik", items };
    }

    const totalSec = Math.max(1, Math.floor((now - activeBlock.startTime) / 1000));
    const allProgNotes = pLogs.map((p) => p.notes);
    return {
      mode: "1 Laporan Utuh (Masih di Shift yang Sama)",
      items: [
        {
          label: `Segmen #1 • Grup ${activeBlock.shift || "A"} (${currentOperatorName || activeBlock.initialReporter || "Operator"})`,
          duration: formatDurationSmart(totalSec),
          notes:
            allProgNotes.length > 0
              ? `${allProgNotes.length} catatan progres digabung (tidak memecah laporan)`
              : "Perbaikan dalam 1 shift",
        },
      ],
    };
  }, [activeBlock, blockLiveSeconds, currentOperatorName]);

  const handleAddProgressNote = async () => {
    if (!activeBlock || !progressNoteText.trim()) return;
    const now = Date.now();
    const isoDate = new Date().toISOString().split("T")[0];
    const currentOp = handoffOperatorName || currentOperatorName || activeBlock.initialReporter || "Operator";
    const rawGroupId = watch("groupId") || activeBlock.shift || "A";
    const grpObj = resolvedGroups.find(
      (g) => String(g.id) === String(rawGroupId) || g.name === String(rawGroupId)
    );
    const shiftName = grpObj?.name || activeBlock.shift || "A";

    const newLog = {
      id: `log-${now}`,
      logType: "PROGRESS",
      startTime: now,
      operatorName: currentOp,
      shift: shiftName,
      timestamp: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      dateStr: new Date().toLocaleDateString("id-ID"),
      dateIso: isoDate,
      notes: progressNoteText.trim()
    };
    const updated = {
      ...activeBlock,
      handoffLogs: [...(activeBlock.handoffLogs || []), newLog]
    };
    setActiveBlock(updated);
    localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(updated));
    setProgressNoteText("");
    setShowAddNoteModal(false);

    // Sinkronkan catatan progres ke database Supabase
    try {
      const syncRes = await syncMachineBlockMetadata({
        headerId: updated.draftHeaderId,
        nomorMc: targetMc,
        handoffLogs: updated.handoffLogs,
        shift: shiftName,
      });
      if (syncRes.alreadyClosed) {
        localStorage.removeItem(`dji_machine_block_${targetMc}`);
        setActiveBlock(null);
        alert("Perbaikan mesin ini sudah diselesaikan atau dibatalkan dari perangkat lain.");
      } else if (syncRes.success && syncRes.handoffLogs) {
        const merged = { ...updated, draftHeaderId: syncRes.headerId || updated.draftHeaderId, handoffLogs: syncRes.handoffLogs };
        setActiveBlock(merged);
        localStorage.setItem(`dji_machine_block_${targetMc}`, JSON.stringify(merged));
      }
    } catch (err) {
      console.error("Gagal menyinkronkan catatan progres:", err);
    }
  };

  const buildProblemsFromShiftReport = (rep: MachineBlockShiftReport) => {
    const acts = Array.isArray(rep.activities) ? rep.activities : [];
    if (acts.length > 0) {
      return acts.map((a) => ({
        kategori: a.kategori || rep.kategori || "D",
        details: [a.detail],
        pcsKe: "Semua",
      }));
    }
    return [
      {
        kategori: rep.kategori || "D",
        details: [rep.detail],
        pcsKe: "Semua",
      },
    ];
  };

  /** Finalizes active machine block (shared by quick unblock & full unblock modal). */
  const finalizeMachineBlock = async (opts: {
    problems: any[];
    durationSec: number;
    unblockTimeMs: number;
    opName: string;
    shiftCode: string;
    preserveChecklist?: boolean;
  }) => {
    if (!activeBlock) return;
    if (!opts.opName.trim()) {
      alert(`Pilih nama operator Grup ${opts.shiftCode} yang bertugas menyelesaikan perbaikan terlebih dahulu.`);
      setIsSavingMechanic(false);
      return;
    }

    const unblockTime = opts.unblockTimeMs;
    const foundOp = resolvedAllOperators.find(
      (o) => String(o.name || "").trim().toLowerCase() === String(opts.opName || "").trim().toLowerCase()
    );
    const targetOpId = foundOp ? String(foundOp.id) : (watch("operatorId") || "");
    const matchedGroupObj = resolvedGroups.find(
      (g) => g.name === opts.shiftCode || String(g.id) === opts.shiftCode
    );
    const targetGroupIdForForm = matchedGroupObj ? String(matchedGroupObj.id) : opts.shiftCode;

    if (setValue && foundOp) {
      prevHeaderSyncRef.current = { groupId: targetGroupIdForForm, operatorId: targetOpId };
      setValue("operatorId", targetOpId, { shouldDirty: true });
      setValue("groupId", targetGroupIdForForm, { shouldDirty: true });
    }

    const allBlockLogs: any[] = Array.isArray(activeBlock.handoffLogs) ? activeBlock.handoffLogs : [];
    const isShiftHandoffEntry = (log: any, idx: number) => {
      if (idx === 0) return true;
      if (log?.logType === "PROGRESS") return false;
      if (log?.logType === "HANDOFF") return true;
      return String(log?.notes || "").toLowerCase().includes("serah terima");
    };

    const rawShiftLogs = allBlockLogs.filter((log, idx) => isShiftHandoffEntry(log, idx));
    const progressLogs = allBlockLogs.filter((log, idx) => !isShiftHandoffEntry(log, idx));

    const shiftLogs: any[] = [];
    for (const log of rawShiftLogs) {
      const prevLog = shiftLogs[shiftLogs.length - 1];
      if (
        prevLog &&
        String(prevLog.operatorName || "").trim().toLowerCase() === String(log.operatorName || "").trim().toLowerCase() &&
        String(prevLog.shift || "").trim().toUpperCase() === String(log.shift || "").trim().toUpperCase()
      ) {
        continue;
      }
      shiftLogs.push(log);
    }

    const resolveShiftCode = (rawShift?: string, fallback: "A" | "B" | "C" = "A"): "A" | "B" | "C" => {
      if (!rawShift) return fallback;
      const s = String(rawShift).toUpperCase();
      if (s === "2" || s.includes("B")) return "B";
      if (s === "3" || s.includes("C")) return "C";
      if (s === "1" || s.includes("A")) return "A";
      return fallback;
    };

    const initialBlockGroup = getInitialBlockShiftGroup(activeBlock, "A");
    const shiftSegments = getShiftBoundarySegments(activeBlock.startTime, unblockTime, initialBlockGroup);

    if (activeBlock.isSimulatedLocal) {
      const lastSeg = shiftSegments[shiftSegments.length - 1];
      const finalOpName = opts.opName || currentOperatorName || activeBlock.initialReporter || "Operator";
      const finalGroup = resolveShiftCode(opts.shiftCode, lastSeg?.shiftGroup || initialBlockGroup);
      const lastKey = lastSeg ? `${lastSeg.shiftDate}::${lastSeg.shiftGroup}` : "";
      const effectiveBlock =
        opts.preserveChecklist && lastKey && activeBlock.shiftReports?.[lastKey]
          ? {
            ...activeBlock,
            shiftReports: {
              ...activeBlock.shiftReports,
              [lastKey]: {
                ...activeBlock.shiftReports[lastKey],
                operatorName: finalOpName,
              },
            },
          }
          : activeBlock;

      saveFinalizedSimulatedBatch({
        activeBlock: effectiveBlock,
        endTimeMs: unblockTime,
        designId: watch("designId") || "WLD 7075 AO",
        potonganKe: watch("potonganKe") || 1,
        unblockOverride: {
          operatorName: finalOpName,
          shiftGroup: finalGroup,
          problems: opts.problems,
        },
      });

      handleCloseModal();
      setActiveBlock(null);
      setBlockLiveSeconds(0);
      setSimExtraHours(0);
      setIsSavingMechanic(false);
      setIsUnblockingBlock(false);
      setDikerjakanOleh("Operator");
      setNamaPenanganan("");
      setShiftReportToast({
        type: "success",
        message: `[Simulasi] UNBLOCK selesai (${shiftSegments.length} segmen shift). Buka /history untuk melihat hasilnya!`,
      });
      return;
    }

    if (shiftSegments.length > 1 && activeBlock.draftHeaderId) {
      const lastSeg = shiftSegments[shiftSegments.length - 1];
      const finalOpName = opts.opName || currentOperatorName || activeBlock.initialReporter || "Operator";
      const finalGroup = resolveShiftCode(opts.shiftCode, lastSeg.shiftGroup);

      const res = await syncBlockShiftSegments({
        draftHeaderId: activeBlock.draftHeaderId,
        blockId: activeBlock.id,
        nomorMc: watch("nomorMc") || targetMc || "",
        startTime: activeBlock.startTime,
        endTime: unblockTime,
        initialShiftGroup: initialBlockGroup,
        initialReporter: activeBlock.initialReporter,
        designId: watch("designId") || "",
        course: watch("course") || "",
        pick: watch("pick") || "",
        rpm: watch("rpm") || "",
        potonganKe: watch("potonganKe") || "",
        isAutoBlocked: Boolean(activeBlock.isAutoBlocked),
        heartbeatHour: activeBlock.lastHeartbeatHour || 1,
        handoffLogs: allBlockLogs,
        shiftReports: activeBlock.shiftReports || {},
        finalize: true,
        currentShiftOverride: {
          operatorId: targetOpId || watch("operatorId") || "",
          operatorName: finalOpName,
          shiftGroup: finalGroup,
          problems: opts.problems,
          notes: `Selesai diperbaiki oleh ${finalOpName} pada Shift ${finalGroup}`,
          preserveChecklist: Boolean(opts.preserveChecklist),
        },
      });

      if (res.alreadyClosed) {
        alert(res.error || "Perbaikan mesin ini sudah diselesaikan atau dibatalkan dari perangkat lain.");
      } else if (!res.success) {
        alert("Gagal menyelesaikan blokir mesin: " + (res.error || "Unknown error"));
      }
    } else if (shiftSegments.length > 1) {
      for (let i = 0; i < shiftSegments.length; i++) {
        const seg = shiftSegments[i];
        const isFirst = i === 0;
        const isLast = i === shiftSegments.length - 1;
        const shiftLogsInSeg = shiftLogs.filter(
          (l) => typeof l.startTime === "number" && l.startTime >= seg.startTime && l.startTime <= seg.endTime
        );
        const matchedLog = shiftLogsInSeg.length > 0 ? shiftLogsInSeg[shiftLogsInSeg.length - 1] : null;

        let opName = activeBlock.initialReporter || "Operator";
        let opShift = seg.shiftGroup;
        let logOperatorId = "";

        if (matchedLog) {
          opName = matchedLog.operatorName || opName;
          opShift = resolveShiftCode(matchedLog.shift, seg.shiftGroup);
          logOperatorId = matchedLog.operatorId ? String(matchedLog.operatorId) : "";
        } else if (isLast) {
          opName = opts.opName || currentOperatorName || opName;
          opShift = resolveShiftCode(opts.shiftCode, seg.shiftGroup);
        } else if (isFirst && shiftLogs[0]) {
          opName = shiftLogs[0].operatorName || opName;
          opShift = resolveShiftCode(shiftLogs[0].shift, seg.shiftGroup);
          logOperatorId = shiftLogs[0].operatorId ? String(shiftLogs[0].operatorId) : "";
        }

        const segProgressNotes = progressLogs
          .filter((p) => {
            const pt = p.startTime || 0;
            return pt >= seg.startTime && (isLast ? pt <= seg.endTime : pt < seg.endTime);
          })
          .map((p) => `[${p.timestamp || ""}] ${p.notes}`)
          .filter(Boolean);

        const baseSegNote = matchedLog?.notes
          ? matchedLog.notes
          : isLast
            ? `Selesai diperbaiki oleh ${opName} pada Shift ${opShift}`
            : `Porsi perbaikan pada Shift ${opShift} (Auto-Split Jadwal Shift)`;

        const combinedNotes = [
          baseSegNote,
          segProgressNotes.length > 0 ? `Progres: ${segProgressNotes.join("; ")}` : null,
        ]
          .filter(Boolean)
          .join(" | ");

        let segProblems = opts.problems;
        if (!isLast) {
          const nextSeg = shiftSegments[i + 1];
          const handoffWithProblem = shiftLogs.find((l) => {
            if (!Array.isArray(l.previousShiftProblems) || l.previousShiftProblems.length === 0) return false;
            if (
              l.previousShift &&
              l.previousShiftDate &&
              resolveShiftCode(l.previousShift, seg.shiftGroup) === opShift &&
              l.previousShiftDate === seg.shiftDate
            ) {
              return true;
            }
            const lt = typeof l.startTime === "number" ? l.startTime : 0;
            const windowStart = Math.max(seg.startTime, seg.endTime - 60 * 60 * 1000);
            const windowEnd = nextSeg ? nextSeg.endTime : unblockTime;
            return lt >= windowStart && lt <= windowEnd && resolveShiftCode(l.shift, opShift) !== opShift;
          });
          if (handoffWithProblem && Array.isArray(handoffWithProblem.previousShiftProblems) && handoffWithProblem.previousShiftProblems.length > 0) {
            segProblems = handoffWithProblem.previousShiftProblems;
          }
        }

        const splitEvent = {
          id: `split-shift-${Date.now()}-${i}`,
          durasiDetik: seg.durationSec,
          pcsKe: "Semua",
          dikerjakanOleh: `Perbaikan Khusus (${opName})`,
          problems: segProblems,
          shift: opShift,
          notes: combinedNotes,
          isResolved: true,
          handoffLogs: allBlockLogs,
        };

        const segOpObj = resolvedAllOperators.find(
          (op) =>
            String(op.name || "").trim().toLowerCase() ===
            String(opName || "").trim().toLowerCase()
        );
        const segOperatorId = segOpObj
          ? String(segOpObj.id)
          : logOperatorId
            ? logOperatorId
            : isLast
              ? targetOpId
              : watch("operatorId") || "";

        const res: any = await submitMechanicDowntime({
          nomorMc: watch("nomorMc") || "",
          operatorId: segOperatorId,
          groupId: opShift,
          designId: watch("designId") || "",
          course: watch("course") || "",
          pick: watch("pick") || "",
          rpm: watch("rpm") || "",
          tanggalProduksi: seg.shiftDate,
          potonganKe: watch("potonganKe") || "",
          downtimeEvent: splitEvent,
          createdTime: seg.startTime,
          headerId: (isFirst && activeBlock?.draftHeaderId) ? activeBlock.draftHeaderId : undefined,
          isFinalizingBlock: isFirst && Boolean(activeBlock?.draftHeaderId),
        });

        if (res.alreadyClosed) {
          alert(res.error || "Perbaikan mesin ini sudah diselesaikan atau dibatalkan dari perangkat lain.");
          break;
        }
        if (!res.success) {
          console.error("Error submitting shift-boundary downtime segment:", res.error);
        }
      }
    } else if (shiftLogs.length > 1) {
      for (let i = 0; i < shiftLogs.length; i++) {
        const currentLog = shiftLogs[i];
        const logStart = currentLog.startTime || activeBlock.startTime || (unblockTime - (opts.durationSec || 60) * 1000);
        const nextTime = (i < shiftLogs.length - 1 && shiftLogs[i + 1]?.startTime) ? shiftLogs[i + 1].startTime : unblockTime;
        const diff = Math.floor((nextTime - logStart) / 1000);
        if (i < shiftLogs.length - 1 && (isNaN(diff) || diff <= 0)) {
          continue;
        }
        const segDurationSec = (isNaN(diff) || diff <= 0) ? 1 : diff;

        const segProgressNotes = progressLogs
          .filter((p) => {
            const pt = p.startTime || 0;
            return pt >= logStart && (i === shiftLogs.length - 1 ? pt <= nextTime : pt < nextTime);
          })
          .map((p) => `[${p.timestamp || ""}] ${p.notes}`)
          .filter(Boolean);

        const combinedNotes = [
          currentLog.notes,
          segProgressNotes.length > 0 ? `Progres: ${segProgressNotes.join("; ")}` : null,
        ]
          .filter(Boolean)
          .join(" | ");

        const opShift = resolveShiftCode(currentLog.shift, resolveShiftCode(opts.shiftCode || watch("groupId"), "A"));
        const nextShiftLog = i < shiftLogs.length - 1 ? shiftLogs[i + 1] : null;
        const segProblems =
          nextShiftLog && Array.isArray(nextShiftLog.previousShiftProblems) && nextShiftLog.previousShiftProblems.length > 0
            ? nextShiftLog.previousShiftProblems
            : opts.problems;
        const splitEvent = {
          id: `split-${Date.now()}-${i}`,
          durasiDetik: segDurationSec,
          pcsKe: "Semua",
          dikerjakanOleh: `Perbaikan Khusus (${currentLog.operatorName || "Operator"})`,
          problems: segProblems,
          shift: opShift,
          notes: combinedNotes,
          isResolved: true,
          handoffLogs: allBlockLogs,
        };

        const segOpObj = resolvedAllOperators.find(
          (op) =>
            String(op.name || "").trim().toLowerCase() ===
            String(currentLog.operatorName || "").trim().toLowerCase()
        );
        const segOperatorId = segOpObj
          ? String(segOpObj.id)
          : currentLog.operatorId
            ? String(currentLog.operatorId)
            : watch("operatorId") || "";

        const res: any = await submitMechanicDowntime({
          nomorMc: watch("nomorMc") || "",
          operatorId: segOperatorId,
          groupId: opShift,
          designId: watch("designId") || "",
          course: watch("course") || "",
          pick: watch("pick") || "",
          rpm: watch("rpm") || "",
          tanggalProduksi: currentLog.dateIso || getShiftDate(new Date(logStart)),
          potonganKe: watch("potonganKe") || "",
          downtimeEvent: splitEvent,
          createdTime: logStart,
          headerId: (i === 0 && activeBlock?.draftHeaderId) ? activeBlock.draftHeaderId : undefined,
          isFinalizingBlock: i === 0 && Boolean(activeBlock?.draftHeaderId),
        });

        if (res.alreadyClosed) {
          alert(res.error || "Perbaikan mesin ini sudah diselesaikan atau dibatalkan dari perangkat lain.");
          break;
        }
        if (!res.success) {
          console.error("Error submitting split downtime segment:", res.error);
        }
      }
    } else {
      const singleShiftProgressNotes = progressLogs
        .map((p) => `[${p.timestamp || ""}] ${p.notes}`)
        .filter(Boolean);
      const baseSingleNote =
        (fields[editingIndex!] as any)?.notes || "Perbaikan Khusus / Block Mesin Selesai";
      const combinedSingleNote =
        singleShiftProgressNotes.length > 0
          ? `${baseSingleNote} | Progres: ${singleShiftProgressNotes.join("; ")}`
          : baseSingleNote;

      const finalEvent = {
        id: (fields[editingIndex!] as any)?.id || `evt-${Date.now()}`,
        durasiDetik: opts.durationSec,
        pcsKe: "Semua",
        dikerjakanOleh: `Perbaikan Khusus (${opts.opName || activeBlock.initialReporter || "Operator"})`,
        problems: opts.problems,
        shift: opts.shiftCode || watch("groupId") || "A",
        notes: combinedSingleNote,
        isResolved: true,
        handoffLogs: activeBlock?.handoffLogs || undefined,
      };

      const res: any = await submitMechanicDowntime({
        nomorMc: watch("nomorMc") || "",
        operatorId: targetOpId || watch("operatorId") || "",
        groupId: opts.shiftCode || watch("groupId") || "",
        designId: watch("designId") || "",
        course: watch("course") || "",
        pick: watch("pick") || "",
        rpm: watch("rpm") || "",
        tanggalProduksi: watch("tanggalProduksi") || "",
        potonganKe: watch("potonganKe") || "",
        downtimeEvent: finalEvent,
        createdTime: activeBlock?.startTime || undefined,
        headerId: activeBlock?.draftHeaderId || undefined,
        isFinalizingBlock: Boolean(activeBlock?.draftHeaderId),
      });

      if (res.alreadyClosed) {
        alert(res.error || "Perbaikan mesin ini sudah diselesaikan atau dibatalkan dari perangkat lain.");
      } else if (!res.success) {
        alert("Gagal mengirim downtime khusus: " + res.error);
      }
    }

    handleCloseModal();
    localStorage.removeItem(`dji_machine_block_${targetMc}`);
    setActiveBlock(null);
    if (unresolvedDowntime) {
      setUnresolvedDowntime(null);
      localStorage.removeItem("dji_unresolved_downtime");
    }
    setIsTimerRunning(false);
    setTimerStartRef(null);
    setLiveTimerSeconds(0);
    accumulatedSecRef.current = 0;
    setTempDuration(0);
    localStorage.removeItem(activeDowntimeStartKey);
    localStorage.removeItem(activeTimerSourceKey);
    setIsSavingMechanic(false);
    setIsUnblockingBlock(false);
    setDikerjakanOleh("Operator");
    setNamaPenanganan("");
  };

  const handleUnblockMachine = () => {
    if (!activeBlock) return;
    const now = activeBlock.isSimulatedLocal
      ? Date.now() + simExtraHours * 3600 * 1000
      : Date.now();
    const durationSec = Math.max(1, Math.floor((now - activeBlock.startTime) / 1000));
    setTempDuration(durationSec);
    setFrozenUnblockTimestamp(now);
    setDikerjakanOleh("Perbaikan Khusus");
    setIsUnblockingBlock(true);

    const logs: any[] = Array.isArray(activeBlock.handoffLogs) ? activeBlock.handoffLogs : [];
    const explicitHandoffLog = [...logs].reverse().find((l) => l?.logType === "HANDOFF");
    const rawGroupId = watch("groupId") ? String(watch("groupId")) : "";
    const curGrpObj = resolvedGroups.find(
      (g) => String(g.id) === rawGroupId || g.name === rawGroupId
    );
    const initBlkGrp = getInitialBlockShiftGroup(activeBlock, normalizeBlockShiftGroup(curGrpObj?.name, "A"));
    const segs = getShiftBoundarySegments(activeBlock.startTime, Math.max(now, activeBlock.startTime + 60_000), initBlkGrp);
    const lastSeg = segs[segs.length - 1];
    const targetShiftGroup = lastSeg?.shiftGroup || initBlkGrp;
    const lastSegKey = lastSeg ? `${lastSeg.shiftDate}::${lastSeg.shiftGroup}` : "";
    const lastSegReport = lastSegKey ? activeBlock.shiftReports?.[lastSegKey] : undefined;

    let activeShiftLetter: string = targetShiftGroup;
    let activeOpName = "";

    if (segs.length > 1) {
      // Sudah melewati pergantian shift: jangan pernah otomatis menempelkan nama operator shift sebelumnya
      if (lastSegReport?.operatorName) {
        activeOpName = lastSegReport.operatorName;
      } else if (explicitHandoffLog?.shift === targetShiftGroup && explicitHandoffLog?.operatorName) {
        activeOpName = explicitHandoffLog.operatorName;
      } else if (curGrpObj?.name === targetShiftGroup && currentOperatorName) {
        activeOpName = currentOperatorName;
      } else {
        activeOpName = "";
      }
    } else {
      const shiftName = getShiftName(now);
      const fallbackShiftGroup = shiftName === "Shift 1" ? "A" : shiftName === "Shift 2" ? "B" : "C";
      activeShiftLetter =
        explicitHandoffLog?.shift ||
        curGrpObj?.name ||
        activeBlock.shift ||
        fallbackShiftGroup;
      activeOpName =
        lastSegReport?.operatorName ||
        explicitHandoffLog?.operatorName ||
        currentOperatorName ||
        activeBlock.initialReporter ||
        "";
    }

    setUnblockShift(activeShiftLetter);
    setUnblockOperatorName(activeOpName);

    const isLastShiftFilled = Boolean(lastSegReport && lastSegReport.operatorName && lastSegReport.detail);
    if (isLastShiftFilled && lastSegReport) {
      const missingPrev = segs
        .slice(0, -1)
        .filter((s) => !activeBlock.shiftReports?.[`${s.shiftDate}::${s.shiftGroup}`]).length;
      const summary =
        Array.isArray(lastSegReport.activities) && lastSegReport.activities.length > 1
          ? lastSegReport.activities
            .map((a: any) => `[${a.kategori}] ${a.detail}`)
            .join(" • ")
          : `[${lastSegReport.kategori}] ${lastSegReport.detail}`;
      setQuickUnblockShiftKey(lastSegKey);
      setQuickUnblockMissingPrevCount(missingPrev);
      setQuickUnblockSummaryText(summary);
      setShowQuickUnblockModal(true);
      return;
    }

    setShowModal(true);
  };

  const executeQuickUnblock = async () => {
    if (!activeBlock || isSavingMechanic) return;
    const rep = quickUnblockShiftKey ? activeBlock.shiftReports?.[quickUnblockShiftKey] : undefined;
    if (!rep) {
      setShowQuickUnblockModal(false);
      setShowModal(true);
      return;
    }
    try {
      setIsSavingMechanic(true);
      await finalizeMachineBlock({
        problems: buildProblemsFromShiftReport(rep),
        durationSec: tempDuration,
        unblockTimeMs:
          frozenUnblockTimestamp ||
          (activeBlock.isSimulatedLocal ? Date.now() + simExtraHours * 3600 * 1000 : Date.now()),
        opName: unblockOperatorName,
        shiftCode: normalizeBlockShiftGroup(unblockShift, "A"),
        preserveChecklist: true,
      });
    } catch (err) {
      console.error("Gagal menyelesaikan unblock mesin:", err);
      alert("Gagal mengirim downtime khusus.");
    } finally {
      setIsSavingMechanic(false);
    }
  };

  const handleSwitchQuickUnblockToFullModal = () => {
    const rep = quickUnblockShiftKey ? activeBlock?.shiftReports?.[quickUnblockShiftKey] : undefined;
    if (rep) {
      const acts = Array.isArray(rep.activities) && rep.activities.length > 0
        ? rep.activities
        : [{ id: "0", kategori: rep.kategori || "D", detail: rep.detail, startTimeMs: Date.now() }];
      const cats: string[] = [];
      const detMap: Record<string, string[]> = {};
      acts.forEach((a: any) => {
        const cid = a.kategori || "D";
        if (!cats.includes(cid)) cats.push(cid);
        if (!detMap[cid]) detMap[cid] = [];
        if (a.detail && !detMap[cid].includes(a.detail)) detMap[cid].push(a.detail);
      });
      setSelectedCategories(cats);
      setSelectedDetails(detMap);
    }
    setShowQuickUnblockModal(false);
    setShowModal(true);
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem("dji_unresolved_downtime");
      if (saved) {
        setUnresolvedDowntime(JSON.parse(saved));
      } else {
        setUnresolvedDowntime(null);
      }
    } catch (e) { }
  }, [currentDowntimeEvents?.length]);

  const pcsData = watch("pcsData") || [];
  // Derive the actual PCS keys from pcsData.pcsIndex (not sequential index)
  // e.g. if editing PCS 2, pcsData = [{pcsIndex:"2"}] → pcsKeys = ["2"]
  const pcsKeys: string[] = React.useMemo(() => {
    return pcsData.length > 0
      ? pcsData.map((p: any) => p.pcsIndex ? p.pcsIndex.toString() : "1")
      : ["1"];
  }, [pcsData]);
  const pcsKeysJoined = pcsKeys.join(",");
  const pcsCount = pcsKeys.length;

  const hasMissingMeter = Boolean(
    showMeterInput &&
    dikerjakanOleh === "Operator" &&
    !isUnblockingBlock &&
    (pcsKeys.length === 1
      ? (!inputMeters[pcsKeys[0]] || inputMeters[pcsKeys[0]].trim() === "") && (!singleMeterInput || singleMeterInput.trim() === "")
      : (selectedPcsKeList.length > 0 && selectedPcsKeList.some((k) => !inputMeters[k] || inputMeters[k].trim() === "")))
  );

  // Sinkronisasi ulang timer aktif ketika nomor mesin berubah (mendukung 2 mesin dalam 1 tablet)
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (activeBlock) return;
    const savedStart = localStorage.getItem(activeDowntimeStartKey);
    if (savedStart) {
      const parsed = parseInt(savedStart, 10);
      const elapsedSec = (Date.now() - parsed) / 1000;
      if (!isNaN(parsed) && elapsedSec >= 0 && elapsedSec < 24 * 3600) {
        activeTimerStartRef.current = parsed;
        setTimerStartRef(parsed);
        setLiveTimerSeconds(Math.floor(elapsedSec));
        setIsTimerRunning(true);
        const savedSrc = localStorage.getItem(activeTimerSourceKey);
        if (savedSrc) {
          timerSourceRef.current = savedSrc;
          setCurrentTimerSource(savedSrc);
        }
        return;
      }
    }
    activeTimerStartRef.current = null;
    setIsTimerRunning(false);
    setTimerStartRef(null);
    setLiveTimerSeconds(0);
  }, [activeDowntimeStartKey, activeTimerSourceKey, activeBlock]);

  useEffect(() => {
    // 1. Recover saved timer if it exists (for long downtimes)
    if (activeBlock) {
      // Jika mesin sedang diblok (dalam perbaikan), pastikan timer downtime normal mati dan bersih
      if (typeof window !== "undefined") {
        localStorage.removeItem(activeDowntimeStartKey);
        localStorage.removeItem(activeTimerSourceKey);
      }
      activeTimerStartRef.current = null;
      if (isTimerRunning) {
        setIsTimerRunning(false);
        setTimerStartRef(null);
        setLiveTimerSeconds(0);
      }
      return;
    }

    const savedStart = localStorage.getItem(activeDowntimeStartKey);
    if (savedStart && !isTimerRunning) {
      const parsed = parseInt(savedStart);
      const elapsedSec = (Date.now() - parsed) / 1000;
      // Jika timer tersimpan di local storage sudah berumur > 24 jam (86.400 detik), anggap basi/dibuang!
      if (elapsedSec > 24 * 3600) {
        localStorage.removeItem(activeDowntimeStartKey);
        localStorage.removeItem(activeTimerSourceKey);
        activeTimerStartRef.current = null;
      } else if (elapsedSec >= AUTO_BLOCK_THRESHOLD_SEC) {
        executeAutoBlock(parsed);
      } else {
        activeTimerStartRef.current = parsed;
        setTimerStartRef(parsed);
        setIsTimerRunning(true);
      }
    }

    // 2. Setup the interval for live ticking
    let interval: NodeJS.Timeout;
    if (isTimerRunning && timerStartRef) {
      interval = setInterval(() => {
        const sec = Math.floor((Date.now() - timerStartRef) / 1000);
        setLiveTimerSeconds(sec);
        if (sec >= AUTO_BLOCK_THRESHOLD_SEC) {
          executeAutoBlock(timerStartRef);
        }
      }, 1000);
    } else if (!isTimerRunning) {
      setLiveTimerSeconds(0);
    }
    return () => clearInterval(interval);
  }, [isTimerRunning, timerStartRef, activeBlock, activeDowntimeStartKey, activeTimerSourceKey]);

  const [showCancelTimerConfirmModal, setShowCancelTimerConfirmModal] = useState(false);

  const handleStartTimer = React.useCallback((source?: any) => {
    // Jika mesin sedang diblok (dalam perbaikan khusus), abaikan trigger start timer untuk panel biasa
    if (activeBlock) {
      return;
    }

    const initialDuration = typeof source === "object" && typeof source?.duration === "number" && source.duration > 0 ? source.duration : 0;
    const now = Date.now() - (initialDuration * 1000);
    if (activeTimerStartRef.current !== null) {
      const elapsedSec = (Date.now() - activeTimerStartRef.current) / 1000;
      // Jika timer aktif di background berjalan kurang dari 24 jam, tetap gunakan timer tersebut
      if (elapsedSec < 24 * 3600) {
        // Jika ada durasi presisi dari ESP32 (misal reconnect), perbarui referensi start
        if (initialDuration > 0) {
          activeTimerStartRef.current = now;
          setTimerStartRef(now);
          setLiveTimerSeconds(initialDuration);
          localStorage.setItem(activeDowntimeStartKey, now.toString());
        }
        return;
      }
      // Jika > 24 jam, buang timer lama dan timpa dengan timer baru 'now'
    }

    setShowModal(false);
    activeTimerStartRef.current = now;
    setIsTimerRunning(true);
    setTimerStartRef(now);
    setLiveTimerSeconds(initialDuration);
    localStorage.setItem(activeDowntimeStartKey, now.toString());

    const srcStr = typeof source === "string" ? source : (source?.source || "Manual");
    const isEsp32 = srcStr.includes("ESP32") || srcStr.includes("mDNS") || srcStr.includes("WebSocket") || srcStr.includes("Wi-Fi");
    const normalizedSource = isEsp32 ? "ESP32_WiFi" : "Manual";
    timerSourceRef.current = normalizedSource;
    setCurrentTimerSource(normalizedSource);
    localStorage.setItem(activeTimerSourceKey, normalizedSource);
  }, [activeBlock, activeDowntimeStartKey, activeTimerSourceKey]);

  const handleCancelTimer = () => {
    setShowCancelTimerConfirmModal(true);
  };

  const executeCancelTimer = () => {
    activeTimerStartRef.current = null;
    setIsTimerRunning(false);
    setTimerStartRef(null);
    setLiveTimerSeconds(0);
    accumulatedSecRef.current = 0;
    setTempDuration(0);
    localStorage.removeItem(activeDowntimeStartKey);
    localStorage.removeItem(activeTimerSourceKey);
    setShowCancelTimerConfirmModal(false);
  };

  const onRegisterRef = useRef(onRegisterTimerControls);
  useEffect(() => {
    onRegisterRef.current = onRegisterTimerControls;
  });

  const handleStopTimer = React.useCallback((source?: any) => {
    // Jika mesin sedang diblok, abaikan trigger stop untuk panel biasa
    if (activeBlock) {
      return;
    }

    const savedStartStr = localStorage.getItem(activeDowntimeStartKey);
    const startTimestamp = activeTimerStartRef.current || (savedStartStr ? parseInt(savedStartStr) : null);

    if (startTimestamp === null) {
      return;
    }

    const savedSource = localStorage.getItem(activeTimerSourceKey);
    const srcStr = typeof source === "string" ? source : (source?.source || savedSource || timerSourceRef.current || "Manual");
    const isEsp32 = srcStr.includes("ESP32") || srcStr.includes("mDNS") || srcStr.includes("WebSocket") || srcStr.includes("Wi-Fi");
    const finalSource = isEsp32 ? "ESP32_WiFi" : "Manual";
    setCurrentTimerSource(finalSource);

    activeTimerStartRef.current = null;
    localStorage.removeItem(activeDowntimeStartKey);
    localStorage.removeItem(activeTimerSourceKey);

    setIsTimerRunning(false);
    setTimerStartRef(null);
    setLiveTimerSeconds(0);
    accumulatedSecRef.current = 0;

    setIsUnblockingBlock(false);
    setDikerjakanOleh("Operator");
    setNamaPenanganan("");

    const explicitDuration = typeof source === "object" && typeof source?.duration === "number" && source.duration > 0 ? source.duration : undefined;
    const rawDuration = explicitDuration !== undefined
      ? explicitDuration
      : Math.max(0, Math.floor((Date.now() - startTimestamp) / 1000));
    // Batasi durasi maksimum 24 jam (86.400 detik) agar perbaikan lama sah tetap tercatat utuh 100%
    const MAX_ALLOWED_SEC = 24 * 3600;
    const finalDuration = rawDuration > MAX_ALLOWED_SEC ? MAX_ALLOWED_SEC : (rawDuration < 1 ? 1 : rawDuration);

    const nowMs = Date.now();
    const newStartEpochMs = nowMs - finalDuration * 1000;
    const startTimeStr = new Date(startTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    const currentList = watch("downtimeEvents") || fields || [];

    // Anti-duplikat kumulatif ESP32:
    // Jika sensor flicker / reconnect dan mengirim sinyal STOP beruntun dari waktu mulai yang sama (±8 detik),
    // perbarui durasi event terakhir alih-alih menambah baris baru yang membuat downtime dobel-dobel.
    if (isEsp32 && currentList.length > 0) {
      const lastIndex = currentList.length - 1;
      const lastEvt: any = currentList[lastIndex];
      const lastIsEsp32 =
        lastEvt?.triggerSource === "ESP32_WiFi" ||
        String(lastEvt?.triggerSource || "").includes("ESP32");
      if (lastIsEsp32) {
        const lastIdTs = parseInt(String(lastEvt?.id || "").split("-")[0], 10);
        const lastDur = Number(lastEvt?.durasiDetik) || 0;
        const lastStartEpochMs =
          typeof lastEvt?.stopStartEpochMs === "number"
            ? lastEvt.stopStartEpochMs
            : !Number.isNaN(lastIdTs) && lastIdTs > 1_000_000_000_000
              ? lastIdTs - lastDur * 1000
              : null;

        if (
          lastStartEpochMs !== null &&
          Math.abs(newStartEpochMs - lastStartEpochMs) <= 8000 &&
          finalDuration >= lastDur
        ) {
          const mergedEvt = {
            ...lastEvt,
            durasiDetik: finalDuration,
            stopStartEpochMs: lastStartEpochMs,
          };
          const mergedList = [...currentList];
          mergedList[lastIndex] = mergedEvt;
          update(lastIndex, mergedEvt);
          updateFormDowntimeEvents(mergedList);
          return;
        }
      }
    }

    const newUnclassifiedEvent: any = {
      id: `${nowMs}-${Math.random().toString(36).substring(2, 7)}`,
      durasiDetik: finalDuration,
      pcsKe: pcsKeys.length === 1 ? (pcsKeys[0] || "1") : "",
      dikerjakanOleh: currentOperatorName || "Operator",
      problems: [],
      triggerSource: finalSource,
      stopStartTime: startTimeStr,
      stopStartEpochMs: newStartEpochMs,
      isResolved: false,
    };

    const newIndex = currentList.length;
    const updatedList = [...currentList, newUnclassifiedEvent];
    append(newUnclassifiedEvent);
    updateFormDowntimeEvents(updatedList);

    const pendingItems = updatedList.filter(
      (evt: any) => evt.isResolved === false || (!evt.isResolved && (!evt.problems || evt.problems.length === 0))
    );

    if (isEsp32) {
      if (pendingItems.length === 1) {
        // Jika baru 1 event antrean dari ESP32, langsung buka modal klasifikasi
        handleOpenClassifyModal(newIndex, newUnclassifiedEvent);
      } else {
        // Jika ada lebih dari 1 event antrean beruntun, tutup modal dan alihkan semua ke antrean
        setShowModal(false);
      }
    } else {
      handleOpenClassifyModal(newIndex, newUnclassifiedEvent);
    }
  }, [currentOperatorName, fields, watch, append, update, activeBlock]);

  useEffect(() => {
    if (onRegisterRef.current) {
      onRegisterRef.current({
        isTimerRunning,
        onStartTimer: handleStartTimer,
        onStopTimer: handleStopTimer,
      });
    }
  }, [isTimerRunning, handleStartTimer, handleStopTimer]);

  // Pre-fill meter input when the modal opens and defaultMeter is provided
  useEffect(() => {
    if ((showModal || showGagalCacatModal) && defaultMeter) {
      const preFilledMeters: Record<string, string> = {};
      pcsKeys.forEach(k => {
        preFilledMeters[k] = defaultMeter;
      });
      setSingleMeterInput(prev => prev && prev.trim() ? prev : defaultMeter);
      setInputMeters(prev => {
        // Only pre-fill slots that are currently empty
        const merged: Record<string, string> = { ...preFilledMeters };
        Object.entries(prev).forEach(([k, v]) => {
          if (v && v.trim()) merged[k] = v;
        });
        return merged;
      });
    }
  }, [showModal, showGagalCacatModal, defaultMeter, pcsKeysJoined]);

  // Khusus Form Panel: Pemuatan otomatis data downtime yang sebelumnya dialokasikan untuk panel ini
  useEffect(() => {
    if (!isPanelType || isEdit) return;
    const curPanel = String(watch("panelNo") || "").trim();
    const curMc = String(watch("nomorMc") || "").trim().toUpperCase();
    const curPot = String(watch("potonganKe") || "").trim();
    if (!curPanel || !curMc) return;

    const storageKey = `dji_deferred_downtime_${curMc}_${curPot}_${curPanel}`;
    const savedStr = localStorage.getItem(storageKey);
    if (savedStr) {
      try {
        const deferredEvents = JSON.parse(savedStr);
        if (Array.isArray(deferredEvents) && deferredEvents.length > 0) {
          const currentList = watch("downtimeEvents") || fields || [];
          const existingIds = new Set(currentList.map((e: any) => e.id));
          const newEvents = deferredEvents.filter((e: any) => !existingIds.has(e.id));
          if (newEvents.length > 0) {
            const merged = [...currentList, ...newEvents];
            replace(merged);
            updateFormDowntimeEvents(merged);
            setDeferredToast(`Memuat ${newEvents.length} data downtime yang sebelumnya dialokasikan untuk Panel ${curPanel}`);
          }
        }
        localStorage.removeItem(storageKey);
      } catch (e) { }
    }
  }, [watch("panelNo"), watch("nomorMc"), watch("potonganKe"), isPanelType, isEdit]);

  const handleOpenModal = () => {
    setEditingIndex(null);
    accumulatedSecRef.current = 0;
    setTempDuration(0);
    setTargetPanelNo(String(watch("panelNo") || "1"));
    setSelectedCategories([]);
    setSelectedDetails({});
    setInputBloks({});
    setPerProblemBloks({});
    setInputMeters({});
    setDikerjakanOleh("Operator");
    setNamaPenanganan("");
    setIsUnblockingBlock(false);
    setCurrentTimerSource("Manual");

    setProblemInputMode("same");
    setActivePcsProblemTab(pcsKeys[0] || "1");
    setPerPcsProblems({});

    if (defaultPcsIndex && pcsKeys.includes(defaultPcsIndex)) {
      setSelectedPcsKeList([defaultPcsIndex]);
    } else if (pcsKeys.length === 1) {
      setSelectedPcsKeList([...pcsKeys]);
    } else {
      setSelectedPcsKeList([]);
    }
    setIsPerPcsMeterMode(false);
    setLeaderPcsKey(null);
    setCustomizedPcsKeys({});

    setShowModal(true);
  };

  const updateFormDowntimeEvents = (nextEvents: any[]) => {
    if (setValue) {
      const sum = nextEvents.reduce((acc: number, curr: any) => acc + (curr.durasiDetik || 0), 0);
      setValue("downtimeEvents", nextEvents, { shouldDirty: true, shouldValidate: true });
      setValue("totalDowntime", String(sum), { shouldDirty: true, shouldValidate: true });
    }
  };

  const handleCloseModal = () => {
    setIsSavingEvent(false);
    setIsSavingMechanic(false);
    setShowModal(false);
    setShowQuickUnblockModal(false);
    setShowGagalCacatModal(false);
    setEditingIndex(null);
    setTempDuration(0);
    setIsUnblockingBlock(false);
    setFrozenUnblockTimestamp(null);
    setBatchClassifyIds([]);
    setSelectedUnclassifiedIds([]);
    setSelectedCategories([]);
    setSelectedDetails({});
    setInputBloks({});
    setPerProblemBloks({});
    setInputMeters({});
    setSingleMeterInput("");
    setIsPerPcsMeterMode(false);
    setDikerjakanOleh("Operator");
    setNamaPenanganan("");
    setCustomizedPcsKeys({});
    setLeaderPcsKey(null);
    setSelectedPcsKeList([]);
    setProblemInputMode("same");
    setActivePcsProblemTab(pcsKeys[0] || "1");
    setPerPcsProblems({});
    setModularDefinitions(DEFAULT_MODULAR_DEFINITIONS);
    setModularBuilderState({});
    setManualInputObjek({});
    setManualInputAksi({});
    setManualInputDetails({});
  };

  const handlePcsMeterChange = (pcsKey: string, rawVal: string) => {
    let val = rawVal.replace(/[^0-9]/g, "");
    if (/^0\d+/.test(val)) {
      val = val.replace(/^0+/, "");
    }
    setSingleMeterInput(val);

    let currentLeader = leaderPcsKey;
    if (!currentLeader) {
      currentLeader = pcsKey;
      setLeaderPcsKey(pcsKey);
    }

    if (pcsKey === currentLeader) {
      // Sedang mengedit PCS acuan: salin nilai ke PCS lain yang belum pernah diedit mandiri
      setInputMeters((prev) => {
        const next = { ...prev, [pcsKey]: val };
        selectedPcsKeList.forEach((otherKey) => {
          if (otherKey !== pcsKey && !customizedPcsKeys[otherKey]) {
            next[otherKey] = val;
          }
        });
        return next;
      });
    } else {
      // Sedang mengedit kotak PCS yang BUKAN leader (misal mengedit hasil otomatis):
      // HANYA ubah kotak PCS ini sendiri! JANGAN ubah kotak leader ataupun PCS lainnya!
      setInputMeters((prev) => ({
        ...prev,
        [pcsKey]: val,
      }));
      setCustomizedPcsKeys((prev) => ({
        ...prev,
        [pcsKey]: true,
      }));
    }
  };

  const handleSyncAllMeters = () => {
    const firstVal = Object.values(inputMeters).find((v) => v && v.trim() !== "")?.trim() || singleMeterInput.trim() || "";
    if (firstVal) {
      setInputMeters((prev) => {
        const next = { ...prev };
        selectedPcsKeList.forEach((k) => {
          next[k] = firstVal;
        });
        return next;
      });
      setSingleMeterInput(firstVal);
      setLeaderPcsKey(null);
      setCustomizedPcsKeys({});
    }
  };

  const handleSingleMeterChange = (val: string) => {
    let cleanVal = val.replace(/[^0-9.]/g, "").replace(/(\..*?)\..*/g, "$1");
    if (/^0\d+/.test(cleanVal)) {
      cleanVal = cleanVal.replace(/^0+/, "");
    }
    setSingleMeterInput(cleanVal);
    setInputMeters((prev) => {
      const next = { ...prev };
      pcsKeys.forEach((k) => {
        next[k] = cleanVal;
      });
      return next;
    });
  };

  const handleToggleSelectAllPcs = () => {
    setLeaderPcsKey(null);
    setCustomizedPcsKeys({});
    if (selectedPcsKeList.length === pcsCount) {
      setSelectedPcsKeList([]);
    } else {
      setSelectedPcsKeList([...pcsKeys]);
      const anyMeterVal = singleMeterInput.trim() || Object.values(inputMeters).find(v => v && v.trim() !== "")?.trim() || "";
      if (anyMeterVal) {
        setSingleMeterInput(anyMeterVal);
        setInputMeters((prev) => {
          const next = { ...prev };
          pcsKeys.forEach((k) => {
            next[k] = anyMeterVal;
          });
          return next;
        });
      }
      setPerPcsProblems((p) => {
        const next = { ...p };
        pcsKeys.forEach((k) => {
          if (!next[k]) {
            next[k] = {
              categories: [...selectedCategories],
              details: JSON.parse(JSON.stringify(selectedDetails || {})),
              bloks: { ...inputBloks },
              manualDetails: { ...manualInputDetails },
            };
          }
        });
        return next;
      });
      if (!selectedPcsKeList.includes(activePcsProblemTab)) {
        setActivePcsProblemTab(pcsKeys[0] || "1");
      }
    }
  };

  const handleTogglePcs = (pcsKey: string) => {
    setSelectedPcsKeList((prev) => {
      let nextList: string[];
      if (prev.includes(pcsKey)) {
        setInputMeters((m) => {
          const next = { ...m };
          delete next[pcsKey];
          return next;
        });
        nextList = prev.filter((x) => x !== pcsKey);
        if (activePcsProblemTab === pcsKey) {
          setActivePcsProblemTab(nextList[0] || pcsKeys[0] || "1");
        }
      } else {
        const defaultVal = singleMeterInput.trim() || Object.values(inputMeters).find(v => v && v.trim() !== "")?.trim() || "";
        if (defaultVal) {
          setInputMeters((m) => ({
            ...m,
            [pcsKey]: defaultVal,
          }));
        }
        nextList = [...prev, pcsKey];
        setPerPcsProblems((p) => {
          if (p[pcsKey]) return p;
          return {
            ...p,
            [pcsKey]: {
              categories: [...selectedCategories],
              details: JSON.parse(JSON.stringify(selectedDetails || {})),
              bloks: { ...inputBloks },
              manualDetails: { ...manualInputDetails },
            },
          };
        });
      }
      return nextList;
    });
  };

  const handleOpenGagalCacatModal = (index: number, fallbackEvent?: any) => {
    const currentList = watch("downtimeEvents") || fields || [];
    const targetEvent = currentList[index] || fields[index] || fallbackEvent;
    if (!targetEvent) return;

    setEditingIndex(index);
    setTempDuration(targetEvent.durasiDetik || 0);
    setTargetPanelNo(String(watch("panelNo") || "1"));
    accumulatedSecRef.current = targetEvent.durasiDetik || 0;
    setCurrentTimerSource(targetEvent.triggerSource || "Manual");
    setDikerjakanOleh("Operator");
    setNamaPenanganan("");
    setIsUnblockingBlock(false);
    setIsPerPcsMeterMode(false);
    setLeaderPcsKey(null);
    setCustomizedPcsKeys({});

    // Khusus Gagal Cacat: default-nya adalah SEMUA PCS terpilih (karena mesin berhenti tanpa cacat pada seluruh roll)
    if (targetEvent.pcsKe && targetEvent.pcsKe !== "Semua") {
      const existingPcs = Array.isArray(targetEvent.pcsKe)
        ? targetEvent.pcsKe.map((s: any) => String(s).trim())
        : String(targetEvent.pcsKe).split(",").map((s: string) => s.trim());
      setSelectedPcsKeList(existingPcs);
    } else if (defaultPcsIndex && pcsKeys.includes(defaultPcsIndex)) {
      setSelectedPcsKeList([defaultPcsIndex]);
    } else {
      setSelectedPcsKeList([...pcsKeys]);
    }

    // Parse existing meters
    const initialMeters: Record<string, string> = {};
    let extractedSingleMeter = "";
    const rawMeter = targetEvent.meter || targetEvent.problems?.[0]?.meter || "";
    if (rawMeter) {
      if (rawMeter.includes("PCS")) {
        rawMeter.split(",").forEach((m: string) => {
          const match = m.match(/PCS (\d+):\s*(.+)/);
          if (match) {
            initialMeters[match[1]] = match[2].trim();
            if (!extractedSingleMeter) extractedSingleMeter = match[2].trim();
          }
        });
      } else {
        extractedSingleMeter = rawMeter.trim();
        pcsKeys.forEach((k) => {
          initialMeters[k] = rawMeter.trim();
        });
      }
    } else if (defaultMeter) {
      extractedSingleMeter = String(defaultMeter).trim();
      pcsKeys.forEach((k) => {
        initialMeters[k] = String(defaultMeter).trim();
      });
    }

    setInputMeters(initialMeters);
    setSingleMeterInput(extractedSingleMeter);
    setShowGagalCacatModal(true);
    setShowModal(false);
  };

  const handleOpenBatchGagalCacatModal = () => {
    if (selectedUnclassifiedIds.length === 0) return;
    setBatchClassifyIds([...selectedUnclassifiedIds]);
    setEditingIndex(null);
    setTargetPanelNo(String(watch("panelNo") || "1"));

    const currentList = watch("downtimeEvents") || fields || [];
    const totalSelectedSec = selectedUnclassifiedIds.reduce((sum: number, id: string) => {
      const item = currentList.find((e: any, idx: number) => (e.id || `evt-${idx}`) === id);
      return sum + (item?.durasiDetik || 0);
    }, 0);

    setTempDuration(totalSelectedSec);
    setCurrentTimerSource("Manual");
    setDikerjakanOleh("Operator");
    setNamaPenanganan("");
    setIsUnblockingBlock(false);
    setIsPerPcsMeterMode(false);
    if (defaultPcsIndex && pcsKeys.includes(defaultPcsIndex)) {
      setSelectedPcsKeList([defaultPcsIndex]);
    } else {
      setSelectedPcsKeList([...pcsKeys]);
    }

    const initialMeters: Record<string, string> = {};
    let extractedSingleMeter = "";
    if (defaultMeter) {
      extractedSingleMeter = String(defaultMeter).trim();
      pcsKeys.forEach((k) => {
        initialMeters[k] = String(defaultMeter).trim();
      });
    }
    setInputMeters(initialMeters);
    setSingleMeterInput(extractedSingleMeter);
    setShowGagalCacatModal(true);
    setShowModal(false);
  };

  const handleResolveSensorGlitch = (index: number) => {
    // Jika ada lebih dari 1 PCS atau butuh input posisi meter, buka modal khusus Gagal Cacat
    if (pcsKeys.length > 1 || showMeterInput) {
      handleOpenGagalCacatModal(index);
      return;
    }

    const currentList = watch("downtimeEvents") || fields || [];
    const targetEvent = currentList[index] || fields[index];
    if (!targetEvent) return;

    const updatedEvent = {
      ...targetEvent,
      pcsKe: "1",
      isResolved: true,
      isSensorGlitch: true,
      problems: [
        {
          kategori: "G",
          details: ["Gagal Cacat"],
        },
      ],
    };

    const updatedList = [...currentList];
    updatedList[index] = updatedEvent;
    update(index, updatedEvent);
    updateFormDowntimeEvents(updatedList);
  };

  const handleOpenClassifyModal = (index: number, fallbackEvent?: any) => {
    const currentList = watch("downtimeEvents") || fields || [];
    const targetEvent = currentList[index] || fields[index] || fallbackEvent;
    if (!targetEvent) return;

    setEditingIndex(index);
    setTempDuration(targetEvent.durasiDetik || 0);
    setTargetPanelNo(String(watch("panelNo") || "1"));
    accumulatedSecRef.current = targetEvent.durasiDetik || 0;
    setCurrentTimerSource(targetEvent.triggerSource || "Manual");
    setSelectedCategories([]);
    setSelectedDetails({});
    setInputBloks({});
    setPerProblemBloks({});
    setInputMeters({});
    setDikerjakanOleh("Operator");
    setNamaPenanganan("");
    setIsUnblockingBlock(false);

    // Default: jika targetEvent punya pcsKe spesifik (bukan "Semua"), pakai itu. Jika tidak, jangan pilih semua otomatis jika multi-PCS
    if (targetEvent.pcsKe && targetEvent.pcsKe !== "Semua") {
      const existingPcs = Array.isArray(targetEvent.pcsKe)
        ? targetEvent.pcsKe.map((s: any) => String(s).trim())
        : String(targetEvent.pcsKe).split(",").map((s: string) => s.trim());
      setSelectedPcsKeList(existingPcs);
    } else if (defaultPcsIndex && pcsKeys.includes(defaultPcsIndex)) {
      setSelectedPcsKeList([defaultPcsIndex]);
    } else if (pcsKeys.length === 1) {
      setSelectedPcsKeList([...pcsKeys]);
    } else {
      setSelectedPcsKeList([]);
    }
    setIsPerPcsMeterMode(false);
    setLeaderPcsKey(null);
    setCustomizedPcsKeys({});

    // Parse existing problems (check if per-PCS mode was saved)
    const existingProblems = targetEvent.problems || [];
    const hasPerPcs = existingProblems.some((p: any) => p.pcsKe && p.pcsKe !== "Semua" && !p.pcsKe.includes(","));

    if (hasPerPcs) {
      setProblemInputMode("per_pcs");
      const reconstructed: Record<string, {
        categories: string[];
        details: Record<string, string[]>;
        bloks: Record<string, string>;
        manualDetails?: Record<string, string>;
      }> = {};
      const pcsWithProblems: string[] = [];

      existingProblems.forEach((p: any) => {
        const pPcs = p.pcsKe || "1";
        if (!pcsWithProblems.includes(pPcs)) pcsWithProblems.push(pPcs);
        if (!reconstructed[pPcs]) {
          reconstructed[pPcs] = {
            categories: [],
            details: {},
            bloks: {},
            manualDetails: {},
          };
        }
        if (!reconstructed[pPcs].categories.includes(p.kategori)) {
          reconstructed[pPcs].categories.push(p.kategori);
        }
        reconstructed[pPcs].details[p.kategori] = Array.isArray(p.details) ? p.details : (p.details ? [p.details] : []);
        if (p.blok) {
          reconstructed[pPcs].bloks[p.kategori] = p.blok;
        }
      });
      setPerPcsProblems(reconstructed);
      setActivePcsProblemTab(pcsWithProblems[0] || pcsKeys[0] || "1");
    } else {
      setProblemInputMode("same");
      setPerPcsProblems({});
      const initialCats: string[] = [];
      const initialDets: Record<string, string[]> = {};
      const initialBlks: Record<string, string> = {};

      existingProblems.forEach((p: any) => {
        if (!initialCats.includes(p.kategori)) initialCats.push(p.kategori);
        initialDets[p.kategori] = Array.isArray(p.details) ? p.details : (p.details ? [p.details] : []);
        if (p.blok) initialBlks[p.kategori] = p.blok;
      });

      // Jika sedang di tahap BS AKHIR (Potong Kain) dan event belum diklasifikasi,
      // otomatis pre-select kategori [G] -> "Potong Kain" agar operator tinggal konfirmasi & Simpan
      const isBsAkhirPanel = String(watch("panelNo") || "").trim().toUpperCase() === "BS AKHIR";
      if (isBsAkhirPanel && initialCats.length === 0) {
        initialCats.push("G");
        initialDets["G"] = ["Potong Kain"];
        setShowAllCategories(true);
        if (pcsKeys.length > 0) {
          setSelectedPcsKeList([...pcsKeys]);
        }
      }

      setSelectedCategories(initialCats);
      setSelectedDetails(initialDets);
      setInputBloks(initialBlks);
    }

    // Parse existing meters
    const initialMeters: Record<string, string> = {};
    const rawMeter = targetEvent.meter || targetEvent.problems?.[0]?.meter || "";
    if (rawMeter) {
      if (rawMeter.includes("PCS")) {
        rawMeter.split(",").forEach((m: string) => {
          const match = m.match(/PCS (\d+):\s*(.+)/);
          if (match) {
            initialMeters[match[1]] = match[2].trim();
          }
        });
      } else {
        pcsKeys.forEach((k) => {
          initialMeters[k] = rawMeter.trim();
        });
      }
    }
    setInputMeters(initialMeters);
    const firstMeterVal = rawMeter && !rawMeter.includes("PCS") ? rawMeter.trim() : (Object.values(initialMeters)[0] || "");
    setSingleMeterInput(firstMeterVal);

    setShowModal(true);
  };

  const handleToggleSelectAllUnclassified = () => {
    const currentList = watch("downtimeEvents") || fields || [];
    const unclassifiedItems = currentList
      .map((evt: any, index: number) => ({
        id: evt.id || `evt-${index}`,
        isPending: evt.isResolved === false || (!evt.isResolved && (!evt.problems || evt.problems.length === 0))
      }))
      .filter((item: any) => item.isPending);

    const allSelected = unclassifiedItems.length > 0 && unclassifiedItems.every((item: any) => selectedUnclassifiedIds.includes(item.id));

    if (allSelected) {
      setSelectedUnclassifiedIds([]);
    } else {
      setSelectedUnclassifiedIds(unclassifiedItems.map((item: any) => item.id));
    }
  };

  const handleToggleSelectUnclassified = (id: string) => {
    setSelectedUnclassifiedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleBatchResolveSensorGlitch = () => {
    if (selectedUnclassifiedIds.length === 0) return;

    // Jika ada lebih dari 1 PCS atau butuh input posisi meter, buka modal batch Gagal Cacat
    if (pcsKeys.length > 1 || showMeterInput) {
      handleOpenBatchGagalCacatModal();
      return;
    }

    const currentList = watch("downtimeEvents") || fields || [];
    const updatedList = [...currentList];

    selectedUnclassifiedIds.forEach((targetId) => {
      const index = updatedList.findIndex((e: any, idx: number) => (e.id || `evt-${idx}`) === targetId);
      if (index !== -1) {
        updatedList[index] = {
          ...updatedList[index],
          pcsKe: "1",
          isResolved: true,
          isSensorGlitch: true,
          problems: [
            {
              kategori: "G",
              details: ["Gagal Cacat"],
            },
          ],
        };
        update(index, updatedList[index]);
      }
    });

    setSelectedUnclassifiedIds([]);
    updateFormDowntimeEvents(updatedList);

    const hasRemainingUnclassified = updatedList.some(
      (evt: any) => evt.isResolved === false || (!evt.isResolved && (!evt.problems || evt.problems.length === 0))
    );
    if (onAutoSubmit && !isPanelType && !isEdit && !hasRemainingUnclassified) {
      onAutoSubmit();
    }
  };

  const handleOpenBatchClassifyModal = () => {
    if (selectedUnclassifiedIds.length === 0) return;
    setBatchClassifyIds([...selectedUnclassifiedIds]);
    setEditingIndex(null);
    setTargetPanelNo(String(watch("panelNo") || "1"));

    const currentList = watch("downtimeEvents") || fields || [];
    const totalSelectedSec = selectedUnclassifiedIds.reduce((sum: number, id: string) => {
      const item = currentList.find((e: any, idx: number) => (e.id || `evt-${idx}`) === id);
      return sum + (item?.durasiDetik || 0);
    }, 0);

    setTempDuration(totalSelectedSec);
    setCurrentTimerSource("Manual");
    setSelectedCategories([]);
    setSelectedDetails({});
    setInputBloks({});
    setPerProblemBloks({});
    setInputMeters({});
    setDikerjakanOleh("Operator");
    setNamaPenanganan("");
    setIsUnblockingBlock(false);

    if (defaultPcsIndex && pcsKeys.includes(defaultPcsIndex)) {
      setSelectedPcsKeList([defaultPcsIndex]);
    } else if (pcsKeys.length === 1) {
      setSelectedPcsKeList([...pcsKeys]);
    } else {
      setSelectedPcsKeList([]);
    }

    setShowModal(true);
  };


  const handleSaveNonDefectStop = () => {
    if (isSavingEvent || isSavingMechanic) return;

    // 1. Jika belum ada PCS yang dipilih untuk Gagal Cacat, default-kan ke SEMUA PCS
    let currentSelectedPcs = [...selectedPcsKeList];
    if (currentSelectedPcs.length === 0) {
      currentSelectedPcs = [...pcsKeys];
      setSelectedPcsKeList([...pcsKeys]);
    }

    // 2. Smart auto-fill meter: jika ada salah satu meter terisi, gunakan nilai tersebut untuk PCS yang masih kosong
    let currentMeters = { ...inputMeters };
    const anyFilledVal = singleMeterInput.trim() || Object.values(currentMeters).find((v) => v && v.trim() !== "")?.trim() || "";
    if (anyFilledVal) {
      currentSelectedPcs.forEach((k) => {
        if (!currentMeters[k] || currentMeters[k].trim() === "") {
          currentMeters[k] = anyFilledVal;
        }
      });
      setInputMeters(currentMeters);
      if (!singleMeterInput) setSingleMeterInput(anyFilledVal);
    }

    if (showMeterInput && currentSelectedPcs.length > 0 && currentSelectedPcs.some((k) => !currentMeters[k] || currentMeters[k].trim() === "")) {
      alert("Wajib mengisi nilai meter sebelum menyimpan Gagal Cacat!");
      return;
    }
    try {
      setIsSavingEvent(true);

      const isAllPcs = currentSelectedPcs.length === pcsCount;
      const pcsKeStr = dikerjakanOleh === "Operator"
        ? (isAllPcs ? "Semua" : (currentSelectedPcs.length > 0 ? currentSelectedPcs.join(", ") : "Semua"))
        : "Semua";

      const cleanMeterInputVal = (v: any) => {
        if (!v) return "";
        const s = String(v).trim();
        return s.replace(/\b0+(\d+)\b/g, "$1");
      };

      const meterStr = pcsKeys.length === 1
        ? cleanMeterInputVal(currentMeters[pcsKeys[0]] || singleMeterInput)
        : Object.entries(currentMeters)
          .filter(([k, v]) => currentSelectedPcs.includes(k) && v && typeof v === "string" && v.trim() !== "")
          .map(([pcs, val]) => `PCS ${pcs}: ${cleanMeterInputVal(val)}`)
          .join(", ");

      const dikerjakanGabungan = currentOperatorName || "Operator";

      const nonDefectProblems = [
        {
          kategori: "G",
          details: ["Gagal Cacat"],
          meter: dikerjakanOleh === "Operator" && meterStr ? meterStr : undefined,
        },
      ];

      const currentList = watch("downtimeEvents") || fields || [];
      const targetObj = editingIndex !== null ? currentList[editingIndex] : null;

      const finalEvent: any = {
        id: targetObj?.id || `${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        durasiDetik: tempDuration,
        pcsKe: pcsKeStr,
        meter: meterStr || undefined,
        dikerjakanOleh: dikerjakanGabungan,
        problems: nonDefectProblems,
        triggerSource: targetObj?.triggerSource || currentTimerSource,
        isResolved: true,
        isSensorGlitch: true,
      };

      // Khusus Form Panel: Jika dialokasikan untuk nomor panel berbeda (hanya untuk operator biasa, bukan blokir/unblock/mekanik)
      const currentPanelNo = String(watch("panelNo") || "1").trim();
      const isDeferredToOtherPanel = !isUnblockingBlock && dikerjakanOleh === "Operator" && isPanelType && !isEdit && targetPanelNo && targetPanelNo.trim() !== currentPanelNo;

      if (isDeferredToOtherPanel) {
        const curMc = String(watch("nomorMc") || "").trim().toUpperCase();
        const curPot = String(watch("potonganKe") || "").trim();
        const storageKey = `dji_deferred_downtime_${curMc}_${curPot}_${targetPanelNo.trim()}`;

        try {
          const existingStr = localStorage.getItem(storageKey);
          const existingList = existingStr ? JSON.parse(existingStr) : [];
          if (batchClassifyIds.length > 0) {
            batchClassifyIds.forEach((targetId) => {
              const item = currentList.find((e: any, idx: number) => (e.id || `evt-${idx}`) === targetId);
              if (item) {
                existingList.push({
                  ...item,
                  pcsKe: pcsKeStr,
                  dikerjakanOleh: dikerjakanGabungan,
                  problems: nonDefectProblems,
                  isResolved: true,
                  isSensorGlitch: true,
                });
              }
            });
          } else {
            existingList.push(finalEvent);
          }
          localStorage.setItem(storageKey, JSON.stringify(existingList));
        } catch (e) { }

        if (batchClassifyIds.length > 0) {
          const filtered = currentList.filter((e: any, idx: number) => !batchClassifyIds.includes(e.id || `evt-${idx}`));
          try { replace(filtered); } catch (_) { }
          updateFormDowntimeEvents(filtered);
        } else if (editingIndex !== null) {
          try { remove(editingIndex); } catch (_) { }
          const filtered = currentList.filter((_: any, idx: number) => idx !== editingIndex);
          updateFormDowntimeEvents(filtered);
        }

        handleCloseModal();
        setShowGagalCacatModal(false);
        setDeferredToast(`Downtime (Gagal Cacat) berhasil dialokasikan untuk Panel ${targetPanelNo}. Data akan otomatis dimuat saat Anda menginput Panel ${targetPanelNo}.`);
        setIsTimerRunning(false);
        setTimerStartRef(null);
        setLiveTimerSeconds(0);
        accumulatedSecRef.current = 0;
        setTempDuration(0);
        localStorage.removeItem(activeDowntimeStartKey);
    localStorage.removeItem(activeTimerSourceKey);
        return;
      }

      let updatedList = [...currentList];
      if (batchClassifyIds.length > 0) {
        updatedList = currentList.map((e: any, i: number) => {
          const id = e.id || `evt-${i}`;
          if (batchClassifyIds.includes(id)) {
            return {
              ...e,
              pcsKe: pcsKeStr,
              meter: meterStr || undefined,
              dikerjakanOleh: dikerjakanGabungan,
              problems: nonDefectProblems,
              isResolved: true,
              isSensorGlitch: true,
            };
          }
          return e;
        });
        batchClassifyIds.forEach((targetId) => {
          const idx = currentList.findIndex((e: any, i: number) => (e.id || `evt-${i}`) === targetId);
          if (idx !== -1 && idx < fields.length) {
            try { update(idx, updatedList[idx]); } catch (_) { }
          }
        });
      } else if (editingIndex !== null) {
        updatedList[editingIndex] = finalEvent;
        if (editingIndex < fields.length) {
          try { update(editingIndex, finalEvent); } catch (_) { }
        } else {
          try { replace(updatedList); } catch (_) { }
        }
      } else {
        updatedList.push(finalEvent);
        try { append(finalEvent); } catch (_) { }
      }

      updateFormDowntimeEvents(updatedList);
      const hasRemainingUnclassified = updatedList.some(
        (evt: any) => evt.isResolved === false || (!evt.isResolved && (!evt.problems || evt.problems.length === 0))
      );
      handleCloseModal();
      setShowGagalCacatModal(false);

      if (onAutoSubmit && !isPanelType && !isEdit && !hasRemainingUnclassified) {
        onAutoSubmit();
      }

      setEditingIndex(null);
      setShowModal(false);

      if (activeBlock) {
        localStorage.removeItem(`dji_machine_block_${targetMc}`);
        setActiveBlock(null);
      }

      setIsTimerRunning(false);
      setTimerStartRef(null);
      setLiveTimerSeconds(0);
      accumulatedSecRef.current = 0;
      setTempDuration(0);
      localStorage.removeItem(activeDowntimeStartKey);
    localStorage.removeItem(activeTimerSourceKey);
      setIsUnblockingBlock(false);
      setDikerjakanOleh("Operator");
      setNamaPenanganan("");
    } catch (err: any) {
      console.error("Error saving non defect stop:", err);
      alert("Gagal menyimpan gagal cacat: " + (err?.message || err));
    } finally {
      setIsSavingEvent(false);
    }
  };

  const handleSaveEvent = async () => {
    if (isSavingEvent || isSavingMechanic) return;
    if (dikerjakanOleh === "Operator" && selectedPcsKeList.length === 0) return;

    if (problemInputMode === "per_pcs" && dikerjakanOleh === "Operator" && selectedPcsKeList.length > 1) {
      for (const pcsKey of selectedPcsKeList) {
        const pcsCats = perPcsProblems[pcsKey]?.categories || [];
        if (pcsCats.length === 0) {
          alert(`Pilih minimal 1 kategori masalah untuk PCS ${pcsKey}!`);
          return;
        }
        const pcsDetails = perPcsProblems[pcsKey]?.details || {};
        const pcsBloks = perPcsProblems[pcsKey]?.bloks || {};
        for (const catId of pcsCats) {
          const details = pcsDetails[catId] || [];
          const reqDetails = details.filter((d) => isDefectRequiringBlock(d));
          if (reqDetails.length > 0) {
            const catKey = `${pcsKey}_${catId}`;
            const probMap = perProblemBloks[catKey];
            if (probMap) {
              const missingReq = reqDetails.filter((r) => {
                const bList = probMap[r] || [];
                return !bList.some((b) => b && b.trim() !== "");
              });
              if (missingReq.length > 0) {
                setBlockValidationError(
                  `Nomor blok WAJIB DIISI untuk masalah: "${missingReq.join(", ")}" pada PCS ${pcsKey}!`
                );
                return;
              }
            } else {
              const blockVal = pcsBloks[catId]?.trim() || "";
              const tokens = blockVal ? blockVal.split(",").map((s) => s.trim()).filter(Boolean) : [];
              if (tokens.length < reqDetails.length) {
                setBlockValidationError(
                  reqDetails.length > 1
                    ? `Nomor blok WAJIB DIISI lengkap (${reqDetails.length} blok) untuk masalah: "${reqDetails.join(", ")}" pada PCS ${pcsKey}!`
                    : `Nomor blok WAJIB DIISI untuk masalah: "${reqDetails.join(", ")}" pada PCS ${pcsKey}!`
                );
                return;
              }
            }
          }
        }
      }
    } else {
      if (selectedCategories.length === 0) return;
      for (const catId of selectedCategories) {
        const details = selectedDetails[catId] || [];
        const reqDetails = details.filter((d) => isDefectRequiringBlock(d));
        if (reqDetails.length > 0) {
          const probMap = perProblemBloks[catId];
          if (probMap) {
            const missingReq = reqDetails.filter((r) => {
              const bList = probMap[r] || [];
              return !bList.some((b) => b && b.trim() !== "");
            });
            if (missingReq.length > 0) {
              setBlockValidationError(
                `Nomor blok WAJIB DIISI untuk masalah: "${missingReq.join(", ")}"`
              );
              return;
            }
          } else {
            const blockVal = inputBloks[catId]?.trim() || "";
            const tokens = blockVal ? blockVal.split(",").map((s) => s.trim()).filter(Boolean) : [];
            if (tokens.length < reqDetails.length) {
              setBlockValidationError(
                reqDetails.length > 1
                  ? `Nomor blok WAJIB DIISI lengkap (${reqDetails.length} blok) untuk masalah: "${reqDetails.join(", ")}"`
                  : `Nomor blok WAJIB DIISI untuk masalah: "${reqDetails.join(", ")}"`
              );
              return;
            }
          }
        }
      }
    }
    setBlockValidationError(null);

    // Smart auto-fill meter jika semua PCS dipilih atau jika dalam 1 meter bersama
    let currentMeters = { ...inputMeters };
    const anyFilledVal = singleMeterInput.trim() || Object.values(currentMeters).find((v) => v && v.trim() !== "")?.trim() || "";
    if ((selectedPcsKeList.length === pcsCount && !isPerPcsMeterMode) || (anyFilledVal && selectedPcsKeList.length === pcsCount)) {
      if (anyFilledVal) {
        pcsKeys.forEach((k) => {
          if (!currentMeters[k] || currentMeters[k].trim() === "") {
            currentMeters[k] = anyFilledVal;
          }
        });
        setInputMeters(currentMeters);
      }
    }

    if (showMeterInput && dikerjakanOleh === "Operator" && !isUnblockingBlock) {
      if (pcsKeys.length === 1) {
        if ((!currentMeters[pcsKeys[0]] || currentMeters[pcsKeys[0]].trim() === "") && (!singleMeterInput || singleMeterInput.trim() === "")) return;
      } else {
        if (selectedPcsKeList.some((k) => !currentMeters[k] || currentMeters[k].trim() === "")) return;
      }
    }

    try {
      setIsSavingEvent(true);

      const cleanMeterInputVal = (v: any) => {
        if (!v) return "";
        const s = String(v).trim();
        return s.replace(/\b0+(\d+)\b/g, "$1");
      };

      const pcsKeStr = dikerjakanOleh === "Operator"
        ? (selectedPcsKeList.length === pcsCount ? "Semua" : selectedPcsKeList.join(", "))
        : "Semua";

      let problems: any[] = [];

      if (problemInputMode === "per_pcs" && dikerjakanOleh === "Operator" && selectedPcsKeList.length > 1) {
        selectedPcsKeList.forEach((pcsKey) => {
          const pcsData = perPcsProblems[pcsKey] || { categories: [], details: {}, bloks: {} };
          const pcsMeterVal = cleanMeterInputVal(currentMeters[pcsKey] || singleMeterInput);

          pcsData.categories.forEach((catId) => {
            let details = [...(pcsData.details[catId] || [])];
            const manualText = (pcsData.manualDetails?.[catId] || "").trim();
            if (manualText && !details.includes(manualText)) {
              details.push(manualText);
            }
            problems.push({
              kategori: catId,
              details: details,
              blok: pcsData.bloks[catId]?.trim() !== "" ? pcsData.bloks[catId]?.trim() : undefined,
              meter: dikerjakanOleh === "Operator" && pcsMeterVal ? pcsMeterVal : undefined,
              pcsKe: pcsKey,
            });
          });
        });
      } else {
        const meterStr = pcsKeys.length === 1
          ? cleanMeterInputVal(currentMeters[pcsKeys[0]] || singleMeterInput)
          : Object.entries(currentMeters)
            .filter(([k, v]) => selectedPcsKeList.includes(k) && v && typeof v === "string" && v.trim() !== "")
            .map(([pcs, val]) => `PCS ${pcs}: ${cleanMeterInputVal(val)}`)
            .join(", ");

        problems = selectedCategories.map((catId) => {
          let details = [...(selectedDetails[catId] || [])];
          const manualText = (manualInputDetails[catId] || "").trim();
          if (manualText && !details.includes(manualText)) {
            details.push(manualText);
          }
          return {
            kategori: catId,
            details: details,
            blok: inputBloks[catId]?.trim() !== "" ? inputBloks[catId]?.trim() : undefined,
            meter: dikerjakanOleh === "Operator" && meterStr ? meterStr : undefined,
            pcsKe: pcsKeStr,
          };
        });
      }

      let dikerjakanGabungan = dikerjakanOleh;
      if (dikerjakanOleh === "Operator") {
        dikerjakanGabungan = currentOperatorName || "Operator";
      } else {
        const pj = namaPenanganan || currentOperatorName || "Operator";
        dikerjakanGabungan = `Perbaikan Khusus (${pj})`;
      }

      const currentList = watch("downtimeEvents") || fields || [];
      const targetObj = editingIndex !== null ? currentList[editingIndex] : null;

      let finalEvent: any = {
        id: targetObj?.id || `${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        durasiDetik: tempDuration,
        pcsKe: pcsKeStr,
        dikerjakanOleh: dikerjakanGabungan,
        problems: problems,
        handoffLogs: activeBlock?.handoffLogs || undefined,
        triggerSource: targetObj?.triggerSource || currentTimerSource,
        isResolved: true,
      };

      // Khusus Form Panel: Jika dialokasikan untuk nomor panel berbeda (hanya untuk operator biasa, bukan blokir/unblock/mekanik)
      const currentPanelNo = String(watch("panelNo") || "1").trim();
      const isDeferredToOtherPanel = !isUnblockingBlock && dikerjakanOleh === "Operator" && isPanelType && !isEdit && targetPanelNo && targetPanelNo.trim() !== currentPanelNo;

      if (isDeferredToOtherPanel) {
        const curMc = String(watch("nomorMc") || "").trim().toUpperCase();
        const curPot = String(watch("potonganKe") || "").trim();
        const storageKey = `dji_deferred_downtime_${curMc}_${curPot}_${targetPanelNo.trim()}`;

        try {
          const existingStr = localStorage.getItem(storageKey);
          const existingList = existingStr ? JSON.parse(existingStr) : [];
          if (batchClassifyIds.length > 0) {
            batchClassifyIds.forEach((targetId) => {
              const item = currentList.find((e: any, idx: number) => (e.id || `evt-${idx}`) === targetId);
              if (item) {
                existingList.push({
                  ...item,
                  pcsKe: pcsKeStr,
                  dikerjakanOleh: dikerjakanGabungan,
                  problems: problems,
                  isResolved: true,
                });
              }
            });
          } else {
            existingList.push(finalEvent);
          }
          localStorage.setItem(storageKey, JSON.stringify(existingList));
        } catch (e) { }

        // Bersihkan event yang dialokasikan dari list form saat ini
        if (batchClassifyIds.length > 0) {
          const filtered = currentList.filter((e: any, idx: number) => !batchClassifyIds.includes(e.id || `evt-${idx}`));
          try { replace(filtered); } catch (_) { }
          updateFormDowntimeEvents(filtered);
        } else if (editingIndex !== null) {
          try { remove(editingIndex); } catch (_) { }
          const filtered = currentList.filter((_: any, idx: number) => idx !== editingIndex);
          updateFormDowntimeEvents(filtered);
        }

        handleCloseModal();
        setDeferredToast(`Downtime berhasil dialokasikan untuk Panel ${targetPanelNo}. Data akan otomatis dimuat saat Anda menginput Panel ${targetPanelNo}.`);
        setIsTimerRunning(false);
        setTimerStartRef(null);
        setLiveTimerSeconds(0);
        accumulatedSecRef.current = 0;
        setTempDuration(0);
        localStorage.removeItem(activeDowntimeStartKey);
    localStorage.removeItem(activeTimerSourceKey);
        return;
      }

      if (dikerjakanOleh !== "Operator") {
        setIsSavingMechanic(true);
        try {
          if (activeBlock) {
            const unblockTime =
              frozenUnblockTimestamp ||
              (activeBlock.startTime
                ? activeBlock.startTime + tempDuration * 1000
                : Date.now());
            await finalizeMachineBlock({
              problems,
              durationSec: tempDuration,
              unblockTimeMs: unblockTime,
              opName: unblockOperatorName,
              shiftCode: unblockShift || watch("groupId") || "A",
              preserveChecklist: false,
            });
            return;
          }
        } catch (err) {
          console.error("Gagal mengirim downtime khusus:", err);
          alert("Gagal mengirim downtime khusus.");
        }
        setIsSavingMechanic(false);
        return;
      }

      let updatedList = [...currentList];
      if (batchClassifyIds.length > 0) {
        updatedList = currentList.map((e: any, i: number) => {
          const id = e.id || `evt-${i}`;
          if (batchClassifyIds.includes(id)) {
            return {
              ...e,
              pcsKe: pcsKeStr,
              dikerjakanOleh: dikerjakanGabungan,
              problems: problems,
              handoffLogs: activeBlock?.handoffLogs || undefined,
              triggerSource: e.triggerSource || currentTimerSource,
              isResolved: true,
            };
          }
          return e;
        });
        batchClassifyIds.forEach((targetId) => {
          const idx = currentList.findIndex((e: any, i: number) => (e.id || `evt-${i}`) === targetId);
          if (idx !== -1 && idx < fields.length) {
            try { update(idx, updatedList[idx]); } catch (_) { }
          }
        });
      } else if (editingIndex !== null) {
        updatedList[editingIndex] = finalEvent;
        if (editingIndex < fields.length) {
          try { update(editingIndex, finalEvent); } catch (_) { }
        } else {
          try { replace(updatedList); } catch (_) { }
        }
      } else {
        updatedList.push(finalEvent);
        try { append(finalEvent); } catch (_) { }
      }

      updateFormDowntimeEvents(updatedList);
      const hasRemainingUnclassified = updatedList.some(
        (evt: any) => evt.isResolved === false || (!evt.isResolved && (!evt.problems || evt.problems.length === 0))
      );
      handleCloseModal();
      if (onAutoSubmit && !isPanelType && !isEdit && !hasRemainingUnclassified) {
        onAutoSubmit();
      }

      if (activeBlock) {
        localStorage.removeItem(`dji_machine_block_${targetMc}`);
        setActiveBlock(null);
      }

      setIsTimerRunning(false);
      setTimerStartRef(null);
      setLiveTimerSeconds(0);
      accumulatedSecRef.current = 0;
      localStorage.removeItem(activeDowntimeStartKey);
    localStorage.removeItem(activeTimerSourceKey);
      if (unresolvedDowntime) {
        setUnresolvedDowntime(null);
        localStorage.removeItem("dji_unresolved_downtime");
      }
    } catch (err: any) {
      console.error("Error saving downtime event:", err);
      alert("Terjadi kesalahan saat menyimpan downtime: " + (err?.message || err));
    } finally {
      setIsSavingEvent(false);
    }
  };

  const formatTimer = (seconds: number) =>
    formatDurationSmart(seconds, { zeroText: "0 Dtk", includeSeconds: true });

  const formatShiftLabel = (shiftVal: any) => {
    if (!shiftVal) return "A";
    const str = String(shiftVal).trim();
    if (str === "1" || str.toUpperCase() === "A") return "A";
    if (str === "2" || str.toUpperCase() === "B") return "B";
    if (str === "3" || str.toUpperCase() === "C") return "C";
    return str;
  };

  return (
    <div className="flex flex-col gap-3 sm:gap-4 lg:gap-5 w-full self-start">
      {viewMode !== "events_only" && (
        <>
          {/* 1. SEKSI BLOCK MESIN */}
          <div data-tour="block-mesin" className="flex flex-col gap-3 w-full">
            {!activeBlock ? (
              <div
                className={cn(
                  "border-2 rounded-3xl p-5 flex flex-col justify-between transition-colors duration-300",
                  isDark
                    ? "bg-slate-900/95 border-slate-800 text-slate-100 shadow-[0_8px_30px_rgba(0,0,0,0.5)]"
                    : "bg-slate-50 border-slate-200 shadow-xs"
                )}
              >
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={cn(
                        "w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 transition-colors",
                        isDark ? "bg-slate-800 text-slate-300" : "bg-slate-200 text-slate-700"
                      )}
                    >
                      <Lock className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h4
                          className={cn(
                            "text-xs font-black uppercase tracking-wide transition-colors",
                            isDark ? "text-slate-100" : "text-slate-800"
                          )}
                        >
                          Block Mesin
                        </h4>
                        <button
                          type="button"
                          onClick={() => setShowBlockInfo((prev) => !prev)}
                          className={cn(
                            "p-1 rounded-full transition-colors cursor-pointer",
                            isDark ? "text-sky-400 hover:bg-slate-800" : "text-sky-600 hover:bg-sky-100/80"
                          )}
                          title="Klik untuk info Block Mesin"
                        >
                          <Info className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                  <span
                    className={cn(
                      "text-[9px] font-extrabold px-2.5 py-1 rounded-full border shrink-0 self-start sm:self-auto transition-colors",
                      isDark
                        ? "text-slate-300 bg-slate-800 border-slate-700"
                        : "text-slate-700 bg-slate-200 border-slate-300"
                    )}
                  >
                    Mesin Stop
                  </span>
                </div>

                {showBlockInfo && (
                  <div
                    className={cn(
                      "my-2 p-2.5 border rounded-xl text-[10px] font-medium flex items-start gap-2 animate-fadeIn shadow-xs",
                      isDark
                        ? "bg-sky-950/70 border-sky-800 text-sky-200"
                        : "bg-sky-50 border-sky-200/80 text-sky-900"
                    )}
                  >
                    <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                    <p className="leading-relaxed flex-1">
                      Untuk perbaikan berat / mesin mati total lintas shift (tanpa produksi kain)
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowBlockInfo(false)}
                      className={cn(
                        "p-0.5 rounded cursor-pointer",
                        isDark ? "text-sky-400 hover:text-sky-200" : "text-sky-400 hover:text-sky-800"
                      )}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleInitiateBlock}
                  className={cn(
                    "flex items-center justify-center gap-2 w-full h-11 font-black text-xs uppercase tracking-wide rounded-2xl transition-all active:scale-[0.98] cursor-pointer mt-4",
                    isDark
                      ? "bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 shadow-md shadow-slate-950/50"
                      : "bg-slate-800 hover:bg-slate-900 text-white shadow-md shadow-slate-800/20"
                  )}
                >
                  <Lock className="w-4 h-4" /> Block Mesin
                </button>

                {isLocalDev && (
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setSimPasswordInput("");
                        setSimPasswordError(null);
                        setShowSimPasswordModal(true);
                      }}
                      className="inline-flex items-center gap-1 py-1 px-2.5 rounded-lg border border-dashed border-violet-300/80 bg-violet-50/80 hover:bg-violet-100 text-violet-700 font-bold text-[10px] transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap"
                      title="Mode simulasi browser (aman untuk penyuluhan, tidak mengubah database)"
                    >
                      <Zap className="w-3 h-3 shrink-0" />
                      <span>Simulasi</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* Banner Active Block Mesin (Multi Shift) - Minimalist & Sleek */
              <div
                className={cn(
                  "p-3.5 sm:p-4 border rounded-3xl shadow-xs animate-fadeIn space-y-3 transition-colors",
                  isDark
                    ? "bg-slate-900/95 border-slate-800 text-slate-100 shadow-[0_8px_30px_rgba(0,0,0,0.5)]"
                    : "bg-slate-50 border-slate-200"
                )}
              >
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={cn(
                        "w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 shadow-sm mt-0.5 transition-colors",
                        isDark ? "bg-slate-800 text-amber-400" : "bg-slate-800 text-white"
                      )}
                    >
                      <Lock className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h4
                          className={cn(
                            "text-xs font-black uppercase tracking-wide leading-tight transition-colors",
                            isDark ? "text-slate-100" : "text-slate-800"
                          )}
                        >
                          Mesin Diblok
                        </h4>
                        {activeBlock.isAutoBlocked && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 shrink-0">
                            <AlertTriangle className="w-2.5 h-2.5" /> Auto-Block 1 Jam
                          </span>
                        )}
                      </div>
                      <p
                        className={cn(
                          "text-[10px] font-semibold mt-0.5 leading-tight transition-colors",
                          isDark ? "text-slate-400" : "text-slate-500"
                        )}
                      >
                        {activeBlock.startDateStr} • {activeBlock.startTimeStr} • <strong className={isDark ? "text-slate-200" : "text-slate-700"}>{activeBlock.initialReporter}</strong>
                      </p>
                    </div>
                  </div>

                  {/* Dedicated Full-Width Total Stop Bar (Anti-Overlap di Tablet & Mobile) */}
                  <div
                    className={cn(
                      "w-full flex items-center justify-between gap-2 flex-wrap px-3 py-2 rounded-xl border shadow-2xs transition-colors",
                      isDark
                        ? "bg-slate-950/80 border-slate-800 text-slate-100"
                        : "bg-white/90 border-slate-200/80 text-slate-800"
                    )}
                  >
                    <span
                      className={cn(
                        "text-[9px] font-extrabold uppercase tracking-wider shrink-0",
                        isDark ? "text-slate-400" : "text-slate-500"
                      )}
                    >
                      Total Stop
                    </span>
                    <span
                      className={cn(
                        "text-xs sm:text-sm font-black font-mono leading-tight",
                        isDark ? "text-amber-400" : "text-slate-800"
                      )}
                    >
                      {formatTimer(blockLiveSeconds)}
                    </span>
                  </div>
                </div>

                {/* Simulation Banner + Manual Time Advance */}
                {activeBlock.isSimulatedLocal && (
                  <div className="p-2.5 rounded-2xl bg-violet-50 border border-violet-300 text-violet-900 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-extrabold">
                      <span className="inline-flex items-center gap-1 min-w-0">
                        <Zap className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                        <span className="leading-tight">SIMULASI (Aman, Tidak Masuk DB)</span>
                      </span>
                      <span className="font-mono text-[9.5px] bg-violet-200/80 text-violet-900 px-1.5 py-0.5 rounded-md tabular-nums whitespace-nowrap shrink-0">
                        {new Date(Date.now() + simExtraHours * 3600 * 1000).toLocaleString("id-ID", {
                          day: "2-digit",
                          month: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "Asia/Jakarta",
                        })}{" "}
                        WIB
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[1, 4, 8, 24].map((hrs) => (
                        <button
                          key={hrs}
                          type="button"
                          onClick={() => handleAdvanceSimulationHours(hrs)}
                          className="px-2 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white font-black text-[10px] transition-all active:scale-95 cursor-pointer"
                        >
                          +{hrs} Jam
                        </button>
                      ))}
                      <div className="flex items-center gap-1 ml-auto">
                        <input
                          type="number"
                          min={1}
                          max={240}
                          value={simCustomHoursInput}
                          onChange={(e) => setSimCustomHoursInput(e.target.value)}
                          className="w-12 px-1.5 py-1 rounded-lg border border-violet-300 bg-white text-[10px] font-bold text-slate-800 text-center"
                        />
                        <button
                          type="button"
                          onClick={() => handleAdvanceSimulationHours(parseFloat(simCustomHoursInput))}
                          className="px-2 py-1 rounded-lg bg-white hover:bg-violet-100 border border-violet-300 text-violet-800 font-extrabold text-[10px] transition-all active:scale-95 cursor-pointer"
                        >
                          +Jam
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Auto-Block Info Notice */}
                {activeBlock.isAutoBlocked && (
                  <div
                    className={cn(
                      "p-2.5 rounded-2xl border text-[10px] font-medium leading-relaxed flex items-start gap-2 animate-fadeIn",
                      isDark
                        ? "bg-amber-950/40 border-amber-800/80 text-amber-200"
                        : "bg-amber-50 border-amber-200 text-amber-900"
                    )}
                  >
                    <Info className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                    <p className="flex-1">
                      <strong>Auto-Block Aktif:</strong> Tiap shift cukup isi baris shift-nya sendiri di checklist bawah, lalu klik <strong>UNBLOCK MESIN</strong> saat mesin siap jalan lagi.
                    </p>
                  </div>
                )}

                {/* Self-Report Checklist Per Shift */}
                {(() => {
                  const initGrp = getInitialBlockShiftGroup(activeBlock, "A");
                  const effectiveNow = activeBlock.isSimulatedLocal
                    ? Date.now() + simExtraHours * 3600 * 1000
                    : Date.now();
                  const nowRef = Math.max(effectiveNow, (activeBlock.startTime || Date.now()) + 60 * 1000);
                  const segs = getShiftBoundarySegments(activeBlock.startTime, nowRef, initGrp);
                  if (segs.length === 0) return null;
                  const reportsMap: Record<string, MachineBlockShiftReport> = activeBlock.shiftReports || {};
                  const filledCount = segs.filter((s) => Boolean(reportsMap[`${s.shiftDate}::${s.shiftGroup}`])).length;

                  return (
                    <div
                      className={cn(
                        "rounded-2xl p-2.5 border space-y-1.5 transition-colors",
                        isDark ? "bg-slate-950/90 border-slate-800" : "bg-white border-slate-200"
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div
                          className={cn(
                            "flex items-center gap-1.5 text-[9px] font-extrabold uppercase tracking-wider whitespace-nowrap",
                            isDark ? "text-slate-300" : "text-slate-700"
                          )}
                        >
                          <ClipboardList className="w-3 h-3 text-sky-500 shrink-0" />
                          <span>Checklist Shift ({filledCount}/{segs.length})</span>
                        </div>
                        <span className={cn("text-[9px] font-bold whitespace-nowrap", isDark ? "text-slate-400" : "text-slate-500")}>
                          Isi shift sendiri
                        </span>
                      </div>
                      <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar pr-0.5">
                        {segs.map((seg, idx) => {
                          const key = `${seg.shiftDate}::${seg.shiftGroup}`;
                          const rep = reportsMap[key];
                          const isCurrent = idx === segs.length - 1;
                          const shortDate = seg.shiftDate.split("-").reverse().slice(0, 2).join("/");
                          return (
                            <div
                              key={key}
                              className={cn(
                                "px-2.5 py-2 rounded-xl border flex flex-col gap-1.5 text-[10px]",
                                rep
                                  ? isDark
                                    ? "bg-emerald-950/30 border-emerald-800/70 text-emerald-100"
                                    : "bg-emerald-50/70 border-emerald-200 text-slate-800"
                                  : isDark
                                    ? "bg-amber-950/20 border-amber-800/60 text-amber-100"
                                    : "bg-amber-50/70 border-amber-200 text-slate-800"
                              )}
                            >
                              {/* Baris 1: Tanggal & Grup di kiri, tombol aksi di kanan */}
                              <div className="flex items-center justify-between gap-2 min-w-0">
                                <div className="flex items-center gap-1.5 font-extrabold text-[9.5px] min-w-0 flex-wrap">
                                  <span className="tabular-nums whitespace-nowrap shrink-0">{shortDate}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[8.5px] whitespace-nowrap shrink-0">
                                    Grup {seg.shiftGroup}
                                  </span>
                                  {isCurrent && (
                                    <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[8px] whitespace-nowrap shrink-0">
                                      Sekarang
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {isCurrent && rep && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleOpenShiftReportModal(seg, { appendNewActivity: true })
                                      }
                                      className="px-2 py-0.5 rounded-lg text-[9.5px] font-extrabold bg-sky-50 hover:bg-sky-100 text-[#0070bc] border border-sky-200 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                                      title="Tambah kegiatan berikutnya di shift berjalan"
                                    >
                                      + Tambah
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleOpenShiftReportModal(seg)}
                                    className={cn(
                                      "px-2 py-0.5 rounded-lg text-[9.5px] font-extrabold transition-all active:scale-95 cursor-pointer whitespace-nowrap",
                                      rep
                                        ? isDark
                                          ? "bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                                          : "bg-white hover:bg-slate-100 text-slate-700 border border-slate-200"
                                        : "bg-[#0070bc] hover:bg-[#005a99] text-white shadow-xs"
                                    )}
                                  >
                                    {rep ? "Edit" : "+ Isi"}
                                  </button>
                                </div>
                              </div>

                              {/* Baris 2: Operator & status */}
                              <div className="flex items-center gap-1.5 font-extrabold text-[10px] min-w-0">
                                {rep ? (
                                  <>
                                    <span className="text-emerald-700 dark:text-emerald-400 truncate">
                                      {rep.operatorName}
                                    </span>
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[8px] font-black whitespace-nowrap shrink-0">
                                      <CheckCircle2 className="w-2.5 h-2.5" />
                                      Terisi
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-amber-600 dark:text-amber-400 text-[9.5px]">
                                    Belum diisi
                                  </span>
                                )}
                              </div>

                              {/* Baris 3: Rincian kendala / daftar kegiatan */}
                              {rep && (
                                Array.isArray(rep.activities) && rep.activities.length > 1 ? (
                                  <div className="space-y-0.5 min-w-0">
                                    {rep.activities.map((act, aIdx) => (
                                      <p
                                        key={act.id || aIdx}
                                        className={cn(
                                          "text-[9px] font-medium truncate",
                                          isDark ? "text-slate-300" : "text-slate-600"
                                        )}
                                        title={`${formatEpochToWibHm(aIdx === 0 ? seg.startTime : act.startTimeMs)} [${act.kategori}] ${act.detail}`}
                                      >
                                        <span className="font-bold text-slate-500 tabular-nums mr-1">
                                          {formatEpochToWibHm(aIdx === 0 ? seg.startTime : act.startTimeMs)}
                                        </span>
                                        <span className="font-extrabold text-[#0070bc]">[{act.kategori}]</span> {act.detail}
                                      </p>
                                    ))}
                                  </div>
                                ) : (
                                  <p
                                    className={cn(
                                      "text-[9.5px] font-medium truncate",
                                      isDark ? "text-slate-300" : "text-slate-600"
                                    )}
                                    title={`[Kode ${rep.kategori}] ${rep.detail}`}
                                  >
                                    [{rep.kategori}] {rep.detail}
                                  </p>
                                )
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Action Buttons Container */}
                <div className="pt-1.5 space-y-2">
                  <button
                    type="button"
                    onClick={handleUnblockMachine}
                    className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 active:scale-[0.98] cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>UNBLOCK MESIN</span>
                  </button>

                  <div className="flex justify-center pt-0.5">
                    <button
                      type="button"
                      onClick={handleCancelBlock}
                      className={cn(
                        "font-bold text-[11px] transition-all flex items-center gap-1.5 px-3 py-1 rounded-lg cursor-pointer",
                        isDark ? "text-red-400 hover:text-red-300 hover:bg-red-950/40" : "text-red-500 hover:text-red-700 hover:bg-red-50/80"
                      )}
                    >
                      <X className="w-3.5 h-3.5 shrink-0" />
                      <span>Batalkan Block</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 2. CARD DOWNTIME UTAMA (KHUSUS TIMER & KONTROL MESIN) */}
          <div
            data-tour="downtime-timer"
            className={cn(
              "rounded-3xl p-3.5 xl:p-5 border relative overflow-hidden mb-4 transition-colors duration-300",
              isDark
                ? "bg-slate-900/95 border-slate-800 text-slate-100 shadow-[0_8px_30px_rgba(0,0,0,0.5)]"
                : "bg-white border-slate-200 shadow-sm"
            )}
          >
            <div className="flex flex-col gap-2 mb-3.5 xl:mb-4">
              <div className="flex items-center justify-between gap-1.5 flex-nowrap min-w-0">
                <div className="flex items-center gap-1.5 xl:gap-2 shrink-0">
                  <div
                    className={cn(
                      "w-7 h-7 xl:w-10 xl:h-10 rounded-xl flex items-center justify-center shrink-0 border transition-colors",
                      isDark
                        ? "bg-amber-950/60 text-amber-400 border-amber-800/80"
                        : "bg-amber-50 text-amber-600 border-amber-100"
                    )}
                  >
                    <Timer className="w-3.5 h-3.5 xl:w-5 xl:h-5" />
                  </div>
                  <h3
                    className={cn(
                      "text-xs xl:text-sm font-black whitespace-nowrap transition-colors",
                      isDark ? "text-slate-100" : "text-slate-800"
                    )}
                  >
                    Downtime
                  </h3>
                </div>
                <div className="text-right shrink-0 whitespace-nowrap">
                  <span className={cn("text-[10px] xl:text-xs font-bold", isDark ? "text-slate-400" : "text-slate-400")}>Total: </span>
                  <span className={cn("text-[11px] xl:text-sm font-black font-mono", isDark ? "text-amber-400" : "text-amber-600")}>
                    {formatTimer((watch("downtimeEvents") || fields || []).reduce((acc: number, curr: any) => acc + (curr.durasiDetik || 0), 0))}
                  </span>
                </div>
              </div>

              {isTimerRunning && !(currentTimerSource === "ESP32_WiFi" || currentTimerSource?.includes("ESP32")) && (
                <div className="flex justify-start pt-1">
                  <button
                    type="button"
                    onClick={handleCancelTimer}
                    className="text-red-500 hover:text-red-700 hover:bg-red-50 font-bold text-[11px] transition-all flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-red-200/80 cursor-pointer animate-fadeIn shadow-sm"
                  >
                    <X className="w-3.5 h-3.5 shrink-0" />
                    <span>Batalkan Timer</span>
                  </button>
                </div>
              )}
            </div>

            {/* Banner Notifikasi Alokasi Downtime Panel */}
            {deferredToast && (
              <div
                className={cn(
                  "p-3 border rounded-2xl mb-4 flex items-center justify-between gap-2 text-xs font-bold animate-fadeIn shadow-xs",
                  isDark
                    ? "bg-sky-950/60 border-sky-800 text-sky-200"
                    : "bg-sky-50 border-sky-200 text-sky-900"
                )}
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-sky-500 shrink-0" />
                  <span>{deferredToast}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setDeferredToast(null)}
                  className="p-1 text-sky-400 hover:text-sky-200 rounded-lg cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Banner Masalah Lanjut Shift (jika ada) */}
            {unresolvedDowntime && !isTimerRunning && !isEdit && (
              <div
                className={cn(
                  "p-4 border rounded-2xl mb-4 flex flex-col gap-3 animate-fadeIn",
                  isDark
                    ? "bg-yellow-950/50 border-yellow-800"
                    : "bg-yellow-50 border-yellow-200"
                )}
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-5 h-5 text-yellow-500 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <h4 className={cn("text-xs font-black uppercase", isDark ? "text-yellow-300" : "text-yellow-800")}>Terdapat Masalah Tertunda</h4>
                    <p className={cn("text-[10px] font-medium leading-relaxed mt-0.5", isDark ? "text-yellow-400/90" : "text-yellow-700")}>
                      Shift sebelumnya meninggalkan catatan masalah yang belum selesai.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleStartTimer}
                  className="flex items-center justify-center gap-2 w-full h-10 bg-yellow-500 hover:bg-yellow-600 text-white font-bold text-xs uppercase tracking-wide rounded-xl transition-all shadow-sm"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Mulai Lanjutkan Perbaikan
                </button>
              </div>
            )}

            <div
              className={cn(
                "p-4 border rounded-2xl w-full transition-colors",
                isDark ? "bg-slate-950/80 border-slate-800" : "bg-amber-50 border-amber-100"
              )}
            >
              {isEdit ? (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={handleOpenModal}
                    className="flex items-center justify-center gap-2 w-full h-12 bg-amber-500 hover:bg-amber-600 text-white font-black text-xs uppercase tracking-wide rounded-xl transition-all shadow-md shadow-amber-500/20 active:scale-[0.98] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Tambah Masalah / Downtime
                  </button>
                </div>
              ) : !isTimerRunning ? (
                <div className="flex flex-col gap-2">
                  {tempDuration > 0 && (editingIndex !== null || batchClassifyIds.length > 0) ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowModal(true)}
                        className="flex items-center justify-center gap-2 w-full h-12 bg-amber-500 hover:bg-amber-600 text-white font-black text-xs uppercase tracking-wide rounded-xl transition-all shadow-md shadow-amber-500/20 active:scale-[0.98] cursor-pointer"
                      >
                        <AlertTriangle className="w-4 h-4 fill-current" />
                        <span>Lanjutkan Simpan Downtime ({formatTimer(tempDuration)})</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelTimer}
                        className={cn(
                          "font-bold text-[11px] transition-all flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg border cursor-pointer",
                          isDark
                            ? "text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 border-rose-900/60"
                            : "text-rose-500 hover:text-rose-700 hover:bg-rose-50 border-rose-200/80"
                        )}
                      >
                        <X className="w-3.5 h-3.5 shrink-0" />
                        <span>Hapus Hitungan ({formatTimer(tempDuration)})</span>
                      </button>
                    </>
                  ) : isWifiConnected ? (
                    <div className="flex flex-col gap-2.5">
                      <div
                        className={cn(
                          "flex flex-col items-center justify-center p-2.5 border rounded-2xl text-center gap-1 transition-colors",
                          isDark
                            ? "bg-emerald-950/40 border-emerald-800/80 text-emerald-300"
                            : "bg-emerald-50 border-emerald-200/80 text-emerald-700"
                        )}
                      >
                        <div className="flex items-center gap-1.5 font-extrabold text-[11px] sm:text-xs whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          <span>ESP32 Terhubung</span>
                        </div>
                        <p
                          className={cn(
                            "text-[10px] font-medium leading-snug",
                            isDark ? "text-emerald-400/90" : "text-emerald-600/90"
                          )}
                        >
                          Sensor standby • Gunakan Mulai Manual jika perlu.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleStartTimer}
                        className="flex items-center justify-center gap-2 w-full h-11 bg-amber-500 hover:bg-amber-600 text-white font-black text-xs uppercase tracking-wide rounded-xl transition-all shadow-md shadow-amber-500/20 active:scale-[0.98] cursor-pointer"
                      >
                        <AlertTriangle className="w-4 h-4 fill-current" />
                        Mulai Manual
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStartTimer}
                      className="flex items-center justify-center gap-2 w-full h-12 bg-amber-500 hover:bg-amber-600 text-white font-black text-xs uppercase tracking-wide rounded-xl transition-all shadow-md shadow-amber-500/20 active:scale-[0.98] cursor-pointer"
                    >
                      <AlertTriangle className="w-4 h-4 fill-current" />
                      Mulai Manual
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div
                    className={cn(
                      "w-full rounded-2xl h-14 flex items-center justify-center border-2 transition-colors",
                      isDark ? "bg-slate-950 border-amber-500/60" : "bg-white border-amber-200"
                    )}
                  >
                    <span className="text-lg sm:text-xl font-black text-amber-500 font-mono tracking-tight animate-pulse">
                      {formatTimer(liveTimerSeconds)}
                    </span>
                  </div>

                  {/* Early Warning Banner (>= 30 Menit) */}
                  {liveTimerSeconds >= AUTO_BLOCK_WARNING_SEC && (
                    <div
                      className={cn(
                        "p-2.5 rounded-2xl border text-[10px] leading-relaxed font-semibold flex items-start gap-2 animate-pulse",
                        isDark
                          ? "bg-amber-950/60 border-amber-700 text-amber-200"
                          : "bg-amber-50 border-amber-300 text-amber-900"
                      )}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                      <div className="flex-1">
                        <span className="font-extrabold block">
                          Peringatan: Mesin Berhenti {formatDurationSmart(liveTimerSeconds)}
                        </span>
                        <span className="block mt-0.5 font-medium">
                          Jika perbaikan berlangsung lama, Anda dapat menggunakan tombol <strong>Block Mesin</strong> di atas. Sistem akan otomatis memblokir mesin &amp; mencatat draft pada menit ke-60.
                        </span>
                      </div>
                    </div>
                  )}
                  {currentTimerSource === "ESP32_WiFi" || currentTimerSource?.includes("ESP32") ? (
                    <div className="flex flex-col gap-2">
                      <div
                        className={cn(
                          "flex flex-col items-center justify-center p-3 rounded-2xl text-center gap-1 border transition-colors",
                          isDark
                            ? "bg-amber-950/50 border-amber-800 text-amber-200"
                            : "bg-amber-100/90 border-amber-300 text-amber-900"
                        )}
                      >
                        <div className="flex items-center gap-1.5 font-extrabold text-xs">
                          <RefreshCw className={cn("w-3.5 h-3.5 animate-spin", isDark ? "text-amber-400" : "text-amber-700")} />
                          <span>Sensor ESP32 Berjalan</span>
                        </div>
                        <p className={cn("text-[10px] font-medium leading-tight", isDark ? "text-amber-200/80" : "text-amber-800")}>
                          Timer akan berhenti &amp; membuka form secara otomatis saat mesin nyala kembali.
                        </p>
                      </div>
                      <div className="flex flex-col xl:flex-row items-stretch xl:items-center gap-2">
                        <button
                          type="button"
                          onClick={handleStopTimer}
                          className="w-full xl:flex-1 h-11 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] cursor-pointer whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                          <span>Stop &amp; Simpan</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelTimer}
                          className={cn(
                            "w-full xl:w-auto px-3 h-9 xl:h-11 font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer whitespace-nowrap shrink-0 border",
                            isDark
                              ? "bg-rose-950/60 hover:bg-rose-900/70 text-rose-300 border-rose-800/80"
                              : "bg-rose-50 hover:bg-rose-100 text-rose-600 border-rose-200"
                          )}
                          title="Batalkan timer dan reset ke 0"
                        >
                          <X className="w-3.5 h-3.5 shrink-0" />
                          <span>Batalkan</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStopTimer}
                      className="flex items-center justify-center gap-2 w-full h-14 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white font-black text-sm uppercase tracking-wide rounded-2xl transition-all shadow-md shadow-emerald-500/20 active:scale-[0.98] cursor-pointer"
                    >
                      <Play className="w-5 h-5 fill-current" />
                      Stop & Simpan
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* 3. CARD ANTREAN & RIWAYAT KENDALA MESIN (SATUAN CARD MANDIRI) */}
      {viewMode !== "timer_only" && (fields.length > 0 || (() => {
        const currentList = watch("downtimeEvents") || fields || [];
        return currentList.some((evt: any) => evt.isResolved === false || (!evt.isResolved && (!evt.problems || evt.problems.length === 0)));
      })()) && (
          <div
            className={cn(
              "rounded-2xl p-3.5 sm:p-4 shadow-sm border mb-4 relative overflow-hidden animate-fadeIn transition-colors duration-300",
              isDark
                ? "bg-slate-900/95 border-slate-800 text-slate-100 shadow-[0_8px_30px_rgba(0,0,0,0.5)]"
                : "bg-white border-slate-200 text-slate-800"
            )}
          >
            <div className={viewMode === "events_only" ? "grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 items-start" : "flex flex-col gap-4"}>
              {/* SECTION A: ANTREAN EVENT BELUM DIKLASIFIKASI */}
              {(() => {
                const currentList = watch("downtimeEvents") || fields || [];
                const unclassifiedItems = currentList
                  .map((evt: any, index: number) => {
                    const isPending = evt.isResolved === false || (!evt.isResolved && (!evt.problems || evt.problems.length === 0));
                    return { evt, index, id: evt.id || `evt-${index}`, isPending };
                  })
                  .filter((item: any) => item.isPending);

                if (unclassifiedItems.length === 0) return null;

                const isAllSelected = unclassifiedItems.length > 0 && unclassifiedItems.every((item: any) => selectedUnclassifiedIds.includes(item.id));
                const hasResolvedEvents = currentList.some((evt: any) => evt.isResolved !== false && (evt.isResolved || (evt.problems && evt.problems.length > 0)));

                const sectionAClass = viewMode === "events_only"
                  ? (hasResolvedEvents ? (isDark ? "border-b sm:border-b-0 sm:border-r border-slate-800 pb-3 sm:pb-0 sm:pr-3 min-w-0" : "border-b sm:border-b-0 sm:border-r border-amber-100 pb-3 sm:pb-0 sm:pr-3 min-w-0") : "sm:col-span-2")
                  : (hasResolvedEvents ? (isDark ? "pb-3 border-b border-slate-800" : "pb-3 border-b border-amber-100") : "");

                return (
                  <div className={sectionAClass}>
                    {/* Concise Header Bar */}
                    <div className="flex items-center justify-between gap-1.5 mb-2.5 min-w-0 flex-wrap">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="w-2 h-2 rounded-full bg-amber-500 animate-ping shrink-0" />
                        <h4
                          className={cn(
                            "text-xs font-black uppercase tracking-wider whitespace-nowrap",
                            isDark ? "text-amber-400" : "text-amber-950"
                          )}
                        >
                          ANTREAN
                        </h4>
                        <span className="bg-amber-500 text-white text-[9px] font-black px-2 py-0.5 rounded-full shadow-2xs whitespace-nowrap">
                          {unclassifiedItems.length} Event
                        </span>
                      </div>

                      <label
                        className={cn(
                          "flex items-center gap-1 cursor-pointer px-2 py-1 rounded-lg border text-[10px] font-extrabold shadow-2xs transition-all select-none shrink-0",
                          isDark
                            ? "bg-slate-800 hover:bg-slate-700 border-slate-700 text-amber-300"
                            : "bg-amber-50 hover:bg-amber-100 border-amber-300/80 text-amber-950"
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={isAllSelected}
                          onChange={handleToggleSelectAllUnclassified}
                          className="w-3.5 h-3.5 rounded text-amber-600 focus:ring-amber-500 cursor-pointer"
                        />
                        <span>Pilih Semua</span>
                      </label>
                    </div>

                    {/* Batch Action Bar */}
                    {selectedUnclassifiedIds.length > 0 && (
                      <div
                        className={cn(
                          "flex flex-col border rounded-2xl p-2 mb-2.5 gap-1.5 animate-fadeIn min-w-0",
                          isDark
                            ? "bg-amber-950/50 border-amber-800 text-amber-200"
                            : "bg-amber-100/90 border-amber-300 text-amber-950"
                        )}
                      >
                        <span
                          className={cn(
                            "text-[10px] font-black flex items-center gap-1",
                            isDark ? "text-amber-300" : "text-amber-950"
                          )}
                        >
                          <Pin className="w-3 h-3 text-amber-500 shrink-0" />
                          <span>Terpilih {selectedUnclassifiedIds.length} dari {unclassifiedItems.length} Event</span>
                        </span>
                        <div className="flex flex-col gap-1 w-full">
                          <button
                            type="button"
                            onClick={handleBatchResolveSensorGlitch}
                            className={cn(
                              "w-full py-1.5 px-2 text-[10px] font-black border rounded transition-all shadow-2xs cursor-pointer active:scale-95 text-center flex items-center justify-center gap-1",
                              isDark
                                ? "text-white bg-emerald-700 hover:bg-emerald-600 border-emerald-600 shadow-xs"
                                : "text-emerald-800 bg-emerald-100 hover:bg-emerald-200 border-emerald-300"
                            )}
                            title="Tandai semua event terpilih sebagai Gagal Cacat"
                          >
                            <CheckCircle2 className={cn("w-3.5 h-3.5 shrink-0", isDark ? "text-emerald-200" : "text-emerald-600")} />
                            <span>Semua Gagal Cacat</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleOpenBatchClassifyModal}
                            className="w-full py-1.5 px-2 text-[10px] font-black text-white bg-sky-500 hover:bg-sky-600 border border-sky-600 rounded transition-all shadow-md shadow-sky-500/20 cursor-pointer active:scale-95 text-center flex items-center justify-center gap-1"
                            title="Isi detail kendala/cacat untuk semua event terpilih"
                          >
                            <span>Klasifikasi Sekaligus ({selectedUnclassifiedIds.length})</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Event Items List */}
                    <div className="flex flex-col gap-2 max-h-[250px] overflow-y-auto pr-1 custom-scrollbar min-w-0">
                      {unclassifiedItems.map(({ evt: event, index, id: eventId }: { evt: any; index: number; id: string }) => {
                        const isSelected = selectedUnclassifiedIds.includes(eventId);

                        return (
                          <div
                            key={`unclass-${eventId}-${index}`}
                            className={cn(
                              "flex flex-col p-2 border rounded-xl gap-1.5 transition-all min-w-0",
                              isSelected
                                ? isDark
                                  ? "bg-amber-950/70 border-amber-500 ring-2 ring-amber-500/50 shadow-xs"
                                  : "bg-amber-100/90 border-amber-400 ring-2 ring-amber-300/60 shadow-xs"
                                : isDark
                                  ? "bg-slate-900 border-slate-700/90 hover:bg-slate-850 hover:border-slate-600 shadow-2xs"
                                  : "bg-amber-50/50 border-amber-200/90 hover:bg-amber-100/50 shadow-2xs"
                            )}
                          >
                            {/* Row 1: Checkbox + Duration + Time */}
                            <div className="flex items-center gap-1.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => handleToggleSelectUnclassified(eventId)}
                                className="w-3.5 h-3.5 rounded text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0"
                              />
                              <span
                                className={cn(
                                  "text-[10px] font-mono font-black px-1.5 py-0.5 rounded border shadow-2xs",
                                  isDark
                                    ? "text-amber-200 bg-amber-950 border-amber-600/80"
                                    : "text-amber-950 bg-amber-100/90 border-amber-300/80"
                                )}
                              >
                                {formatTimer(event.durasiDetik)}
                              </span>
                              {event.stopStartTime && (
                                <span className={cn("text-[10px] font-bold truncate", isDark ? "text-slate-200" : "text-slate-600")}>
                                  • Jam {event.stopStartTime}
                                </span>
                              )}
                            </div>

                            {/* Row 2: Action Buttons */}
                            <div className="flex items-center gap-1.5 w-full pt-0.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleResolveSensorGlitch(index);
                                }}
                                className={cn(
                                  "flex-1 py-1 px-1.5 text-[10px] font-black border rounded transition-all flex items-center justify-center gap-1 shadow-2xs cursor-pointer active:scale-95 text-center whitespace-nowrap",
                                  isDark
                                    ? "text-white bg-emerald-700 hover:bg-emerald-600 border-emerald-600 shadow-emerald-950/40"
                                    : "text-emerald-800 bg-emerald-100/80 hover:bg-emerald-200/90 border-emerald-300/80"
                                )}
                                title="Tandai sebagai false alarm (gagal cacat)"
                              >
                                <CheckCircle2 className={cn("w-3 h-3 shrink-0", isDark ? "text-emerald-200" : "text-emerald-600")} />
                                <span>Gagal Cacat</span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenClassifyModal(index);
                                }}
                                className={cn(
                                  "flex-1 py-1 px-1.5 text-[10px] font-black text-white border rounded transition-all flex items-center justify-center gap-1 shadow-xs cursor-pointer active:scale-95 text-center whitespace-nowrap",
                                  isDark
                                    ? "bg-amber-600 hover:bg-amber-500 border-amber-700 shadow-amber-950/40"
                                    : "bg-amber-500 hover:bg-amber-600 border-amber-600"
                                )}
                                title="Isi detail kendala/cacat kain"
                              >
                                <span>+ Klasifikasi</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* SECTION B: RIWAYAT KENDALA MESIN (YANG SUDAH DIKLASIFIKASI) */}
              {(() => {
                const currentList = watch("downtimeEvents") || fields || [];
                const resolvedEvents = currentList.filter((evt: any) => evt.isResolved !== false && (evt.isResolved || (evt.problems && evt.problems.length > 0)));
                if (resolvedEvents.length === 0) return null;

                const hasPending = currentList.some((evt: any) => evt.isResolved === false || (!evt.isResolved && (!evt.problems || evt.problems.length === 0)));

                return (
                  <div className={viewMode === "events_only" ? (hasPending ? "" : "sm:col-span-2") : ""}>
                    <div className="flex items-center justify-between mb-2.5 min-w-0">
                      <h4
                        className={cn(
                          "text-xs font-black uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap",
                          isDark ? "text-slate-200" : "text-slate-700"
                        )}
                      >
                        <span>RIWAYAT BERHENTI:</span>
                      </h4>
                      <span
                        className={cn(
                          "text-[9px] px-2.5 py-0.5 rounded-full border uppercase tracking-wider font-extrabold whitespace-nowrap",
                          isDark
                            ? "bg-slate-800 text-slate-300 border-slate-700"
                            : "bg-slate-100/80 text-slate-700 border-slate-200"
                        )}
                      >
                        {resolvedEvents.length} KEJADIAN
                      </span>
                    </div>

                    <div className="flex flex-col gap-2 max-h-[250px] overflow-y-auto pr-1 custom-scrollbar">
                      {currentList.map((event: any, index: number) => {
                        const isResolved = event.isResolved !== false && (event.isResolved || (event.problems && event.problems.length > 0));
                        if (!isResolved) return null;

                        return (
                          <div
                            key={`resolved-${event.id || 'evt'}-${index}`}
                            className={cn(
                              "flex flex-row items-start justify-between p-2.5 border rounded-xl gap-2 shadow-2xs transition-colors",
                              isDark
                                ? "bg-slate-950/60 border-slate-800 text-slate-200"
                                : "bg-slate-50 border-slate-200/80 text-slate-800"
                            )}
                          >
                            <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={cn(
                                    "text-[10px] font-bold px-1.5 py-0.5 rounded border shadow-xs font-mono",
                                    isDark
                                      ? "text-slate-100 bg-slate-800 border-slate-700"
                                      : "text-slate-800 bg-white border-slate-200"
                                  )}
                                >
                                  {formatTimer(event.durasiDetik)}
                                </span>
                                {(() => {
                                  const meterStr = event.meter || (event.problems && event.problems.length > 0 ? event.problems[0]?.meter : null);

                                  if (!event.pcsKe || event.pcsKe === "Semua") {
                                    if (meterStr) {
                                      return (
                                        <span className="text-[9px] font-extrabold text-sky-600 bg-sky-50 border border-sky-100/80 px-1.5 py-0.5 rounded">
                                          {meterStr.includes("PCS") ? meterStr : `Meter: ${meterStr}`}
                                        </span>
                                      );
                                    }
                                    return null;
                                  }
                                  const pcsArray = Array.isArray(event.pcsKe)
                                    ? event.pcsKe.map((s: any) => String(s).trim())
                                    : String(event.pcsKe || "").split(",").map((s: string) => s.trim());
                                  const meterMap: Record<string, string> = {};
                                  if (meterStr) {
                                    if (meterStr.includes("PCS")) {
                                      meterStr.split(",").forEach((m: string) => {
                                        const match = m.match(/PCS (\d+):\s*(.+)/);
                                        if (match) {
                                          meterMap[match[1]] = match[2];
                                        }
                                      });
                                    } else {
                                      pcsArray.forEach((pcs: string) => {
                                        meterMap[pcs] = meterStr;
                                      });
                                    }
                                  }
                                  return pcsArray.map((pcs: string) => (
                                    <span key={pcs} className="text-[9px] font-extrabold text-sky-600 bg-sky-50 border border-sky-100/80 px-1.5 py-0.5 rounded">
                                      PCS {pcs} {meterMap[pcs] ? `(${meterMap[pcs]}m)` : ""}
                                    </span>
                                  ));
                                })()}

                                {event.dikerjakanOleh && (() => {
                                  const isSpecial = event.dikerjakanOleh.includes('Mekanik') ||
                                    event.dikerjakanOleh.includes('Teknisi') ||
                                    event.dikerjakanOleh.includes('Perbaikan Khusus');
                                  const cleanName = event.dikerjakanOleh.replace(/^Operator\s*/i, "").replace(/^\((.*)\)$/, "$1").trim();
                                  return (
                                    <span className={`inline-flex text-[9px] font-extrabold px-1.5 py-0.5 rounded shadow-xs border ${isSpecial ? 'bg-fuchsia-600 text-white border-fuchsia-700' : 'bg-indigo-600 text-white border-indigo-700'
                                      }`}>
                                      {cleanName}
                                    </span>
                                  );
                                })()}

                                {event.isSubmitted && (
                                  <span className="flex items-center gap-1 text-[9px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                    <CheckCircle2 className="w-3 h-3" />
                                    Terkirim
                                  </span>
                                )}
                              </div>

                              {/* Handle backward compatibility for old data struct */}
                              {event.kategori && typeof event.kategori === "string" && (
                                <div className="text-[11px] text-slate-650 pl-0.5 leading-relaxed break-words">
                                  <span className="font-black text-slate-800">{event.kategori}:</span> {event.detail}
                                  {event.blok && (
                                    <span className="inline-flex font-bold text-sky-700 bg-sky-50/50 px-1 py-0.5 rounded items-center gap-0.5 text-[9px] ml-1.5 border border-sky-100/60">
                                      <Box className="w-2.5 h-2.5" /> Blok {event.blok}
                                    </span>
                                  )}
                                </div>
                              )}

                              {/* Handle array-based problems struct */}
                              {event.problems && event.problems.map((prob: any, pIdx: number) => {
                                const codeLabel = `${prob.kategori}:`;
                                const detailStr = Array.isArray(prob.details) ? prob.details.join(", ") : (prob.details || "");

                                return (
                                  <div
                                    key={pIdx}
                                    className={cn(
                                      "pl-2 border-l-2 ml-0.5 my-1 text-[11px] leading-relaxed break-words",
                                      isDark
                                        ? "border-slate-700 text-slate-200"
                                        : "border-slate-200/90 text-slate-800"
                                    )}
                                  >
                                    {prob.pcsKe && prob.pcsKe !== "Semua" && (
                                      <span
                                        className={cn(
                                          "inline-flex font-black px-1.5 py-0.5 rounded text-[9px] mr-1.5 border shadow-2xs",
                                          isDark
                                            ? "text-sky-300 bg-sky-950/80 border-sky-800/80"
                                            : "text-sky-800 bg-sky-100/90 border-sky-200/70"
                                        )}
                                      >
                                        PCS {prob.pcsKe}
                                      </span>
                                    )}
                                    <span className={cn("font-black mr-1", isDark ? "text-white" : "text-slate-900")}>{codeLabel}</span>
                                    <span className={cn("font-medium", isDark ? "text-slate-300" : "text-slate-700")}>{detailStr}</span>
                                    {prob.blok && (
                                      <span
                                        className={cn(
                                          "inline-flex font-bold px-1 py-0.5 rounded items-center gap-0.5 text-[9px] ml-1.5 border",
                                          isDark
                                            ? "text-sky-300 bg-sky-950/60 border-sky-800/60"
                                            : "text-sky-700 bg-sky-50/50 border-sky-100/60"
                                        )}
                                      >
                                        <Box className="w-2.5 h-2.5" /> Blok {prob.blok}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>

                            {event.triggerSource === "ESP32_WiFi" || event.triggerSource?.includes("ESP32") ? (
                              <div
                                className="p-1.5 text-slate-400 bg-slate-100 rounded-lg shrink-0 self-start cursor-not-allowed border border-slate-200"
                                title="Data downtime otomatis dari sensor ESP32 tidak dapat dihapus"
                              >
                                <Lock className="w-3.5 h-3.5 text-slate-500" />
                              </div>
                            ) : !isKepalaShiftOrAdmin ? (
                              <div
                                className="p-1.5 text-slate-400 bg-slate-100/70 rounded-lg shrink-0 self-start cursor-not-allowed border border-slate-200/80"
                                title="Hanya Kepala Shift / Admin yang berwenang menghapus riwayat berhenti/cacat"
                              >
                                <Lock className="w-3.5 h-3.5 text-slate-400" />
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  remove(index);
                                  if (setValue) {
                                    const currentEvents = watch("downtimeEvents") || [];
                                    const updated = currentEvents.filter((_: any, i: number) => i !== index);
                                    const sum = updated.reduce((acc: number, curr: any) => acc + (curr.durasiDetik || 0), 0);
                                    setValue("totalDowntime", String(sum), { shouldDirty: true, shouldValidate: true });
                                  }
                                }}
                                className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors shrink-0 self-start cursor-pointer"
                                title="Hapus Downtime Manual (Khusus Kepala Shift / Admin)"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        )}

      {/* Modal Input Masalah */}
      {showModal && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              handleCloseModal();
            }
          }}
        >
          <div className="bg-white rounded-3xl w-full max-w-lg sm:max-w-xl md:max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] sm:max-h-[90vh]">
            {/* Top Bar Simulasi ESP32 di Dalam Modal (Disembunyikan, ubah false ke true jika ingin mengaktifkan kembali) */}
            {false && (
              <div className="bg-purple-950 text-white px-3.5 py-2 flex items-center justify-between gap-2 border-b border-purple-800 text-xs shrink-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-purple-400 animate-ping shrink-0" />
                  <span className="text-[10px] font-black uppercase tracking-wider truncate text-purple-200">Simulasi ESP32:</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isSimulationMode) toggleSimulationMode(true);
                      const mc = watch("nomorMc") || "";
                      const isM2 = mc.endsWith("11") || mc.includes("M2");
                      const src = "ESP32_WiFi";
                      if (isM2) triggerM2Start(src);
                      else triggerM1Start(src);
                    }}
                    className="py-1 px-2.5 bg-rose-500 hover:bg-rose-600 text-white text-[10px] font-extrabold rounded-lg transition-all shadow-xs cursor-pointer active:scale-95 flex items-center gap-1 whitespace-nowrap"
                    title="Simulasikan mesin terhenti kembali saat modal masih terbuka"
                  >
                    <Square className="w-3 h-3 fill-current shrink-0" />
                    <span>Simulasi Stop Mesin</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const mc = watch("nomorMc") || "";
                      const isM2 = mc.endsWith("11") || mc.includes("M2");
                      const src = "ESP32_WiFi";
                      if (isM2) triggerM2Stop(src);
                      else triggerM1Stop(src);
                    }}
                    className="py-1 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold rounded-lg transition-all shadow-xs cursor-pointer active:scale-95 flex items-center gap-1 whitespace-nowrap"
                    title="Simulasikan mesin menyala kembali"
                  >
                    <Play className="w-3 h-3 fill-current shrink-0" />
                    <span>Simulasi Nyala Mesin</span>
                  </button>
                </div>
              </div>
            )}

            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/90">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-orange-100 text-orange-600 rounded-2xl flex items-center justify-center shrink-0 shadow-xs">
                  <Timer className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                    <h3 className="font-black text-slate-800 text-sm sm:text-base">
                      {isUnblockingBlock
                        ? "Penyelesaian Perbaikan (Unblock Mesin)"
                        : batchClassifyIds.length > 0
                          ? `Klasifikasi Sekaligus (${batchClassifyIds.length} Event)`
                          : "Simpan Downtime"}
                    </h3>
                    {(() => {
                      const days = Math.floor(tempDuration / 86400);
                      const hours = Math.floor((tempDuration % 86400) / 3600);
                      const mins = Math.floor((tempDuration % 3600) / 60);
                      const secs = tempDuration % 60;
                      return (
                        <div
                          className="flex items-center flex-wrap gap-1.5 px-2.5 py-1 bg-white border border-orange-200/90 rounded-xl shadow-2xs hover:bg-orange-50 transition-colors"
                          title="Ketuk angka untuk mengubah durasi secara manual"
                        >
                          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                            {batchClassifyIds.length > 0 ? "Total Durasi:" : "Durasi:"}
                          </span>
                          <div className="flex items-center flex-wrap gap-1 font-mono font-black text-xs sm:text-sm text-orange-600 bg-orange-100/50 px-2 py-0.5 rounded-lg border border-orange-200/50">
                            {days > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <input
                                  type="number"
                                  min="0"
                                  className="w-7 text-center bg-transparent outline-none p-0 m-0 border-none focus:ring-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none font-mono font-black cursor-pointer hover:bg-orange-200/50 rounded transition-colors"
                                  value={days}
                                  onChange={(e) => {
                                    const val = e.target.value === "" ? 0 : Math.max(0, parseInt(e.target.value, 10) || 0);
                                    setTempDuration(val * 86400 + hours * 3600 + mins * 60 + secs);
                                  }}
                                />
                                <span className="text-[10px] font-sans font-bold text-orange-500">Hari</span>
                              </span>
                            )}
                            {(days > 0 || hours > 0) && (
                              <span className="inline-flex items-center gap-0.5">
                                <input
                                  type="number"
                                  min="0"
                                  className="w-7 text-center bg-transparent outline-none p-0 m-0 border-none focus:ring-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none font-mono font-black cursor-pointer hover:bg-orange-200/50 rounded transition-colors"
                                  value={hours}
                                  onChange={(e) => {
                                    const val = e.target.value === "" ? 0 : Math.max(0, parseInt(e.target.value, 10) || 0);
                                    setTempDuration(days * 86400 + val * 3600 + mins * 60 + secs);
                                  }}
                                />
                                <span className="text-[10px] font-sans font-bold text-orange-500">Jam</span>
                              </span>
                            )}
                            <span className="inline-flex items-center gap-0.5">
                              <input
                                type="number"
                                min="0"
                                className="w-7 text-center bg-transparent outline-none p-0 m-0 border-none focus:ring-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none font-mono font-black cursor-pointer hover:bg-orange-200/50 rounded transition-colors"
                                value={mins}
                                onChange={(e) => {
                                  const val = e.target.value === "" ? 0 : Math.max(0, parseInt(e.target.value, 10) || 0);
                                  setTempDuration(days * 86400 + hours * 3600 + val * 60 + secs);
                                }}
                              />
                              <span className="text-[10px] font-sans font-bold text-orange-500">Mnt</span>
                            </span>
                            <span className="inline-flex items-center gap-0.5">
                              <input
                                type="number"
                                min="0"
                                max="59"
                                className="w-7 text-center bg-transparent outline-none p-0 m-0 border-none focus:ring-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none font-mono font-black cursor-pointer hover:bg-orange-200/50 rounded transition-colors"
                                value={secs}
                                onChange={(e) => {
                                  const val = e.target.value === "" ? 0 : Math.max(0, Math.min(59, parseInt(e.target.value, 10) || 0));
                                  setTempDuration(days * 86400 + hours * 3600 + mins * 60 + val);
                                }}
                              />
                              <span className="text-[10px] font-sans font-bold text-orange-500">Dtk</span>
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseModal}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/80 rounded-xl transition-colors cursor-pointer shrink-0 ml-2"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto custom-scrollbar flex-1 space-y-4 sm:space-y-5">
              {/* Notifikasi khusus Unblock jika dari Auto-Block */}
              {isUnblockingBlock && activeBlock?.isAutoBlocked && (
                <div className="p-3 bg-amber-50 border border-amber-200/90 rounded-2xl text-xs text-amber-950 font-medium flex items-start gap-2.5 animate-fadeIn">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-black text-amber-900 block">Klasifikasi Kerusakan Lapangan</span>
                    <p className="text-[10px] text-amber-800 leading-snug mt-0.5">
                      Mesin sebelumnya diblokir otomatis oleh sistem (&gt; 1 jam). Silakan pilih kategori dan detail kerusakan aktual yang telah ditangani teknisi. Laporan draft di sistem akan diperbarui secara otomatis tanpa duplikasi data.
                    </p>
                  </div>
                </div>
              )}

              {/* Konfirmasi Petugas & Shift Penyelesai saat Unblock */}
              {isUnblockingBlock && (
                <div className="p-3 sm:p-3.5 bg-slate-50 dark:bg-slate-800/80 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2.5 animate-fadeIn shadow-2xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      Petugas Penyelesai (Unblock Mesin)
                    </label>
                    <span className="text-[9.5px] font-extrabold px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 border border-sky-300 dark:border-sky-800">
                      Shift {unblockShift} ({getShiftName(Date.now())})
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 block mb-1">Nama Operator Aktif:</span>
                      <select
                        value={unblockOperatorName}
                        onChange={(e) => {
                          const newName = e.target.value;
                          setUnblockOperatorName(newName);
                          const found = resolvedAllOperators.find((o) => o.name === newName);
                          if (found && setValue) {
                            setValue("operatorId", String(found.id), { shouldDirty: true });
                          }
                        }}
                        className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer"
                      >
                        <option value="">-- Pilih Operator Grup {unblockShift} --</option>
                        {resolvedAllOperators
                          .filter((op) => !op.shift || op.shift === unblockShift)
                          .map((op) => (
                            <option key={op.id} value={op.name}>
                              {op.name} {op.name === currentOperatorName ? "(Sedang Aktif)" : ""}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 block mb-1">Shift Kerja:</span>
                      <select
                        value={unblockShift}
                        onChange={(e) => {
                          const newShift = e.target.value;
                          setUnblockShift(newShift);
                          const matchedGrp = resolvedGroups.find((g) => g.name === newShift);
                          const nextGrpId = matchedGrp ? String(matchedGrp.id) : newShift;
                          const shiftOps = resolvedAllOperators.filter((o) => !o.shift || o.shift === newShift);
                          const firstOp = shiftOps[0];
                          if (firstOp) {
                            setUnblockOperatorName(firstOp.name);
                          }
                          if (setValue) {
                            prevHeaderSyncRef.current = {
                              groupId: nextGrpId,
                              operatorId: firstOp ? String(firstOp.id) : String(watch("operatorId") || ""),
                            };
                            setValue("groupId", nextGrpId, { shouldDirty: true });
                            if (firstOp) setValue("operatorId", String(firstOp.id), { shouldDirty: true });
                          }
                        }}
                        className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer"
                      >
                        <option value="A">Shift 1 (Pagi - Group A)</option>
                        <option value="B">Shift 2 (Sore - Group B)</option>
                        <option value="C">Shift 3 (Malam - Group C)</option>
                      </select>
                    </div>
                  </div>
                  <p className="text-[9px] text-slate-500 dark:text-slate-400 font-medium leading-tight">
                    * Jika di awal shift Anda belum sempat mengganti nama di header, Anda dapat memilih nama langsung di sini.
                  </p>
                </div>
              )}

              {/* Panel Allocation Selector (Khusus Form Input Panel & Bukan Edit, dan bukan saat Blokir/Unblock Mesin / Perbaikan Khusus) */}
              {isPanelType && !isEdit && !isUnblockingBlock && dikerjakanOleh === "Operator" && (
                <div className="bg-sky-50/70 p-3 sm:p-3.5 rounded-2xl border border-sky-200/80 shadow-2xs animate-fadeIn">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-[10px] font-black text-sky-950 uppercase tracking-wider flex items-center gap-1.5">
                      <Box className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                      Alokasi Nomor Panel
                    </label>

                  </div>
                  <p className="text-[9.5px] text-sky-800 font-medium mb-2 leading-relaxed">
                    Pilih nomor panel tempat masalah/berhenti ini terjadi di mesin fisik:
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {(() => {
                      const curPanel = String(watch("panelNo") || "1");
                      const curPanelNum = parseInt(curPanel) || 1;
                      const nextPanelNum = curPanelNum + 1;
                      const nextNextPanelNum = curPanelNum + 2;

                      return (
                        <>
                          <button
                            type="button"
                            onClick={() => setTargetPanelNo(curPanel)}
                            className={`py-2 px-2.5 rounded-xl text-xs font-black transition-all border flex flex-col items-center justify-center gap-0.5 cursor-pointer active:scale-95 ${targetPanelNo === curPanel
                              ? "bg-sky-600 text-white border-sky-600 shadow-xs"
                              : "bg-white text-slate-700 border-slate-200 hover:bg-sky-50"
                              }`}
                          >
                            <span>Panel {curPanel}</span>
                            <span className={`text-[8.5px] font-extrabold ${targetPanelNo === curPanel ? "text-sky-100" : "text-slate-400"}`}>
                              (Saat Ini)
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setTargetPanelNo(String(nextPanelNum))}
                            className={`py-2 px-2.5 rounded-xl text-xs font-black transition-all border flex flex-col items-center justify-center gap-0.5 cursor-pointer active:scale-95 ${targetPanelNo === String(nextPanelNum)
                              ? "bg-sky-600 text-white border-sky-600 shadow-xs"
                              : "bg-white text-slate-700 border-slate-200 hover:bg-sky-50"
                              }`}
                          >
                            <span>Panel {nextPanelNum}</span>
                            <span className={`text-[8.5px] font-extrabold ${targetPanelNo === String(nextPanelNum) ? "text-sky-100" : "text-slate-400"}`}>
                              (Berikutnya)
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setTargetPanelNo(String(nextNextPanelNum))}
                            className={`py-2 px-2.5 rounded-xl text-xs font-black transition-all border flex flex-col items-center justify-center gap-0.5 cursor-pointer active:scale-95 ${targetPanelNo === String(nextNextPanelNum)
                              ? "bg-sky-600 text-white border-sky-600 shadow-xs"
                              : "bg-white text-slate-700 border-slate-200 hover:bg-sky-50"
                              }`}
                          >
                            <span>Panel {nextNextPanelNum}</span>
                            <span className={`text-[8.5px] font-extrabold ${targetPanelNo === String(nextNextPanelNum) ? "text-sky-100" : "text-slate-400"}`}>
                              (Lanjutan)
                            </span>
                          </button>
                        </>
                      );
                    })()}
                  </div>
                  {targetPanelNo !== String(watch("panelNo") || "1") && (
                    <div className="mt-2.5 p-2.5 bg-amber-50 border border-amber-200/90 rounded-xl text-[10px] text-amber-950 font-bold flex items-start gap-2 animate-fadeIn shadow-2xs">
                      <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <p className="leading-snug">
                        Data downtime ini akan <strong>dialokasikan untuk Panel {targetPanelNo}</strong> dan tidak dimasukkan ke Panel {watch("panelNo") || "1"}. Form Panel {watch("panelNo") || "1"} tetap bersih/normal.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {dikerjakanOleh === "Operator" && !isUnblockingBlock && pcsCount > 1 && (
                <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 shadow-inner mt-4">
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider block">
                      Masalah terjadi pada PCS ke-berapa?
                    </label>
                    <button
                      type="button"
                      onClick={handleToggleSelectAllPcs}
                      className="text-[10px] font-bold text-sky-600 hover:text-sky-800 hover:underline cursor-pointer"
                    >
                      {selectedPcsKeList.length === pcsCount ? "Batal Pilih Semua" : "Pilih Semua PCS"}
                    </button>
                  </div>
                  <div className={`grid gap-2 w-full ${pcsCount === 2 ? "grid-cols-2" :
                    pcsCount === 3 ? "grid-cols-3" :
                      pcsCount === 4 ? "grid-cols-4" :
                        pcsCount === 5 ? "grid-cols-5" :
                          "grid-cols-3 sm:grid-cols-6"
                    }`}>
                    {pcsKeys.map((pcsKey) => {
                      const isSelected = selectedPcsKeList.includes(pcsKey);
                      return (
                        <button
                          key={pcsKey}
                          type="button"
                          onClick={() => handleTogglePcs(pcsKey)}
                          className={`w-full h-11 flex items-center justify-center rounded-xl text-xs font-black transition-all border shadow-sm cursor-pointer active:scale-95 ${isSelected
                            ? "bg-sky-500 border-sky-500 text-white"
                            : "bg-white border-slate-200 text-slate-650 hover:bg-slate-50"
                            }`}
                        >
                          PCS {pcsKey}
                        </button>
                      );
                    })}
                  </div>

                  {/* Input Meter jika kain jenis meteran */}
                  {showMeterInput && selectedPcsKeList.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-200/70">
                      {selectedPcsKeList.length === 1 ? (
                        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/90 shadow-2xs space-y-2 transition-all animate-fadeIn">
                          <div className="flex items-center justify-between">
                            <label className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                              <Box className="w-4 h-4 text-sky-600" />
                              Posisi Letak Meter (PCS {selectedPcsKeList[0]})
                            </label>
                            <span className="text-[10px] font-bold text-rose-500 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-100">
                              * Wajib Diisi
                            </span>
                          </div>

                          <div className="relative flex items-center">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={inputMeters[selectedPcsKeList[0]] || ""}
                              onChange={(e) => handlePcsMeterChange(selectedPcsKeList[0], e.target.value)}
                              placeholder="Contoh: 18"
                              className={`w-full h-11 pl-4 pr-16 text-left sm:text-center rounded-xl border text-sm font-bold font-mono transition-all shadow-inner ${!inputMeters[selectedPcsKeList[0]] || inputMeters[selectedPcsKeList[0]].trim() === ""
                                ? "border-slate-300 focus:border-sky-500 focus:ring-2 focus:ring-sky-100 bg-slate-50/50 text-slate-800 placeholder:text-slate-400"
                                : "border-emerald-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 bg-emerald-50/30 text-emerald-900"
                                }`}
                            />
                            <span className="absolute right-3.5 px-2 py-0.5 bg-slate-100 rounded-md text-xs font-bold text-slate-500 pointer-events-none border border-slate-200">
                              meter
                            </span>
                          </div>

                          <p className="text-[10px] text-slate-500 flex items-center gap-1.5">
                            <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span>Titik posisi meter saat mesin berhenti khusus pada PCS {selectedPcsKeList[0]}.</span>
                          </p>
                        </div>
                      ) : (
                        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/90 shadow-2xs space-y-2.5 transition-all animate-fadeIn">
                          <div className="flex items-center justify-between">
                            <label className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                              <Box className="w-4 h-4 text-sky-600" />
                              Posisi Letak Meter ({selectedPcsKeList.length === pcsCount ? "Semua PCS" : `${selectedPcsKeList.length} PCS Terpilih`})
                            </label>
                            <button
                              type="button"
                              onClick={handleSyncAllMeters}
                              className="text-[10px] font-bold text-sky-600 hover:text-sky-800 hover:underline cursor-pointer flex items-center gap-1 bg-sky-50 px-2.5 py-1 rounded-lg border border-sky-200/70"
                              title="Samakan seluruh nilai meter dengan meter pertama yang terisi"
                            >
                              <Link2 className="w-3 h-3 text-sky-600 shrink-0" />
                              <span>Samakan Semua</span>
                            </button>
                          </div>

                          <div className={`grid gap-2.5 w-full ${selectedPcsKeList.length === 2 ? "grid-cols-2" :
                            selectedPcsKeList.length === 3 ? "grid-cols-3" :
                              "grid-cols-2 sm:grid-cols-4"
                            }`}>
                            {selectedPcsKeList.map((pcsKey) => {
                              const val = inputMeters[pcsKey] || "";
                              const isMeterEmpty = !val || val.trim() === "";
                              const isCustom = Boolean(customizedPcsKeys[pcsKey]);
                              const isAutoFilled = !isCustom && Boolean(leaderPcsKey) && pcsKey !== leaderPcsKey && Boolean(val);
                              return (
                                <div key={pcsKey} className="flex flex-col gap-1.5 p-2 rounded-xl border border-slate-200/80 bg-slate-50/60">
                                  <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-black text-slate-700">PCS {pcsKey}</span>
                                    {isCustom ? (
                                      <span className="text-[8.5px] font-bold text-violet-700 bg-violet-100/80 px-1.5 py-0.5 rounded border border-violet-200">Kustom</span>
                                    ) : isAutoFilled ? (
                                      <span className="text-[8.5px] font-bold text-sky-600 bg-sky-100/80 px-1.5 py-0.5 rounded border border-sky-200">Otomatis</span>
                                    ) : null}
                                  </div>
                                  <div className="relative flex items-center">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={val}
                                      onChange={(e) => handlePcsMeterChange(pcsKey, e.target.value)}
                                      placeholder="0"
                                      className={`w-full h-9 pl-2 pr-7 text-center rounded-lg border text-xs font-bold font-mono transition-all ${isMeterEmpty
                                        ? "border-slate-300 focus:border-sky-500 focus:ring-2 focus:ring-sky-100 bg-white text-slate-800 placeholder:text-slate-400"
                                        : "border-emerald-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 text-emerald-900 bg-emerald-50/50"
                                        }`}
                                    />
                                    <span className="absolute right-2 text-[10px] font-bold text-slate-400 pointer-events-none">
                                      m
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <p className="text-[9.5px] text-slate-500 flex items-center gap-1.5">
                            <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span>Ketik pada salah satu PCS akan otomatis mengisi PCS lainnya. Kotak tetap bisa diedit masing-masing jika meternya berbeda.</span>
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {selectedPcsKeList.length === 0 ? (
                    <p className="text-[10px] text-red-500 font-bold mt-2 animate-pulse flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                      <span>Wajib memilih minimal 1 PCS yang bermasalah!</span>
                    </p>
                  ) : showMeterInput && hasMissingMeter ? (
                    <p className="text-[10px] text-rose-500 font-bold mt-2 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      <span>
                        {selectedPcsKeList.length === 1
                          ? `Nilai meter untuk PCS ${selectedPcsKeList[0]} belum diisi!`
                          : "Lengkapi nilai meter untuk setiap PCS yang dipilih!"}
                      </span>
                    </p>
                  ) : null}
                </div>
              )}

              {dikerjakanOleh === "Operator" && !isUnblockingBlock && showMeterInput && pcsKeys.length === 1 && (
                <div className={`p-4 rounded-2xl border shadow-sm transition-all animate-fadeIn mt-4 ${!inputMeters[pcsKeys[0]] || inputMeters[pcsKeys[0]].trim() === ""
                  ? "bg-rose-50/70 border-rose-300"
                  : "bg-emerald-50 border-emerald-200/60"
                  }`}>
                  <label className="text-[10px] font-black text-slate-800 uppercase tracking-wider mb-2 block flex items-center gap-1.5">
                    <Box className="w-4 h-4 text-emerald-600" />
                    Posisi Letak Meter <span className="text-rose-500 font-black">* (Wajib Diisi)</span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={inputMeters[pcsKeys[0]] || ""}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9]/g, "");
                      setInputMeters(prev => ({ ...prev, [pcsKeys[0]]: val }));
                    }}
                    placeholder="Contoh: 12"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm font-bold font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                  />
                  {(!inputMeters[pcsKeys[0]] || inputMeters[pcsKeys[0]].trim() === "") && (
                    <p className="text-[10px] font-bold text-rose-600 mt-2 flex items-center gap-1 animate-pulse">
                      Nilai meter wajib diisi sebelum menyimpan downtime!
                    </p>
                  )}
                </div>
              )}

              {/* Mode Pemilihan Masalah: Sama Semua PCS vs Beda Tiap PCS (jika multi-PCS) */}
              {dikerjakanOleh === "Operator" && selectedPcsKeList.length > 1 && (
                <div className={cn(
                  "p-3 rounded-2xl border transition-all space-y-2.5",
                  isDark ? "bg-slate-800/60 border-slate-700/80" : "bg-sky-50/60 border-sky-200/80"
                )}>
                  <div className="flex items-center justify-between">
                    <span className={cn(
                      "text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5",
                      isDark ? "text-slate-200" : "text-slate-800"
                    )}>
                      <Layers className="w-3.5 h-3.5 text-sky-500" />
                      Kendala Masalah Pada PCS:
                    </span>
                    <span className={cn(
                      "text-[9px] font-bold px-2 py-0.5 rounded-full border",
                      isDark ? "bg-slate-800 text-sky-300 border-slate-700" : "bg-white text-sky-700 border-sky-200"
                    )}>
                      {selectedPcsKeList.length} PCS Terpilih
                    </span>
                  </div>

                  {/* Toggle Switcher */}
                  <div className={cn(
                    "grid grid-cols-2 p-1 rounded-xl border text-xs font-bold gap-1",
                    isDark ? "bg-slate-900 border-slate-700" : "bg-slate-200/60 border-slate-300/60"
                  )}>
                    <button
                      type="button"
                      onClick={() => handleSetProblemInputMode("same")}
                      className={cn(
                        "py-1.5 px-2 rounded-lg transition-all text-center cursor-pointer font-black text-xs flex items-center justify-center gap-1.5",
                        problemInputMode === "same"
                          ? (isDark ? "bg-sky-600 text-white shadow-sm" : "bg-white text-sky-700 shadow-sm")
                          : (isDark ? "text-slate-400 hover:text-slate-200" : "text-slate-600 hover:text-slate-900")
                      )}
                    >
                      <span>Sama di Semua PCS</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSetProblemInputMode("per_pcs")}
                      className={cn(
                        "py-1.5 px-2 rounded-lg transition-all text-center cursor-pointer font-black text-xs flex items-center justify-center gap-1.5",
                        problemInputMode === "per_pcs"
                          ? (isDark ? "bg-sky-600 text-white shadow-sm" : "bg-white text-sky-700 shadow-sm")
                          : (isDark ? "text-slate-400 hover:text-slate-200" : "text-slate-600 hover:text-slate-900")
                      )}
                    >
                      <span>Beda Tiap PCS</span>
                    </button>
                  </div>

                  {/* Tab Bar jika mode "per_pcs" */}
                  {problemInputMode === "per_pcs" && (
                    <div className="pt-1.5 space-y-1.5 animate-fadeIn">
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 custom-scrollbar">
                        {selectedPcsKeList.map((pcsKey) => {
                          const isActive = activePcsProblemTab === pcsKey;
                          const catCount = (perPcsProblems[pcsKey]?.categories || []).length;
                          const detCount = Object.values(perPcsProblems[pcsKey]?.details || {}).reduce((sum, d) => sum + d.length, 0);

                          return (
                            <button
                              key={pcsKey}
                              type="button"
                              onClick={() => setActivePcsProblemTab(pcsKey)}
                              className={cn(
                                "flex-1 min-w-[120px] py-2 px-3 rounded-xl border text-xs font-black transition-all flex items-center justify-between gap-2 cursor-pointer shadow-xs",
                                isActive
                                  ? (isDark
                                    ? "bg-sky-600 border-sky-500 text-white shadow-sky-900/30 ring-2 ring-sky-500/30"
                                    : "bg-sky-500 border-sky-600 text-white shadow-sky-500/20 ring-2 ring-sky-200")
                                  : (isDark
                                    ? "bg-slate-900/90 border-slate-700 text-slate-300 hover:bg-slate-800"
                                    : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50")
                              )}
                            >
                              <span className="flex items-center gap-1.5">
                                <Box className="w-3.5 h-3.5" />
                                <span>PCS {pcsKey}</span>
                              </span>
                              <span
                                className={cn(
                                  "text-[10px] font-extrabold px-1.5 py-0.2 rounded-full",
                                  isActive
                                    ? "bg-white/20 text-white"
                                    : (catCount > 0
                                      ? (isDark ? "bg-emerald-950 text-emerald-300 border border-emerald-800" : "bg-emerald-100 text-emerald-800 border border-emerald-200")
                                      : (isDark ? "bg-slate-800 text-slate-400" : "bg-slate-100 text-slate-400"))
                                )}
                              >
                                {detCount > 0 ? `${detCount} Masalah` : catCount > 0 ? `${catCount} Kategori` : "0 Masalah"}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <label className={cn("text-xs font-bold uppercase", isDark ? "text-slate-300" : "text-slate-700")}>
                        Pilih Kategori Masalah {problemInputMode === "per_pcs" && `(Khusus PCS ${activePcsProblemTab})`}
                      </label>
                      {problemInputMode === "per_pcs" && (
                        <span className="text-[10px] font-black text-sky-600 bg-sky-50 dark:bg-sky-950/70 dark:text-sky-300 px-2 py-0.5 rounded-md border border-sky-200 dark:border-sky-800">
                          Tab PCS {activePcsProblemTab}
                        </span>
                      )}
                    </div>
                    <p className={cn("text-[11px] mt-0.5", isDark ? "text-slate-400" : "text-slate-500")}>
                      {problemSelectMode === "instant"
                        ? "Mode Instan: Klik tombol masalah langsung"
                        : problemSelectMode === "modular"
                          ? "Mode Kombinasi: 1. Klik Objek, 2. Klik Kerusakan"
                          : "Mode Fleksibel: Pilih tab kategori A–G lalu klik Objek + Kondisi"}
                    </p>
                  </div>

                  {/* Toggle Mode: Instan vs Kombinasi vs Fleksibel (3 Opsi, diingat otomatis) */}
                  <div className={cn(
                    "inline-flex p-1 rounded-xl border self-start sm:self-auto shrink-0 shadow-2xs flex-wrap",
                    isDark ? "bg-slate-800/90 border-slate-700/80" : "bg-slate-100 border-slate-200"
                  )}>
                    <button
                      type="button"
                      onClick={() => handleToggleProblemSelectMode("instant")}
                      className={cn(
                        "flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer",
                        problemSelectMode === "instant"
                          ? isDark ? "bg-slate-900 text-sky-400 shadow-xs" : "bg-white text-[#0070bc] shadow-xs"
                          : isDark ? "text-slate-400 hover:text-slate-200" : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>Instan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleProblemSelectMode("modular")}
                      className={cn(
                        "flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer",
                        problemSelectMode === "modular"
                          ? isDark ? "bg-slate-900 text-sky-400 shadow-xs" : "bg-white text-[#0070bc] shadow-xs"
                          : isDark ? "text-slate-400 hover:text-slate-200" : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      <Layers className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                      <span>Kombinasi</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleProblemSelectMode("compact")}
                      className={cn(
                        "flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer",
                        problemSelectMode === "compact"
                          ? "bg-[#0070bc] text-white shadow-xs"
                          : isDark ? "text-slate-400 hover:text-slate-200" : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      <span>Pilih Fleksibel</span>
                    </button>
                  </div>
                </div>

                {/* MODE 3: PILIH FLEKSIBEL RINGKAS (Seperti tampilan Tambah Temuan QC) */}
                {problemSelectMode === "compact" ? (() => {
                  const COMPACT_TABS = [
                    { id: "A", short: "Benang", full: "Kode A: Masalah & Perbaikan Benang" },
                    { id: "B", short: "Jarum", full: "Kode B: Jarum & Element Rajutan" },
                    { id: "C", short: "Setup", full: "Kode C: Pengaturan & Design" },
                    { id: "D", short: "Bahan", full: "Kode D: Bahan Baku & Ganti Benang" },
                    { id: "E", short: "Listrik", full: "Kode E: Kelistrikan" },
                    { id: "F", short: "Rawat", full: "Kode F: Perawatan & Mekanik" },
                    { id: "G", short: "Lain", full: "Kode G: Eksternal & Non-Teknis" },
                  ];
                  const activeCat = compactActiveCat || "A";
                  const activeDefs = modularDefinitions[activeCat] || { objects: [], actions: [] };
                  const curBuilder = modularBuilderState[activeCat] || {};

                  // Kumpulkan semua masalah terpilih lintas kategori
                  const allSelectedPairs: { catId: string; detail: string }[] = [];
                  currentCategories.forEach((cid) => {
                    (currentDetails[cid] || []).forEach((det) => {
                      allSelectedPairs.push({ catId: cid, detail: det });
                    });
                  });

                  const handleCompactRemoveDetail = (cid: string, det: string) => {
                    const remaining = (currentDetails[cid] || []).filter((d) => d !== det);
                    handleDetailToggle(cid, det, false);
                    if (remaining.length === 0) {
                      handleCategoryToggle(cid, false);
                    }
                  };

                  const handleCompactAddManual = () => {
                    const txt = compactManualInput.trim();
                    if (!txt) return;
                    if (!currentCategories.includes(activeCat)) {
                      handleCategoryToggle(activeCat, true);
                    }
                    const existing = currentDetails[activeCat] || [];
                    if (!existing.includes(txt)) {
                      handleDetailToggle(activeCat, txt, true);
                    }
                    setCompactManualInput("");
                  };

                  return (
                    <div className={cn(
                      "rounded-2xl border p-3.5 space-y-3 transition-colors",
                      isDark ? "border-slate-700 bg-slate-900/70" : "border-slate-200 bg-slate-50/70"
                    )}>
                      {/* Ringkasan Masalah Terpilih Lintas Kategori */}
                      {allSelectedPairs.length > 0 && (
                        <div className={cn(
                          "flex flex-wrap items-center gap-1.5 pb-2.5 border-b",
                          isDark ? "border-slate-700" : "border-slate-200/80"
                        )}>
                          {allSelectedPairs.map(({ catId: cid, detail: det }) => (
                            <button
                              key={`${cid}-${det}`}
                              type="button"
                              onClick={() => handleCompactRemoveDetail(cid, det)}
                              className={cn(
                                "inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors",
                                isDark
                                  ? "bg-rose-950/70 border-rose-800 text-rose-200 hover:bg-rose-900/80"
                                  : "bg-rose-50 border-rose-200 text-rose-800 hover:bg-rose-100"
                              )}
                              title="Klik untuk hapus"
                            >
                              <span className="px-1 py-0.2 rounded bg-rose-600 text-white text-[9px] font-black">{cid}</span>
                              <span>{det}</span>
                              <X className="w-3 h-3 text-rose-500 shrink-0" />
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Input Nomor Blok Kompak di Atas Pilihan Kategori */}
                      {showBlockInput && currentCategories.length > 0 && (
                        <div className="space-y-1.5">
                          {currentCategories.map((cid) => {
                            const selectedForCat = currentDetails[cid] || [];
                            if (selectedForCat.length === 0) return null;
                            const reqItems = selectedForCat.filter((d) => isDefectRequiringBlock(d));
                            const isReq = reqItems.length > 0;
                            const currentCatKey = problemInputMode === "per_pcs" ? `${activePcsProblemTab}_${cid}` : cid;
                            const isMiss = isReq && reqItems.some((d) => {
                              const arr = perProblemBloks[currentCatKey]?.[d];
                              if (arr && arr.some((v) => v.trim() !== "")) return false;
                              return !(currentBloks[cid] && currentBloks[cid].trim() !== "");
                            });
                            return (
                              <div key={`compact-blok-${cid}`}>
                                {renderBlockInputForCategory(cid, isReq, isMiss, selectedForCat)}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Pilih Kategori A-G (1 Baris Rapi & Simetris) */}
                      <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                        {COMPACT_TABS.map((tab) => {
                          const isActive = activeCat === tab.id;
                          const catSelectedCount = (currentDetails[tab.id] || []).length;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setCompactActiveCat(tab.id)}
                              title={tab.full}
                              className={cn(
                                "py-1.5 px-1 rounded-xl border transition-all cursor-pointer flex flex-col items-center justify-center leading-tight relative",
                                isActive
                                  ? "bg-[#0070bc] text-white border-[#0070bc] shadow-xs"
                                  : isDark
                                    ? "bg-slate-800 text-slate-300 border-slate-700 hover:border-sky-500/60"
                                    : "bg-white text-slate-600 border-slate-200 hover:border-sky-300 hover:bg-sky-50/60"
                              )}
                            >
                              {catSelectedCount > 0 && (
                                <span className={cn(
                                  "absolute -top-1.5 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-black flex items-center justify-center",
                                  isActive ? "bg-amber-400 text-slate-900" : "bg-[#0070bc] text-white"
                                )}>
                                  {catSelectedCount}
                                </span>
                              )}
                              <span className="text-xs font-black">{tab.id}</span>
                              <span className={cn("text-[9px] font-semibold mt-0.5 truncate max-w-full", isActive ? "text-sky-100" : "text-slate-400")}>
                                {tab.short}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* 2 Kolom Sejajar: 1 OBJEK / BAGIAN + 2 KONDISI / MASALAH */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-stretch">
                        {/* Kolom 1: Objek / Bagian */}
                        <div className={cn(
                          "rounded-xl border p-2.5 flex flex-col gap-2",
                          isDark ? "bg-slate-800/90 border-slate-700" : "bg-white border-slate-200/90"
                        )}>
                          <div className={cn("flex items-center gap-1.5 pb-1.5 border-b", isDark ? "border-slate-700" : "border-slate-100")}>
                            <span className="w-4 h-4 rounded-md bg-[#0070bc] text-white text-[10px] font-black inline-flex items-center justify-center shrink-0">
                              1
                            </span>
                            <span className={cn("text-[10.5px] font-extrabold uppercase tracking-wide", isDark ? "text-slate-200" : "text-slate-700")}>
                              Objek / Bagian
                            </span>
                          </div>
                          <div className="flex flex-wrap content-start gap-1.5 flex-1 max-h-44 overflow-y-auto custom-scrollbar">
                            {(activeDefs.objects || []).map((obj) => {
                              const isPicked = curBuilder.obj === obj;
                              return (
                                <button
                                  key={obj}
                                  type="button"
                                  onClick={() => handleModularObjectClick(activeCat, obj)}
                                  className={cn(
                                    "h-8 px-2.5 rounded-lg border text-[11.5px] font-semibold transition-all cursor-pointer active:scale-98",
                                    isPicked
                                      ? "bg-[#0070bc] text-white border-[#0070bc] shadow-xs ring-2 ring-[#0070bc]/20"
                                      : isDark
                                        ? "bg-slate-900/70 text-slate-200 border-slate-700 hover:border-sky-400"
                                        : "bg-slate-50/80 text-slate-700 border-slate-200 hover:border-sky-400 hover:bg-sky-50/60"
                                  )}
                                >
                                  {obj}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Kolom 2: Kondisi / Masalah */}
                        <div className={cn(
                          "rounded-xl border p-2.5 flex flex-col gap-2",
                          isDark ? "bg-slate-800/90 border-slate-700" : "bg-white border-slate-200/90"
                        )}>
                          <div className={cn("flex items-center gap-1.5 pb-1.5 border-b", isDark ? "border-slate-700" : "border-slate-100")}>
                            <span className="w-4 h-4 rounded-md bg-rose-600 text-white text-[10px] font-black inline-flex items-center justify-center shrink-0">
                              2
                            </span>
                            <span className={cn("text-[10.5px] font-extrabold uppercase tracking-wide", isDark ? "text-slate-200" : "text-slate-700")}>
                              Kondisi / Masalah
                            </span>
                          </div>
                          <div className="flex flex-wrap content-start gap-1.5 flex-1 max-h-44 overflow-y-auto custom-scrollbar">
                            {(activeDefs.actions || []).map((act) => {
                              const isPicked = curBuilder.act === act;
                              return (
                                <button
                                  key={act}
                                  type="button"
                                  onClick={() => handleModularActionClick(activeCat, act)}
                                  className={cn(
                                    "h-8 px-2.5 rounded-lg border text-[11.5px] font-semibold transition-all cursor-pointer active:scale-98",
                                    isPicked
                                      ? "bg-rose-600 text-white border-rose-600 shadow-xs ring-2 ring-rose-500/20"
                                      : isDark
                                        ? "bg-slate-900/70 text-slate-200 border-slate-700 hover:border-rose-400"
                                        : "bg-slate-50/80 text-slate-700 border-slate-200 hover:border-rose-300 hover:bg-rose-50/60"
                                  )}
                                >
                                  {act}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Bar Pratinjau Kombinasi */}
                      <div className={cn(
                        "rounded-xl border px-3 py-2 flex items-center justify-between gap-2 flex-wrap",
                        isDark ? "bg-slate-800/80 border-slate-700" : "bg-white border-slate-200/80"
                      )}>
                        <div className="flex items-center gap-1.5 text-[11px] font-bold">
                          <span className={cn(
                            "px-2 py-0.5 rounded-md",
                            curBuilder.obj
                              ? "bg-sky-100 text-[#0070bc] dark:bg-sky-900/60 dark:text-sky-300"
                              : isDark ? "bg-slate-700 text-slate-400" : "bg-slate-100 text-slate-500"
                          )}>
                            {curBuilder.obj || "Pilih Objek"}
                          </span>
                          <span className="text-slate-400">+</span>
                          <span className={cn(
                            "px-2 py-0.5 rounded-md",
                            curBuilder.act
                              ? "bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300"
                              : isDark ? "bg-slate-700 text-slate-400" : "bg-slate-100 text-slate-500"
                          )}>
                            {curBuilder.act || "Pilih Kondisi"}
                          </span>
                        </div>
                        <span className="text-[10.5px] font-semibold text-slate-400">
                          Otomatis masuk saat keduanya dipilih
                        </span>
                      </div>

                      {/* Input Manual Bebas untuk Kategori Aktif */}
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={compactManualInput}
                          onChange={(e) => setCompactManualInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleCompactAddManual();
                            }
                          }}
                          placeholder={`Ketik masalah manual lainnya (Kategori ${activeCat})...`}
                          className={cn(
                            "flex-1 h-9 px-3 rounded-xl border text-xs font-semibold outline-none transition-colors",
                            isDark
                              ? "bg-slate-900 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-sky-500"
                              : "bg-white border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-[#0070bc]"
                          )}
                        />
                        <button
                          type="button"
                          onClick={handleCompactAddManual}
                          className="h-9 px-3 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer shrink-0 transition-colors"
                        >
                          + Tambah
                        </button>
                      </div>
                    </div>
                  );
                })() : (
                  /* Filter Visible Categories: A & B default, C - G collapsible (or keep visible if selected) */
                  (() => {
                    const visibleCategories = PROBLEM_CATEGORIES.filter((cat) => {
                      if (showAllCategories) return true;
                      if (cat.id === "A" || cat.id === "B") return true;
                      if (currentCategories.includes(cat.id)) return true;
                      return false;
                    });

                    return (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 gap-2">
                          {visibleCategories.map((cat) => (
                            <div key={cat.id} className="flex flex-col gap-2">
                              <label className="cursor-pointer">
                                <input
                                  type="checkbox"
                                  name="kategori"
                                  value={cat.id}
                                  checked={currentCategories.includes(cat.id)}
                                  onChange={(e) => handleCategoryToggle(cat.id, e.target.checked)}
                                  className="peer sr-only"
                                />
                                <div
                                  className={cn(
                                    "p-3 rounded-xl border-2 text-sm font-semibold transition-all flex items-center justify-between",
                                    isDark
                                      ? "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 peer-checked:border-sky-500 peer-checked:bg-sky-950/40 peer-checked:text-sky-300"
                                      : "border-slate-100 bg-white text-slate-600 hover:border-slate-300 peer-checked:border-sky-500 peer-checked:bg-sky-50 peer-checked:text-sky-700"
                                  )}
                                >
                                  <span>{cat.name}</span>
                                  {currentCategories.includes(cat.id) && (
                                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-sky-500 text-white shadow-2xs">
                                      {(currentDetails[cat.id] || []).length} dipilih
                                    </span>
                                  )}
                                </div>
                              </label>

                              {currentCategories.includes(cat.id) && (
                                <div className={cn(
                                  "pl-3.5 pr-2 py-3 border-l-2 border-sky-400 ml-2 space-y-3.5 rounded-r-xl mt-1.5 animate-in slide-in-from-top-2",
                                  isDark ? "bg-slate-900/60" : "bg-slate-50/50"
                                )}>
                                  {problemSelectMode === "modular" ? (
                                    /* MODE MODULAR (Objek + Aksi) */
                                    <div className="space-y-3.5">
                                      {/* Chips of currently selected problems in this category */}
                                      <div>
                                        <div className="flex items-center justify-between mb-1.5">
                                          <span className={cn("text-[10px] font-extrabold uppercase tracking-wider", isDark ? "text-slate-400" : "text-slate-500")}>
                                            Masalah Terpilih:
                                          </span>
                                          <span className="text-[10px] text-sky-600 dark:text-sky-400 font-bold">
                                            {(currentDetails[cat.id] || []).length} dipilih
                                          </span>
                                        </div>
                                        {(currentDetails[cat.id] || []).length === 0 ? (
                                          <div className={cn("text-xs py-2 px-3 rounded-lg border border-dashed text-center italic", isDark ? "border-slate-800 text-slate-500" : "border-slate-200 text-slate-400")}>
                                            Belum ada masalah dipilih. Klik Objek lalu klik Kerusakan di bawah.
                                          </div>
                                        ) : (
                                          <div className="flex flex-wrap gap-1.5">
                                            {(currentDetails[cat.id] || []).map((detail) => (
                                              <div
                                                key={detail}
                                                className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg bg-sky-600 text-white text-xs font-bold shadow-xs animate-fadeIn"
                                              >
                                                <span>{detail}</span>
                                                <button
                                                  type="button"
                                                  onClick={() => handleDetailToggle(cat.id, detail, false)}
                                                  className="w-4 h-4 rounded-full hover:bg-sky-700 flex items-center justify-center cursor-pointer transition-colors"
                                                  title="Hapus masalah"
                                                >
                                                  <X className="w-3 h-3 text-white" />
                                                </button>
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>

                                      {/* Modular Object and Action pickers */}
                                      {modularDefinitions[cat.id] ? (
                                        <div className="space-y-3">
                                          {/* Step 1: Objek */}
                                          <div className="space-y-1.5">
                                            <div className="flex items-center justify-between">
                                              <div className="flex items-center gap-2">
                                                <span className={cn(
                                                  "text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded border shadow-2xs",
                                                  isDark ? "text-sky-300 bg-sky-950/80 border-sky-800/70" : "text-sky-800 bg-sky-100/90 border-sky-200/70"
                                                )}>
                                                  1. Pilih Objek / Komponen
                                                </span>
                                              </div>
                                              {modularBuilderState[cat.id]?.obj && (
                                                <span className="text-[10px] font-bold text-sky-600 dark:text-sky-400">
                                                  Dipilih: <span className="underline">{modularBuilderState[cat.id]?.obj}</span>
                                                </span>
                                              )}
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                                              {(modularDefinitions[cat.id]?.objects || []).map((obj) => {
                                                const isSelected = modularBuilderState[cat.id]?.obj === obj;
                                                return (
                                                  <button
                                                    key={obj}
                                                    type="button"
                                                    onClick={() => handleModularObjectClick(cat.id, obj)}
                                                    className={cn(
                                                      "p-2 min-h-[44px] flex items-center justify-center rounded-xl border text-[11px] sm:text-xs font-semibold text-center transition-all cursor-pointer shadow-2xs active:scale-95 leading-snug break-words [overflow-wrap:anywhere]",
                                                      isSelected
                                                        ? "bg-sky-600 border-sky-500 text-white font-bold ring-2 ring-sky-300 dark:ring-sky-700 shadow-xs"
                                                        : isDark
                                                          ? "border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
                                                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                                    )}
                                                  >
                                                    {typeof obj === "string" ? obj.replace(/\//g, "/\u200B") : obj}
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          </div>

                                          {/* Step 2: Aksi / Kerusakan */}
                                          <div className="space-y-1.5">
                                            <div className="flex items-center justify-between">
                                              <div className="flex items-center gap-2">
                                                <span className={cn(
                                                  "text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded border shadow-2xs",
                                                  isDark ? "text-sky-300 bg-sky-950/80 border-sky-800/70" : "text-sky-800 bg-sky-100/90 border-sky-200/70"
                                                )}>
                                                  2. Pilih Aksi / Kerusakan
                                                </span>
                                              </div>
                                              {modularBuilderState[cat.id]?.act && (
                                                <span className="text-[10px] font-bold text-sky-600 dark:text-sky-400">
                                                  Dipilih: <span className="underline">{modularBuilderState[cat.id]?.act}</span>
                                                </span>
                                              )}
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                                              {(modularDefinitions[cat.id]?.actions || []).map((act) => {
                                                const isActionClicked = modularBuilderState[cat.id]?.act === act;
                                                return (
                                                  <button
                                                    key={act}
                                                    type="button"
                                                    onClick={() => handleModularActionClick(cat.id, act)}
                                                    className={cn(
                                                      "p-2 min-h-[44px] flex items-center justify-center rounded-xl border text-[11px] sm:text-xs font-semibold text-center transition-all cursor-pointer shadow-2xs active:scale-95 leading-snug break-words [overflow-wrap:anywhere]",
                                                      isActionClicked
                                                        ? "bg-sky-600 border-sky-500 text-white font-bold ring-2 ring-sky-300 dark:ring-sky-700 shadow-xs"
                                                        : isDark
                                                          ? "border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
                                                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                                    )}
                                                  >
                                                    {typeof act === "string" ? act.replace(/\//g, "/\u200B") : act}
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className={cn("text-xs p-3 rounded-lg border", isDark ? "border-slate-800 bg-slate-900 text-slate-400" : "border-slate-200 bg-slate-50 text-slate-600")}>
                                          Pilihan kombinasi untuk kategori ini belum tersedia. Gunakan Mode Instan atau ketik manual.
                                        </div>
                                      )}

                                      {/* Input Nomor Blok di Mode Modular jika ada masalah terpilih */}
                                      {showBlockInput !== false && (currentDetails[cat.id] || []).length > 0 && (() => {
                                        const selectedList = currentDetails[cat.id] || [];
                                        const reqDetails = selectedList.filter((d) => isDefectRequiringBlock(d));
                                        const isRequired = reqDetails.length > 0;
                                        const isMissing = isRequired && (!currentBloks[cat.id] || currentBloks[cat.id]?.trim() === "");
                                        return renderBlockInputForCategory(cat.id, isRequired, isMissing, selectedList);
                                      })()}

                                      {/* Input Masalah Baru (2 Kolom: Objek + Aksi) */}
                                      <div className={cn("mt-3 pt-3 border-t", isDark ? "border-slate-800" : "border-sky-100")}>
                                        <label className={cn("text-[10px] font-bold uppercase mb-1.5 flex items-center justify-between", isDark ? "text-slate-400" : "text-slate-600")}>
                                          <span className="flex items-center gap-1">
                                            <Edit3 className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                                            Input Masalah Kustom
                                          </span>
                                          {manualInputObjek[cat.id]?.trim() && manualInputAksi[cat.id]?.trim() && (
                                            <span className="text-[10px] font-black text-sky-600 dark:text-sky-400">
                                              = {getCanonicalProblemDetail(cat.id, manualInputObjek[cat.id], manualInputAksi[cat.id])}
                                            </span>
                                          )}
                                        </label>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
                                          <input
                                            type="text"
                                            list={`dt-objek-${cat.id}`}
                                            value={manualInputObjek[cat.id] || ""}
                                            onChange={(e) => handleManualObjekChange(cat.id, e.target.value)}
                                            placeholder="1. Objek (contoh: L1, Benang...)"
                                            className={cn(
                                              "px-3 py-2 text-xs border rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 font-medium",
                                              isDark
                                                ? "border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500"
                                                : "border-slate-200 bg-white text-slate-800 placeholder:text-slate-400"
                                            )}
                                          />
                                          <datalist id={`dt-objek-${cat.id}`}>
                                            {(modularDefinitions[cat.id]?.objects || []).map((o) => (
                                              <option key={o} value={o} />
                                            ))}
                                          </datalist>

                                          <input
                                            type="text"
                                            list={`dt-aksi-${cat.id}`}
                                            value={manualInputAksi[cat.id] || ""}
                                            onChange={(e) => handleManualAksiChange(cat.id, e.target.value)}
                                            placeholder="2. Aksi (contoh: Putus, Narik...)"
                                            className={cn(
                                              "px-3 py-2 text-xs border rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 font-medium",
                                              isDark
                                                ? "border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500"
                                                : "border-slate-200 bg-white text-slate-800 placeholder:text-slate-400"
                                            )}
                                          />
                                          <datalist id={`dt-aksi-${cat.id}`}>
                                            {(modularDefinitions[cat.id]?.actions || []).map((a) => (
                                              <option key={a} value={a} />
                                            ))}
                                          </datalist>
                                        </div>

                                        <div className="flex items-center justify-end">
                                          <button
                                            type="button"
                                            onClick={() => handleAddManualDetail(cat.id)}
                                            disabled={!(manualInputObjek[cat.id]?.trim() && manualInputAksi[cat.id]?.trim())}
                                            className="px-4 py-2 bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 flex items-center gap-1.5 cursor-pointer shadow-2xs"
                                          >
                                            <Plus className="w-3.5 h-3.5" />
                                            <span>Tambah Masalah (Objek + Aksi)</span>
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    /* MODE INSTAN (Pilihan Cepat) */
                                    (() => {
                                      const predefinedGroups = dynamicGroupMapping[cat.id] || GROUPED_PROBLEM_DETAILS[cat.id] || [];
                                      const activeGroups = predefinedGroups.filter((g) => g.items && g.items.length > 0);
                                      const allKnownItems = new Set(activeGroups.flatMap((g) => g.items));
                                      const customInputDetails = (currentDetails[cat.id] || []).filter((d) => !allKnownItems.has(d));

                                      return (
                                        <div className="space-y-3">
                                          {activeGroups.map((group, gIdx) => {
                                            const selectedInThisGroup = group.items.filter((item) => currentDetails[cat.id]?.includes(item));
                                            const hasSelectedInThisGroup = selectedInThisGroup.length > 0;

                                            return (
                                              <div key={gIdx} className="space-y-1.5">
                                                <div className="flex items-center gap-2 pt-1 first:pt-0">
                                                  <span className={cn(
                                                    "text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded border shadow-2xs",
                                                    isDark
                                                      ? "text-sky-300 bg-sky-950/80 border-sky-800/70"
                                                      : "text-sky-800 bg-sky-100/90 border-sky-200/70"
                                                  )}>
                                                    {group.groupName}
                                                  </span>
                                                  <div className={cn("flex-1 h-px", isDark ? "bg-slate-800" : "bg-slate-200/80")} />
                                                </div>
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                  {group.items.map((detail) => (
                                                    <label key={detail} className="cursor-pointer">
                                                      <input
                                                        type="checkbox"
                                                        name={`detail-${cat.id}`}
                                                        value={detail}
                                                        checked={currentDetails[cat.id]?.includes(detail) || false}
                                                        onChange={(e) => handleDetailToggle(cat.id, detail, e.target.checked)}
                                                        className="peer sr-only"
                                                      />
                                                      <div className={cn(
                                                        "p-2.5 rounded-lg border text-xs font-semibold transition-all text-center shadow-2xs cursor-pointer",
                                                        isDark
                                                          ? "border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700 peer-checked:bg-sky-600 peer-checked:border-sky-500 peer-checked:text-white"
                                                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 peer-checked:bg-sky-500 peer-checked:border-sky-500 peer-checked:text-white"
                                                      )}>
                                                        {detail}
                                                      </div>
                                                    </label>
                                                  ))}
                                                </div>

                                              </div>
                                            );
                                          })}

                                          {customInputDetails.length > 0 && (
                                            <div className="space-y-1.5 pt-1">
                                              <div className="flex items-center gap-2">
                                                <span className={cn(
                                                  "text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded border shadow-2xs",
                                                  isDark
                                                    ? "text-amber-200 bg-amber-950/80 border-amber-800"
                                                    : "text-amber-800 bg-amber-100 border-amber-200"
                                                )}>
                                                  Input Manual / Kombinasi
                                                </span>
                                                <div className={cn("flex-1 h-px", isDark ? "bg-slate-800" : "bg-slate-200/80")} />
                                              </div>
                                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                {customInputDetails.map((customDetail) => (
                                                  <div key={customDetail} className="relative flex items-center">
                                                    <div className="flex-1 p-2.5 rounded-lg border border-sky-500 bg-sky-500 text-white text-xs font-semibold flex items-center justify-between shadow-xs">
                                                      <span className="truncate">{customDetail}</span>
                                                      <button
                                                        type="button"
                                                        onClick={() => handleRemoveCustomDetail(cat.id, customDetail)}
                                                        className="ml-1 p-0.5 hover:bg-sky-600 rounded text-white cursor-pointer"
                                                        title="Hapus detail"
                                                      >
                                                        <X className="w-3.5 h-3.5" />
                                                      </button>
                                                    </div>
                                                  </div>
                                                ))}
                                              </div>
                                            </div>
                                          )}

                                          {/* Input Nomor Blok di Mode Instan (Per Kategori) */}
                                          {showBlockInput !== false && (currentDetails[cat.id] || []).length > 0 && (() => {
                                            const selectedList = currentDetails[cat.id] || [];
                                            const reqDetails = selectedList.filter((d) => isDefectRequiringBlock(d));
                                            const isRequired = reqDetails.length > 0;
                                            const isMissing = isRequired && (!currentBloks[cat.id] || currentBloks[cat.id]?.trim() === "");
                                            return renderBlockInputForCategory(cat.id, isRequired, isMissing, selectedList);
                                          })()}

                                          {/* Input Masalah Kustom (2 Kolom: Objek + Aksi) di Mode Instan */}
                                          {(cat.id === "G" || openCustomInputCats[cat.id]) ? (
                                            <div className={cn("mt-3 pt-3 border-t", isDark ? "border-slate-800" : "border-sky-100")}>
                                              <label className={cn("text-[10px] font-bold uppercase mb-1.5 flex items-center justify-between", isDark ? "text-slate-400" : "text-slate-600")}>
                                                <span className="flex items-center gap-1">
                                                  <Edit3 className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                                                  Input Masalah Kustom
                                                </span>
                                                {manualInputObjek[cat.id]?.trim() && manualInputAksi[cat.id]?.trim() && (
                                                  <span className="text-[10px] font-black text-sky-600 dark:text-sky-400">
                                                    = {getCanonicalProblemDetail(cat.id, manualInputObjek[cat.id], manualInputAksi[cat.id])}
                                                  </span>
                                                )}
                                              </label>
                                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
                                                <input
                                                  type="text"
                                                  list={`dt-inst-objek-${cat.id}`}
                                                  value={manualInputObjek[cat.id] || ""}
                                                  onChange={(e) => handleManualObjekChange(cat.id, e.target.value)}
                                                  placeholder="1. Objek (contoh: L1, Benang...)"
                                                  className={cn(
                                                    "px-3 py-2 text-xs border rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 font-medium",
                                                    isDark
                                                      ? "border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500"
                                                      : "border-slate-200 bg-white text-slate-800 placeholder:text-slate-400"
                                                  )}
                                                />
                                                <datalist id={`dt-inst-objek-${cat.id}`}>
                                                  {(modularDefinitions[cat.id]?.objects || []).map((o) => (
                                                    <option key={o} value={o} />
                                                  ))}
                                                </datalist>

                                                <input
                                                  type="text"
                                                  list={`dt-inst-aksi-${cat.id}`}
                                                  value={manualInputAksi[cat.id] || ""}
                                                  onChange={(e) => handleManualAksiChange(cat.id, e.target.value)}
                                                  placeholder="2. Aksi (contoh: Putus, Narik...)"
                                                  className={cn(
                                                    "px-3 py-2 text-xs border rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 font-medium",
                                                    isDark
                                                      ? "border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500"
                                                      : "border-slate-200 bg-white text-slate-800 placeholder:text-slate-400"
                                                  )}
                                                />
                                                <datalist id={`dt-inst-aksi-${cat.id}`}>
                                                  {(modularDefinitions[cat.id]?.actions || []).map((a) => (
                                                    <option key={a} value={a} />
                                                  ))}
                                                </datalist>
                                              </div>

                                              <div className="flex items-center justify-end gap-2">
                                                {cat.id !== "G" && (
                                                  <button
                                                    type="button"
                                                    onClick={() => setOpenCustomInputCats((prev) => ({ ...prev, [cat.id]: false }))}
                                                    className="text-xs text-slate-400 hover:text-slate-600 px-2 py-1.5 cursor-pointer font-bold"
                                                    title="Tutup input kustom"
                                                  >
                                                    Batal
                                                  </button>
                                                )}
                                                <button
                                                  type="button"
                                                  onClick={() => handleAddManualDetail(cat.id)}
                                                  disabled={!(manualInputObjek[cat.id]?.trim() && manualInputAksi[cat.id]?.trim())}
                                                  className="px-4 py-2 bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 flex items-center gap-1.5 cursor-pointer shadow-2xs"
                                                >
                                                  <Plus className="w-3.5 h-3.5" />
                                                  <span>Tambah Masalah (Objek + Aksi)</span>
                                                </button>
                                              </div>
                                            </div>
                                          ) : (
                                            <div className={cn("mt-2 pt-2 border-t", isDark ? "border-slate-800/80" : "border-slate-100")}>
                                              <button
                                                type="button"
                                                onClick={() => setOpenCustomInputCats((prev) => ({ ...prev, [cat.id]: true }))}
                                                className={cn(
                                                  "text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer",
                                                  isDark ? "text-slate-400 hover:text-sky-400" : "text-slate-500 hover:text-sky-600"
                                                )}
                                              >
                                                <Plus className="w-3.5 h-3.5" />
                                                <span>+ Tambah Masalah Lain di Kategori Ini</span>
                                              </button>
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })()
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>

                        {/* Tombol Collapsible: Tampilkan Semua Kategori (C - G) vs Sembunyikan */}
                        <div className="pt-1.5">
                          <button
                            type="button"
                            onClick={handleToggleShowAllCategories}
                            className={cn(
                              "w-full py-2.5 px-4 rounded-xl border border-dashed flex items-center justify-center gap-2 text-xs font-bold transition-all cursor-pointer shadow-2xs active:scale-[0.99]",
                              isDark
                                ? "border-slate-700 bg-slate-900/60 hover:bg-slate-800 text-slate-300"
                                : "border-slate-300 bg-slate-50/80 hover:bg-slate-100 text-slate-600"
                            )}
                          >
                            {showAllCategories ? (
                              <>
                                <ChevronUp className="w-4 h-4 text-sky-500" />
                                <span>Sembunyikan Kategori Lainnya (Hanya Tampilkan Kode A & B)</span>
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-4 h-4 text-sky-500" />
                                <span>Tampilkan Semua Kategori Masalah (Kode C - G)</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })())}
              </div>
            </div>

            <div className="p-4 sm:p-5 border-t border-slate-100 bg-slate-50 flex gap-3">
              <button
                type="button"
                onClick={handleSaveNonDefectStop}
                disabled={isSavingEvent || isSavingMechanic}
                className="flex-1 h-12 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-extrabold text-xs sm:text-sm rounded-xl transition-all shadow-xs active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 px-3 text-center disabled:opacity-50 disabled:cursor-not-allowed"
                title="Simpan sebagai Gagal Cacat"
              >
                {isSavingEvent ? (
                  <div className="flex items-center justify-center gap-1.5">
                    <RefreshCw className="w-4 h-4 animate-spin text-amber-600" />
                    <span>Menyimpan...</span>
                  </div>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Gagal Cacat</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleSaveEvent}
                disabled={
                  isSavingEvent ||
                  isSavingMechanic ||
                  (problemInputMode === "per_pcs" && dikerjakanOleh === "Operator" && selectedPcsKeList.length > 1
                    ? (
                      selectedPcsKeList.length === 0 ||
                      selectedPcsKeList.some((k) => {
                        const pcsData = perPcsProblems[k];
                        const cats = pcsData?.categories || [];
                        if (cats.length === 0) return true;
                        const dets = pcsData?.details || {};
                        const manuals = pcsData?.manualDetails || {};
                        return cats.some((cat) => {
                          const hasDetails = (dets[cat] || []).length > 0;
                          const hasManual = !!(manuals[cat] || "").trim();
                          return !hasDetails && !hasManual;
                        });
                      })
                    )
                    : (
                      selectedCategories.length === 0 ||
                      selectedCategories.some((cat) => {
                        const hasDetails = (selectedDetails[cat] || []).length > 0;
                        const hasManual = !!(manualInputDetails[cat] || "").trim();
                        return !hasDetails && !hasManual;
                      })
                    )) ||
                  (dikerjakanOleh === "Operator" && pcsKeys.length > 1 && selectedPcsKeList.length === 0) ||
                  hasMissingMeter
                }
                className="flex-1 h-12 bg-sky-500 text-white font-bold text-xs sm:text-sm rounded-xl hover:bg-sky-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
              >
                {isSavingEvent || isSavingMechanic ? (
                  <div className="flex items-center justify-center gap-2">
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>{isSavingMechanic ? "Mengirim..." : "Menyimpan Masalah..."}</span>
                  </div>
                ) : (
                  unresolvedDowntime ? "Selesaikan Perbaikan" : "Simpan Masalah"
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Serah Terima Shift (Pengantian Operator) */}
      {showHandoffModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-sky-100 flex items-center justify-between bg-sky-50/80 shrink-0">
              <div className="flex items-center gap-2.5">
                <RefreshCw className="w-5 h-5 text-[#0070bc]" />
                <div>
                  <h3 className="font-black text-slate-900 text-sm sm:text-base">Serah Terima Shift</h3>
                  <p className="text-[10px] text-[#0070bc] font-semibold">Ganti petugas operator &amp; catat masalah shift sebelumnya</p>
                </div>
              </div>
              <button onClick={() => setShowHandoffModal(false)} className="p-1.5 text-slate-400 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto custom-scrollbar">
              {/* Pilihan Grup Shift */}
              <div>
                <label className="text-[10px] font-extrabold text-slate-600 uppercase mb-1.5 block">
                  Grup Shift Baru *
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {resolvedGroups.map((grp) => {
                    const grpIdStr = String(grp.id);
                    const isSelected = String(handoffGroupId) === grpIdStr;
                    return (
                      <button
                        key={grpIdStr}
                        type="button"
                        onClick={() => {
                          setHandoffGroupId(grpIdStr);
                          const opsInGroup = resolvedAllOperators.filter(
                            (op) => !op.shift || op.shift === grp.name
                          );
                          const currentOpStillInGroup = opsInGroup.find(
                            (op) => String(op.id) === String(handoffOperatorId)
                          );
                          if (currentOpStillInGroup) {
                            setHandoffOperatorId(String(currentOpStillInGroup.id));
                            setHandoffOperatorName(currentOpStillInGroup.name);
                          } else if (opsInGroup.length > 0) {
                            setHandoffOperatorId(String(opsInGroup[0].id));
                            setHandoffOperatorName(opsInGroup[0].name);
                          } else {
                            setHandoffOperatorId("");
                            setHandoffOperatorName("");
                          }
                        }}
                        className={cn(
                          "h-10 rounded-xl border text-xs font-black transition-all cursor-pointer",
                          isSelected
                            ? "bg-[#0070bc] text-white border-[#0070bc] shadow-sm shadow-[#0070bc]/20"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        )}
                      >
                        Grup {grp.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Pilihan Nama Operator sesuai Grup */}
              <div>
                <label className="text-[10px] font-extrabold text-slate-600 uppercase mb-1.5 block">
                  Petugas Shift Baru (Grup {handoffSelectedGroupName}) *
                </label>
                <select
                  value={handoffOperatorId || ""}
                  onChange={(e) => {
                    const chosenId = e.target.value;
                    setHandoffOperatorId(chosenId);
                    const found = handoffFilteredOperators.find(
                      (op) => String(op.id) === chosenId
                    );
                    setHandoffOperatorName(found ? found.name : "");
                  }}
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 bg-white focus:border-[#0070bc] focus:ring-2 focus:ring-[#0070bc]/20 outline-none"
                >
                  <option value="">-- Pilih Operator Grup {handoffSelectedGroupName} --</option>
                  {handoffFilteredOperators.map((op) => {
                    const isActive =
                      String(op.id) === String(watchedHeaderOperatorId) &&
                      op.name === currentOperatorName;
                    return (
                      <option key={op.id} value={String(op.id)}>
                        {op.name}
                        {isActive ? " (Operator Aktif)" : ""}
                      </option>
                    );
                  })}
                </select>
                <p className="text-[10.5px] text-slate-400 font-medium mt-1.5">
                  Perubahan grup &amp; nama operator di sini otomatis menyinkronkan data di menu Header.
                </p>
              </div>

              {/* Input Masalah / Kegiatan Shift Sebelumnya */}
              <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <label className="text-[10px] font-black text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Masalah / Kegiatan Shift Sebelumnya (Grup {activeBlock?.shift || "A"})</span>
                    </label>
                    <p className="text-[10.5px] text-amber-800/80 font-medium mt-0.5 leading-snug">
                      Isi jika kasus di shift sebelumnya berbeda (misal Turun Benang, Naik Beam, dll.) agar tercatat akurat per shift di laporan.
                    </p>
                  </div>
                  {(handoffProblemCategory || handoffProblemDetails.length > 0 || handoffProblemManual) && (
                    <button
                      type="button"
                      onClick={() => {
                        setHandoffProblemCategory("");
                        setHandoffProblemDetails([]);
                        setHandoffProblemManual("");
                      }}
                      className="text-[10px] font-bold text-amber-700 hover:text-amber-900 underline shrink-0 cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>

                {/* Pilihan Kode Kategori A-G */}
                <div className="space-y-1.5">
                  <div className="grid grid-cols-7 gap-1.5">
                    {PROBLEM_CATEGORIES.map((cat) => {
                      const isSel = handoffProblemCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => {
                            if (isSel) {
                              setHandoffProblemCategory("");
                              setHandoffProblemDetails([]);
                            } else {
                              setHandoffProblemCategory(cat.id);
                              setHandoffProblemDetails([]);
                            }
                          }}
                          title={cat.name}
                          className={cn(
                            "h-9 rounded-xl border text-xs font-black transition-all cursor-pointer",
                            isSel
                              ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                              : "bg-white text-slate-700 border-amber-200 hover:bg-amber-100/70"
                          )}
                        >
                          {cat.id}
                        </button>
                      );
                    })}
                  </div>
                  {handoffProblemCategory && (
                    <p className="text-[10.5px] font-bold text-amber-900 bg-white/80 px-2.5 py-1.5 rounded-lg border border-amber-200/80">
                      {PROBLEM_CATEGORIES.find((c) => c.id === handoffProblemCategory)?.name}
                    </p>
                  )}
                </div>

                {/* Pilihan Detail Masalah berdasarkan Kategori */}
                {handoffProblemCategory && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-extrabold text-slate-600 uppercase block">
                      Pilih Detail Masalah (Bisa lebih dari 1)
                    </span>
                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto custom-scrollbar p-1 bg-white/70 rounded-xl border border-amber-200/70">
                      {(dynamicProblemDetails[handoffProblemCategory] || []).map((det) => {
                        const isPicked = handoffProblemDetails.includes(det);
                        return (
                          <button
                            key={det}
                            type="button"
                            onClick={() => {
                              setHandoffProblemDetails((prev) =>
                                isPicked ? prev.filter((x) => x !== det) : [...prev, det]
                              );
                            }}
                            className={cn(
                              "px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all cursor-pointer text-left",
                              isPicked
                                ? "bg-[#0070bc] text-white border-[#0070bc] shadow-2xs"
                                : "bg-white text-slate-700 border-slate-200 hover:border-amber-400 hover:bg-amber-50"
                            )}
                          >
                            {det}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Input Manual Detail / Catatan Tambahan */}
                <div>
                  <input
                    type="text"
                    value={handoffProblemManual}
                    onChange={(e) => setHandoffProblemManual(e.target.value)}
                    placeholder="Ketik detail masalah manual (misal: Turun Benang, Naik Beam, dll.)"
                    className="w-full h-10 px-3 rounded-xl border border-amber-200 bg-white text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:border-[#0070bc] focus:ring-2 focus:ring-[#0070bc]/15 outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowHandoffModal(false)}
                className="flex-1 h-11 bg-white border border-slate-200 text-slate-600 font-bold rounded-xl text-xs hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleAddHandoffLog}
                className="flex-[2] h-11 bg-[#0070bc] hover:bg-[#005a96] text-white font-extrabold text-xs rounded-xl transition-all shadow-md shadow-[#0070bc]/20 active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Simpan Ganti Shift</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Catat Progres Perbaikan */}
      {showAddNoteModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col">
            <div className="p-4 sm:p-5 border-b border-sky-100 flex items-center justify-between bg-sky-50/80">
              <div className="flex items-center gap-2.5">
                <FileText className="w-5 h-5 text-[#0070bc]" />
                <div>
                  <h3 className="font-black text-slate-900 text-sm sm:text-base">Catat Progres Perbaikan</h3>
                  <p className="text-[10px] text-[#0070bc] font-semibold">Tambah catatan perkembangan penanganan mesin</p>
                </div>
              </div>
              <button onClick={() => setShowAddNoteModal(false)} className="p-1.5 text-slate-400 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              <div>
                <label className="text-[10px] font-extrabold text-slate-600 uppercase mb-1 block">Catatan Progres Perbaikan *</label>
                <textarea
                  rows={3}
                  value={progressNoteText}
                  onChange={(e) => setProgressNoteText(e.target.value)}
                  placeholder="Contoh: Pembongkaran dinamo selesai. Lanjut ganti bearing..."
                  className="w-full p-3 rounded-xl border border-slate-300 focus:border-[#0070bc] focus:ring-2 focus:ring-[#0070bc]/20 outline-none text-xs font-semibold text-slate-700 placeholder:text-slate-400"
                />
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex gap-2">
              <button
                type="button"
                onClick={() => setShowAddNoteModal(false)}
                className="flex-1 h-11 bg-white border border-slate-200 text-slate-600 font-bold rounded-xl text-xs hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleAddProgressNote}
                disabled={!progressNoteText.trim()}
                className="flex-[2] h-11 bg-[#0070bc] hover:bg-[#005a96] text-white font-extrabold text-xs rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-md shadow-[#0070bc]/20 active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <FileText className="w-4 h-4" />
                <span>Simpan Catatan</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Block Mesin */}
      {showConfirmBlockModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-6 text-center space-y-4">
              <Lock className="w-8 h-8 text-slate-700 mx-auto" />
              <div>
                <h3 className="text-base font-black text-slate-800 uppercase tracking-wide">
                  Konfirmasi Block Mesin
                </h3>
                <p className="text-xs font-medium text-slate-500 mt-2 leading-relaxed">
                  Apakah Anda yakin ingin memblokir <strong className="text-slate-800">Mesin {targetMc}</strong>? Mesin akan ditandai dalam status perbaikan khusus.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowConfirmBlockModal(false)}
                  className="h-11 rounded-xl border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-100 transition-all cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={executeBlockMachine}
                  className="h-11 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-extrabold text-xs transition-all shadow-md shadow-slate-800/20 active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Lock className="w-4 h-4" />
                  <span>Ya, Block Mesin</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Batalkan Block */}
      {showConfirmCancelModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-red-100 overflow-hidden">
            <div className="p-6 text-center space-y-4">
              <AlertTriangle className="w-8 h-8 text-red-600 mx-auto" />
              <div>
                <h3 className="text-base font-black text-slate-800 uppercase tracking-wide">
                  Batalkan Block Mesin?
                </h3>
                <p className="text-xs font-medium text-slate-500 mt-2 leading-relaxed">
                  Apakah Anda yakin ingin membatalkan status Block <strong className="text-red-600">Mesin {targetMc}</strong>? {activeBlock?.isAutoBlocked ? "Draft laporan auto-block yang sempat tersimpan di sistem juga akan otomatis dibatalkan/dihapus." : "Status block akan dibersihkan tanpa disimpan ke database."}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowConfirmCancelModal(false)}
                  className="h-11 rounded-xl border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-100 transition-all cursor-pointer"
                >
                  Kembali
                </button>
                <button
                  type="button"
                  onClick={executeCancelBlock}
                  className="h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs transition-all shadow-md shadow-red-600/20 active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <X className="w-4 h-4" />
                  <span>Ya, Batalkan</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Password Akses Mode Simulasi */}
      {showSimPasswordModal && (() => {
        const submitSimPassword = () => {
          if (simPasswordInput.trim() === "1107") {
            setShowSimPasswordModal(false);
            setSimPasswordInput("");
            setSimPasswordError(null);
            handleStartLocalBlockSimulation();
          } else {
            setSimPasswordError("Password salah. Silakan coba lagi.");
          }
        };

        return (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
            <div className="bg-white rounded-3xl w-full max-w-xs shadow-2xl border border-violet-200 overflow-hidden">
              <div className="p-5 space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-violet-100 text-violet-700 flex items-center justify-center shrink-0">
                    <Lock className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-800 uppercase tracking-wide">
                      Password Simulasi
                    </h3>
                    <p className="text-[11px] font-medium text-slate-500">
                      Masukkan password untuk membuka mode simulasi
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <input
                    type="password"
                    inputMode="numeric"
                    autoFocus
                    value={simPasswordInput}
                    onChange={(e) => {
                      setSimPasswordInput(e.target.value);
                      if (simPasswordError) setSimPasswordError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        submitSimPassword();
                      }
                    }}
                    placeholder="Masukkan password..."
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 outline-none text-sm font-bold text-slate-800 tracking-widest"
                  />
                  {simPasswordError && (
                    <p className="text-[11px] font-bold text-rose-600">{simPasswordError}</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSimPasswordModal(false);
                      setSimPasswordInput("");
                      setSimPasswordError(null);
                    }}
                    className="h-10 rounded-xl border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-100 transition-all cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={submitSimPassword}
                    className="h-10 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-extrabold text-xs transition-all shadow-md shadow-violet-600/20 active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>Masuk</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Konfirmasi Ringkas Unblock (Saat Checklist Shift Berjalan Sudah Terisi) */}
      {showQuickUnblockModal && (
        <div
          className="fixed inset-0 z-[115] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSavingMechanic) {
              handleCloseModal();
            }
          }}
        >
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-emerald-100 overflow-hidden">
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-base font-black text-slate-800 uppercase tracking-wide">
                      Unblock Mesin Sekarang?
                    </h3>
                    <p className="text-[11px] font-semibold text-slate-500">
                      Durasi stop: <strong className="text-emerald-700 font-mono">{formatTimer(tempDuration)}</strong>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSavingMechanic}
                  onClick={handleCloseModal}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold text-emerald-800 uppercase tracking-wider">
                  <span>Kendala Shift {unblockShift} (Sudah Terisi)</span>
                  <button
                    type="button"
                    disabled={isSavingMechanic}
                    onClick={handleSwitchQuickUnblockToFullModal}
                    className="text-[#0070bc] hover:underline font-extrabold cursor-pointer normal-case"
                  >
                    Ubah Kendala
                  </button>
                </div>
                <p className="text-xs font-bold text-slate-800 leading-snug">
                  {quickUnblockSummaryText}
                </p>
              </div>

              <div>
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 block mb-1">
                  Petugas Penyelesai (Grup {unblockShift})
                </label>
                <select
                  value={unblockOperatorName}
                  disabled={isSavingMechanic}
                  onChange={(e) => {
                    const newName = e.target.value;
                    setUnblockOperatorName(newName);
                    const found = resolvedAllOperators.find((o) => o.name === newName);
                    if (found && setValue) {
                      setValue("operatorId", String(found.id), { shouldDirty: true });
                    }
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                >
                  <option value="">-- Pilih Operator Grup {unblockShift} --</option>
                  {resolvedAllOperators
                    .filter((op) => !op.shift || op.shift === unblockShift)
                    .map((op) => (
                      <option key={op.id} value={op.name}>
                        {op.name} {op.name === currentOperatorName ? "(Sedang Aktif)" : ""}
                      </option>
                    ))}
                </select>
              </div>

              {quickUnblockMissingPrevCount > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[10.5px] font-medium text-amber-800 flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    {quickUnblockMissingPrevCount} shift sebelumnya belum terisi di checklist (tetap bisa lanjut unblock).
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isSavingMechanic}
                  onClick={handleCloseModal}
                  className="h-11 rounded-xl border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-100 transition-all cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isSavingMechanic || !unblockOperatorName.trim()}
                  onClick={executeQuickUnblock}
                  className="h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs transition-all shadow-md shadow-emerald-600/20 active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isSavingMechanic ? "Menyimpan..." : "Ya, Unblock Mesin"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Batalkan Timer Downtime */}
      {showCancelTimerConfirmModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-red-100 overflow-hidden">
            <div className="p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6 text-red-600" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-800 uppercase tracking-wide">
                  Batalkan Timer Downtime?
                </h3>
                <p className="text-xs font-medium text-slate-500 mt-2 leading-relaxed">
                  Apakah Anda yakin ingin membatalkan timer perbaikan ini? Waktu terhitung (<strong className="text-red-600 font-mono">{formatTimer(liveTimerSeconds)}</strong>) akan direset dan <span className="underline decoration-red-400">tidak akan disimpan</span>.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCancelTimerConfirmModal(false)}
                  className="h-11 rounded-xl border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-100 transition-all cursor-pointer"
                >
                  Tidak, Lanjutkan
                </button>
                <button
                  type="button"
                  onClick={executeCancelTimer}
                  className="h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs transition-all shadow-md shadow-red-600/20 active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <X className="w-4 h-4" />
                  <span>Ya, Batalkan Timer</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Khusus Gagal Cacat (Hanya Pilihan PCS & Input Meter) */}
      {showGagalCacatModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 animate-fadeIn">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-slate-100 flex flex-col max-h-[90vh] overflow-hidden animate-scaleUp">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-emerald-50/80">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-emerald-100 text-emerald-700 rounded-2xl flex items-center justify-center shrink-0 shadow-xs">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-slate-800 text-sm sm:text-base">
                    Catat Gagal Cacat
                  </h3>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Durasi:
                    </span>
                    <span className="font-mono font-black text-xs text-emerald-800 bg-emerald-100/80 px-2 py-0.5 rounded-lg border border-emerald-200/60">
                      {formatTimer(tempDuration)}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowGagalCacatModal(false);
                  setEditingIndex(null);
                  setBatchClassifyIds([]);
                }}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/80 rounded-xl transition-colors cursor-pointer shrink-0 ml-2"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 overflow-y-auto custom-scrollbar flex-1 space-y-4">
              <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-2xl flex items-start gap-2.5 shadow-2xs">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <p className="text-[11px] text-emerald-900 font-semibold leading-relaxed">
                  Mesin berhenti namun <strong>tidak ada cacat kain</strong>.
                </p>
              </div>

              {/* Pilihan PCS & Input Meter di bawah PCS */}
              {pcsCount > 1 && (
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/80 space-y-3">
                  {/* Top Bar: Target PCS & Tombol Pilih Semua PCS */}
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70">
                    <div>
                      <label className="text-[10px] font-black text-slate-700 uppercase tracking-wider block">
                        Target PCS:
                      </label>
                      <span className="text-[11px] font-semibold text-slate-500">
                        {selectedPcsKeList.length === pcsCount
                          ? "Berlaku untuk SEMUA PCS"
                          : selectedPcsKeList.length === 0
                            ? "Belum ada PCS dipilih"
                            : `${selectedPcsKeList.length} dari ${pcsCount} PCS dipilih`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleSelectAllPcs}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer shadow-xs active:scale-95 flex items-center gap-1.5 ${selectedPcsKeList.length === pcsCount
                        ? "bg-emerald-600 text-white shadow-emerald-600/20"
                        : "bg-white text-slate-700 border border-slate-300 hover:bg-slate-100"
                        }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{selectedPcsKeList.length === pcsCount ? "Semua PCS" : "Pilih Semua PCS"}</span>
                    </button>
                  </div>

                  {/* Tombol Nomor PCS Individual */}
                  <div>
                    <p className="text-[9px] text-slate-400 font-semibold mb-1.5">
                      Ketuk nomor PCS untuk memilih atau membatalkan:
                    </p>
                    <div className={`grid gap-2 w-full ${pcsCount === 2 ? "grid-cols-2" : pcsCount === 3 ? "grid-cols-3" : "grid-cols-3 sm:grid-cols-4"}`}>
                      {pcsKeys.map((pcsKey) => {
                        const isSelected = selectedPcsKeList.includes(pcsKey);
                        return (
                          <button
                            key={pcsKey}
                            type="button"
                            onClick={() => handleTogglePcs(pcsKey)}
                            className={`w-full h-10 flex items-center justify-center rounded-xl text-xs font-black transition-all border shadow-xs cursor-pointer active:scale-95 ${isSelected
                              ? "bg-emerald-600 border-emerald-600 text-white shadow-emerald-600/20 ring-2 ring-emerald-400/30"
                              : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                              }`}
                          >
                            PCS {pcsKey}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Input Meter jika kain jenis meteran */}
                  {showMeterInput && selectedPcsKeList.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-200/70">
                      {selectedPcsKeList.length === 1 ? (
                        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/90 shadow-2xs space-y-2 transition-all animate-fadeIn">
                          <div className="flex items-center justify-between">
                            <label className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                              <Box className="w-4 h-4 text-emerald-600" />
                              Posisi Letak Meter (PCS {selectedPcsKeList[0]})
                            </label>
                            <span className="text-[10px] font-bold text-rose-500 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-100">
                              * Wajib Diisi
                            </span>
                          </div>

                          <div className="relative flex items-center">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={inputMeters[selectedPcsKeList[0]] || ""}
                              onChange={(e) => handlePcsMeterChange(selectedPcsKeList[0], e.target.value)}
                              placeholder="Contoh: 18"
                              className={`w-full h-11 pl-4 pr-16 text-left sm:text-center rounded-xl border text-sm font-bold font-mono transition-all shadow-inner ${!inputMeters[selectedPcsKeList[0]] || inputMeters[selectedPcsKeList[0]].trim() === ""
                                ? "border-slate-300 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 bg-slate-50/50 text-slate-800 placeholder:text-slate-400"
                                : "border-emerald-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 bg-emerald-50/30 text-emerald-900"
                                }`}
                            />
                            <span className="absolute right-3.5 px-2 py-0.5 bg-slate-100 rounded-md text-xs font-bold text-slate-500 pointer-events-none border border-slate-200">
                              meter
                            </span>
                          </div>

                          <p className="text-[10px] text-slate-500 flex items-center gap-1.5">
                            <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span>Titik posisi meter saat mesin berhenti khusus pada PCS {selectedPcsKeList[0]}.</span>
                          </p>
                        </div>
                      ) : (
                        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/90 shadow-2xs space-y-2.5 transition-all animate-fadeIn">
                          <div className="flex items-center justify-between">
                            <label className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                              <Box className="w-4 h-4 text-emerald-600" />
                              Posisi Letak Meter ({selectedPcsKeList.length === pcsCount ? "Semua PCS" : `${selectedPcsKeList.length} PCS Terpilih`})
                            </label>
                            {selectedPcsKeList.length > 1 && (
                              <button
                                type="button"
                                onClick={handleSyncAllMeters}
                                className="text-[10px] font-bold text-emerald-600 hover:text-emerald-800 hover:underline cursor-pointer flex items-center gap-1 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200/70"
                                title="Samakan seluruh nilai meter dengan meter pertama yang terisi"
                              >
                                <Link2 className="w-3 h-3 text-emerald-600 shrink-0" />
                                <span>Samakan Semua</span>
                              </button>
                            )}
                          </div>

                          <div className={`grid gap-2.5 w-full ${selectedPcsKeList.length === 2 ? "grid-cols-2" :
                            selectedPcsKeList.length === 3 ? "grid-cols-3" :
                              "grid-cols-2 sm:grid-cols-4"
                            }`}>
                            {selectedPcsKeList.map((pcsKey) => {
                              const val = inputMeters[pcsKey] || "";
                              const isMeterEmpty = !val || val.trim() === "";
                              const isCustom = Boolean(customizedPcsKeys[pcsKey]);
                              const isAutoFilled = !isCustom && Boolean(leaderPcsKey) && pcsKey !== leaderPcsKey && Boolean(val);
                              return (
                                <div key={pcsKey} className="flex flex-col gap-1.5 p-2 rounded-xl border border-slate-200/80 bg-slate-50/60">
                                  <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-black text-slate-700">PCS {pcsKey}</span>
                                    {isCustom ? (
                                      <span className="text-[8.5px] font-bold text-violet-700 bg-violet-100/80 px-1.5 py-0.5 rounded border border-violet-200">Kustom</span>
                                    ) : isAutoFilled ? (
                                      <span className="text-[8.5px] font-bold text-emerald-600 bg-emerald-100/80 px-1.5 py-0.5 rounded border border-emerald-200">Otomatis</span>
                                    ) : null}
                                  </div>
                                  <div className="relative flex items-center">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={val}
                                      onChange={(e) => handlePcsMeterChange(pcsKey, e.target.value)}
                                      placeholder="0"
                                      className={`w-full h-9 pl-2 pr-7 text-center rounded-lg border text-xs font-bold font-mono transition-all ${isMeterEmpty
                                        ? "border-slate-300 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 bg-white text-slate-800 placeholder:text-slate-400"
                                        : "border-emerald-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 text-emerald-900 bg-emerald-50/50"
                                        }`}
                                    />
                                    <span className="absolute right-2 text-[10px] font-bold text-slate-400 pointer-events-none">
                                      m
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <p className="text-[9.5px] text-slate-500 flex items-center gap-1.5">
                            <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span>Ketik pada salah satu PCS akan otomatis mengisi PCS lainnya. Kotak tetap bisa diedit masing-masing jika meternya berbeda.</span>
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {selectedPcsKeList.length === 0 ? (
                    <p className="text-[10px] text-rose-500 font-bold mt-1 animate-pulse flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      <span>Wajib memilih minimal 1 PCS!</span>
                    </p>
                  ) : showMeterInput && selectedPcsKeList.some((k) => !inputMeters[k] || inputMeters[k].trim() === "") ? (
                    <p className="text-[10px] text-rose-500 font-bold mt-1 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      <span>
                        {selectedPcsKeList.length === 1
                          ? `Nilai meter untuk PCS ${selectedPcsKeList[0]} belum diisi!`
                          : "Lengkapi nilai meter untuk setiap PCS yang dipilih!"}
                      </span>
                    </p>
                  ) : null}
                </div>
              )}

              {/* Jika hanya 1 PCS dan showMeterInput */}
              {pcsCount === 1 && showMeterInput && (
                <div className={`p-4 rounded-2xl border shadow-sm transition-all animate-fadeIn ${(!inputMeters[pcsKeys[0]] || inputMeters[pcsKeys[0]].trim() === "") && (!singleMeterInput || singleMeterInput.trim() === "")
                  ? "bg-rose-50/70 border-rose-300"
                  : "bg-emerald-50 border-emerald-200/60"
                  }`}>
                  <label className="text-[10px] font-black text-slate-800 uppercase tracking-wider mb-2 block flex items-center gap-1.5">
                    <Box className="w-4 h-4 text-emerald-600" />
                    Posisi Letak Meter <span className="text-rose-500 font-black">* (Wajib Diisi)</span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={inputMeters[pcsKeys[0]] || singleMeterInput || ""}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9]/g, "");
                      setSingleMeterInput(val);
                      setInputMeters((prev) => ({ ...prev, [pcsKeys[0]]: val }));
                    }}
                    placeholder="Contoh: 12"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm font-bold font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                  />
                  {(!inputMeters[pcsKeys[0]] || inputMeters[pcsKeys[0]].trim() === "") && (!singleMeterInput || singleMeterInput.trim() === "") && (
                    <p className="text-[10px] font-bold text-rose-600 mt-2 flex items-center gap-1 animate-pulse">
                      Nilai meter wajib diisi sebelum menyimpan!
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-4 sm:p-5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setShowGagalCacatModal(false);
                  setEditingIndex(null);
                  setBatchClassifyIds([]);
                }}
                className="px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-200/80 rounded-xl transition-all cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  handleSaveNonDefectStop();
                }}
                disabled={
                  isSavingEvent ||
                  isSavingMechanic ||
                  (pcsKeys.length > 1 && selectedPcsKeList.length === 0) ||
                  hasMissingMeter
                }
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-black rounded-xl transition-all shadow-md shadow-emerald-600/20 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Simpan Gagal Cacat</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Self-Report Shift (Checklist Shift Mesin Mati) */}
      {shiftReportTarget && (
        <div className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-slate-900 text-sm sm:text-base">
                  Laporan Shift {shiftReportTarget.shiftGroup} ({shiftReportTarget.shiftName})
                </h3>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                  Tanggal Operasional: {shiftReportTarget.shiftDate} • Isi pekerjaan shift Anda sendiri
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShiftReportTarget(null)}
                className="p-1.5 text-slate-400 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              {shiftReportError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-start gap-2 animate-fadeIn">
                  <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <span className="flex-1 leading-snug">{shiftReportError}</span>
                  <button
                    type="button"
                    onClick={() => setShiftReportError(null)}
                    className="text-rose-400 hover:text-rose-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Info Shift yang Sudah Diisi Sebelumnya */}
              {(() => {
                const reportsObj: Record<string, MachineBlockShiftReport> = activeBlock?.shiftReports || {};
                const targetKey = `${shiftReportTarget.shiftDate}::${shiftReportTarget.shiftGroup}`;
                const initGrp = getInitialBlockShiftGroup(activeBlock, "A");
                const effectiveNow = activeBlock?.isSimulatedLocal
                  ? Date.now() + simExtraHours * 3600 * 1000
                  : Date.now();
                const segs = activeBlock
                  ? getShiftBoundarySegments(
                    activeBlock.startTime,
                    Math.max(effectiveNow, (activeBlock.startTime || Date.now()) + 60 * 1000),
                    initGrp
                  )
                  : [];
                const segOrder = new Map<string, number>();
                segs.forEach((s, i) => segOrder.set(`${s.shiftDate}::${s.shiftGroup}`, i));
                const targetIdx = segOrder.has(targetKey) ? segOrder.get(targetKey)! : Number.MAX_SAFE_INTEGER;
                const filledEntries = Object.entries(reportsObj)
                  .filter(([k, v]) => {
                    if (k === targetKey || !v || !v.operatorName || !v.detail) return false;
                    const entryIdx = segOrder.get(k);
                    if (entryIdx !== undefined && targetIdx !== Number.MAX_SAFE_INTEGER) {
                      return entryIdx < targetIdx;
                    }
                    return v.shiftDate < shiftReportTarget.shiftDate;
                  })
                  .sort((a, b) => {
                    const idxA = segOrder.get(a[0]) ?? -1;
                    const idxB = segOrder.get(b[0]) ?? -1;
                    if (idxA !== idxB) return idxB - idxA;
                    return (b[1].updatedAt || 0) - (a[1].updatedAt || 0);
                  });
                if (filledEntries.length === 0) return null;
                const latest = filledEntries[0][1];
                const latestShortDate = latest.shiftDate.split("-").reverse().slice(0, 2).join("/");
                return (
                  <div className="p-3 rounded-xl bg-sky-50/80 border border-sky-200 text-sky-900 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-sky-700 flex items-center gap-1">
                        <Info className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                        <span>Catatan Shift Sebelumnya ({latestShortDate} • Grup {latest.shiftGroup})</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const lastAct =
                            Array.isArray(latest.activities) && latest.activities.length > 0
                              ? latest.activities[latest.activities.length - 1]
                              : null;
                          const copyKat = lastAct?.kategori || latest.kategori || "D";
                          const copyDet = lastAct?.detail || latest.detail || "";
                          setShiftReportKat(copyKat);
                          setShiftReportDetail(copyDet);
                          setShiftReportActivities((prev) => {
                            if (prev.length === 0) {
                              return [
                                {
                                  id: `act-0-${Date.now()}`,
                                  kategori: copyKat,
                                  detail: copyDet,
                                  startHm: formatEpochToWibHm(shiftReportTarget.startTime),
                                },
                              ];
                            }
                            const next = [...prev];
                            next[0] = { ...next[0], kategori: copyKat, detail: copyDet };
                            return next;
                          });
                          setShiftReportError(null);
                        }}
                        className="px-2 py-0.5 rounded-md bg-white hover:bg-sky-100 border border-sky-300 text-[10px] font-extrabold text-[#0070bc] transition-colors cursor-pointer shrink-0"
                        title="Salin kode & detail dari shift sebelumnya"
                      >
                        Lanjutkan
                      </button>
                    </div>
                    <p className="text-xs font-bold text-slate-800 leading-snug">
                      {latest.operatorName}: <span className="text-[#0070bc]">[{latest.kategori}]</span> {latest.detail}
                    </p>
                  </div>
                );
              })()}

              {/* Grup & Operator Select */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                    Grup
                  </label>
                  <select
                    value={shiftReportGroup}
                    onChange={(e) => {
                      const nextGrp = e.target.value as "A" | "B" | "C";
                      setShiftReportGroup(nextGrp);
                      const curOp = resolvedAllOperators.find((o) => String(o.id) === shiftReportOpId);
                      if (curOp && curOp.shift && curOp.shift !== nextGrp) {
                        setShiftReportOpId("");
                        setShiftReportOpName("");
                      }
                    }}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-[#0070bc]/30 focus:border-[#0070bc]"
                  >
                    <option value="A">Grup A</option>
                    <option value="B">Grup B</option>
                    <option value="C">Grup C</option>
                  </select>
                </div>

                <div className="col-span-2 space-y-1.5">
                  <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                    Nama Operator
                  </label>
                  <select
                    value={shiftReportOpId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setShiftReportOpId(val);
                      setShiftReportError(null);
                      const opObj = resolvedAllOperators.find((o) => String(o.id) === val);
                      setShiftReportOpName(opObj ? opObj.name : "");
                    }}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-[#0070bc]/30 focus:border-[#0070bc]"
                  >
                    <option value="">-- Pilih Operator --</option>
                    {resolvedAllOperators
                      .filter((op) => !op.shift || op.shift === shiftReportGroup)
                      .sort((a, b) => String(a.name).localeCompare(String(b.name)))
                      .map((op) => (
                        <option key={op.id} value={String(op.id)}>
                          {op.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {/* Daftar Kegiatan dalam Shift Ini (mendukung 1 kegiatan atau pecah multi-kegiatan) */}
              {(() => {
                const segStartMs = shiftReportTarget.startTime;
                const segEndMs = shiftReportTarget.endTime;
                const totalSegSec = Math.max(60, Math.round((segEndMs - segStartMs) / 1000));
                const list =
                  shiftReportActivities.length > 0
                    ? shiftReportActivities
                    : [
                      {
                        id: "act-0",
                        kategori: shiftReportKat || "D",
                        detail: shiftReportDetail,
                        startHm: formatEpochToWibHm(segStartMs),
                      },
                    ];

                // Hitung preview rentang & durasi real setiap kegiatan agar totalnya selalu 100% pas
                const resolvedStarts = list.map((a, idx) =>
                  idx === 0 ? segStartMs : resolveHmInsideSegment(a.startHm, segStartMs, segEndMs)
                );

                return (
                  <div className="space-y-3">
                    {list.map((act, idx) => {
                      const sMs = resolvedStarts[idx];
                      const eMs = idx < list.length - 1 ? Math.max(sMs + 60_000, resolvedStarts[idx + 1]) : segEndMs;
                      const sliceSec = Math.max(60, Math.round((eMs - sMs) / 1000));
                      const isMulti = list.length > 1;

                      const updateAct = (patch: Partial<typeof act>) => {
                        setShiftReportActivities((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
                        );
                        setShiftReportError(null);
                      };

                      const isLocked = Boolean((act as { locked?: boolean }).locked);

                      if (isLocked) {
                        return (
                          <div
                            key={act.id || idx}
                            className="p-3 rounded-2xl border border-slate-200 bg-slate-100/80 space-y-1.5"
                          >
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2 py-0.5 rounded-md bg-slate-600 text-white text-[10px] font-black">
                                Kegiatan {idx + 1}
                              </span>
                              <span className="text-[10.5px] font-extrabold text-slate-600 tabular-nums">
                                {formatEpochToWibHm(sMs)} – {formatEpochToWibHm(eMs)} ({formatShortHmDuration(sliceSec)})
                              </span>
                            </div>
                            <p className="text-xs font-bold text-slate-700 leading-snug">
                              <span className="text-[#0070bc] font-black mr-1.5">[{act.kategori}]</span>
                              {act.detail || "-"}
                            </p>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={act.id || idx}
                          className={cn(
                            "space-y-2.5",
                            isMulti
                              ? "p-3 rounded-2xl border border-slate-200 bg-slate-50/70"
                              : ""
                          )}
                        >
                          {isMulti && (
                            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/80">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="px-2 py-0.5 rounded-md bg-slate-800 text-white text-[10px] font-black">
                                  Kegiatan {idx + 1}
                                </span>
                                <span className="text-[10.5px] font-extrabold text-[#0070bc] tabular-nums">
                                  {formatEpochToWibHm(sMs)} – {formatEpochToWibHm(eMs)} ({formatShortHmDuration(sliceSec)})
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                {idx > 0 && (
                                  <div className="flex items-center gap-1">
                                    <span className="text-[10px] font-bold text-slate-500">Mulai:</span>
                                    <input
                                      type="time"
                                      value={act.startHm}
                                      onChange={(e) => updateAct({ startHm: e.target.value })}
                                      className="px-1.5 py-0.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-800 tabular-nums focus:outline-none focus:border-[#0070bc]"
                                    />
                                  </div>
                                )}
                                {idx > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShiftReportActivities((prev) => prev.filter((_, i) => i !== idx))
                                    }
                                    className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                                    title="Hapus kegiatan ini"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Kode Kategori */}
                          <div className="space-y-1.5">
                            <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                              Kode Masalah / Kegiatan
                            </label>
                            <div className="grid grid-cols-2 gap-1.5">
                              {["D", "B", "C", "E", "F", "A", "G"].map((kat) => {
                                const catMeta = PROBLEM_CATEGORIES.find((c) => c.id === kat);
                                const isActive = act.kategori === kat;
                                return (
                                  <button
                                    key={kat}
                                    type="button"
                                    onClick={() => updateAct({ kategori: kat })}
                                    className={cn(
                                      "px-2.5 py-2 rounded-xl border transition-all cursor-pointer flex items-center gap-2 text-left",
                                      kat === "G" ? "col-span-2" : "",
                                      isActive
                                        ? "bg-[#0070bc] text-white border-[#0070bc] shadow-sm"
                                        : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                                    )}
                                  >
                                    <span
                                      className={cn(
                                        "w-6 h-6 rounded-lg text-[11px] font-black flex items-center justify-center shrink-0",
                                        isActive
                                          ? "bg-white/20 text-white"
                                          : "bg-slate-100 text-slate-800 border border-slate-200"
                                      )}
                                    >
                                      {kat}
                                    </span>
                                    <span className="text-[11px] font-bold leading-tight truncate">
                                      {catMeta?.shortLabel || `Kode ${kat}`}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                            <p className="text-[10px] text-slate-500 font-medium">
                              {PROBLEM_CATEGORIES.find((c) => c.id === act.kategori)?.name || ""}
                            </p>
                          </div>

                          {/* Detail Keterangan */}
                          <div className="space-y-1.5">
                            <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                              Detail Pekerjaan / Kendala
                            </label>
                            <textarea
                              rows={2}
                              value={act.detail}
                              onChange={(e) => updateAct({ detail: e.target.value })}
                              placeholder="Contoh: Sambung L2 3,5 beam / Ngelancarin / Perbaikan elektrik"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0070bc]/30 focus:border-[#0070bc]"
                            />
                            {(PROBLEM_DETAILS[act.kategori] || []).length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {(PROBLEM_DETAILS[act.kategori] || []).slice(0, 6).map((preset) => (
                                  <button
                                    key={preset}
                                    type="button"
                                    onClick={() =>
                                      updateAct({
                                        detail: act.detail.trim()
                                          ? act.detail.toLowerCase().includes(preset.toLowerCase())
                                            ? act.detail
                                            : `${act.detail.trim()}, ${preset}`
                                          : preset,
                                      })
                                    }
                                    className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-sky-50 hover:text-[#0070bc] border border-slate-200 text-[10px] font-bold text-slate-600 transition-colors cursor-pointer"
                                  >
                                    + {preset}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleAddShiftActivity}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-[#0070bc] border border-sky-200 text-[11px] font-extrabold transition-colors cursor-pointer"
                      >
                        <span>+ Pecah / Tambah Kegiatan di Shift Ini</span>
                      </button>
                      <span className="text-[10.5px] font-bold text-slate-500 tabular-nums">
                        Total: {formatShortHmDuration(totalSegSec)} ({list.length} kegiatan)
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShiftReportTarget(null)}
                disabled={isSavingShiftReport}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200/80 transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveShiftReport}
                disabled={isSavingShiftReport}
                className="px-5 py-2 rounded-xl bg-[#0070bc] hover:bg-[#005a99] text-white text-xs font-black shadow-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{isSavingShiftReport ? "Menyimpan..." : "Simpan Shift Ini"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification untuk Checklist Shift */}
      {shiftReportToast && (
        <div className="fixed bottom-5 right-5 z-[140] max-w-sm bg-slate-900/95 text-white px-4 py-3 rounded-2xl shadow-2xl border border-slate-700/80 flex items-center gap-2.5 animate-fadeIn">
          {shiftReportToast.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-sky-400 shrink-0" />
          )}
          <span className="text-xs font-bold leading-snug">{shiftReportToast.message}</span>
          <button
            type="button"
            onClick={() => setShiftReportToast(null)}
            className="text-slate-400 hover:text-white p-0.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}