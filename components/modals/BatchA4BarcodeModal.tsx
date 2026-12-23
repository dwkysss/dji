"use client";

import React, { useState, useMemo, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Printer,
  X,
  QrCode,
  Layers,
  ExternalLink,
  Scissors,
  LayoutGrid,
} from "lucide-react";
import { PlanBarcodeData } from "./ProductionPlanBarcodeModal";

interface BatchA4BarcodeModalProps {
  isOpen: boolean;
  onClose: () => void;
  plans: PlanBarcodeData[];
}

type GridPresetKey = "2x3" | "2x2" | "1x2" | "a5-split" | "a5-portrait" | "a5";

interface GridPresetConfig {
  key: GridPresetKey;
  label: string;
  paperSize: "A4" | "A5";
  orientation: "portrait" | "landscape";
  perPage: number;
  cols: number;
  rows: number;
  sizeHint: string;
  previewQrSize: number;
}

const GRID_PRESETS: Record<GridPresetKey, GridPresetConfig> = {
  "2x3": {
    key: "2x3",
    label: "2×3 (6 / A4)",
    paperSize: "A4",
    orientation: "portrait",
    perPage: 6,
    cols: 2,
    rows: 3,
    sizeHint: "~9,5 × 9,1 cm",
    previewQrSize: 88,
  },
  "2x2": {
    key: "2x2",
    label: "2×2 Lanskap (4 / A4)",
    paperSize: "A4",
    orientation: "landscape",
    perPage: 4,
    cols: 2,
    rows: 2,
    sizeHint: "~14,0 × 9,7 cm",
    previewQrSize: 108,
  },
  "1x2": {
    key: "1x2",
    label: "1×2 (2 / A4)",
    paperSize: "A4",
    orientation: "portrait",
    perPage: 2,
    cols: 1,
    rows: 2,
    sizeHint: "~19,4 × 13,8 cm",
    previewQrSize: 145,
  },
  "a5-split": {
    key: "a5-split",
    label: "A5 Potret 90° + Sobek QR",
    paperSize: "A5",
    orientation: "portrait",
    perPage: 1,
    cols: 1,
    rows: 1,
    sizeHint: "Kertas A5 berdiri putar 90° • Label utama + sobekan QR",
    previewQrSize: 138,
  },
  "a5-portrait": {
    key: "a5-portrait",
    label: "A5 Potret 90° (1 / A5)",
    paperSize: "A5",
    orientation: "portrait",
    perPage: 1,
    cols: 1,
    rows: 1,
    sizeHint: "Kertas A5 berdiri • Auto putar 90°",
    previewQrSize: 150,
  },
  a5: {
    key: "a5",
    label: "A5 Lanskap (1 / A5)",
    paperSize: "A5",
    orientation: "landscape",
    perPage: 1,
    cols: 1,
    rows: 1,
    sizeHint: "21,0 × 14,8 cm • Tanpa potong",
    previewQrSize: 150,
  },
};

interface LabelItem {
  key: string;
  mcClean: string;
  potongan_ke: number;
  isMeter: boolean;
  design_id: string;
  no_order_barang: string;
  no_customer: string;
  mcPotText: string;
  pcsRollText: string;
  jumlahText: string;
  beratKainText: string;
  tanggalPotongText: string;
  gradeText: string;
  gradeAText: string;
  gradeBText: string;
  gradeBsText: string;
  trackPath: string;
  qrTrackingUrl: string;
}

const cleanVal = (val?: string | number | null): string => {
  if (val === null || val === undefined) return "";
  const str = String(val).trim();
  return str === "" || str === "-" ? "" : str;
};

export default function BatchA4BarcodeModal({
  isOpen,
  onClose,
  plans,
}: BatchA4BarcodeModalProps) {
  const [gridPreset, setGridPreset] = useState<GridPresetKey>("2x2");
  const [expandAllPcs, setExpandAllPcs] = useState<boolean>(true);
  const [cutAndStack, setCutAndStack] = useState<boolean>(true);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);

  const preset = GRID_PRESETS[gridPreset];
  const isA5 = preset.paperSize === "A5";
  const isA5Portrait = gridPreset === "a5-portrait";
  const isA5Split = gridPreset === "a5-split";
  const isLargeCard = gridPreset === "1x2" || gridPreset === "a5" || gridPreset === "a5-portrait";

  const publicBaseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
    (typeof window !== "undefined" ? window.location.origin : "");

  const labelItems: LabelItem[] = useMemo(() => {
    const items: LabelItem[] = [];

    for (const plan of plans) {
      const mcClean = String(plan.nomor_mc || "").trim().toUpperCase();
      const isMeter =
        plan.input_type === "METER" ||
        (mcClean &&
          (mcClean.startsWith("R11") ||
            mcClean.startsWith("R12") ||
            mcClean.startsWith("R16") ||
            mcClean.startsWith("T")));

      const designText = cleanVal(plan.design_id);
      const noOrderText = cleanVal(plan.no_order_barang);
      const noCustomerText = cleanVal(plan.no_customer);
      const jumlahRaw = cleanVal(plan.jumlah);
      const jumlahText = jumlahRaw
        ? /[a-zA-Z]/.test(jumlahRaw)
          ? jumlahRaw
          : `${jumlahRaw} ${isMeter ? "Meter" : "Panel"}`
        : "";
      const beratRaw = cleanVal(plan.berat_kain);
      const beratKainText =
        beratRaw && beratRaw !== "0"
          ? /kg/i.test(beratRaw)
            ? beratRaw
            : `${beratRaw} Kg`
          : "";
      const tanggalPotongText = cleanVal(plan.tanggal_potong || plan.tanggal);
      const gradeText = cleanVal(plan.grade);
      const gradeAText = cleanVal(plan.grade_a);
      const gradeBText = cleanVal(plan.grade_b);
      const gradeBsText = cleanVal(plan.grade_bs);

      const totalPcs = Math.max(1, Number(plan.pcs_count) || 1);
      const countToGenerate = expandAllPcs && totalPcs > 1 ? totalPcs : 1;

      for (let i = 1; i <= countToGenerate; i++) {
        const hasMultiPcs = totalPcs > 1;
        const pcsRollText = hasMultiPcs
          ? expandAllPcs
            ? `PCS ${i} dari ${totalPcs}`
            : `${totalPcs} PCS`
          : `1 ${isMeter ? "Roll" : "PCS"}`;

        const trackPath = `/track/${encodeURIComponent(mcClean)}/${plan.potongan_ke}${hasMultiPcs && expandAllPcs ? `?pcs=${i}` : ""
          }`;

        items.push({
          key: `${mcClean}-${plan.potongan_ke}-pcs${i}-${items.length}`,
          mcClean,
          potongan_ke: plan.potongan_ke,
          isMeter: Boolean(isMeter),
          design_id: designText,
          no_order_barang: noOrderText,
          no_customer: noCustomerText,
          mcPotText: `${mcClean} / Pot ${plan.potongan_ke}`,
          pcsRollText,
          jumlahText,
          beratKainText,
          tanggalPotongText,
          gradeText,
          gradeAText,
          gradeBText,
          gradeBsText,
          trackPath,
          qrTrackingUrl: `${publicBaseUrl}${trackPath}`,
        });
      }
    }

    return items;
  }, [plans, expandAllPcs, publicBaseUrl]);

  const pages: (LabelItem | null)[][] = useMemo(() => {
    const total = labelItems.length;
    if (total === 0) return [];
    const totalPages = Math.ceil(total / preset.perPage);
    const result: (LabelItem | null)[][] = [];

    if (cutAndStack && preset.perPage > 1 && totalPages > 1) {
      // Cut-and-Stack imposition: slot s pada lembar p berisi index (s * totalPages + p)
      // Sehingga setelah tumpukan A4 dibelah sekali & ditumpuk, nomor potongan langsung berurutan!
      for (let p = 0; p < totalPages; p++) {
        const pageSlots: (LabelItem | null)[] = [];
        for (let s = 0; s < preset.perPage; s++) {
          const idx = s * totalPages + p;
          pageSlots.push(idx < total ? labelItems[idx] : null);
        }
        result.push(pageSlots);
      }
      return result;
    }

    for (let i = 0; i < total; i += preset.perPage) {
      result.push(labelItems.slice(i, i + preset.perPage));
    }
    return result;
  }, [labelItems, preset.perPage, cutAndStack]);

  const hasAnyMultiPcs = useMemo(
    () => plans.some((p) => Number(p.pcs_count || 1) > 1),
    [plans]
  );

  if (!isOpen || plans.length === 0) return null;

  const handlePrintA4 = () => {
    const container = previewContainerRef.current;
    if (!container) return;

    setIsPrinting(true);

    const svgMap = new Map<string, string>();
    const qrNodes = container.querySelectorAll<HTMLElement>("[data-qr-key]");
    qrNodes.forEach((el) => {
      const k = el.getAttribute("data-qr-key");
      const svg = el.querySelector("svg")?.outerHTML;
      if (k && svg) svgMap.set(k, svg);
    });

    let iframe = document.getElementById(
      "batch-a4-barcode-print-iframe"
    ) as HTMLIFrameElement;
    if (!iframe) {
      iframe = document.createElement("iframe");
      iframe.id = "batch-a4-barcode-print-iframe";
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      document.body.appendChild(iframe);
    }

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      window.print();
      setIsPrinting(false);
      return;
    }

    const logoUrl = `${window.location.origin}/assets/dji-logo.png`;

    const renderCardHtml = (item: LabelItem) => {
      const qrSvg = svgMap.get(item.key) || "";
      const pv = (v: string) => (v ? v : "&nbsp;");

      return `
        <div class="card">
          <div class="card-header">
            <div class="brand">
              <img src="${logoUrl}" alt="DJI" class="brand-logo" />
            </div>
            <div class="mc-badge">${item.mcClean} • POT ${item.potongan_ke}</div>
          </div>
          <div class="card-body">
            <div class="left-col">
              <div class="qr-box">
                ${qrSvg}
              </div>
              <div class="grade-box">
                <div class="grade-lbl">GRADE</div>
                <div class="grade-val">${pv(item.gradeText)}</div>
              </div>
            </div>
            <div class="info-col">
              <div class="row"><span class="lbl">Desain:</span><span class="val">${pv(item.design_id)}</span></div>
              <div class="row"><span class="lbl">No. Order:</span><span class="val">${pv(item.no_order_barang)}</span></div>
              <div class="row"><span class="lbl">Customer:</span><span class="val">${pv(item.no_customer)}</span></div>
              <div class="row"><span class="lbl">Mesin / Potongan:</span><span class="val">${item.mcPotText}</span></div>
              <div class="row"><span class="lbl">PCS / Roll:</span><span class="val">${item.pcsRollText}</span></div>
              <div class="row"><span class="lbl">${item.isMeter ? "Jumlah Meter:" : "Jumlah Panel:"}</span><span class="val">${pv(item.jumlahText)}</span></div>
              <div class="row"><span class="lbl">Berat Kain:</span><span class="val">${pv(item.beratKainText)}</span></div>
              <div class="row"><span class="lbl">Tgl Potong:</span><span class="val">${pv(item.tanggalPotongText)}</span></div>
              ${!item.isMeter
          ? `<div class="grade-breakdown">
                      <div class="gb-col"><div class="gb-hdr">A</div><div class="gb-val">${pv(item.gradeAText)}</div></div>
                      <div class="gb-col"><div class="gb-hdr">B</div><div class="gb-val">${pv(item.gradeBText)}</div></div>
                      <div class="gb-col"><div class="gb-hdr">BS</div><div class="gb-val">${pv(item.gradeBsText)}</div></div>
                    </div>`
          : ""
        }
            </div>
          </div>
        </div>
      `;
    };

    const pagesHtml = pages
      .map((pageItems, pageIdx) => {
        if (isA5Split) {
          const item = pageItems[0];
          if (!item) return "";
          const qrSvg = svgMap.get(item.key) || "";
          return `
            <div class="a4-page preset-a5-split ${pageIdx < pages.length - 1 ? "page-break" : ""}">
              <div class="cell">
                <div class="split-sheet">
                  <div class="split-main">${renderCardHtml(item)}</div>
                  <div class="tear-line-vertical"></div>
                  <div class="split-stub">
                    <div class="stub-qr-box">${qrSvg}</div>
                  </div>
                </div>
              </div>
            </div>
          `;
        }

        const cardsHtml = pageItems
          .map((item) => {
            if (!item) {
              return `<div class="cell cell-empty"></div>`;
            }
            return `<div class="cell">${renderCardHtml(item)}</div>`;
          })
          .join("");

        return `
          <div class="a4-page preset-${gridPreset} ${pageIdx < pages.length - 1 ? "page-break" : ""}">
            ${cardsHtml}
          </div>
        `;
      })
      .join("");

    doc.open();
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Cetak QR Potongan ${preset.paperSize} — ${preset.label} (${labelItems.length} Label)</title>
          <style>
            @page {
              size: ${preset.paperSize} ${preset.orientation};
              margin: ${isA5 ? "6mm" : "8mm"};
            }
            * {
              box-sizing: border-box;
              margin: 0;
              padding: 0;
            }
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
              background: #ffffff;
              color: #000000;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .a4-page {
              width: ${isA5Portrait || isA5Split
        ? "136mm"
        : isA5
          ? "198mm"
          : preset.orientation === "landscape"
            ? "280mm"
            : "194mm"
      };
              height: ${isA5Portrait || isA5Split
        ? "197mm"
        : isA5
          ? "135mm"
          : preset.orientation === "landscape"
            ? "193mm"
            : "280mm"
      };
              display: grid;
              gap: 0;
            }
            .preset-2x3 {
              grid-template-columns: repeat(2, 1fr);
              grid-template-rows: repeat(3, 1fr);
            }
            .preset-2x2 {
              grid-template-columns: repeat(2, 1fr);
              grid-template-rows: repeat(2, 1fr);
            }
            .preset-1x2 {
              grid-template-columns: 1fr;
              grid-template-rows: repeat(2, 1fr);
            }
            .preset-a5,
            .preset-a5-portrait {
              grid-template-columns: 1fr;
              grid-template-rows: 1fr;
            }
            .preset-a5-split {
              grid-template-columns: 1fr;
              grid-template-rows: 1fr auto 1fr;
            }
            .tear-line {
              position: relative;
              display: flex;
              align-items: center;
              justify-content: center;
              height: 4mm;
              margin: 0.5mm 0;
            }
            .tear-line::before {
              content: "";
              position: absolute;
              left: 0;
              right: 0;
              top: 50%;
              border-top: 1pt dashed #475569;
            }
            .page-break {
              page-break-after: always;
              break-after: page;
            }
            .cell {
              border: 0.75pt dashed #94a3b8;
              padding: 3.5mm;
              display: flex;
              align-items: stretch;
              justify-content: stretch;
              overflow: hidden;
            }
            .card {
              width: 100%;
              height: 100%;
              border: 1.8pt solid #0f172a;
              border-radius: 4mm;
              padding: 3.5mm 4mm;
              display: flex;
              flex-direction: column;
              justify-content: space-between;
              background: #ffffff;
            }
            .card-header {
              display: flex;
              align-items: center;
              justify-content: space-between;
              border-bottom: 1.2pt solid #0f172a;
              padding-bottom: 2mm;
            }
            .brand {
              display: flex;
              align-items: center;
            }
            .brand-logo {
              height: 7mm;
              width: auto;
              object-fit: contain;
              display: block;
            }
            .mc-badge {
              font-size: 10.5pt;
              font-weight: 900;
              color: #000000;
              border: 1.2pt solid #0f172a;
              border-radius: 2mm;
              padding: 0.8mm 2.5mm;
              letter-spacing: 0.3px;
            }
            .card-body {
              flex: 1;
              display: flex;
              align-items: center;
              gap: 2.5mm;
              padding: 1.5mm 0;
            }
            .left-col {
              flex-shrink: 0;
              display: flex;
              flex-direction: column;
              align-items: center;
              gap: 2mm;
            }
            .qr-box {
              flex-shrink: 0;
              width: 31mm;
              height: 31mm;
              display: flex;
              align-items: center;
              justify-content: center;
              padding: 1mm;
              border: 0.75pt solid #e2e8f0;
              border-radius: 2mm;
            }
            .qr-box svg {
              width: 28mm;
              height: 28mm;
              display: block;
            }
            .grade-box {
              width: 31mm;
              border: 1.6pt solid #0f172a;
              border-radius: 2mm;
              overflow: hidden;
              display: flex;
              flex-direction: column;
              background: #ffffff;
            }
            .grade-lbl {
              background: #0f172a;
              color: #ffffff;
              text-align: center;
              font-size: 7pt;
              font-weight: 900;
              letter-spacing: 0.8px;
              padding: 0.7mm 1mm;
              line-height: 1.1;
            }
            .grade-val {
              height: 10.5mm;
              display: flex;
              align-items: center;
              justify-content: center;
              font-size: 16pt;
              font-weight: 900;
              color: #000000;
            }
            .info-col {
              flex: 1;
              min-width: 0;
              display: flex;
              flex-direction: column;
              gap: 1.1mm;
            }
            .row {
              display: flex;
              flex-direction: row;
              justify-content: space-between;
              align-items: baseline;
              gap: 1.5mm;
              line-height: 1.2;
              border-bottom: 0.5pt dotted #cbd5e1;
              padding-bottom: 0.8mm;
            }
            .lbl {
              font-size: 6.8pt;
              font-weight: 700;
              color: #475569;
              white-space: nowrap;
            }
            .val {
              font-size: 7.4pt;
              font-weight: 800;
              color: #000000;
              text-align: right;
              word-break: break-word;
            }
            .grade-breakdown {
              margin-top: 1.2mm;
              width: 100%;
              border: 1.1pt solid #0f172a;
              border-radius: 1.6mm;
              overflow: hidden;
              display: grid;
              grid-template-columns: repeat(3, 1fr);
              background: #ffffff;
            }
            .gb-col {
              display: flex;
              flex-direction: column;
              border-right: 0.9pt solid #0f172a;
            }
            .gb-col:last-child {
              border-right: none;
            }
            .gb-hdr {
              background: #f1f5f9;
              border-bottom: 0.9pt solid #0f172a;
              text-align: center;
              font-size: 6pt;
              font-weight: 900;
              color: #0f172a;
              padding: 0.4mm 0.5mm;
              line-height: 1.1;
            }
            .gb-val {
              height: 5.5mm;
              display: flex;
              align-items: center;
              justify-content: center;
              font-size: 7.8pt;
              font-weight: 900;
              color: #000000;
            }
            .card-footer {
              border-top: 0.75pt dashed #94a3b8;
              padding-top: 1.8mm;
              text-align: center;
              font-size: 7.5pt;
              font-weight: 700;
              color: #334155;
            }

            /* ── Preset 2x2 Lanskap (4 label / A4 Landscape — ~14,0 × 9,7 cm) ── */
            .preset-2x2 .cell {
              padding: 4mm;
            }
            .preset-2x2 .card {
              padding: 4.5mm 5.5mm;
              border-width: 2pt;
            }
            .preset-2x2 .card-header {
              padding-bottom: 2.2mm;
              border-bottom-width: 1.4pt;
            }
            .preset-2x2 .brand-logo {
              height: 9mm;
            }
            .preset-2x2 .mc-badge {
              font-size: 12.5pt;
              padding: 1mm 3.5mm;
              border-width: 1.4pt;
            }
            .preset-2x2 .card-body {
              flex-direction: row;
              align-items: center;
              gap: 5.5mm;
              padding: 2.5mm 0;
            }
            .preset-2x2 .left-col {
              gap: 2.5mm;
            }
            .preset-2x2 .qr-box {
              width: 44mm;
              height: 44mm;
              padding: 1.5mm;
            }
            .preset-2x2 .qr-box svg {
              width: 40mm;
              height: 40mm;
            }
            .preset-2x2 .grade-box {
              width: 44mm;
              border-width: 1.8pt;
            }
            .preset-2x2 .grade-lbl {
              font-size: 8.5pt;
              padding: 1mm 1.5mm;
            }
            .preset-2x2 .grade-val {
              height: 12.5mm;
              font-size: 20pt;
            }
            .preset-2x2 .info-col {
              gap: 1.6mm;
            }
            .preset-2x2 .row {
              flex-direction: row;
              justify-content: space-between;
              align-items: baseline;
              border-bottom: 0.6pt dotted #cbd5e1;
              padding-bottom: 1mm;
            }
            .preset-2x2 .lbl {
              font-size: 8.5pt;
            }
            .preset-2x2 .val {
              font-size: 9.5pt;
              text-align: right;
            }
            .preset-2x2 .grade-breakdown {
              margin-top: 1.6mm;
              border-width: 1.3pt;
              border-radius: 2mm;
            }
            .preset-2x2 .gb-hdr {
              font-size: 7.2pt;
              padding: 0.6mm 1mm;
            }
            .preset-2x2 .gb-val {
              height: 7.2mm;
              font-size: 9.5pt;
            }
            .preset-2x2 .card-footer {
              font-size: 8.5pt;
              padding-top: 2mm;
            }

            /* ── Preset A5 Potret 90° + Sobek QR (Label Utama + Garis Potong + Sobekan QR) ── */
            .preset-a5-split {
              display: flex;
              align-items: center;
              justify-content: center;
              overflow: hidden;
            }
            .preset-a5-split .cell {
              border: none;
              padding: 0;
              width: 136mm;
              height: 197mm;
              display: flex;
              align-items: center;
              justify-content: center;
              overflow: visible;
            }
            .preset-a5-split .split-sheet {
              width: 197mm;
              height: 136mm;
              flex-shrink: 0;
              transform: rotate(90deg);
              transform-origin: center center;
              display: flex;
              flex-direction: row;
              align-items: stretch;
              gap: 0;
            }
            .preset-a5-split .split-main {
              flex: 1;
              min-width: 0;
              height: 100%;
              display: flex;
            }
            .preset-a5-split .tear-line-vertical {
              width: 10mm;
              flex-shrink: 0;
              position: relative;
            }
            .preset-a5-split .tear-line-vertical::before {
              content: "";
              position: absolute;
              top: 0;
              bottom: 0;
              left: 50%;
              border-left: 1.5pt dashed #475569;
            }
            .preset-a5-split .split-stub {
              width: 60mm;
              flex-shrink: 0;
              height: 100%;
              border: 2pt solid #0f172a;
              border-radius: 4mm;
              background: #ffffff;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              padding: 3mm;
            }
            .preset-a5-split .stub-qr-box {
              width: 55mm;
              height: 55mm;
              display: flex;
              align-items: center;
              justify-content: center;
            }
            .preset-a5-split .stub-qr-box svg {
              width: 54mm;
              height: 54mm;
            }
            .preset-a5-split .card {
              padding: 4.5mm 5.5mm;
              border-width: 2pt;
              border-radius: 4mm;
            }
            .preset-a5-split .card-header {
              padding-bottom: 2.5mm;
              border-bottom-width: 1.5pt;
            }
            .preset-a5-split .brand-logo {
              height: 10.5mm;
            }
            .preset-a5-split .mc-badge {
              font-size: 13.5pt;
              padding: 1.2mm 3.8mm;
              border-width: 1.5pt;
            }
            .preset-a5-split .card-body {
              flex-direction: row;
              align-items: center;
              gap: 5mm;
              padding: 3mm 0;
            }
            .preset-a5-split .left-col {
              justify-content: center;
              gap: 3.5mm;
            }
            .preset-a5-split .qr-box {
              width: 46mm;
              height: 46mm;
              padding: 1.5mm;
            }
            .preset-a5-split .qr-box svg {
              width: 43mm;
              height: 43mm;
            }
            .preset-a5-split .grade-box {
              width: 46mm;
              flex: none;
              border-width: 2pt;
              border-radius: 2.5mm;
            }
            .preset-a5-split .grade-lbl {
              font-size: 9.5pt;
              letter-spacing: 1px;
              padding: 1.2mm 1.5mm;
            }
            .preset-a5-split .grade-val {
              flex: none;
              height: 22mm;
              min-height: 22mm;
              font-size: 24pt;
            }
            .preset-a5-split .info-col {
              justify-content: center;
              gap: 2.2mm;
            }
            .preset-a5-split .row {
              flex-direction: row;
              justify-content: space-between;
              align-items: baseline;
              border-bottom: 0.6pt dotted #cbd5e1;
              padding-bottom: 1.2mm;
            }
            .preset-a5-split .lbl {
              font-size: 9.5pt;
            }
            .preset-a5-split .val {
              font-size: 10.5pt;
              text-align: right;
            }
            .preset-a5-split .grade-breakdown {
              margin-top: 2.5mm;
              border-width: 1.6pt;
              border-radius: 2.5mm;
            }
            .preset-a5-split .gb-hdr {
              font-size: 9.5pt;
              padding: 1.4mm 1mm;
            }
            .preset-a5-split .gb-val {
              height: 15mm;
              font-size: 13pt;
            }

            /* ── Preset 1x2 (2 label / A4), A5 Lanskap, & A5 Potret (diputar 90°) ── */
            .preset-1x2 .cell {
              padding: 5mm;
            }
            .preset-a5 .cell {
              border: none;
              padding: 0;
            }
            .preset-a5-portrait {
              display: flex;
              align-items: center;
              justify-content: center;
              overflow: hidden;
            }
            .preset-a5-portrait .cell {
              border: none;
              padding: 0;
              width: 136mm;
              height: 197mm;
              display: flex;
              align-items: center;
              justify-content: center;
              overflow: visible;
            }
            .preset-1x2 .card,
            .preset-a5 .card,
            .preset-a5-portrait .card {
              padding: 6mm 8mm;
              border-width: 2.2pt;
            }
            .preset-a5-portrait .card {
              width: 197mm;
              height: 136mm;
              flex-shrink: 0;
              transform: rotate(90deg);
              transform-origin: center center;
            }
            .preset-1x2 .card-header,
            .preset-a5 .card-header,
            .preset-a5-portrait .card-header {
              padding-bottom: 3mm;
              border-bottom-width: 1.6pt;
            }
            .preset-1x2 .brand-logo,
            .preset-a5 .brand-logo,
            .preset-a5-portrait .brand-logo {
              height: 12mm;
            }
            .preset-1x2 .mc-badge,
            .preset-a5 .mc-badge,
            .preset-a5-portrait .mc-badge {
              font-size: 15pt;
              padding: 1.5mm 4.5mm;
              border-width: 1.6pt;
            }
            .preset-1x2 .card-body,
            .preset-a5 .card-body,
            .preset-a5-portrait .card-body {
              gap: 8mm;
              padding: 4mm 0;
            }
            .preset-1x2 .left-col,
            .preset-a5 .left-col,
            .preset-a5-portrait .left-col {
              gap: 3.5mm;
            }
            .preset-1x2 .qr-box,
            .preset-a5 .qr-box,
            .preset-a5-portrait .qr-box {
              width: 62mm;
              height: 62mm;
              padding: 2mm;
            }
            .preset-1x2 .qr-box svg,
            .preset-a5 .qr-box svg,
            .preset-a5-portrait .qr-box svg {
              width: 57mm;
              height: 57mm;
            }
            .preset-1x2 .grade-box,
            .preset-a5 .grade-box,
            .preset-a5-portrait .grade-box {
              width: 62mm;
              border-width: 2.2pt;
              border-radius: 3mm;
            }
            .preset-1x2 .grade-lbl,
            .preset-a5 .grade-lbl,
            .preset-a5-portrait .grade-lbl {
              font-size: 10.5pt;
              letter-spacing: 1.2px;
              padding: 1.3mm 2mm;
            }
            .preset-1x2 .grade-val,
            .preset-a5 .grade-val,
            .preset-a5-portrait .grade-val {
              height: 17mm;
              font-size: 26pt;
            }
            .preset-1x2 .info-col,
            .preset-a5 .info-col,
            .preset-a5-portrait .info-col {
              gap: 2.2mm;
            }
            .preset-1x2 .row,
            .preset-a5 .row,
            .preset-a5-portrait .row {
              flex-direction: row;
              justify-content: space-between;
              align-items: baseline;
              border-bottom: 0.75pt dotted #cbd5e1;
              padding-bottom: 1.4mm;
            }
            .preset-1x2 .lbl,
            .preset-a5 .lbl,
            .preset-a5-portrait .lbl {
              font-size: 10.5pt;
            }
            .preset-1x2 .val,
            .preset-a5 .val,
            .preset-a5-portrait .val {
              font-size: 11.5pt;
              text-align: right;
            }
            .preset-1x2 .grade-breakdown,
            .preset-a5 .grade-breakdown,
            .preset-a5-portrait .grade-breakdown {
              margin-top: 2.2mm;
              border-width: 1.6pt;
              border-radius: 2.5mm;
            }
            .preset-1x2 .gb-hdr,
            .preset-a5 .gb-hdr,
            .preset-a5-portrait .gb-hdr {
              font-size: 9pt;
              padding: 1mm 1.5mm;
            }
            .preset-1x2 .gb-val,
            .preset-a5 .gb-val,
            .preset-a5-portrait .gb-val {
              height: 10mm;
              font-size: 13pt;
            }
            .preset-1x2 .card-footer,
            .preset-a5 .card-footer,
            .preset-a5-portrait .card-footer {
              font-size: 10pt;
              padding-top: 2.5mm;
            }
          </style>
        </head>
        <body>
          ${pagesHtml}
        </body>
      </html>
    `);
    doc.close();

    const triggerPrint = () => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setIsPrinting(false);
    };

    const imgs = Array.from(doc.querySelectorAll("img"));
    if (imgs.length === 0 || imgs.every((img) => img.complete)) {
      setTimeout(triggerPrint, 250);
    } else {
      let printed = false;
      const runOnce = () => {
        if (printed) return;
        printed = true;
        setTimeout(triggerPrint, 150);
      };
      Promise.all(
        imgs.map(
          (img) =>
            new Promise<void>((resolve) => {
              if (img.complete) return resolve();
              img.onload = () => resolve();
              img.onerror = () => resolve();
            })
        )
      ).then(runOnce);
      setTimeout(runOnce, 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden animate-scaleUp">
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50/80">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-sky-50 border border-sky-200/80 flex items-center justify-center text-[#0070bc] shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-lg font-black text-slate-900 tracking-tight flex items-center gap-2 flex-wrap">
                <span>Cetak QR Kertas {preset.paperSize}</span>
                <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-sky-100 text-[#0070bc] font-bold">
                  {isA5Split
                    ? `${labelItems.length} Potongan (${labelItems.length * 2} Sobekan) • ${pages.length} Lembar A5`
                    : `${labelItems.length} Label • ${pages.length} Lembar ${preset.paperSize}`}
                </span>
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-500 font-medium truncate">
                Mode {preset.label} ({preset.sizeHint}) • Hemat tinta hitam-putih •{" "}
                {isA5Split
                  ? "Atas: ARSIP & Bawah: CUSTOMER (siap sobek)"
                  : isA5
                    ? "Langsung cetak tanpa potong kertas"
                    : "Garis potong lurus"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Options Bar: Grid Selector + Multi-PCS Toggle */}
        <div className="px-4 sm:px-5 py-2.5 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          {/* Grid Preset Switcher */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">
              <LayoutGrid className="w-3.5 h-3.5 text-[#0070bc]" />
              Kertas & Tata Letak:
            </span>
            <div className="inline-flex flex-wrap bg-slate-100 p-1 rounded-xl border border-slate-200/80 gap-1">
              {(["2x3", "2x2", "1x2", "a5-split", "a5-portrait", "a5"] as GridPresetKey[]).map((key) => {
                const cfg = GRID_PRESETS[key];
                const isActive = gridPreset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setGridPreset(key)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-all cursor-pointer ${isActive
                        ? "bg-[#0070bc] text-white shadow-xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-white/70"
                      }`}
                  >
                    {cfg.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {preset.perPage > 1 && pages.length > 1 && (
              <label
                className={`inline-flex items-center gap-2 cursor-pointer select-none border px-3 py-1.5 rounded-xl transition-colors ${cutAndStack
                    ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                    : "bg-slate-50 border-slate-200 text-slate-600"
                  }`}
                title="Susunan Cut & Stack: setelah tumpukan kertas dibelah sekali lalu ditumpuk, nomor potongan langsung berurutan tanpa disusun ulang"
              >
                <input
                  type="checkbox"
                  checked={cutAndStack}
                  onChange={(e) => setCutAndStack(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-emerald-600 cursor-pointer"
                />
                <Scissors className={`w-3.5 h-3.5 ${cutAndStack ? "text-emerald-600" : "text-slate-400"}`} />
                <span className="text-[11px] font-extrabold">
                  Urut Potong Tumpukan
                </span>
              </label>
            )}

            {hasAnyMultiPcs ? (
              <label className="inline-flex items-center gap-2 cursor-pointer select-none bg-sky-50/70 border border-sky-200/70 px-3 py-1.5 rounded-xl">
                <input
                  type="checkbox"
                  checked={expandAllPcs}
                  onChange={(e) => setExpandAllPcs(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-[#0070bc] cursor-pointer"
                />
                <Layers className="w-3.5 h-3.5 text-[#0070bc]" />
                <span className="text-[11px] font-bold text-slate-700">
                  Cetak semua PCS (1, 2, dst)
                </span>
              </label>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 font-semibold">
                {isA5 ? (
                  <>
                    <Printer className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700 font-bold">
                      {isA5Split
                        ? "1 Lembar A5 = 2 Sobekan (ARSIP + CUSTOMER)"
                        : isA5Portrait
                          ? "Kertas A5 berdiri • Otomatis putar 90° saat cetak"
                          : "Kertas A5 siap pakai (tanpa gunting)"}
                    </span>
                  </>
                ) : (
                  <>
                    <Scissors className="w-3.5 h-3.5 text-slate-400" />
                    Garis putus-putus siap gunting
                  </>
                )}
              </span>
            )}
          </div>
        </div>

        {/* A4 Visual Preview Area */}
        <div
          ref={previewContainerRef}
          className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100/80 space-y-6"
        >
          {pages.map((pageItems, pageIdx) => (
            <div key={pageIdx} className="space-y-2">
              <div
                className={`flex items-center justify-between mx-auto px-1 ${preset.orientation === "landscape" || isA5Portrait || isA5Split
                    ? "max-w-[780px]"
                    : "max-w-[680px]"
                  }`}
              >
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                  Lembar {preset.paperSize}{" "}
                  {isA5Split
                    ? "Potret (Putar 90° + Sobek QR)"
                    : isA5Portrait
                      ? "Potret (Putar 90° saat cetak)"
                      : preset.orientation === "landscape"
                        ? "Lanskap"
                        : "Potret"}{" "}
                  #{pageIdx + 1} dari {pages.length}
                </span>
                <span className="text-[11px] font-semibold text-slate-400">
                  {isA5Split
                    ? `1 label utama + 1 sobekan QR (${preset.sizeHint})`
                    : `${pageItems.filter(Boolean).length} / ${preset.perPage} slot terisi (${preset.sizeHint})`}
                </span>
              </div>

              {/* Simulated Sheet */}
              <div
                className={`mx-auto bg-white shadow-md border border-slate-300 rounded-xl p-3 sm:p-4 ${preset.orientation === "landscape" || isA5Portrait || isA5Split
                    ? "max-w-[780px]"
                    : "max-w-[680px]"
                  }`}
              >
                <div
                  className={`grid gap-0 ${isLargeCard || isA5Split
                      ? "grid-cols-1"
                      : "grid-cols-1 sm:grid-cols-2"
                    }`}
                >
                  {pageItems.map((item, slotIdx) =>
                    !item ? (
                      <div
                        key={`empty-${pageIdx}-${slotIdx}`}
                        className="border border-dashed border-slate-200 p-2 sm:p-2.5 flex items-center justify-center min-h-[160px] text-[10px] font-bold text-slate-300 uppercase tracking-wider"
                      >
                        Slot Kosong
                      </div>
                    ) : (
                      <div
                        key={`${item.key}-${slotIdx}`}
                        className={
                          isA5Split
                            ? "p-0 flex flex-row items-stretch gap-0"
                            : isA5
                              ? "p-0 flex"
                              : "border border-dashed border-slate-300 p-2 sm:p-2.5 flex"
                        }
                      >
                        <div
                          className={`flex-1 min-w-0 border-2 border-slate-900 rounded-xl flex flex-col justify-between bg-white ${isLargeCard
                              ? "p-4 sm:p-5 gap-3"
                              : gridPreset === "2x2" || isA5Split
                                ? "p-3 sm:p-4 gap-2.5"
                                : "p-2.5 gap-2"
                            }`}
                        >
                            {/* Card Header */}
                            <div className="flex items-center justify-between border-b-2 border-slate-900 pb-1.5 gap-2">
                              <img
                                src="/assets/dji-logo.png"
                                alt="Logo DJI"
                                className={`object-contain w-auto shrink-0 ${isLargeCard
                                    ? "h-9"
                                    : gridPreset === "2x2" || isA5Split
                                      ? "h-7"
                                      : "h-6"
                                  }`}
                              />
                              <span
                                className={`font-black text-slate-900 border border-slate-900 rounded-md px-2 py-0.5 ${isLargeCard
                                    ? "text-sm px-3"
                                    : gridPreset === "2x2" || isA5Split
                                      ? "text-xs"
                                      : "text-[11px]"
                                  }`}
                              >
                                {item.mcClean} • POT {item.potongan_ke}
                              </span>
                            </div>

                            {/* Card Body */}
                            <div
                              className={`flex py-1 flex-row ${isA5Split
                                  ? "items-stretch gap-4"
                                  : isLargeCard
                                    ? "items-center gap-5"
                                    : gridPreset === "2x2"
                                      ? "items-center gap-3.5"
                                      : "items-center gap-3"
                                }`}
                            >
                              <div
                                className={`shrink-0 flex flex-col items-center gap-2`}
                              >
                                <div
                                  data-qr-key={slotIdx === 0 || !isA5Split ? item.key : undefined}
                                  className="p-1.5 border border-slate-200 rounded-lg bg-white"
                                >
                                  <QRCodeSVG
                                    value={item.qrTrackingUrl}
                                    size={preset.previewQrSize}
                                    level="M"
                                    includeMargin={false}
                                  />
                                </div>
                                <div
                                  className={`w-full border-2 border-slate-900 overflow-hidden flex flex-col bg-white ${isLargeCard || isA5Split
                                      ? "rounded-xl"
                                      : "rounded-lg"
                                    }`}
                                >
                                  <div
                                    className={`bg-slate-900 text-white text-center font-black uppercase tracking-widest leading-none ${isLargeCard
                                        ? "text-[11px] py-1.5"
                                        : isA5Split
                                          ? "text-[10px] py-1"
                                          : gridPreset === "2x2"
                                            ? "text-[9.5px] py-1"
                                            : "text-[8px] py-0.5"
                                      }`}
                                  >
                                    GRADE
                                  </div>
                                  <div
                                    className={`flex items-center justify-center font-black text-slate-900 ${isA5Split
                                        ? "flex-1 min-h-[44px] text-2xl"
                                        : isLargeCard
                                          ? "h-12 text-3xl"
                                          : gridPreset === "2x2"
                                            ? "h-9 text-2xl"
                                            : "h-8 text-lg"
                                      }`}
                                  >
                                    {item.gradeText || "\u00A0"}
                                  </div>
                                </div>
                              </div>

                              <div
                                className={`flex-1 min-w-0 w-full ${isA5Split
                                    ? "flex flex-col justify-between gap-1 text-xs"
                                    : isLargeCard
                                      ? "space-y-1.5 text-xs sm:text-sm"
                                      : gridPreset === "2x2"
                                        ? "space-y-1 text-[10.5px]"
                                        : "space-y-0.5 text-[9.5px]"
                                  }`}
                              >
                                {[
                                  { label: "Desain:", val: item.design_id },
                                  { label: "No. Order:", val: item.no_order_barang },
                                  { label: "Customer:", val: item.no_customer },
                                  { label: "Mesin / Potongan:", val: item.mcPotText },
                                  { label: "PCS / Roll:", val: item.pcsRollText },
                                  { label: item.isMeter ? "Jumlah Meter:" : "Jumlah Panel:", val: item.jumlahText },
                                  { label: "Berat Kain:", val: item.beratKainText },
                                  { label: "Tgl Potong:", val: item.tanggalPotongText },
                                ].map((row) => (
                                  <div
                                    key={row.label}
                                    className={`flex items-baseline justify-between gap-1.5 border-b border-dotted border-slate-200 ${gridPreset === "2x3" ? "pb-0.5" : "pb-1"
                                      }`}
                                  >
                                    <span
                                      className={`font-bold text-slate-500 shrink-0 ${gridPreset === "2x3"
                                          ? "text-[8.5px]"
                                          : gridPreset === "2x2"
                                            ? "text-[9.5px]"
                                            : "text-[11px]"
                                        }`}
                                    >
                                      {row.label}
                                    </span>
                                    <span className="font-extrabold text-slate-900 text-right truncate">
                                      {row.val || "\u00A0"}
                                    </span>
                                  </div>
                                ))}

                                {!item.isMeter && (
                                  <div
                                    className={`border border-slate-900 rounded-md overflow-hidden grid grid-cols-3 divide-x divide-slate-900 bg-white ${isLargeCard
                                        ? "mt-2 border-2 rounded-lg"
                                        : gridPreset === "2x2" || isA5Split
                                          ? "mt-1.5 border-[1.5px]"
                                          : "mt-1"
                                      }`}
                                  >
                                    {[
                                      { label: "A", val: item.gradeAText },
                                      { label: "B", val: item.gradeBText },
                                      { label: "BS", val: item.gradeBsText },
                                    ].map((g) => (
                                      <div key={g.label} className="flex flex-col">
                                        <div
                                          className={`bg-slate-100 border-b border-slate-900 text-center font-black text-slate-800 leading-none ${isLargeCard
                                              ? "text-[10px] py-1"
                                              : gridPreset === "2x2" || isA5Split
                                                ? "text-[8.5px] py-0.5"
                                                : "text-[7.5px] py-0.5"
                                            }`}
                                        >
                                          {g.label}
                                        </div>
                                        <div
                                          className={`flex items-center justify-center font-black text-slate-900 ${isA5Split
                                              ? "h-10 text-base"
                                              : isLargeCard
                                                ? "h-7 text-sm"
                                                : gridPreset === "2x2"
                                                  ? "h-5 text-xs"
                                                  : "h-4 text-[10px]"
                                            }`}
                                        >
                                          {g.val || "\u00A0"}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Card Footer (Preview link only) */}
                            <div className="border-t border-dashed border-slate-300 pt-1.5 flex items-center justify-end gap-1">
                              <a
                                href={item.trackPath}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-[#0070bc] hover:underline"
                                title="Preview Halaman Scan"
                              >
                                <span>Preview</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            </div>
                          </div>

                          {isA5Split && (
                            <>
                              <div className="w-8 sm:w-10 shrink-0 flex items-stretch justify-center">
                                <div className="border-l-2 border-dashed border-slate-400 h-full" />
                              </div>
                              <div className="w-[205px] sm:w-[235px] shrink-0 border-2 border-slate-900 rounded-xl bg-white flex items-center justify-center p-3.5">
                                <QRCodeSVG
                                  value={item.qrTrackingUrl}
                                  size={195}
                                  level="M"
                                  includeMargin={false}
                                />
                              </div>
                            </>
                          )}
                        </div>
                      ))}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Modal Footer */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200/70 rounded-xl transition-colors cursor-pointer"
          >
            Tutup
          </button>

          <button
            type="button"
            onClick={handlePrintA4}
            disabled={isPrinting}
            className="px-5 py-2.5 text-xs font-black text-white bg-[#0070bc] hover:bg-[#005a96] rounded-xl transition-all shadow-sm shadow-blue-500/20 flex items-center gap-2 cursor-pointer disabled:opacity-50 active:scale-95"
          >
            <Printer className="w-4 h-4" />
            <span>
              {isPrinting
                ? `Menyiapkan ${preset.paperSize}...`
                : `Cetak ${pages.length} Lembar ${preset.paperSize} (${preset.label})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
