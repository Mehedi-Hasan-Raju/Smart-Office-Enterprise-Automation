import type { NextFunction, Request, Response } from "express";
import { getPathParam } from "../../shared/request-params";
import { HttpError } from "../../shared/http-error";
import * as service from "./workflow.service";
import {
  workflowApprovalSchema,
  workflowCreateSchema,
  workflowRunSchema,
  workflowStepSchema,
} from "./workflow.validation";

export async function listWorkflows(_req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listWorkflows()); } catch (error) { next(error); }
}

export async function createWorkflow(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await service.createWorkflow(workflowCreateSchema.parse(req.body), req.user!)); }
  catch (error) { next(error); }
}

export async function listRuns(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listRuns(req.user!)); } catch (error) { next(error); }
}

export async function createRun(req: Request, res: Response, next: NextFunction) {
  try {
    const key = req.header("Idempotency-Key");
    if (!key || key.length > 200) throw new HttpError(400, "A valid Idempotency-Key header is required");
    res.status(201).json(await service.createRun(
      getPathParam(req, "workflowId"),
      key,
      workflowRunSchema.parse(req.body),
      req.user!,
    ));
  } catch (error) { next(error); }
}

export async function getRun(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.getRun(getPathParam(req, "id"), req.user!)); } catch (error) { next(error); }
}

export async function updateStep(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await service.updateStep(getPathParam(req, "id"), workflowStepSchema.parse(req.body), req.user!));
  } catch (error) { next(error); }
}

export async function completeRun(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.completeRun(getPathParam(req, "id"), req.user!)); } catch (error) { next(error); }
}

export async function resumeRun(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.resumeRun(getPathParam(req, "id"), req.user!)); } catch (error) { next(error); }
}

export async function pauseRun(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.pauseRun(getPathParam(req, "id"), req.user!)); } catch (error) { next(error); }
}

export async function cancelRun(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.cancelRun(getPathParam(req, "id"), req.user!)); } catch (error) { next(error); }
}

export async function requestApproval(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await service.requestApproval(
      getPathParam(req, "id"),
      workflowApprovalSchema.parse(req.body),
      req.user!,
    ));
  } catch (error) { next(error); }
}
