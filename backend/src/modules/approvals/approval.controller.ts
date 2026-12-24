import type {Request,Response,NextFunction} from "express";import {createApprovalSchema,decisionSchema} from "./approval.validation";import * as service from "./approval.service";
export async function list(_req:Request,res:Response,next:NextFunction){try{res.json(await service.listApprovals());}catch(e){next(e);}}
export async function create(req:Request,res:Response,next:NextFunction){try{res.status(201).json(await service.createApproval(createApprovalSchema.parse(req.body),req.user!.id));}catch(e){next(e);}}
export async function decide(req:Request,res:Response,next:NextFunction){try{res.json(await service.decideApproval(req.params.id,decisionSchema.parse(req.body),req.user!.id));}catch(e){next(e);}}
