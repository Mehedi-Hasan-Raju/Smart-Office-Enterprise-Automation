import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import type { LoginInput } from "./auth.types";

const refreshLifetimeMs = 30 * 24 * 60 * 60 * 1000;

function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function createAccessToken(userId: string): string {
  return jwt.sign({ id: userId }, env.JWT_SECRET, { expiresIn: "12h", algorithm: "HS256" });
}

function createRefreshToken() {
  const token = randomBytes(48).toString("base64url");
  return {
    token,
    tokenHash: hashRefreshToken(token),
    expiresAt: new Date(Date.now() + refreshLifetimeMs),
  };
}

function publicUser(user: {
  id: string;
  name: string;
  email: string;
  roles: { role: { name: string; permissions: { permission: { key: string } }[] } }[];
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    roles: user.roles.map(({ role }) => role.name),
    permissions: [...new Set(user.roles.flatMap(({ role }) =>
      role.permissions.map(({ permission }) => permission.key),
    ))],
  };
}

const userWithAuthorization = {
  id: true,
  name: true,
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
} as const;

export async function login(input: LoginInput) {
  const user = await prisma.user.findUnique({
    where: { email: input.email.toLowerCase() },
    select: { ...userWithAuthorization, passwordHash: true },
  });
  if (!user || user.status !== "ACTIVE" || !(await bcrypt.compare(input.password, user.passwordHash))) {
    return null;
  }

  const refresh = createRefreshToken();
  await prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: refresh.tokenHash, expiresAt: refresh.expiresAt },
  });
  return {
    token: createAccessToken(user.id),
    refreshToken: refresh.token,
    user: publicUser(user),
  };
}

export async function rotateRefreshToken(rawToken: string) {
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    include: { user: { select: userWithAuthorization } },
  });
  const now = new Date();
  if (!existing || existing.revokedAt || existing.expiresAt <= now || existing.user.status !== "ACTIVE") {
    return null;
  }

  const refresh = createRefreshToken();
  const rotated = await prisma.$transaction(async (tx) => {
    const revoked = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    if (revoked.count !== 1) return false;
    await tx.refreshToken.create({
      data: { userId: existing.userId, tokenHash: refresh.tokenHash, expiresAt: refresh.expiresAt },
    });
    return true;
  });
  if (!rotated) return null;

  return {
    token: createAccessToken(existing.user.id),
    refreshToken: refresh.token,
    user: publicUser(existing.user),
  };
}

export async function revokeRefreshToken(rawToken: string | undefined) {
  if (!rawToken) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashRefreshToken(rawToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function getCurrentUser(id: string) {
  const user = await prisma.user.findUnique({
    where: { id },
    select: { ...userWithAuthorization },
  });
  if (!user) return null;
  const { status, ...safeUser } = user;
  return { ...publicUser(safeUser), status };
}
