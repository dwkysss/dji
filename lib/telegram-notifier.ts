/**
 * Telegram Bot API Notifier untuk Peringatan Anomali Produksi DJI
 * Menggunakan fetch bawaan Node/Next.js tanpa dependensi eksternal.
 */

export function escapeTelegramHtml(text: string | number | null | undefined): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function splitTelegramChunks(htmlText: string, maxLen = 3900): string[] {
  if (htmlText.length <= maxLen) return [htmlText];
  const lines = htmlText.split("\n");
  const chunks: string[] = [];
  let current = "";
  for (const line of lines) {
    if ((current + "\n" + line).length > maxLen) {
      if (current) chunks.push(current);
      current = line.length > maxLen ? line.slice(0, maxLen) : line;
    } else {
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export async function sendTelegramHtmlMessage(params: {
  botToken: string;
  chatIds: string; // Satu atau beberapa Chat ID dipisah koma
  htmlMessage: string;
  disableWebPreview?: boolean;
}): Promise<{
  success: boolean;
  sentCount: number;
  errors: string[];
}> {
  const token = (params.botToken || "").trim();
  const rawChats = (params.chatIds || "")
    .split(/[,\s;]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  if (!token) {
    return {
      success: false,
      sentCount: 0,
      errors: ["TELEGRAM_BOT_TOKEN belum diisi."],
    };
  }
  if (rawChats.length === 0) {
    return {
      success: false,
      sentCount: 0,
      errors: ["TELEGRAM_CHAT_ID belum diisi."],
    };
  }

  const chunks = splitTelegramChunks(params.htmlMessage);
  const errors: string[] = [];
  let sentCount = 0;

  for (const chatId of rawChats) {
    let chatOk = true;
    for (const chunk of chunks) {
      try {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: chunk,
            parse_mode: "HTML",
            disable_web_page_preview: params.disableWebPreview ?? true,
          }),
          signal: AbortSignal.timeout(12000),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.ok) {
          chatOk = false;
          const desc = String(json?.description || `HTTP ${res.status}`);
          if (res.status === 404 || res.status === 401 || desc === "Not Found" || desc === "Unauthorized") {
            errors.push(
              `Bot Token tidak valid (${desc}). Pastikan salin token lengkap dari @BotFather tanpa spasi/kata tambahan.`
            );
          } else if (desc.toLowerCase().includes("chat not found")) {
            errors.push(
              `Chat ${chatId}: Belum pernah klik Start di bot baru Anda. Buka link t.me/<bot_anda> lalu klik Start dulu!`
            );
          } else {
            errors.push(`Chat ${chatId}: ${desc}`);
          }
          break;
        }
      } catch (err: any) {
        chatOk = false;
        errors.push(`Chat ${chatId}: ${err?.message || "Network timeout"}`);
        break;
      }
    }
    if (chatOk) sentCount++;
  }

  return {
    success: sentCount > 0 && errors.length === 0,
    sentCount,
    errors,
  };
}
