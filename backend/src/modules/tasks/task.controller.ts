import type {Request,Response,NextFunction} from "express";import {createTaskSchema,updateTaskSchema} from "./task.validation";import * as service from "./task.service";
export async function list(req:Request,res:Response,next:NextFunction){try{res.json(await service.listTasks(req.query.projectId?String(req.query.projectId):undefined));}catch(e){next(e);}}
export async function create(req:Request,res:Response,next:NextFunction){try{res.status(201).json(await service.createTask(createTaskSchema.parse(req.body),req.user!.id));}catch(e){next(e);}}
export async function update(req:Request,res:Response,next:NextFunction){try{res.json(await service.updateTask(req.params.id,updateTaskSchema.parse(req.body)));}catch(e){next(e);}}
export async function remove(req:Request,res:Response,next:NextFunction){try{await service.deleteTask(req.params.id);res.status(204).send();}catch(e){next(e);}}
