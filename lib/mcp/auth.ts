import crypto from "crypto";
import { NextResponse } from "next/server";

export const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
  "Cache-Control": "no-store",
};

/**
 * Constant-time string comparison to prevent timing attacks on API key checks.
 */
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Compare against dummy buffer of same length to keep timing uniform
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Extracts API key from either:
 * 1. `Authorization: Bearer <key>` header
 * 2. `?token=<key>` query parameter
 */
export function extractMcpToken(request: Request): string | null {
  const authHeader = request.headers.get("authorization") || "";
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch && bearerMatch[1]) {
    return bearerMatch[1].trim();
  }

  try {
    const url = new URL(request.url);
    const tokenParam = url.searchParams.get("token");
    if (tokenParam && tokenParam.trim()) {
      return tokenParam.trim();
    }
  } catch {
    // Ignore malformed URL
  }

  return null;
}

/**
 * Validates `MCP_API_KEY` from environment.
 * Fail-closed: if `MCP_API_KEY` is not configured, returns 401/503 instead of allowing open access.
 * Returns `null` when authorized, or a `NextResponse` (401) when unauthorized.
 */
export function verifyMcpAuth(request: Request): NextResponse | null {
  const expectedKey = process.env.MCP_API_KEY?.trim();

  if (!expectedKey) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32001,
          message:
            "Unauthorized: MCP_API_KEY belum dikonfigurasi pada server environment.",
        },
      },
      {
        status: 401,
        headers: {
          ...MCP_CORS_HEADERS,
          "WWW-Authenticate": 'Bearer realm="DJI-MCP"',
        },
      }
    );
  }

  const providedToken = extractMcpToken(request);
  if (!providedToken || !safeEqual(providedToken, expectedKey)) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32001,
          message:
            "Unauthorized: MCP API key tidak valid atau tidak disertakan. Gunakan header 'Authorization: Bearer <MCP_API_KEY>' atau query '?token=<MCP_API_KEY>'.",
        },
      },
      {
        status: 401,
        headers: {
          ...MCP_CORS_HEADERS,
          "WWW-Authenticate": 'Bearer realm="DJI-MCP"',
        },
      }
    );
  }

  return null;
}
