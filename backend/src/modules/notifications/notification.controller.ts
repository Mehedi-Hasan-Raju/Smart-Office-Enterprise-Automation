import type { NextFunction, Request, Response } from "express";
import { getPathParam } from "../../shared/request-params";
import { z } from "zod";
import * as service from "./notification.service";

const preferenceSchema = z.object({ enabled: z.boolean() }).strict();

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const rawTake = req.query.take;
    const take = rawTake === undefined ? 50 : typeof rawTake === "string" ? Number(rawTake) : NaN;
    res.json(await service.listNotifications(req.user!.id, take));
  } catch (error) { next(error); }
}

export async function markRead(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.markNotificationRead(getPathParam(req, "id"), req.user!.id)); }
  catch (error) { next(error); }
}

export async function preferences(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listPreferences(req.user!.id)); } catch (error) { next(error); }
}

export async function updatePreference(req: Request, res: Response, next: NextFunction) {
  try {
    const eventType = getPathParam(req, "eventType");
    if (!/^[A-Z][A-Z0-9_]{0,79}$/.test(eventType)) {
      return res.status(400).json({ message: "Invalid event type" });
    }
    res.json(await service.updatePreference(req.user!.id, eventType, preferenceSchema.parse(req.body).enabled));
  } catch (error) { next(error); }
}
