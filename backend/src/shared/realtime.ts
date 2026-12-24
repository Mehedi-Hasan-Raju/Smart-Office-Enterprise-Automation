import type { Server as HttpServer } from "node:http";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { prisma } from "../config/database";
import { env } from "../config/env";

type SocketUser = { id: string; roles: string[] };

export function createRealtimeServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: { origin: env.FRONTEND_URL.split(",").map((origin) => origin.trim()), credentials: true },
  });

  io.use(async (socket, next) => {
    const token: unknown = socket.handshake.auth?.token;
    if (typeof token !== "string") return next(new Error("Authentication required"));

    let payload: string | jwt.JwtPayload;
    try {
      payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] });
    } catch {
      return next(new Error("Invalid or expired token"));
    }
    if (typeof payload !== "object" || typeof payload.id !== "string") {
      return next(new Error("Invalid or expired token"));
    }

    try {
      const user = await prisma.user.findUnique({
        where: { id: payload.id },
        select: { id: true, status: true, roles: { select: { role: { select: { name: true } } } } },
      });
      if (!user || user.status !== "ACTIVE") return next(new Error("Invalid or expired token"));
      socket.data.user = { id: user.id, roles: user.roles.map(({ role }) => role.name) } satisfies SocketUser;
      return next();
    } catch (error) {
      return next(error instanceof Error ? error : new Error("Authentication service unavailable"));
    }
  });

  io.on("connection", (socket) => {
    const user = socket.data.user as SocketUser;
    void socket.join(`user:${user.id}`);
    for (const role of user.roles) void socket.join(`role:${role}`);

    socket.on("project:join", async (projectId: unknown, acknowledge?: (result: { ok: boolean }) => void) => {
      if (typeof projectId !== "string" || projectId.length < 1 || projectId.length > 100) {
        acknowledge?.({ ok: false });
        return;
      }
      try {
        const isExecutive = user.roles.some((role) => ["CEO", "ADMIN"].includes(role));
        const membership = isExecutive
          ? true
          : Boolean(await prisma.projectMember.findUnique({
              where: { projectId_userId: { projectId, userId: user.id } },
              select: { projectId: true },
            }));
        if (!membership) {
          acknowledge?.({ ok: false });
          return;
        }
        await socket.join(`project:${projectId}`);
        acknowledge?.({ ok: true });
      } catch (error) {
        console.error("Project room authorization failed:", error);
        acknowledge?.({ ok: false });
      }
    });
  });

  return io;
}
