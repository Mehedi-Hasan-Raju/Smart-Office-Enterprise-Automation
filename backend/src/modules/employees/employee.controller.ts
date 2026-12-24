import type {Request,Response,NextFunction} from "express";import {createEmployeeSchema,updateEmployeeSchema} from "./employee.validation";import * as service from "./employee.service";import {getPathParam} from "../../shared/request-params";
export async function list(_req:Request,res:Response,next:NextFunction){try{res.json(await service.listEmployees());}catch(e){next(e);}}
export async function create(req:Request,res:Response,next:NextFunction){try{res.status(201).json(await service.createEmployee(createEmployeeSchema.parse(req.body),req.user!));}catch(e){next(e);}}
export async function update(req:Request,res:Response,next:NextFunction){try{res.json(await service.updateEmployee(getPathParam(req,"id"),updateEmployeeSchema.parse(req.body),req.user!));}catch(e){next(e);}}
