import { prisma } from "../../config/database";

function timeoutAfter<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Health check timed out")), timeoutMs);
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function getHealth() {
  const [database] = await Promise.allSettled([timeoutAfter(prisma.$queryRaw`SELECT 1`, 2000)]);
  const databaseStatus = database.status === "fulfilled" ? "ok" : "unavailable";
  return {
    status: databaseStatus === "ok" ? "ok" : "degraded",
    service: "synapseos-api",
    dependencies: { database: databaseStatus },
    timestamp: new Date().toISOString(),
  };
}
