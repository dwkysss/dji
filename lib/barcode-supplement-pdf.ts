import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { PlanBarcodeData } from "@/components/modals/ProductionPlanBarcodeModal";

const cleanStr = (val?: string | number | null): string => {
  if (val === null || val === undefined) return "";
  const str = String(val).trim();
  return str === "" || str === "-" ? "" : str;
};

const isMeterMachine = (plan: PlanBarcodeData): boolean => {
  if (plan.input_type === "METER") return true;
  if (plan.input_type === "PANEL") return false;
  const mc = String(plan.nomor_mc || "").trim().toUpperCase();
  return (
    mc.startsWith("R11") ||
    mc.startsWith("R12") ||
    mc.startsWith("R16") ||
    mc.startsWith("T")
  );
};

interface GroupedPlanBatch {
  groupKey: string;
  mcClean: string;
  isMeter: boolean;
  designId: string;
  noOrder: string;
  noCustomer: string;
  plans: PlanBarcodeData[];
}

/**
 * Menghasilkan file PDF A4 (Lembar Data Pelengkap Potongan Kain) untuk
 * daftar potongan yang dipilih secara multiple.
 *
 * Struktur:
 * - Bagian atas: Informasi bersama (Mesin, Nama Desain, No. Order, Customer, Rentang Potongan)
 * - Bagian bawah: Tabel daftar potongan yang dipilih dengan kolom siap isi pulpen
 *   (Pot. Ke, PCS, Tgl Potong, Jml Panel/Meter, Berat Kain, Grade, serta A / B / BS khusus Panel).
 *
 * Jika potongan yang dipilih memiliki Desain / Mesin / Order berbeda,
 * otomatis dikelompokkan rapi ke halaman terpisah per grup.
 */
export function generateBarcodeSupplementPdf(
  plans: PlanBarcodeData[],
  options?: { expandAllPcs?: boolean }
): void {
  if (!plans || plans.length === 0) return;

  const expandAllPcs = options?.expandAllPcs !== false;

  // Sort plans by machine then potongan_ke ASC
  const sorted = [...plans].sort((a, b) => {
    const mcCmp = String(a.nomor_mc || "").localeCompare(
      String(b.nomor_mc || ""),
      undefined,
      { numeric: true }
    );
    if (mcCmp !== 0) return mcCmp;
    return Number(a.potongan_ke || 0) - Number(b.potongan_ke || 0);
  });

  // Group by common header metadata (Mesin + Desain + No Order + Customer)
  const groupMap = new Map<string, GroupedPlanBatch>();
  for (const plan of sorted) {
    const mcClean = String(plan.nomor_mc || "").trim().toUpperCase();
    const designId = cleanStr(plan.design_id);
    const noOrder = cleanStr(plan.no_order_barang);
    const noCustomer = cleanStr(plan.no_customer);
    const groupKey = `${mcClean}||${designId}||${noOrder}||${noCustomer}`;

    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, {
        groupKey,
        mcClean,
        isMeter: isMeterMachine(plan),
        designId,
        noOrder,
        noCustomer,
        plans: [],
      });
    }
    groupMap.get(groupKey)!.plans.push(plan);
  }

  const groups = Array.from(groupMap.values());
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  const printDateStr = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date());

  groups.forEach((group, groupIdx) => {
    if (groupIdx > 0) {
      doc.addPage();
    }

    const pots = group.plans
      .map((p) => Number(p.potongan_ke || 0))
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
    const potRangeStr =
      pots.length === 0
        ? "-"
        : pots.length === 1
        ? `Pot ${pots[0]}`
        : `Pot ${pots[0]} s/d ${pots[pots.length - 1]} (${pots.length} potongan)`;

    // 1. Header Judul Dokumen
    let cursorY = 14;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text("PT DENTELLE JAYA INFINITEX", marginX, cursorY);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Dicetak: ${printDateStr}`, pageWidth - marginX, cursorY, {
      align: "right",
    });

    cursorY += 5.5;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(0, 112, 188);
    doc.text("LEMBAR DATA PELENGKAP POTONGAN KAIN", marginX, cursorY);

    // Garis bawah kop
    cursorY += 2.5;
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.6);
    doc.line(marginX, cursorY, pageWidth - marginX, cursorY);

    // 2. Kotak Informasi Bersama (Bagian Atas — Data yang Sama)
    cursorY += 4;
    const boxHeight = 25;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.35);
    doc.roundedRect(marginX, cursorY, contentWidth, boxHeight, 2, 2, "FD");

    const leftColX = marginX + 4;
    const leftValX = marginX + 34;
    const rightColX = marginX + contentWidth / 2 + 4;
    const rightValX = marginX + contentWidth / 2 + 34;

    // Garis pemisah vertikal tengah
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(
      marginX + contentWidth / 2,
      cursorY + 3,
      marginX + contentWidth / 2,
      cursorY + boxHeight - 3
    );

    const drawMetaRow = (
      xLabel: number,
      xVal: number,
      y: number,
      label: string,
      value: string
    ) => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text(label, xLabel, y);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(value || "....................................", xVal, y);
    };

    const row1Y = cursorY + 7;
    const row2Y = cursorY + 14;
    const row3Y = cursorY + 21;

    drawMetaRow(leftColX, leftValX, row1Y, "Mesin:", group.mcClean || "-");
    drawMetaRow(leftColX, leftValX, row2Y, "Nama Desain:", group.designId || "");
    drawMetaRow(
      leftColX,
      leftValX,
      row3Y,
      "Tipe Kain:",
      group.isMeter ? "METERAN" : "PANEL"
    );

    drawMetaRow(rightColX, rightValX, row1Y, "No. Order:", group.noOrder || "");
    drawMetaRow(rightColX, rightValX, row2Y, "Customer:", group.noCustomer || "");
    drawMetaRow(rightColX, rightValX, row3Y, "Potongan:", potRangeStr);

    cursorY += boxHeight + 5;

    // 3. Bangun baris tabel potongan (expand per PCS jika multi-PCS)
    const tableRows: string[][] = [];
    let rowNum = 1;

    for (const plan of group.plans) {
      const totalPcs = Math.max(1, Number(plan.pcs_count) || 1);
      const countToGen = expandAllPcs && totalPcs > 1 ? totalPcs : 1;

      const jumlahRaw = cleanStr(plan.jumlah);
      const beratRaw = cleanStr(plan.berat_kain);
      const beratText = beratRaw && beratRaw !== "0" ? beratRaw : "";
      const tglPotongText = cleanStr(plan.tanggal_potong || plan.tanggal);
      const gradeText = cleanStr(plan.grade);
      const gradeAText = cleanStr(plan.grade_a);
      const gradeBText = cleanStr(plan.grade_b);
      const gradeBsText = cleanStr(plan.grade_bs);

      for (let pcsIdx = 1; pcsIdx <= countToGen; pcsIdx++) {
        const pcsLabel =
          totalPcs > 1
            ? expandAllPcs
              ? `${pcsIdx}/${totalPcs}`
              : `${totalPcs} PCS`
            : "1";

        if (group.isMeter) {
          tableRows.push([
            String(rowNum++),
            String(plan.potongan_ke),
            pcsLabel,
            tglPotongText,
            jumlahRaw,
            beratText,
            gradeText,
            "",
          ]);
        } else {
          tableRows.push([
            String(rowNum++),
            String(plan.potongan_ke),
            pcsLabel,
            tglPotongText,
            jumlahRaw,
            beratText,
            gradeText,
            gradeAText,
            gradeBText,
            gradeBsText,
            "",
          ]);
        }
      }
    }

    // 4. Render tabel potongan menggunakan jspdf-autotable
    const head = group.isMeter
      ? [
          [
            "No",
            "Pot. Ke",
            "PCS / Roll",
            "Tgl Potong",
            "Jml Meter",
            "Berat (Kg)",
            "Grade",
            "Keterangan",
          ],
        ]
      : [
          [
            "No",
            "Pot. Ke",
            "PCS",
            "Tgl Potong",
            "Jml Panel",
            "Berat (Kg)",
            "Grade",
            "Grade A",
            "Grade B",
            "BS",
            "Ket.",
          ],
        ];

    const columnStyles: Record<number, any> = group.isMeter
      ? {
          0: { halign: "center", cellWidth: 10 },
          1: { halign: "center", cellWidth: 18, fontStyle: "bold" },
          2: { halign: "center", cellWidth: 20 },
          3: { halign: "center", cellWidth: 28 },
          4: { halign: "center", cellWidth: 24 },
          5: { halign: "center", cellWidth: 24 },
          6: { halign: "center", cellWidth: 20, fontStyle: "bold" },
          7: { halign: "left" },
        }
      : {
          0: { halign: "center", cellWidth: 9 },
          1: { halign: "center", cellWidth: 15, fontStyle: "bold" },
          2: { halign: "center", cellWidth: 12 },
          3: { halign: "center", cellWidth: 24 },
          4: { halign: "center", cellWidth: 18 },
          5: { halign: "center", cellWidth: 18 },
          6: { halign: "center", cellWidth: 15, fontStyle: "bold" },
          7: { halign: "center", cellWidth: 16 },
          8: { halign: "center", cellWidth: 16 },
          9: { halign: "center", cellWidth: 14 },
          10: { halign: "left" },
        };

    autoTable(doc, {
      startY: cursorY,
      head,
      body: tableRows,
      theme: "grid",
      margin: { left: marginX, right: marginX, bottom: 18 },
      styles: {
        font: "helvetica",
        fontSize: 8.5,
        textColor: [15, 23, 42],
        lineColor: [71, 85, 105],
        lineWidth: 0.25,
        cellPadding: { top: 2.5, right: 2, bottom: 2.5, left: 2 },
        minCellHeight: 9.5,
        valign: "middle",
      },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 8,
        halign: "center",
        minCellHeight: 8.5,
      },
      alternateRowStyles: {
        fillColor: [250, 252, 255],
      },
      columnStyles,
    });
  });

  // Footer nomor halaman di semua halaman
  const totalPages = doc.getNumberOfPages();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Halaman ${i} dari ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 8,
      { align: "right" }
    );
  }

  // Nama file deskriptif
  const firstGroup = groups[0];
  const allPots = sorted
    .map((p) => Number(p.potongan_ke || 0))
    .filter((n) => n > 0);
  const minPot = allPots.length > 0 ? Math.min(...allPots) : 0;
  const maxPot = allPots.length > 0 ? Math.max(...allPots) : 0;
  const mcTag = groups.length === 1 ? firstGroup.mcClean : "MULTI";
  const potTag = minPot === maxPot ? `Pot${minPot}` : `Pot${minPot}-${maxPot}`;

  doc.save(`Data_Pelengkap_${mcTag}_${potTag}.pdf`);
}
