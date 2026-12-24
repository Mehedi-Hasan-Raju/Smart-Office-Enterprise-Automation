import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { prisma } from "../config/database";

export type AuthUser = { id: string; email: string; roles: string[]; permissions: string[] };
declare global { namespace Express { interface Request { user?: AuthUser } } }
export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return res.status(401).json({ message: "Authentication required" });
  let payload: string | jwt.JwtPayload;
  try {
    payload = jwt.verify(header.slice(7), env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch { return res.status(401).json({ message: "Invalid or expired token" }); }

  if (typeof payload !== "object" || typeof payload.id !== "string") {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
  const user = await prisma.user.findUnique({
    where: { id: payload.id },
    select: {
      id: true,
      email: true,
      status: true,
      roles: {
        select: {
          role: {
            select: {
              name: true,
              permissions: { select: { permission: { select: { key: true } } } },
            },
          },
        },
      },
    },
  });
  if (!user || user.status !== "ACTIVE") {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
  req.user = {
    id: user.id,
    email: user.email,
    roles: user.roles.map(({ role }) => role.name),
    permissions: user.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key)),
  };
  next();
}
export function allowRoles(...allowed: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !req.user.roles.some((role) => allowed.includes(role))) return res.status(403).json({ message: "You do not have permission for this action" });
    next();
  };
}
export function allowPermissions(...required: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !required.some((permission) => req.user!.permissions.includes(permission))) {
      return res.status(403).json({ message: "You do not have permission for this action" });
    }
    next();
  };
}
