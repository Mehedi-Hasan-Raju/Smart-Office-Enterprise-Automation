import type { NextFunction, Request, Response } from "express";
import { getPathParam } from "../../shared/request-params";
import * as service from "./qa.service";
import {
  bugCreateSchema,
  bugUpdateSchema,
  testCaseCreateSchema,
  testCaseUpdateSchema,
  testResultSchema,
  testRunCreateSchema,
} from "./qa.validation";

function queryProjectId(req: Request) {
  return typeof req.query.projectId === "string" ? req.query.projectId : undefined;
}

export async function casesList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listTestCases(req.user!, queryProjectId(req))); } catch (error) { next(error); }
}
export async function casesCreate(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await service.createTestCase(testCaseCreateSchema.parse(req.body), req.user!)); } catch (error) { next(error); }
}
export async function casesUpdate(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.updateTestCase(getPathParam(req, "id"), testCaseUpdateSchema.parse(req.body), req.user!)); } catch (error) { next(error); }
}
export async function runsList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listTestRuns(req.user!, queryProjectId(req))); } catch (error) { next(error); }
}
export async function runsCreate(req: Request, res: Response, next: NextFunction) {
  try {
    const input = testRunCreateSchema.parse(req.body);
    res.status(201).json(await service.createTestRun(input.projectId, input.name, req.user!));
  } catch (error) { next(error); }
}
export async function resultCreate(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await service.submitTestResult(
      testResultSchema.parse(req.body),
      getPathParam(req, "id"),
      req.user!,
    ));
  } catch (error) { next(error); }
}
export async function runComplete(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.completeTestRun(getPathParam(req, "id"), req.user!)); } catch (error) { next(error); }
}
export async function bugsList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listBugs(req.user!, queryProjectId(req))); } catch (error) { next(error); }
}
export async function bugCreate(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await service.createBug(bugCreateSchema.parse(req.body), req.user!)); } catch (error) { next(error); }
}
export async function bugUpdate(req: Request, res: Response, next: NextFunction) {
  try {
    const input = bugUpdateSchema.parse(req.body);
    res.json(await service.updateBug(getPathParam(req, "id"), input.status, input.comment, req.user!));
  } catch (error) { next(error); }
}
