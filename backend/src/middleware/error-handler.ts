import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { HttpError } from "../shared/http-error";
export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (error instanceof HttpError) return res.status(error.statusCode).json({ message: error.message });
  if (error instanceof ZodError) return res.status(400).json({ message: "Validation failed", errors: error.flatten() });
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return res.status(409).json({ message: "A record with this unique value already exists" });
    if (error.code === "P2025") return res.status(404).json({ message: "Record not found" });
    if (error.code === "P2003") return res.status(400).json({ message: "Related record does not exist" });
  }
  console.error(error);
  return res.status(500).json({ message: "Internal server error" });
}
