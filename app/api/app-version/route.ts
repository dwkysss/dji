import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

export const dynamic = "force-dynamic";

export interface AppVersionResponse {
  latestVersionName: string;
  latestVersionCode: number;
  apkUrl: string;
  apkSize: string;
  releaseNotes: string[];
  mandatory: boolean;
  publishedAt: string;
}

export async function GET() {
  // Hitung ukuran file APK secara dinamis dari disk agar selalu sinkron 100% dengan file unduhan aktual
  let apkSizeStr = "10.2 MB";
  try {
    const apkFilePath = path.join(process.cwd(), "public", "downloads", "dji-app.apk");
    if (fs.existsSync(apkFilePath)) {
      const stat = fs.statSync(apkFilePath);
      const mb = (stat.size / (1024 * 1024)).toFixed(1);
      apkSizeStr = `${mb} MB`;
    }
  } catch (err) {
    console.warn("[app-version] Gagal membaca ukuran file APK dari disk:", err);
  }

  const versionInfo: AppVersionResponse = {
    latestVersionName: "1.1.5",
    latestVersionCode: 7,
    apkUrl: "/downloads/dji-app.apk",
    apkSize: apkSizeStr,
    releaseNotes: [
      "Proteksi anti-crash WebView (auto-recovery otomatis jika RAM tablet penuh sehingga tidak lagi muncul layar 'This page couldn't load')",
      "Peningkatan prioritas memori renderer & largeHeap untuk pemakaian tablet Kiosk 24 jam nonstop",
      "Kunci aplikasi (Kiosk) otomatis lepas saat internet/Wi-Fi terputus dan aktif kembali saat internet tersambung",
      "Perbaikan popup izin kamera native Android pada fitur Scan QR"
    ],
    mandatory: false,
    publishedAt: new Date().toISOString(),
  };

  return NextResponse.json(versionInfo, {
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      Pragma: "no-cache",
      Expires: "0",
    },
  });
}
