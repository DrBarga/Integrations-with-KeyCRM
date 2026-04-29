import { buildServices } from "./app.js";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";

const command = process.argv[2];
const config = loadConfig();
const logger = createLogger(config.logLevel);
const services = buildServices(config, logger);

switch (command) {
  case "sync-products":
    console.log(await services.productSync.syncMappings());
    break;
  case "sync-stocks":
    console.log({ updated: await services.stockSync.syncAllStocks() });
    break;
  case "sync-orders":
    console.log(await services.orderSync.syncOrders(config.syncOrdersSince));
    break;
  default:
    console.error("Unknown command. Use sync-products, sync-stocks or sync-orders.");
    process.exit(1);
}
