import "dotenv/config";
import { z } from "zod";

const configSchema = z.object({
  nodeEnv: z.string().default("development"),
  port: z.coerce.number().int().positive().default(3000),
  logLevel: z.string().default("info"),
  keycrm: z.object({
    apiUrl: z.string().url(),
    apiToken: z.string().min(1),
    sourceId: z.coerce.number().int().positive(),
    warehouseId: z.coerce.number().int().positive(),
    statusMap: z.record(z.string(), z.number().int().positive()).default({})
  }),
  site: z.object({
    apiUrl: z.string().url(),
    apiToken: z.string().default(""),
    productsPath: z.string().min(1),
    stocksPath: z.string().min(1),
    ordersPath: z.string().min(1),
    orderSyncPath: z.string().default(""),
    warehouseId: z.string().default("")
  }),
  webhookSecret: z.string().min(12),
  stateFile: z.string().min(1),
  syncOrdersSince: z.string().datetime()
});

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(): AppConfig {
  return configSchema.parse({
    nodeEnv: process.env.NODE_ENV,
    port: process.env.PORT,
    logLevel: process.env.LOG_LEVEL,
    keycrm: {
      apiUrl: process.env.KEYCRM_API_URL ?? "https://openapi.keycrm.app/v1",
      apiToken: process.env.KEYCRM_API_TOKEN,
      sourceId: process.env.KEYCRM_SOURCE_ID,
      warehouseId: process.env.KEYCRM_WAREHOUSE_ID,
      statusMap: parseJsonEnv(process.env.KEYCRM_STATUS_MAP, {})
    },
    site: {
      apiUrl: process.env.SITE_API_URL,
      apiToken: process.env.SITE_API_TOKEN ?? "",
      productsPath: process.env.SITE_PRODUCTS_PATH,
      stocksPath: process.env.SITE_STOCKS_PATH,
      ordersPath: process.env.SITE_ORDERS_PATH,
      orderSyncPath: process.env.SITE_ORDER_SYNC_PATH ?? "",
      warehouseId: process.env.SITE_WAREHOUSE_ID ?? ""
    },
    webhookSecret: process.env.WEBHOOK_SECRET,
    stateFile: process.env.STATE_FILE ?? "./data/integration-state.json",
    syncOrdersSince: process.env.SYNC_ORDERS_SINCE ?? new Date(0).toISOString()
  });
}

function parseJsonEnv<T>(value: string | undefined, fallback: T): T {
  if (!value) {
    return fallback;
  }

  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
