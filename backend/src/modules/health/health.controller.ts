import type { Request, Response } from "express";
import { getHealth } from "./health.service";
export function healthController(_req: Request, res: Response) { res.status(200).json({ success: true, data: getHealth() }); }
