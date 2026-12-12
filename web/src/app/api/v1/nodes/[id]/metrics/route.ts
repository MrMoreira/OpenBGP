import { authenticateNode } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, readJson, validNodeId } from "@/lib/control-plane/http";

type Context = { params: Promise<{ id: string }> };

type HourlySample = {
  prefix: string;
  bucket_hour: string;
  in_mbps: number;
  out_mbps: number;
  requests: number;
};

type FlowSample = {
  prefix: string;
  dst_ip: string;
  src_ip: string;
  src_asn: number;
  src_as_name: string;
  src_cc: string;
  requests: number;
  bytes_mb: number;
};

// Validates a non-negative finite number with an upper cap.
function validMetricNumber(value: unknown, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
    return null;
  }
  return value;
}

// Validates an ISO-8601 UTC hourly bucket string (e.g. "2026-12-11T23:00:00Z").
function validBucketHour(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/.test(value)) {
    return null;
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return null;
  return value;
}

// Validates a CIDR string (IPv4 or IPv6) loosely enough for telemetry while blocking garbage.
function validPrefixText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 3 || trimmed.length > 64) return null;
  if (!/^[0-9a-fA-F:.]+\/\d{1,3}$/.test(trimmed)) return null;
  return trimmed;
}

// Validates an IPv4 or IPv6 address text for flow summaries.
function validIpText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 2 || trimmed.length > 64) return null;
  if (!/^[0-9a-fA-F:.]+$/.test(trimmed)) return null;
  return trimmed;
}

// Parses and validates the agent metrics payload.
function parseMetricsBody(
  value: unknown
): { hourly: HourlySample[]; flows: FlowSample[] } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((k) => !["hourly", "flows"].includes(k))) return null;

  const hourly: HourlySample[] = [];
  if (raw.hourly !== undefined) {
    if (!Array.isArray(raw.hourly) || raw.hourly.length > 256) return null;
    for (const item of raw.hourly) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const r = item as Record<string, unknown>;
      const prefix = validPrefixText(r.prefix);
      const bucketHour = validBucketHour(r.bucket_hour);
      const inMbps = validMetricNumber(r.in_mbps, 1_000_000);
      const outMbps = validMetricNumber(r.out_mbps, 1_000_000);
      const requests = validMetricNumber(r.requests ?? 0, 1_000_000_000);
      if (
        !prefix ||
        !bucketHour ||
        inMbps === null ||
        outMbps === null ||
        requests === null ||
        !Number.isInteger(requests)
      ) {
        return null;
      }
      hourly.push({
        prefix,
        bucket_hour: bucketHour,
        in_mbps: Math.round(inMbps * 100) / 100,
        out_mbps: Math.round(outMbps * 100) / 100,
        requests,
      });
    }
  }

  const flows: FlowSample[] = [];
  if (raw.flows !== undefined) {
    if (!Array.isArray(raw.flows) || raw.flows.length > 256) return null;
    for (const item of raw.flows) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const r = item as Record<string, unknown>;
      const prefix = validPrefixText(r.prefix);
      const dstIp = validIpText(r.dst_ip);
      const srcIp = validIpText(r.src_ip);
      const srcAsn = validMetricNumber(r.src_asn ?? 0, 4294967295);
      const requests = validMetricNumber(r.requests ?? 0, 1_000_000_000);
      const bytesMb = validMetricNumber(r.bytes_mb ?? 0, 1_000_000_000);
      const srcAsName = typeof r.src_as_name === "string" ? r.src_as_name.trim().slice(0, 80) : "";
      const srcCc =
        typeof r.src_cc === "string" && /^[A-Za-z]{2}$/.test(r.src_cc.trim())
          ? r.src_cc.trim().toUpperCase()
          : "";
      if (
        !prefix ||
        !dstIp ||
        !srcIp ||
        srcAsn === null ||
        !Number.isInteger(srcAsn) ||
        requests === null ||
        !Number.isInteger(requests) ||
        bytesMb === null
      ) {
        return null;
      }
      flows.push({
        prefix,
        dst_ip: dstIp,
        src_ip: srcIp,
        src_asn: srcAsn,
        src_as_name: srcAsName,
        src_cc: srcCc,
        requests,
        bytes_mb: Math.round(bytesMb * 100) / 100,
      });
    }
  }

  if (hourly.length === 0 && flows.length === 0) return null;
  return { hourly, flows };
}

// Ingests outbound traffic telemetry reported by an authenticated VPS agent.
export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);
  if (!(await authenticateNode(request, id))) return errorResponse("UNAUTHORIZED", 401);

  const body = await readJson(request, 64 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);

  const parsed = parseMetricsBody(body.value);
  if (!parsed) return errorResponse("INVALID_REQUEST", 400);

  try {
    const db = await getDatabase();
    const now = new Date();
    const timestamp = now.toISOString();
    const cutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();

    const tx = await db.transaction("write");
    try {
      for (const sample of parsed.hourly) {
        await tx.execute({
          sql: `INSERT INTO traffic_hourly (node_id, prefix, bucket_hour, in_mbps, out_mbps, requests, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(node_id, prefix, bucket_hour) DO UPDATE SET
                  in_mbps = excluded.in_mbps,
                  out_mbps = excluded.out_mbps,
                  requests = excluded.requests,
                  updated_at = excluded.updated_at`,
          args: [
            id,
            sample.prefix,
            sample.bucket_hour,
            sample.in_mbps,
            sample.out_mbps,
            sample.requests,
            timestamp,
          ],
        });
      }

      for (const flow of parsed.flows) {
        await tx.execute({
          sql: `INSERT INTO traffic_flows
                  (node_id, prefix, dst_ip, src_ip, src_asn, src_as_name, src_cc, requests, bytes_mb, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(node_id, prefix, dst_ip, src_ip) DO UPDATE SET
                  src_asn = excluded.src_asn,
                  src_as_name = excluded.src_as_name,
                  src_cc = excluded.src_cc,
                  requests = excluded.requests,
                  bytes_mb = excluded.bytes_mb,
                  updated_at = excluded.updated_at`,
          args: [
            id,
            flow.prefix,
            flow.dst_ip,
            flow.src_ip,
            flow.src_asn,
            flow.src_as_name,
            flow.src_cc,
            flow.requests,
            flow.bytes_mb,
            timestamp,
          ],
        });
      }

      // Prune hourly buckets older than 48h to keep libSQL compact.
      await tx.execute({
        sql: "DELETE FROM traffic_hourly WHERE node_id = ? AND bucket_hour < ?",
        args: [id, cutoff],
      });

      await tx.commit();
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, max-age=0" } });
    } catch {
      await tx.rollback();
      return errorResponse("SERVICE_UNAVAILABLE", 503);
    }
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
