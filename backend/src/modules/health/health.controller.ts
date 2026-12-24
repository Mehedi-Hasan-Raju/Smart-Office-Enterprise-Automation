import type { Request, Response } from "express";
import { getHealth } from "./health.service";
export async function healthController(_req: Request, res: Response) {
  const health = await getHealth();
  res.status(health.status === "ok" ? 200 : 503).json({ success: health.status === "ok", data: health });
}
