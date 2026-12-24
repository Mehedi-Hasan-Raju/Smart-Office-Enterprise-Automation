import { createServer } from "node:http";
import { app } from "./app";
import { env } from "./config/env";
import { prisma } from "./config/database";
import { createRealtimeServer } from "./shared/realtime";
import { processPendingWorkflowEvents } from "./shared/workflow-event-worker";
import { recoverInterruptedWorkflowEvents } from "./shared/workflow-events";

const httpServer = createServer(app);
export const io = createRealtimeServer(httpServer);
let isShuttingDown = false;
let eventDispatcher: NodeJS.Timeout | undefined;

async function start() {
  await prisma.$queryRaw`SELECT 1 FROM "WorkflowEvent" LIMIT 0`;
  await recoverInterruptedWorkflowEvents();
  let processingEvents = false;
  eventDispatcher = setInterval(() => {
    if (processingEvents) return;
    processingEvents = true;
    void processPendingWorkflowEvents(io)
      .catch((error) => {
        console.error("Workflow event dispatcher failed:", error);
      })
      .finally(() => {
        processingEvents = false;
      });
  }, 3000);
  eventDispatcher.unref();
  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(env.PORT, resolve);
  });
  console.log(`SynapseOS API running on :${env.PORT}`);
}

async function shutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log("Shutting down...");
  if (eventDispatcher) clearInterval(eventDispatcher);
  try {
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await prisma.$disconnect();
  } catch (shutdownError) {
    console.error("Backend shutdown failed:", shutdownError);
    process.exitCode = 1;
  }
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
void start().catch((startupError) => {
  console.error("Backend startup failed; check the database migration and database availability:", startupError);
  process.exitCode = 1;
  void shutdown();
});
