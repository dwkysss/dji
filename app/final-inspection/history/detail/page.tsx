"use client";

import React, { useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2, AlertTriangle } from "lucide-react";
import { getFinalInspectionBatchById } from "@/actions/final-inspection-actions";
import QualityProductionReportView from "@/components/reports/QualityProductionReportView";

function FinalInspectionDetailContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get("id");

  const [initialCut, setInitialCut] = useState<{
    nomor_mc: string;
    design_id: string;
    potongan_ke: number | string;
    tanggal?: string;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!id) {
      setErrorMsg("ID Batch tidak ditemukan.");
      setIsLoading(false);
      return;
    }

    const loadBatch = async () => {
      setIsLoading(true);
      try {
        const res = await getFinalInspectionBatchById(id);
        if (res.success && res.batch) {
          setInitialCut({
            nomor_mc: res.batch.nomor_mc,
            design_id: res.batch.design_id,
            potongan_ke: res.batch.potongan_ke,
            tanggal: res.batch.tanggal_final || "",
          });
        } else {
          setErrorMsg(res.error || "Gagal memuat rincian batch final inspek.");
        }
      } catch (err: any) {
        setErrorMsg(err?.message || "Terjadi kesalahan saat memuat data.");
      } finally {
        setIsLoading(false);
      }
    };

    loadBatch();
  }, [id]);

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3 text-slate-500">
        <Loader2 className="w-8 h-8 animate-spin text-[#0070bc]" />
        <p className="text-sm font-semibold">Memuat Form Kualitas Produksi Final...</p>
      </div>
    );
  }

  if (errorMsg || !initialCut) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white border border-rose-200 rounded-2xl p-6 text-center shadow-sm space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-base font-black text-slate-800">Data Tidak Ditemukan</h2>
          <p className="text-xs text-slate-500 mt-1">{errorMsg || "Batch final inspeksi tidak tersedia."}</p>
        </div>
        <Link
          href="/final-inspection/history"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0070bc] hover:bg-[#005a96] text-white text-xs font-bold transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Kembali ke Riwayat Final Inspeksi</span>
        </Link>
      </div>
    );
  }

  return (
    <QualityProductionReportView
      mode="final"
      initialCut={initialCut}
      onBackToList={() => router.push("/final-inspection/history")}
    />
  );
}

export default function FinalInspectionDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3 text-slate-500">
          <Loader2 className="w-8 h-8 animate-spin text-[#0070bc]" />
          <p className="text-sm font-semibold">Memuat halaman...</p>
        </div>
      }
    >
      <FinalInspectionDetailContent />
    </Suspense>
  );
}
