import { NextRequest, NextResponse } from "next/server";
import { checkCronAuth } from "@/lib/cron-auth";
import { runAnomalyScanAndNotify } from "@/actions/anomaly-actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleCheck(request: NextRequest) {
  const authResponse = checkCronAuth(request);
  if (authResponse) return authResponse;

  const { searchParams } = new URL(request.url);
  const send = searchParams.get("send") !== "false";
  const force = searchParams.get("force") === "true";
  const summary = searchParams.get("summary") === "true";
  const daysBackRaw = parseInt(searchParams.get("days") || "", 10);

  const res = await runAnomalyScanAndNotify({
    sendToTelegram: send,
    forceResend: force,
    isDailySummary: summary,
    daysBack: !isNaN(daysBackRaw) && daysBackRaw > 0 ? daysBackRaw : undefined,
  });

  return NextResponse.json(res, { status: res.success ? 200 : 500 });
}

export async function GET(request: NextRequest) {
  return handleCheck(request);
}

export async function POST(request: NextRequest) {
  return handleCheck(request);
}
