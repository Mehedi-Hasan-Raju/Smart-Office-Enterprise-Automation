import type { NextFunction, Request, Response } from "express";
import { env } from "../../config/env";
import { getCurrentUser, login, revokeRefreshToken, rotateRefreshToken } from "./auth.service";
import { loginSchema } from "./auth.validation";

const cookieName = "synapse_refresh";
const refreshCookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/api/v1/auth",
  maxAge: 30 * 24 * 60 * 60 * 1000,
};

function readCookie(req: Request, name: string): string | undefined {
  const cookie = req.headers.cookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!cookie) return undefined;
  try {
    return decodeURIComponent(cookie.slice(name.length + 1));
  } catch {
    return undefined;
  }
}

export async function loginController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await login(loginSchema.parse(req.body));
    if (!result) return res.status(401).json({ message: "Invalid email or password" });
    res.cookie(cookieName, result.refreshToken, refreshCookieOptions);
    const { refreshToken: _refreshToken, ...response } = result;
    return res.json(response);
  } catch (error) {
    return next(error);
  }
}

export async function refreshController(req: Request, res: Response, next: NextFunction) {
  try {
    const token = readCookie(req, cookieName);
    const result = token ? await rotateRefreshToken(token) : null;
    if (!result) {
      res.clearCookie(cookieName, { ...refreshCookieOptions, maxAge: undefined });
      return res.status(401).json({ message: "Refresh token is invalid or expired" });
    }
    res.cookie(cookieName, result.refreshToken, refreshCookieOptions);
    const { refreshToken: _refreshToken, ...response } = result;
    return res.json(response);
  } catch (error) {
    return next(error);
  }
}

export async function logoutController(req: Request, res: Response, next: NextFunction) {
  try {
    await revokeRefreshToken(readCookie(req, cookieName));
    res.clearCookie(cookieName, { ...refreshCookieOptions, maxAge: undefined });
    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
}

export async function meController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await getCurrentUser(req.user!.id);
    if (!user) return res.status(404).json({ message: "User not found" });
    return res.json(user);
  } catch (error) {
    return next(error);
  }
}
