import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { WorkflowStatus, WorkflowStepStatus } from "@prisma/client";
import { env } from "../../config/env";
import { getPathParam } from "../../shared/request-params";
import { HttpError } from "../../shared/http-error";
import * as service from "./ai.service";
import {
  agentRunCreateSchema,
  agentRunUpdateSchema,
  commandSchema,
  workflowApprovalSchema,
  workflowAssignmentApplySchema,
  workflowCreateSchema,
  workflowStepCreateSchema,
  workflowUpdateSchema,
} from "./ai.validation";

function assertEngineConfigured() {
  if (!env.AI_ENGINE_INTERNAL_SECRET) throw new HttpError(503, "AI Engine is not configured");
}

function verifyEngineSecret(req: Request, res: Response, next: NextFunction) {
  const expected = env.AI_ENGINE_INTERNAL_SECRET;
  const supplied = req.header("x-ai-service-key");
  if (!expected || !supplied) return res.status(401).json({ message: "AI Engine authentication required" });
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    return res.status(401).json({ message: "AI Engine authentication failed" });
  }
  return next();
}

async function forwardToEngine(req: Request, res: Response, method: "GET" | "POST", pathname: string, body?: unknown) {
  assertEngineConfigured();
  const authorization = req.header("authorization");
  if (!authorization) throw new HttpError(401, "Authentication required");

  let upstream: Awaited<ReturnType<typeof fetch>>;
  try {
    upstream = await fetch(new URL(pathname, `${env.AI_ENGINE_URL.replace(/\/+$/, "")}/`), {
      method,
      headers: {
        authorization,
        "x-ai-service-key": env.AI_ENGINE_INTERNAL_SECRET!,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(req.header("idempotency-key") ? { "idempotency-key": req.header("idempotency-key")! } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new HttpError(504, "AI Engine request timed out");
    }
    throw new HttpError(502, "AI Engine is unavailable");
  }

  const contentType = upstream.headers.get("content-type") ?? "";
  const result = await upstream.text();
  res.status(upstream.status);
  if (!contentType.includes("application/json")) return res.type(contentType || "text/plain").send(result);
  try {
    const body: unknown = result ? JSON.parse(result) : null;
    if (!upstream.ok && typeof body === "object" && body !== null && "detail" in body) {
      const detail = body.detail;
      return res.json({
        message: typeof detail === "string" ? detail : JSON.stringify(detail),
      });
    }
    return res.json(body);
  } catch {
    throw new HttpError(502, "AI Engine returned an invalid response");
  }
}

export async function command(req: Request, res: Response, next: NextFunction) {
  try {
    const input = commandSchema.parse(req.body);
    await forwardToEngine(req, res, "POST", "/api/v1/assistant/route", input);
  } catch (error) { next(error); }
}

export async function agents(req: Request, res: Response, next: NextFunction) {
  try { await forwardToEngine(req, res, "GET", "/api/v1/agents"); } catch (error) { next(error); }
}

export async function listRuns(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listRuns(req.user!)); } catch (error) { next(error); }
}

export async function getRun(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.getRun(getPathParam(req, "id"), req.user!)); } catch (error) { next(error); }
}

export async function controlRun(req: Request, res: Response, next: NextFunction) {
  try {
    const id = getPathParam(req, "id");
    const action = getPathParam(req, "action");
    if (action === "cancel") {
      res.json(await service.cancelRun(id, req.user!));
      return;
    }
    await service.getRun(id, req.user!);
    if (!["resume", "retry"].includes(action)) throw new HttpError(404, "AI workflow action not found");
    await forwardToEngine(req, res, "POST", `/api/v1/assistant/workflows/${encodeURIComponent(id)}/${action}`, {});
  } catch (error) { next(error); }
}

export async function createRun(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await service.createRun(workflowCreateSchema.parse(req.body), req.user!));
  } catch (error) { next(error); }
}

export async function getInternalRun(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.getRun(getPathParam(req, "id"), req.user!)); } catch (error) { next(error); }
}

export async function updateRun(req: Request, res: Response, next: NextFunction) {
  try {
    const raw = workflowUpdateSchema.parse(req.body);
    const input = {
      ...raw,
      ...(raw.status ? { status: raw.status as WorkflowStatus } : {}),
    };
    res.json(await service.updateRun(getPathParam(req, "id"), input, req.user!));
  } catch (error) { next(error); }
}

export async function updateStep(req: Request, res: Response, next: NextFunction) {
  try {
    const raw = workflowStepCreateSchema.parse(req.body);
    res.json(await service.updateStep(getPathParam(req, "id"), {
      ...raw,
      status: raw.status as WorkflowStepStatus,
    }, req.user!));
  } catch (error) { next(error); }
}

export async function createAgentRun(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await service.createAgentRun(
      getPathParam(req, "id"),
      agentRunCreateSchema.parse(req.body),
      req.user!,
    ));
  } catch (error) { next(error); }
}

export async function updateAgentRun(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await service.updateAgentRun(
      getPathParam(req, "id"),
      agentRunUpdateSchema.parse(req.body),
      req.user!,
    ));
  } catch (error) { next(error); }
}

export async function requestApproval(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await service.createApproval(
      getPathParam(req, "id"),
      workflowApprovalSchema.parse(req.body),
      req.user!,
    ));
  } catch (error) { next(error); }
}

export async function applyAssignments(req: Request, res: Response, next: NextFunction) {
  try {
    const input = workflowAssignmentApplySchema.parse(req.body);
    res.json(await service.applyApprovedAssignments(getPathParam(req, "id"), input.approvalId, req.user!));
  } catch (error) { next(error); }
}

export const requireAiEngineSecret = verifyEngineSecret;
