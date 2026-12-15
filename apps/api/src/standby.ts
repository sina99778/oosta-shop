// Temporary HTTP replica. The primary alone owns migrations, timers and polling.
import "dotenv/config";
import { config } from "dotenv";
import { createApp } from "./app";
import { initAdminSender } from "./bot";
import { env } from "./config/env";
import { prisma } from "./lib/prisma";

const path = process.env.SUPPLIER_CREDENTIALS_FILE;
if (path && config({ path, override: false }).error) {
  throw new Error("Supplier credential file could not be loaded");
}
initAdminSender();
const server = createApp().listen(env.API_PORT);
function drain() {
  server.close(() => void prisma.$disconnect().then(() => process.exit(0)));
}
process.once("SIGTERM", drain);
process.once("SIGINT", drain);
