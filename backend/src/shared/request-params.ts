import type { Request } from "express";
import { HttpError } from "./http-error";

export function getPathParam(req: Request, key: string): string {
  const value = req.params[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new HttpError(400, `Missing route parameter: ${key}`);
  }
  return value;
}
