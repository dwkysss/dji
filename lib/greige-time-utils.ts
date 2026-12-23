/**
 * Menghitung tanggal mulai (YYYY-MM-DD) yang akurat untuk sesi Inspeksi QC / Mending / Final Inspek
 * ketika pengerjaan melintasi tengah malam atau beda hari (misal start sore -> pause -> lanjut besok pagi).
 */
export function resolveStartDateIso(
  finishDateIso?: string | null,
  startTime?: string | null,
  finishTime?: string | null,
  elapsedSec?: number | null,
  pauseSec?: number | null
): string {
  if (!finishDateIso || finishDateIso === "-") return "";
  const cleanDate = String(finishDateIso).trim().slice(0, 10);
  const dateMatch = cleanDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dateMatch) return cleanDate;

  // Jika startTime sudah menyertakan tanggal sendiri (YYYY-MM-DD ...), pakai langsung
  if (startTime && /\d{4}-\d{2}-\d{2}/.test(String(startTime))) {
    const m = String(startTime).match(/(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
  }

  const parseHMS = (t?: string | null) => {
    if (!t) return null;
    const m = String(t).trim().match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + (m[3] ? parseInt(m[3], 10) : 0);
  };

  const sSec = parseHMS(startTime);
  const fSec = parseHMS(finishTime);
  if (sSec === null || fSec === null) return cleanDate;

  const year = parseInt(dateMatch[1], 10);
  const month = parseInt(dateMatch[2], 10) - 1;
  const day = parseInt(dateMatch[3], 10);

  const fmtUtcDate = (d: Date) => {
    const yy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    return `${yy}-${mm}-${dd}`;
  };

  // Gunakan total rentang (elapsed + pause) jika tersedia untuk deteksi akurat lintas 1+ hari
  const totalSpanSec = Math.max(0, Number(elapsedSec || 0)) + Math.max(0, Number(pauseSec || 0));
  if (totalSpanSec > 0) {
    const finishMs = Date.UTC(year, month, day) + fSec * 1000;
    const estStartDate = new Date(finishMs - totalSpanSec * 1000);
    const estStartIso = fmtUtcDate(estStartDate);
    if (estStartIso < cleanDate) {
      return estStartIso;
    }
  }

  // Fallback: jika jam mulai > jam selesai, berarti minimal mulai 1 hari sebelumnya
  if (sSec > fSec) {
    const prevDay = new Date(Date.UTC(year, month, day - 1));
    return fmtUtcDate(prevDay);
  }

  return cleanDate;
}

export function formatStartDateTimeStr(
  finishDateIso?: string | null,
  startTime?: string | null,
  finishTime?: string | null,
  elapsedSec?: number | null,
  pauseSec?: number | null
): string {
  if (!startTime || startTime === "-") return "-";
  if (/\d{4}-\d{2}-\d{2}/.test(String(startTime))) return String(startTime);
  const startDate = resolveStartDateIso(finishDateIso, startTime, finishTime, elapsedSec, pauseSec);
  return startDate ? `${startDate} ${startTime}` : String(startTime);
}
