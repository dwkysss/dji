export interface PackingShippingMeta {
  isShipped: boolean;
  tanggalPengiriman: string | null;
  petugasInspeksi?: string | null;
  petugasPengiriman?: string | null;
  noSuratJalan?: string | null;
  catatanPengiriman?: string | null;
  shippedAt?: string | null;
  startMuat?: string | null;
  finishMuat?: string | null;
  elapsedSecondsMuat?: number | null;
}

const SHIPPING_MARKER_REGEX = /\s*\[\[SHIPPING:(\{[\s\S]*?\})\]\]/;

export function parsePackingShippingMeta(row: {
  status?: string | null;
  keterangan_packing?: string | null;
  tanggal_pengiriman?: string | null;
  petugas_inspeksi?: string | null;
  petugas_pengiriman?: string | null;
  no_surat_jalan?: string | null;
  catatan_pengiriman?: string | null;
}): {
  cleanKeteranganPacking: string;
  shipping: PackingShippingMeta;
} {
  const rawKet = String(row?.keterangan_packing || "");
  let parsedMeta: Partial<PackingShippingMeta> = {};

  const match = rawKet.match(SHIPPING_MARKER_REGEX);
  if (match && match[1]) {
    try {
      parsedMeta = JSON.parse(match[1]);
    } catch {
      parsedMeta = {};
    }
  }

  const cleanKeteranganPacking = rawKet.replace(SHIPPING_MARKER_REGEX, "").trim();
  const statusUpper = String(row?.status || "").trim().toUpperCase();
  const tanggalPengiriman =
    row?.tanggal_pengiriman ||
    parsedMeta.tanggalPengiriman ||
    null;

  const isShipped = statusUpper === "SHIPPED" || Boolean(tanggalPengiriman);

  return {
    cleanKeteranganPacking,
    shipping: {
      isShipped,
      tanggalPengiriman: isShipped ? tanggalPengiriman : null,
      petugasInspeksi: row?.petugas_inspeksi || parsedMeta.petugasInspeksi || null,
      petugasPengiriman: row?.petugas_pengiriman || parsedMeta.petugasPengiriman || null,
      noSuratJalan: row?.no_surat_jalan || parsedMeta.noSuratJalan || null,
      catatanPengiriman: row?.catatan_pengiriman || parsedMeta.catatanPengiriman || null,
      shippedAt: parsedMeta.shippedAt || null,
      startMuat: parsedMeta.startMuat || null,
      finishMuat: parsedMeta.finishMuat || null,
      elapsedSecondsMuat:
        parsedMeta.elapsedSecondsMuat !== undefined && parsedMeta.elapsedSecondsMuat !== null
          ? Number(parsedMeta.elapsedSecondsMuat)
          : null,
    },
  };
}

export function buildKeteranganWithShippingMeta(
  cleanNote: string | null | undefined,
  meta: Omit<PackingShippingMeta, "isShipped"> | null
): string | null {
  const base = String(cleanNote || "").replace(SHIPPING_MARKER_REGEX, "").trim();
  if (!meta || !meta.tanggalPengiriman) {
    return base || null;
  }
  const compactMeta: Record<string, string | number> = {
    tanggalPengiriman: meta.tanggalPengiriman,
  };
  if (meta.petugasInspeksi) compactMeta.petugasInspeksi = meta.petugasInspeksi;
  if (meta.petugasPengiriman) compactMeta.petugasPengiriman = meta.petugasPengiriman;
  if (meta.noSuratJalan) compactMeta.noSuratJalan = meta.noSuratJalan;
  if (meta.catatanPengiriman) compactMeta.catatanPengiriman = meta.catatanPengiriman;
  if (meta.shippedAt) compactMeta.shippedAt = meta.shippedAt;
  if (meta.startMuat) compactMeta.startMuat = meta.startMuat;
  if (meta.finishMuat) compactMeta.finishMuat = meta.finishMuat;
  if (
    meta.elapsedSecondsMuat !== undefined &&
    meta.elapsedSecondsMuat !== null &&
    Number(meta.elapsedSecondsMuat) > 0
  ) {
    compactMeta.elapsedSecondsMuat = Math.floor(Number(meta.elapsedSecondsMuat));
  }

  const marker = `[[SHIPPING:${JSON.stringify(compactMeta)}]]`;
  return base ? `${base} ${marker}` : marker;
}
