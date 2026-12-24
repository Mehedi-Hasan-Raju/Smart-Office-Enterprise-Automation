import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";

export type AuthUser = { id: string; email: string; roles: string[] };
declare global { namespace Express { interface Request { user?: AuthUser } } }
export function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return res.status(401).json({ message: "Authentication required" });
  try {
    req.user = jwt.verify(header.slice(7), env.JWT_SECRET) as AuthUser;
    next();
  } catch { return res.status(401).json({ message: "Invalid or expired token" }); }
}
export function allowRoles(...allowed: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !req.user.roles.some((role) => allowed.includes(role))) return res.status(403).json({ message: "You do not have permission for this action" });
    next();
  };
}
