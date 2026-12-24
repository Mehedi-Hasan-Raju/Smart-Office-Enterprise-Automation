import type { NextFunction, Request, Response } from "express";
import { getPathParam } from "../../shared/request-params";
import * as service from "./document.service";
import { documentCreateSchema, documentSearchSchema } from "./document.validation";

export async function list(_req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listDocuments(_req.user!)); } catch (error) { next(error); }
}

export async function create(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await service.createDocument(documentCreateSchema.parse(req.body), req.user!)); }
  catch (error) { next(error); }
}

export async function get(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.getDocument(getPathParam(req, "id"), req.user!)); } catch (error) { next(error); }
}

export async function search(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.searchDocuments(documentSearchSchema.parse(req.body), req.user!)); }
  catch (error) { next(error); }
}

export async function remove(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.deleteDocument(getPathParam(req, "id"), req.user!)); }
  catch (error) { next(error); }
}
