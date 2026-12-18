"use server";

import { createAdminClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import {
  scanProductionAnomalies,
  formatAnomaliesForTelegram,
  AnomalyScanSummary,
  AnomalySeverity,
  ProductionAnomaly,
} from "@/lib/anomaly-detector";
import { sendTelegramHtmlMessage, escapeTelegramHtml } from "@/lib/telegram-notifier";

const CONFIG_ROW_ID = "anomaly_telegram_config";
const STATE_ROW_ID = "anomaly_alert_state";

declare global {
  // eslint-disable-next-line no-var
  var __dji_anomaly_cache_invalidate: (() => void) | undefined;
}

export interface AnomalyMonitorSettings {
  enabled: boolean;
  hasBotToken: boolean;
  botTokenMasked: string;
  usingEnvToken: boolean;
  chatIds: string;
  usingEnvChatId: boolean;
  intervalMinutes: number;
  cooldownHours: number;
  daysBack: number;
  minSeverity: "critical" | "warning" | "info";
  includeSheetBacklog: boolean;
  dailySummaryEnabled: boolean;
  dailySummaryTime: string; // HH:mm WIB
  appBaseUrl: string;
}

interface StoredAnomalyState {
  sentKeys: Record<string, number>; // alertKey -> epoch ms last sent
  lastScanAt?: number;
  lastSummaryDate?: string;
}

function maskToken(token: string): string {
  const t = token.trim();
  if (!t) return "";
  if (t.length <= 10) return "••••••••";
  return `${t.slice(0, 6)}••••••${t.slice(-4)}`;
}

function parseJsonSafe<T>(raw: any, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === "object") return raw as T;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export async function getAnomalySettingsInternal(): Promise<{
  settings: AnomalyMonitorSettings;
  botToken: string;
}> {
  const envToken = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const envChat = (process.env.TELEGRAM_CHAT_ID || "").trim();
  const envBase = (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://djiprod.tech").trim();

  const defaults: AnomalyMonitorSettings = {
    enabled: false,
    hasBotToken: Boolean(envToken),
    botTokenMasked: maskToken(envToken),
    usingEnvToken: Boolean(envToken),
    chatIds: envChat,
    usingEnvChatId: Boolean(envChat),
    intervalMinutes: 30,
    cooldownHours: 12,
    daysBack: 3,
    minSeverity: "warning",
    includeSheetBacklog: true,
    dailySummaryEnabled: true,
    dailySummaryTime: "07:45",
    appBaseUrl: envBase,
  };

  try {
    const supabase = await createAdminClient();
    const { data, error } = await supabase
      .from("google_sheet_configs")
      .select("spreadsheet_id, web_app_url, is_active, description")
      .eq("id", CONFIG_ROW_ID)
      .maybeSingle();

    if (error || !data) {
      return { settings: defaults, botToken: envToken };
    }

    const dbToken = String(data.spreadsheet_id || "").trim();
    const dbChat = String(data.web_app_url || "").trim();
    const parsedDesc = parseJsonSafe<Partial<AnomalyMonitorSettings>>(data.description, {});

    const effectiveToken = dbToken || envToken;
    const effectiveChat = dbChat || envChat;

    return {
      botToken: effectiveToken,
      settings: {
        enabled: data.is_active === true,
        hasBotToken: Boolean(effectiveToken),
        botTokenMasked: maskToken(effectiveToken),
        usingEnvToken: !dbToken && Boolean(envToken),
        chatIds: effectiveChat,
        usingEnvChatId: !dbChat && Boolean(envChat),
        intervalMinutes: Math.min(240, Math.max(5, Number(parsedDesc.intervalMinutes) || 30)),
        cooldownHours: Math.min(72, Math.max(1, Number(parsedDesc.cooldownHours) || 12)),
        daysBack: Math.min(14, Math.max(1, Number(parsedDesc.daysBack) || 3)),
        minSeverity: parsedDesc.minSeverity || "warning",
        includeSheetBacklog: parsedDesc.includeSheetBacklog !== false,
        dailySummaryEnabled: parsedDesc.dailySummaryEnabled !== false,
        dailySummaryTime: String(parsedDesc.dailySummaryTime || "07:45").trim(),
        appBaseUrl: String(parsedDesc.appBaseUrl || envBase).trim(),
      },
    };
  } catch {
    return { settings: defaults, botToken: envToken };
  }
}

export async function getAnomalyMonitorSettings(): Promise<{
  success: boolean;
  settings?: AnomalyMonitorSettings;
  error?: string;
}> {
  try {
    const { settings } = await getAnomalySettingsInternal();
    return { success: true, settings };
  } catch (err: any) {
    return { success: false, error: err?.message || "Gagal mengambil pengaturan monitor anomali." };
  }
}

export async function saveAnomalyMonitorSettings(payload: {
  enabled: boolean;
  newBotToken?: string;
  clearDbBotToken?: boolean;
  chatIds: string;
  intervalMinutes: number;
  cooldownHours: number;
  daysBack: number;
  minSeverity: "critical" | "warning" | "info";
  includeSheetBacklog: boolean;
  dailySummaryEnabled: boolean;
  dailySummaryTime: string;
  appBaseUrl: string;
}): Promise<{ success: boolean; settings?: AnomalyMonitorSettings; error?: string }> {
  try {
    const supabase = await createAdminClient();
    const { data: existing } = await supabase
      .from("google_sheet_configs")
      .select("spreadsheet_id")
      .eq("id", CONFIG_ROW_ID)
      .maybeSingle();

    let tokenToSave = String(existing?.spreadsheet_id || "").trim();
    if (payload.clearDbBotToken) {
      tokenToSave = "";
    } else if (payload.newBotToken && payload.newBotToken.trim() !== "") {
      tokenToSave = payload.newBotToken.trim();
    }

    const descJson = JSON.stringify({
      intervalMinutes: Math.min(240, Math.max(5, Number(payload.intervalMinutes) || 30)),
      cooldownHours: Math.min(72, Math.max(1, Number(payload.cooldownHours) || 12)),
      daysBack: Math.min(14, Math.max(1, Number(payload.daysBack) || 3)),
      minSeverity: payload.minSeverity || "warning",
      includeSheetBacklog: Boolean(payload.includeSheetBacklog),
      dailySummaryEnabled: payload.dailySummaryEnabled !== false,
      dailySummaryTime: String(payload.dailySummaryTime || "07:45").trim(),
      appBaseUrl: String(payload.appBaseUrl || "https://djiprod.tech").trim(),
    });

    const { error } = await supabase.from("google_sheet_configs").upsert({
      id: CONFIG_ROW_ID,
      report_name: "Deteksi Anomali Produksi (Telegram)",
      spreadsheet_id: tokenToSave,
      web_app_url: (payload.chatIds || "").trim(),
      is_active: Boolean(payload.enabled),
      description: descJson,
      updated_at: new Date().toISOString(),
    });

    if (error) {
      return { success: false, error: error.message };
    }

    if (typeof globalThis.__dji_anomaly_cache_invalidate === "function") {
      globalThis.__dji_anomaly_cache_invalidate();
    }

    revalidatePath("/anomaly-monitor");
    const updated = await getAnomalySettingsInternal();
    return { success: true, settings: updated.settings };
  } catch (err: any) {
    return { success: false, error: err?.message || "Gagal menyimpan pengaturan." };
  }
}

async function getAlertState(): Promise<StoredAnomalyState> {
  try {
    const supabase = await createAdminClient();
    const { data } = await supabase
      .from("google_sheet_configs")
      .select("description")
      .eq("id", STATE_ROW_ID)
      .maybeSingle();

    const parsed = parseJsonSafe<StoredAnomalyState>(data?.description, { sentKeys: {} });
    return {
      sentKeys: parsed.sentKeys && typeof parsed.sentKeys === "object" ? parsed.sentKeys : {},
      lastScanAt: parsed.lastScanAt,
      lastSummaryDate: parsed.lastSummaryDate,
    };
  } catch {
    return { sentKeys: {} };
  }
}

async function saveAlertState(state: StoredAnomalyState): Promise<void> {
  try {
    const supabase = await createAdminClient();
    const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
    const pruned: Record<string, number> = {};
    for (const [k, ts] of Object.entries(state.sentKeys || {})) {
      if (typeof ts === "number" && ts >= cutoff) {
        pruned[k] = ts;
      }
    }
    await supabase.from("google_sheet_configs").upsert({
      id: STATE_ROW_ID,
      report_name: "State Deduplikasi Anomali Produksi",
      spreadsheet_id: "",
      web_app_url: "",
      is_active: true,
      description: JSON.stringify({
        sentKeys: pruned,
        lastScanAt: state.lastScanAt || Date.now(),
        lastSummaryDate: state.lastSummaryDate || "",
      }),
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Failed saving anomaly alert state:", err);
  }
}

function severityAllowed(sev: AnomalySeverity, minSev: AnomalySeverity): boolean {
  const rank: Record<AnomalySeverity, number> = { critical: 3, warning: 2, info: 1 };
  return rank[sev] >= rank[minSev];
}

export async function runAnomalyScanAndNotify(options?: {
  sendToTelegram?: boolean;
  forceResend?: boolean;
  daysBack?: number;
  isDailySummary?: boolean;
}): Promise<{
  success: boolean;
  summary?: AnomalyScanSummary;
  sentCount?: number;
  newlyNotifiedCount?: number;
  telegramErrors?: string[];
  error?: string;
}> {
  const { settings, botToken } = await getAnomalySettingsInternal();
  const daysBack = options?.daysBack ?? settings.daysBack;

  const scanRes = await scanProductionAnomalies({
    daysBack,
    includeSheetBacklog: settings.includeSheetBacklog,
  });

  if (!scanRes.success || !scanRes.data) {
    return { success: false, error: scanRes.error || "Scan gagal." };
  }

  const summary = scanRes.data;
  if (!options?.sendToTelegram) {
    return { success: true, summary, sentCount: 0, newlyNotifiedCount: 0 };
  }

  if (!botToken || !settings.chatIds) {
    return {
      success: false,
      summary,
      error: "Bot Token atau Chat ID Telegram belum dikonfigurasi.",
    };
  }

  const state = await getAlertState();
  const nowMs = Date.now();
  const cooldownMs = settings.cooldownHours * 3600 * 1000;

  let candidates: ProductionAnomaly[] = summary.anomalies.filter((a) =>
    severityAllowed(a.severity, settings.minSeverity)
  );

  if (!options.forceResend && !options.isDailySummary) {
    candidates = candidates.filter((a) => {
      const lastTs = state.sentKeys[a.key];
      return !lastTs || nowMs - lastTs >= cooldownMs;
    });
  }

  if (candidates.length === 0) {
    if (options.isDailySummary) {
      // Tetap kirim laporan harian singkat kalau dailySummary aktif walau 0 anomali
      const okMsg =
        `<b>✅ RINGKASAN AUDIT PRODUKSI HARIAN DJI</b>\n` +
        `Rentang: ${escapeTelegramHtml(summary.startDate)} s.d. ${escapeTelegramHtml(summary.endDate)}\n` +
        `Total baris diperiksa: <b>${summary.totalRowsScanned}</b>\n\n` +
        `Tidak ditemukan anomali input/downtime baru pada periode ini.`;
      const sendRes = await sendTelegramHtmlMessage({
        botToken,
        chatIds: settings.chatIds,
        htmlMessage: okMsg,
      });
      await saveAlertState({
        ...state,
        lastScanAt: nowMs,
        lastSummaryDate: summary.endDate,
      });
      return {
        success: sendRes.success,
        summary,
        sentCount: sendRes.sentCount,
        newlyNotifiedCount: 0,
        telegramErrors: sendRes.errors,
        error: sendRes.errors[0],
      };
    }

    await saveAlertState({ ...state, lastScanAt: nowMs });
    return { success: true, summary, sentCount: 0, newlyNotifiedCount: 0 };
  }

  const htmlMessage = formatAnomaliesForTelegram({
    anomalies: candidates,
    baseUrl: settings.appBaseUrl,
    title: options.isDailySummary
      ? "RINGKASAN AUDIT ANOMALI HARIAN DJI"
      : "DETEKSI ANOMALI PRODUKSI DJI",
    scannedRange: `${summary.startDate} s.d. ${summary.endDate}`,
  });

  const sendRes = await sendTelegramHtmlMessage({
    botToken,
    chatIds: settings.chatIds,
    htmlMessage,
  });

  if (sendRes.sentCount > 0) {
    const nextSentKeys = { ...state.sentKeys };
    for (const a of candidates) {
      nextSentKeys[a.key] = nowMs;
    }
    await saveAlertState({
      sentKeys: nextSentKeys,
      lastScanAt: nowMs,
      lastSummaryDate: options.isDailySummary ? summary.endDate : state.lastSummaryDate,
    });
  }

  return {
    success: sendRes.success,
    summary,
    sentCount: sendRes.sentCount,
    newlyNotifiedCount: candidates.length,
    telegramErrors: sendRes.errors,
    error: sendRes.errors[0],
  };
}

export async function sendTestTelegramAction(): Promise<{
  success: boolean;
  message?: string;
  error?: string;
}> {
  const { settings, botToken } = await getAnomalySettingsInternal();
  if (!botToken || !settings.chatIds) {
    return {
      success: false,
      error: "Isi dan simpan Bot Token serta Chat ID Telegram terlebih dahulu.",
    };
  }

  const timeWib =
    new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    })
      .format(new Date())
      .replace(/\./g, ":") + " WIB";

  const msg =
    `<b>✅ TES KONEKSI BOT ANOMALI DJI BERHASIL</b>\n` +
    `🕒 ${escapeTelegramHtml(timeWib)}\n` +
    `Bot sudah terhubung ke sistem <b>DJI Produksi</b>.\n` +
    `Interval pemindaian: tiap <b>${settings.intervalMinutes} menit</b> • Cooldown: <b>${settings.cooldownHours} jam</b>.\n` +
    `👉 <a href="${escapeTelegramHtml(settings.appBaseUrl.replace(/\/$/, ""))}/anomaly-monitor">Buka Halaman Monitor Anomali</a>`;

  const res = await sendTelegramHtmlMessage({
    botToken,
    chatIds: settings.chatIds,
    htmlMessage: msg,
  });

  if (!res.success) {
    return { success: false, error: res.errors.join("; ") || "Gagal mengirim pesan tes." };
  }
  return { success: true, message: `Pesan tes berhasil dikirim ke ${res.sentCount} Chat ID.` };
}

export async function resetAnomalyCooldownAction(): Promise<{ success: boolean; error?: string }> {
  try {
    await saveAlertState({ sentKeys: {}, lastScanAt: Date.now() });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Gagal mereset cooldown." };
  }
}
