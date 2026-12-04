import { ZodError } from "zod";
import { MCP_TOOLS, MCP_TOOL_MAP } from "@/lib/mcp/tools";

export const MCP_SERVER_INFO = {
  name: "dji-production-analytics-mcp",
  version: "1.0.0",
} as const;

export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

export const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

function makeError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown
): JsonRpcErrorResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

function makeSuccess(
  id: string | number | null,
  result: unknown
): JsonRpcSuccessResponse {
  return {
    jsonrpc: "2.0",
    id,
    result,
  };
}

function negotiateProtocolVersion(clientVersion: unknown): string {
  if (
    typeof clientVersion === "string" &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(clientVersion)
  ) {
    return clientVersion;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

/**
 * Handles a single JSON-RPC 2.0 MCP message.
 * Returns `null` when the message is a JSON-RPC notification (no `id`) that requires HTTP 202 Accepted with no body.
 */
export async function handleMcpJsonRpcMessage(
  rawMessage: unknown
): Promise<JsonRpcResponse | null> {
  if (!rawMessage || typeof rawMessage !== "object" || Array.isArray(rawMessage)) {
    return makeError(null, -32600, "Invalid Request: body harus berupa JSON-RPC 2.0 object.");
  }

  const msg = rawMessage as Partial<JsonRpcRequest>;
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = hasId ? (msg.id as string | number | null) : null;

  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string" || !msg.method.trim()) {
    return makeError(
      id,
      -32600,
      "Invalid Request: field 'jsonrpc' harus '2.0' dan 'method' harus string non-kosong."
    );
  }

  const method = msg.method.trim();
  const params =
    msg.params && typeof msg.params === "object" && !Array.isArray(msg.params)
      ? (msg.params as Record<string, unknown>)
      : {};

  // 1. Notifications (no response required per JSON-RPC 2.0 & MCP Streamable HTTP spec)
  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return hasId ? makeSuccess(id, {}) : null;
  }

  // 2. Initialize handshake
  if (method === "initialize") {
    const protocolVersion = negotiateProtocolVersion(params.protocolVersion);
    return makeSuccess(id, {
      protocolVersion,
      capabilities: {
        tools: {
          listChanged: false,
        },
      },
      serverInfo: MCP_SERVER_INFO,
      instructions:
        "Server MCP read-only untuk analisis data produksi pabrik tekstil DJI (laporan harian mesin, laporan bulanan mesin, performa operator, analisis downtime/masalah, laporan QC/Mending/Final, performa shift, dan master data pabrik). Semua tanggal produksi menggunakan aturan hari operasional pabrik 07:10 WIB - 07:10 WIB.",
    });
  }

  // 3. Ping
  if (method === "ping") {
    return makeSuccess(id, {});
  }

  // 4. List read-only tools
  if (method === "tools/list") {
    return makeSuccess(id, {
      tools: MCP_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
      })),
    });
  }

  // 5. Execute a read-only tool
  if (method === "tools/call") {
    const toolName = typeof params.name === "string" ? params.name.trim() : "";
    if (!toolName) {
      return makeError(id, -32602, "Invalid params: 'name' tool wajib diisi.");
    }

    const tool = MCP_TOOL_MAP.get(toolName);
    if (!tool) {
      return makeError(
        id,
        -32602,
        `Unknown tool '${toolName}'. Panggil 'tools/list' untuk melihat daftar tool read-only yang tersedia.`
      );
    }

    const toolArgs =
      params.arguments &&
      typeof params.arguments === "object" &&
      !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};

    try {
      const data = await tool.execute(toolArgs);
      return makeSuccess(id, {
        content: [
          {
            type: "text",
            text: JSON.stringify(data, null, 2),
          },
        ],
        isError: false,
      });
    } catch (err: unknown) {
      let errorMessage = "Terjadi kesalahan saat mengeksekusi tool.";
      if (err instanceof ZodError) {
        errorMessage =
          "Validasi parameter gagal: " +
          err.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`).join("; ");
      } else if (err instanceof Error) {
        errorMessage = err.message;
      }

      return makeSuccess(id, {
        content: [
          {
            type: "text",
            text: JSON.stringify({ error: errorMessage }, null, 2),
          },
        ],
        isError: true,
      });
    }
  }

  // Unknown method
  return makeError(id, -32601, `Method '${method}' tidak didukung oleh server MCP ini.`);
}
