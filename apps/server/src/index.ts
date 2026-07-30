import { buildServer } from "./api/server.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const server = await buildServer(config);

try {
  await server.listen({ port: config.port, host: "127.0.0.1" });
  server.log.info({ port: config.port }, "SmartCart server listening");
} catch (error) {
  server.log.error(error);
  process.exit(1);
}
