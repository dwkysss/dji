import { NextRequest, NextResponse } from "next/server";
import { MCP_CORS_HEADERS, verifyMcpAuth } from "@/lib/mcp/auth";
import {
  DEFAULT_PROTOCOL_VERSION,
  MCP_SERVER_INFO,
  SUPPORTED_PROTOCOL_VERSIONS,
  handleMcpJsonRpcMessage,
  type JsonRpcResponse,
} from "@/lib/mcp/protocol";
import { MCP_TOOLS } from "@/lib/mcp/tools";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * OPTIONS /api/mcp — CORS preflight (tanpa autentikasi sesuai standar browser/connector)
 */
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: MCP_CORS_HEADERS,
  });
}

/**
 * GET /api/mcp — Info status Remote MCP Server (dilindungi MCP_API_KEY)
 */
export async function GET(request: NextRequest) {
  const authError = verifyMcpAuth(request);
  if (authError) return authError;

  return NextResponse.json(
    {
      status: "ok",
      mode: "read-only",
      transport: "streamable-http",
      protocolVersion: DEFAULT_PROTOCOL_VERSION,
      supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
      serverInfo: MCP_SERVER_INFO,
      toolsCount: MCP_TOOLS.length,
      tools: MCP_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
      })),
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        ...MCP_CORS_HEADERS,
        "MCP-Protocol-Version": DEFAULT_PROTOCOL_VERSION,
      },
    }
  );
}

/**
 * POST /api/mcp — MCP Streamable HTTP (JSON-RPC 2.0)
 * Mendukung: initialize, notifications/initialized, ping, tools/list, tools/call (single maupun batch)
 */
export async function POST(request: NextRequest) {
  const authError = verifyMcpAuth(request);
  if (authError) return authError;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32700,
          message: "Parse error: Request body bukan JSON yang valid.",
        },
      },
      {
        status: 400,
        headers: MCP_CORS_HEADERS,
      }
    );
  }

  const headers: Record<string, string> = {
    ...MCP_CORS_HEADERS,
    "Content-Type": "application/json",
    "MCP-Protocol-Version":
      request.headers.get("mcp-protocol-version") || DEFAULT_PROTOCOL_VERSION,
  };

  // Handle JSON-RPC batch array
  if (Array.isArray(body)) {
    if (body.length === 0) {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32600,
            message: "Invalid Request: batch JSON-RPC tidak boleh kosong.",
          },
        },
        { status: 400, headers }
      );
    }

    const responses: JsonRpcResponse[] = [];
    for (const item of body) {
      const res = await handleMcpJsonRpcMessage(item);
      if (res !== null) {
        responses.push(res);
      }
    }

    if (responses.length === 0) {
      return new NextResponse(null, { status: 202, headers: MCP_CORS_HEADERS });
    }

    return NextResponse.json(responses, { status: 200, headers });
  }

  // Handle single JSON-RPC request/notification
  const result = await handleMcpJsonRpcMessage(body);

  // Notification (e.g. notifications/initialized) -> HTTP 202 Accepted
  if (result === null) {
    return new NextResponse(null, {
      status: 202,
      headers: MCP_CORS_HEADERS,
    });
  }

  return NextResponse.json(result, { status: 200, headers });
}
