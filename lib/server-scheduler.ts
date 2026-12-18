/**
 * Internal Background Scheduler untuk DJI Factory
 * ============================================================================================
 * Menjalankan sinkronisasi otomatis Google Sheets terjadwal langsung dari server Node.js (VPS),
 * sehingga berjalan 100% otomatis tanpa memerlukan browser dibuka atau konfigurasi crontab Linux manual.
 * Menggunakan zona waktu resmi pabrik: Asia/Jakarta (WIB).
 */

import {
  syncAllMonthlyMachines,
  getAutoSyncScheduleSettings,
  syncAllPotongKainMachines,
  getPotongKainScheduleSettings,
  syncAllDailyInspectMending,
  getDailyInspectMendingScheduleSettings,
  syncAllDesignReportMachines,
  getDesignReportScheduleSettings,
} from "@/actions/google-sheet-actions";
import {
  getAnomalyMonitorSettings,
  runAnomalyScanAndNotify,
} from "@/actions/anomaly-actions";

declare global {
  // eslint-disable-next-line no-var
  var __dji_server_scheduler_started: boolean | undefined;
  // eslint-disable-next-line no-var
  var __dji_scheduler_cache_invalidate: (() => void) | undefined;
  // eslint-disable-next-line no-var
  var __dji_anomaly_cache_invalidate: (() => void) | undefined;
}

interface CachedItem<T> {
  data: T;
  cachedAt: number;
}

// In-Memory Cache dengan TTL 10 menit untuk memangkas >95% query berulang ke database
const CACHE_TTL_MS = 10 * 60 * 1000;

let cachedMonthly: CachedItem<Awaited<ReturnType<typeof getAutoSyncScheduleSettings>>> | null = null;
let cachedPotong: CachedItem<Awaited<ReturnType<typeof getPotongKainScheduleSettings>>> | null = null;
let cachedDaily: CachedItem<Awaited<ReturnType<typeof getDailyInspectMendingScheduleSettings>>> | null = null;
let cachedDesignReport: CachedItem<Awaited<ReturnType<typeof getDesignReportScheduleSettings>>> | null = null;
let cachedAnomalySettings: CachedItem<Awaited<ReturnType<typeof getAnomalyMonitorSettings>>> | null = null;

export function invalidateServerSchedulerCache() {
  cachedMonthly = null;
  cachedPotong = null;
  cachedDaily = null;
  cachedDesignReport = null;
  cachedAnomalySettings = null;
}

// Simpan fungsi invalidasi di globalThis agar bisa dipanggil saat form setting disimpan
globalThis.__dji_scheduler_cache_invalidate = invalidateServerSchedulerCache;
globalThis.__dji_anomaly_cache_invalidate = () => {
  cachedAnomalySettings = null;
};

async function getCachedMonthlySettings() {
  const now = Date.now();
  if (!cachedMonthly || now - cachedMonthly.cachedAt > CACHE_TTL_MS) {
    const data = await getAutoSyncScheduleSettings();
    cachedMonthly = { data, cachedAt: now };
  }
  return cachedMonthly.data;
}

async function getCachedPotongSettings() {
  const now = Date.now();
  if (!cachedPotong || now - cachedPotong.cachedAt > CACHE_TTL_MS) {
    const data = await getPotongKainScheduleSettings();
    cachedPotong = { data, cachedAt: now };
  }
  return cachedPotong.data;
}

async function getCachedDailySettings() {
  const now = Date.now();
  if (!cachedDaily || now - cachedDaily.cachedAt > CACHE_TTL_MS) {
    const data = await getDailyInspectMendingScheduleSettings();
    cachedDaily = { data, cachedAt: now };
  }
  return cachedDaily.data;
}

async function getCachedDesignReportSettings() {
  const now = Date.now();
  if (!cachedDesignReport || now - cachedDesignReport.cachedAt > CACHE_TTL_MS) {
    const data = await getDesignReportScheduleSettings();
    cachedDesignReport = { data, cachedAt: now };
  }
  return cachedDesignReport.data;
}

async function getCachedAnomalySettings() {
  const now = Date.now();
  if (!cachedAnomalySettings || now - cachedAnomalySettings.cachedAt > CACHE_TTL_MS) {
    const data = await getAnomalyMonitorSettings();
    cachedAnomalySettings = { data, cachedAt: now };
  }
  return cachedAnomalySettings.data;
}

const lastSyncedKeys = {
  monthly: "",
  potong: "",
  daily: "",
  designReport: "",
  anomalySummary: "",
};

let lastAnomalyIntervalCheckMs = 0;
let isScanningAnomalies = false;

let isSyncing = false;

export function initServerScheduler() {
  if (globalThis.__dji_server_scheduler_started) {
    return;
  }
  globalThis.__dji_server_scheduler_started = true;

  console.log(
    "[Server Scheduler] 🚀 Internal Background Scheduler aktif di VPS (Zona Waktu: Asia/Jakarta WIB, In-Memory Cache: 10 menit)."
  );

  // Jalankan pengecekan setiap 30 detik agar tidak pernah melewatkan jendela 1 menit jadwal
  const interval = setInterval(async () => {
    if (isSyncing) return;

    try {
      const now = new Date();
      // Format WIB (Asia/Jakarta)
      const currentTime = now.toLocaleTimeString("en-GB", {
        timeZone: "Asia/Jakarta",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      const todayDate = now.toLocaleDateString("en-CA", {
        timeZone: "Asia/Jakarta",
      });

      // 1. Sinkronisasi Laporan Bulanan Mesin (Default 09:00 WIB atau sesuai DB)
      try {
        const monthlySettings = await getCachedMonthlySettings();
        const targetMonthly = (monthlySettings.time || "09:00").trim();
        const monthlyKey = `monthly_${todayDate}_${targetMonthly}`;

        if (
          monthlySettings.enabled &&
          currentTime === targetMonthly &&
          lastSyncedKeys.monthly !== monthlyKey
        ) {
          lastSyncedKeys.monthly = monthlyKey;
          isSyncing = true;
          console.log(
            `[Server Scheduler] ⏰ [${currentTime} WIB] Menjalankan Sinkronisasi Laporan Bulanan Mesin ke Google Sheets...`
          );

          // Jika hari ini adalah tanggal 1 (pergantian bulan di jam cut-off 07:10 WIB),
          // maka hari operasional yang baru saja selesai adalah hari terakhir bulan kemarin (misal tgl 31).
          // Sinkronkan bulan kemarin terlebih dahulu agar tanggal penutup (31/30) masuk sempurna!
          const currentDateNum = parseInt(todayDate.split("-")[2], 10);
          if (currentDateNum === 1) {
            const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            try {
              console.log(
                `[Server Scheduler] 📅 Pergantian bulan terdeteksi pada tgl 1. Menutup hari terakhir bulan sebelumnya...`
              );
              await syncAllMonthlyMachines({
                month: prevMonthDate.getMonth() + 1,
                year: prevMonthDate.getFullYear(),
                safeMode: monthlySettings.safeMode,
                machines: monthlySettings.machines,
              });
            } catch (errPrev) {
              console.error("[Server Scheduler] Error sync bulan sebelumnya:", errPrev);
            }
          }

          const res = await syncAllMonthlyMachines({
            safeMode: monthlySettings.safeMode,
            machines: monthlySettings.machines,
          });

          console.log(
            `[Server Scheduler] ✅ [Laporan Bulanan Mesin] Selesai: ${
              res.message || (res.success ? "Sukses" : "Gagal")
            }`
          );
          isSyncing = false;
        }
      } catch (errMonthly) {
        isSyncing = false;
        console.error(
          "[Server Scheduler] ❌ Gagal eksekusi sync bulanan mesin:",
          errMonthly
        );
      }

      // 2. Sinkronisasi Laporan Potong Kain (Default 17:00 WIB atau sesuai DB)
      try {
        const potongSettings = await getCachedPotongSettings();
        const targetPotong = (potongSettings.time || "17:00").trim();
        const potongKey = `potong_${todayDate}_${targetPotong}`;

        if (
          potongSettings.enabled &&
          currentTime === targetPotong &&
          lastSyncedKeys.potong !== potongKey
        ) {
          lastSyncedKeys.potong = potongKey;
          isSyncing = true;
          console.log(
            `[Server Scheduler] ⏰ [${currentTime} WIB] Menjalankan Sinkronisasi Laporan Potong Kain ke Google Sheets...`
          );

          const currentYear = new Date().getFullYear().toString();
          const res = await syncAllPotongKainMachines(
            currentYear,
            potongSettings.safeMode
          );

          console.log(
            `[Server Scheduler] ✅ [Laporan Potong Kain] Selesai: ${
              res.message || (res.success ? "Sukses" : "Gagal")
            }`
          );
          isSyncing = false;
        }
      } catch (errPotong) {
        isSyncing = false;
        console.error(
          "[Server Scheduler] ❌ Gagal eksekusi sync potong kain:",
          errPotong
        );
      }

      // 3. Sinkronisasi Laporan Harian Inspect & Mending (Default 17:30 WIB atau sesuai DB)
      try {
        const dailySettings = await getCachedDailySettings();
        const targetDaily = (dailySettings.time || "17:30").trim();
        const dailyKey = `daily_${todayDate}_${targetDaily}`;

        if (
          dailySettings.enabled &&
          currentTime === targetDaily &&
          lastSyncedKeys.daily !== dailyKey
        ) {
          lastSyncedKeys.daily = dailyKey;
          isSyncing = true;
          console.log(
            `[Server Scheduler] ⏰ [${currentTime} WIB] Menjalankan Sinkronisasi Laporan Harian Inspect & Mending ke Google Sheets...`
          );

          const res = await syncAllDailyInspectMending();

          console.log(
            `[Server Scheduler] ✅ [Inspect & Mending] Selesai: ${
              res.message || (res.success ? "Sukses" : "Gagal")
            }`
          );
          isSyncing = false;
        }
      } catch (errDaily) {
        isSyncing = false;
        console.error(
          "[Server Scheduler] ❌ Gagal eksekusi sync inspect & mending:",
          errDaily
        );
      }

      // 4. Sinkronisasi Laporan Per Desain (Default 18:00 WIB atau sesuai DB)
      try {
        const designSettings = await getCachedDesignReportSettings();
        const targetDesign = (designSettings.time || "18:00").trim();
        const designKey = `design_${todayDate}_${targetDesign}`;

        if (
          designSettings.enabled &&
          currentTime === targetDesign &&
          lastSyncedKeys.designReport !== designKey
        ) {
          lastSyncedKeys.designReport = designKey;
          isSyncing = true;
          console.log(
            `[Server Scheduler] ⏰ [${currentTime} WIB] Menjalankan Sinkronisasi Laporan Per Desain ke Google Sheets...`
          );

          const res = await syncAllDesignReportMachines();

          console.log(
            `[Server Scheduler] ✅ [Laporan Per Desain] Selesai: ${
              res.message || (res.success ? "Sukses" : res.error || "Gagal")
            }`
          );
          isSyncing = false;
        }
      } catch (errDesign) {
        isSyncing = false;
        console.error(
          "[Server Scheduler] ❌ Gagal eksekusi sync Laporan Per Desain:",
          errDesign
        );
      }

      // 5. Deteksi Anomali Produksi Otomatis & Notifikasi Telegram
      try {
        const anomalyRes = await getCachedAnomalySettings();
        const cfg = anomalyRes?.settings;
        if (cfg?.enabled && cfg.hasBotToken && cfg.chatIds && !isScanningAnomalies) {
          const targetSummaryTime = (cfg.dailySummaryTime || "07:45").trim();
          const summaryKey = `anom_sum_${todayDate}_${targetSummaryTime}`;

          if (
            cfg.dailySummaryEnabled &&
            currentTime === targetSummaryTime &&
            lastSyncedKeys.anomalySummary !== summaryKey
          ) {
            lastSyncedKeys.anomalySummary = summaryKey;
            lastAnomalyIntervalCheckMs = Date.now();
            isScanningAnomalies = true;
            try {
              const resSum = await runAnomalyScanAndNotify({
                sendToTelegram: true,
                isDailySummary: true,
              });
              console.log(
                `[Server Scheduler] 🚨 [Ringkasan Anomali Harian] ${resSum.summary?.counts.total ?? 0} temuan, terkirim ke ${resSum.sentCount ?? 0} chat.`
              );
            } finally {
              isScanningAnomalies = false;
            }
          } else {
            const intervalMs = Math.max(5, cfg.intervalMinutes || 30) * 60 * 1000;
            const nowEpoch = Date.now();
            if (nowEpoch - lastAnomalyIntervalCheckMs >= intervalMs) {
              lastAnomalyIntervalCheckMs = nowEpoch;
              isScanningAnomalies = true;
              try {
                const resInt = await runAnomalyScanAndNotify({
                  sendToTelegram: true,
                  isDailySummary: false,
                });
                if ((resInt.newlyNotifiedCount || 0) > 0) {
                  console.log(
                    `[Server Scheduler] 🚨 [Anomali Periodik] ${resInt.newlyNotifiedCount} anomali baru dikirim ke Telegram.`
                  );
                }
              } finally {
                isScanningAnomalies = false;
              }
            }
          }
        }
      } catch (errAnomaly) {
        isScanningAnomalies = false;
        console.error(
          "[Server Scheduler] ❌ Gagal eksekusi deteksi anomali:",
          errAnomaly
        );
      }
    } catch (globalErr) {
      isSyncing = false;
      console.error(
        "[Server Scheduler] ❌ Error pada heartbeat interval scheduler:",
        globalErr
      );
    }
  }, 30_000);

  // Pastikan timer tidak menahan proses exit jika Node.js shutdown
  if (typeof interval.unref === "function") {
    interval.unref();
  }
}
