import { getAdapter } from "../driver.js";
import { redactReasoning } from "../../../../open-sse/utils/requestLogger.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

const DEFAULT_MAX_RECORDS = 200;
const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_FLUSH_INTERVAL_MS = 5000;
const DEFAULT_MAX_JSON_SIZE = 5 * 1024;
const CONFIG_CACHE_TTL_MS = 5000;

let cachedConfig = null;
let cachedConfigTs = 0;

async function getObservabilityConfig() {
  if (cachedConfig && (Date.now() - cachedConfigTs) < CONFIG_CACHE_TTL_MS) return cachedConfig;
  try {
    const { getSettings } = await import("./settingsRepo.js");
    const settings = await getSettings();
    const envRequestLogs = process.env.ENABLE_REQUEST_LOGS;
    if (envRequestLogs !== undefined) {
      const enabled = envRequestLogs.toLowerCase() === "true";
      cachedConfig = {
        enabled,
        maxRecords: settings.observabilityMaxRecords || parseInt(process.env.OBSERVABILITY_MAX_RECORDS || String(DEFAULT_MAX_RECORDS), 10),
        batchSize: settings.observabilityBatchSize || parseInt(process.env.OBSERVABILITY_BATCH_SIZE || String(DEFAULT_BATCH_SIZE), 10),
        flushIntervalMs: settings.observabilityFlushIntervalMs || parseInt(process.env.OBSERVABILITY_FLUSH_INTERVAL_MS || String(DEFAULT_FLUSH_INTERVAL_MS), 10),
        maxJsonSize: (settings.observabilityMaxJsonSize || parseInt(process.env.OBSERVABILITY_MAX_JSON_SIZE || "5", 10)) * 1024,
      };
      cachedConfigTs = Date.now();
      return cachedConfig;
    }
    const envFallback = process.env.OBSERVABILITY_ENABLED !== "false";
    const uiFlag = typeof settings.enableObservability === "boolean";
    const enabled = uiFlag
      ? settings.enableObservability
      : envFallback;

    cachedConfig = {
      enabled,
      maxRecords: settings.observabilityMaxRecords || parseInt(process.env.OBSERVABILITY_MAX_RECORDS || String(DEFAULT_MAX_RECORDS), 10),
      batchSize: settings.observabilityBatchSize || parseInt(process.env.OBSERVABILITY_BATCH_SIZE || String(DEFAULT_BATCH_SIZE), 10),
      flushIntervalMs: settings.observabilityFlushIntervalMs || parseInt(process.env.OBSERVABILITY_FLUSH_INTERVAL_MS || String(DEFAULT_FLUSH_INTERVAL_MS), 10),
      maxJsonSize: (settings.observabilityMaxJsonSize || parseInt(process.env.OBSERVABILITY_MAX_JSON_SIZE || "5", 10)) * 1024,
    };
  } catch {
    cachedConfig = {
      enabled: false,
      maxRecords: DEFAULT_MAX_RECORDS,
      batchSize: DEFAULT_BATCH_SIZE,
      flushIntervalMs: DEFAULT_FLUSH_INTERVAL_MS,
      maxJsonSize: DEFAULT_MAX_JSON_SIZE,
    };
  }
  cachedConfigTs = Date.now();
  return cachedConfig;
}

let writeBuffer = [];
let flushTimer = null;
let isFlushing = false;

function sanitizeHeaders(headers) {
  if (!headers || typeof headers !== "object") return {};
  const sensitiveKeys = ["authorization", "x-api-key", "cookie", "token", "api-key"];
  const sanitized = { ...headers };
  for (const key of Object.keys(sanitized)) {
    if (sensitiveKeys.some((s) => key.toLowerCase().includes(s))) delete sanitized[key];
  }
  return sanitized;
}

export const __test__ = { sanitizeHeaders };

function generateDetailId(model) {
  const timestamp = new Date().toISOString();
  const random = Math.random().toString(36).substring(2, 8);
  const modelPart = model ? model.replace(/[^a-zA-Z0-9-]/g, "-") : "unknown";
  return `${timestamp}-${random}-${modelPart}`;
}

function truncateField(obj, maxSize) {
  let redacted = false;
  const str = JSON.stringify(obj || {}, function (key, value) {
    const safe = redactReasoning.call(this, key, value);
    if (safe !== value) redacted = true;
    return safe;
  });
  if (str.length > maxSize) {
    return { _truncated: true, _originalSize: str.length, _preview: str.substring(0, 200) };
  }
  return redacted ? JSON.parse(str) : obj || {};
}

async function flushToDatabase() {
  if (isFlushing) return;
  if (writeBuffer.length === 0) return;
  isFlushing = true;
  try {
    // Drain entire buffer (loop in case more pushed during await)
    while (writeBuffer.length > 0) {
      const items = writeBuffer.splice(0, writeBuffer.length);
      const db = await getAdapter();
      const config = await getObservabilityConfig();

      db.transaction(() => {
        for (const item of items) {
          if (!item.id) item.id = generateDetailId(item.model);
          if (!item.timestamp) item.timestamp = new Date().toISOString();
          if (item.request?.headers) item.request.headers = sanitizeHeaders(item.request.headers);
          if (item.clientRawRequest?.headers) item.clientRawRequest = { ...item.clientRawRequest, headers: sanitizeHeaders(item.clientRawRequest.headers) };

          const record = {
            id: item.id,
            provider: item.provider || null,
            model: item.model || null,
            connectionId: item.connectionId || null,
            timestamp: item.timestamp,
            startedAt: item.startedAt || item.timestamp,
            endedAt: item.endedAt || null,
            durationMs: item.durationMs ?? null,
            requestedModel: item.requestedModel || null,
            // Only the fields listed here survive the write; a value built into
            // the detail object but missing from this allowlist is silently lost.
            proxyName: item.proxyName || null,
            status: item.status || null,
            latency: item.latency || {},
            tokens: item.tokens || {},
            clientRawRequest: truncateField(item.clientRawRequest, config.maxJsonSize),
            request: truncateField(item.request, config.maxJsonSize),
            providerRequest: truncateField(item.providerRequest, config.maxJsonSize),
            providerResponse: truncateField(item.providerResponse, config.maxJsonSize),
            response: truncateField(item.response, config.maxJsonSize),
            pxpipe: item.pxpipe || undefined,
          };

          db.run(
            `INSERT INTO requestDetails(id, timestamp, provider, model, connectionId, status, data) VALUES(?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET timestamp = excluded.timestamp, provider = excluded.provider, model = excluded.model, connectionId = excluded.connectionId, status = excluded.status, data = excluded.data`,
            [record.id, record.timestamp, record.provider, record.model, record.connectionId, record.status, stringifyJson(record)]
          );
        }

        const cnt = db.get(`SELECT COUNT(*) as c FROM requestDetails`);
        if (cnt && cnt.c > config.maxRecords) {
          db.run(
            `DELETE FROM requestDetails WHERE id IN (SELECT id FROM requestDetails ORDER BY timestamp ASC LIMIT ?)`,
            [cnt.c - config.maxRecords]
          );
        }
      });
    }
  } catch (e) {
    console.error("[requestDetailsRepo] Batch write failed:", e);
  } finally {
    isFlushing = false;
  }
}

export async function saveRequestDetail(detail) {
  const config = await getObservabilityConfig();
  if (!config.enabled) { return; }

  writeBuffer.push(detail);

  // Notify any SSE subscribers immediately of request changes
  try {
    const { statsEmitter } = await import("./usageRepo.js");
    statsEmitter.emit("update");
  } catch {}

  const isPending = detail.status === "PENDING";
  // Trigger immediate flush if pending or batch threshold reached
  if (writeBuffer.length >= config.batchSize || isPending) {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    flushToDatabase().catch((e) => console.error("[requestDetailsRepo] flush err:", e));
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushToDatabase().catch(() => {});
    }, Math.min(config.flushIntervalMs || 50, 50));
  }
}

export async function getRequestDetails(filter = {}) {
  // Ensure any buffered in-memory writes are persisted before reading
  if (writeBuffer.length > 0) {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    await flushToDatabase();
  }

  const db = await getAdapter();
  const conds = [];
  const params = [];

  if (filter.provider) { conds.push("provider = ?"); params.push(filter.provider); }
  if (filter.model) { conds.push("model = ?"); params.push(filter.model); }
  if (filter.connectionId) { conds.push("connectionId = ?"); params.push(filter.connectionId); }
  if (filter.status) { conds.push("status = ?"); params.push(filter.status); }
  if (filter.startDate) { conds.push("timestamp >= ?"); params.push(new Date(filter.startDate).toISOString()); }
  if (filter.endDate) { conds.push("timestamp <= ?"); params.push(new Date(filter.endDate).toISOString()); }

  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const cntRow = db.get(`SELECT COUNT(*) as c FROM requestDetails ${where}`, params);
  const totalItems = cntRow ? cntRow.c : 0;

  const page = filter.page || 1;
  const pageSize = filter.pageSize || 50;
  const totalPages = Math.ceil(totalItems / pageSize);
  const offset = (page - 1) * pageSize;

  const rows = db.all(
    `SELECT id, data FROM requestDetails ${where} ORDER BY timestamp DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, offset]
  );
  const details = rows.map((r) => ({ ...parseJson(r.data, {}), id: r.id }));

  return {
    details,
    pagination: { page, pageSize, totalItems, totalPages, hasNext: page < totalPages, hasPrev: page > 1 },
  };
}

export async function getDistinctProviders() {
  const db = await getAdapter();
  const rows = db.all(`SELECT DISTINCT provider FROM requestDetails WHERE provider IS NOT NULL ORDER BY provider ASC`);
  return rows.map((r) => r.provider);
}

export async function getDistinctModels() {
  const db = await getAdapter();
  const rows = db.all(`SELECT DISTINCT model FROM requestDetails WHERE model IS NOT NULL ORDER BY model ASC`);
  return rows.map((r) => r.model);
}

export async function getDistinctStatuses() {
  const db = await getAdapter();
  const rows = db.all(`SELECT DISTINCT status FROM requestDetails WHERE status IS NOT NULL ORDER BY status ASC`);
  return rows.map((r) => r.status);
}

export async function getRequestDetailById(id) {
  const db = await getAdapter();
  const row = db.get(`SELECT id, data FROM requestDetails WHERE id = ?`, [id]);
  return row ? { ...parseJson(row.data, null), id: row.id } : null;
}

const _shutdownHandler = async () => {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  if (writeBuffer.length > 0) await flushToDatabase();
};

function ensureShutdownHandler() {
  process.off("beforeExit", _shutdownHandler);
  process.off("SIGINT", _shutdownHandler);
  process.off("SIGTERM", _shutdownHandler);
  process.off("exit", _shutdownHandler);

  process.on("beforeExit", _shutdownHandler);
  process.on("SIGINT", _shutdownHandler);
  process.on("SIGTERM", _shutdownHandler);
  process.on("exit", _shutdownHandler);
}

ensureShutdownHandler();

// --- Auto-cleanup & manual clear ---

let cleanupTimer = null;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

export async function getRequestDetailsStats() {
  const db = await getAdapter();
  const row = db.get(`SELECT COUNT(*) as total, MIN(timestamp) as oldest, MAX(timestamp) as newest FROM requestDetails`);
  return {
    total: row?.total ?? 0,
    oldest: row?.oldest ?? null,
    newest: row?.newest ?? null,
  };
}

export async function deleteRequestDetailsBefore(cutoffDate, { clearUsage = true } = {}) {
  // Clear any buffered entries older than cutoff
  const cutoff = new Date(cutoffDate).toISOString();
  writeBuffer = writeBuffer.filter((item) => item.timestamp && new Date(item.timestamp) >= new Date(cutoff));

  const db = await getAdapter();
  const before = db.get(`SELECT COUNT(*) as c FROM requestDetails WHERE timestamp < ?`, [cutoff]);
  const deletedCount = before?.c ?? 0;
  if (deletedCount > 0) {
    db.run(`DELETE FROM requestDetails WHERE timestamp < ?`, [cutoff]);
  }
  if (clearUsage) {
    const { deleteUsageDataBefore } = await import("./usageRepo.js");
    await deleteUsageDataBefore(cutoffDate);
  }
  return deletedCount;
}

export async function clearRequestDetails({ clearUsage = true } = {}) {
  // Clear any unflushed buffer
  writeBuffer.length = 0;

  const db = await getAdapter();
  const before = db.get(`SELECT COUNT(*) as c FROM requestDetails`);
  const deletedCount = before?.c ?? 0;
  if (deletedCount > 0) {
    db.run(`DELETE FROM requestDetails`);
  }
  if (clearUsage) {
    const { clearUsageData } = await import("./usageRepo.js");
    await clearUsageData();
  }
  return deletedCount;
}

async function runCleanup() {
  try {
    const { getSettings } = await import("./settingsRepo.js");
    const settings = await getSettings();
    const retentionDays = settings.requestLogsRetentionDays ?? 0;
    if (retentionDays > 0) {
      const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
      const deleted = await deleteRequestDetailsBefore(cutoff);
      if (deleted > 0) {
        console.log(`[requestDetailsRepo] Auto-cleared ${deleted} request logs older than ${retentionDays} days`);
      }
    }
  } catch (e) {
    console.warn("[requestDetailsRepo] Auto-cleanup failed:", e.message);
  }
}

let cleanupScheduled = false;
function scheduleCleanup() {
  if (cleanupScheduled) return;
  cleanupScheduled = true;
  runCleanup().catch(() => {});
  cleanupTimer = setInterval(() => {
    runCleanup().catch(() => {});
  }, CLEANUP_INTERVAL_MS);
}

function clearScheduledCleanup() {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  cleanupScheduled = false;
}

// Run cleanup on startup, then schedule periodic
runCleanup().catch(() => {});
scheduleCleanup();
