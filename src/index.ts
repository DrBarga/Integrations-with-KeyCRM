import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";

const config = loadConfig();
const logger = createLogger(config.logLevel);
const app = buildApp(config, logger);

try {
  await app.listen({ host: "0.0.0.0", port: config.port });
} catch (error) {
  logger.error(error, "failed to start server");
  process.exit(1);
}
