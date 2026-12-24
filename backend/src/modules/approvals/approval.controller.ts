import type {Request,Response,NextFunction} from "express";import {createApprovalSchema,decisionSchema} from "./approval.validation";import * as service from "./approval.service";import {getPathParam} from "../../shared/request-params";
export async function list(req:Request,res:Response,next:NextFunction){try{res.json(await service.listApprovals(req.user!));}catch(e){next(e);}}
export async function create(req:Request,res:Response,next:NextFunction){try{res.status(201).json(await service.createApproval(createApprovalSchema.parse(req.body),req.user!));}catch(e){next(e);}}
export async function decide(req:Request,res:Response,next:NextFunction){try{res.json(await service.decideApproval(getPathParam(req,"id"),decisionSchema.parse(req.body),req.user!));}catch(e){next(e);}}
