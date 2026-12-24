import type {Request,Response,NextFunction} from "express";import {createEmployeeSchema,updateEmployeeSchema} from "./employee.validation";import * as service from "./employee.service";
export async function list(_req:Request,res:Response,next:NextFunction){try{res.json(await service.listEmployees());}catch(e){next(e);}}
export async function create(req:Request,res:Response,next:NextFunction){try{res.status(201).json(await service.createEmployee(createEmployeeSchema.parse(req.body)));}catch(e){next(e);}}
export async function update(req:Request,res:Response,next:NextFunction){try{res.json(await service.updateEmployee(req.params.id,updateEmployeeSchema.parse(req.body)));}catch(e){next(e);}}
