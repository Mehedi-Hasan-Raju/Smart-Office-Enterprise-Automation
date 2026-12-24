import type { NextFunction, Request, Response } from "express";
import { getPathParam } from "../../shared/request-params";
import * as service from "./hr.service";
import {
  attendanceSchema,
  employeeSkillsSchema,
  leaveDecisionSchema,
  leaveRequestSchema,
  recruitmentCreateSchema,
  recruitmentUpdateSchema,
} from "./hr.validation";

export async function attendanceList(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await service.listAttendance(
      req.user!,
      typeof req.query.employeeId === "string" ? req.query.employeeId : undefined,
      typeof req.query.startDate === "string" ? new Date(req.query.startDate) : undefined,
      typeof req.query.endDate === "string" ? new Date(req.query.endDate) : undefined,
    ));
  } catch (error) { next(error); }
}

export async function attendanceRecord(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await service.recordAttendance(attendanceSchema.parse(req.body), req.user!));
  } catch (error) { next(error); }
}

export async function leavesList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listLeaveRequests(req.user!)); } catch (error) { next(error); }
}

export async function leaveCreate(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await service.createLeaveRequest(leaveRequestSchema.parse(req.body), req.user!));
  } catch (error) { next(error); }
}

export async function leaveDecision(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await service.decideLeaveRequest(
      getPathParam(req, "id"),
      leaveDecisionSchema.parse(req.body),
      req.user!,
    ));
  } catch (error) { next(error); }
}

export async function recruitmentList(_req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listRecruitments()); } catch (error) { next(error); }
}

export async function recruitmentCreate(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await service.createRecruitment(recruitmentCreateSchema.parse(req.body), req.user!));
  } catch (error) { next(error); }
}

export async function recruitmentUpdate(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await service.updateRecruitment(
      getPathParam(req, "id"),
      recruitmentUpdateSchema.parse(req.body),
      req.user!,
    ));
  } catch (error) { next(error); }
}

export async function skillsList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listSkills(req.user!)); } catch (error) { next(error); }
}

export async function employeeSkillsReplace(req: Request, res: Response, next: NextFunction) {
  try {
    const input = employeeSkillsSchema.parse(req.body);
    res.json(await service.replaceEmployeeSkills(getPathParam(req, "id"), input.skills, req.user!));
  } catch (error) { next(error); }
}
