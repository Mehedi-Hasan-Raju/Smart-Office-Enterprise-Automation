import type {Request,Response,NextFunction} from "express";import {createProjectSchema,updateProjectSchema} from "./project.validation";import * as service from "./project.service";
export async function list(req:Request,res:Response,next:NextFunction){try{res.json(await service.listProjects());}catch(e){next(e);}}
export async function create(req:Request,res:Response,next:NextFunction){try{res.status(201).json(await service.createProject(createProjectSchema.parse(req.body),req.user!.id));}catch(e){next(e);}}
export async function detail(req:Request,res:Response,next:NextFunction){try{const row=await service.getProject(req.params.id);if(!row)return res.status(404).json({message:"Project not found"});res.json(row);}catch(e){next(e);}}
export async function update(req:Request,res:Response,next:NextFunction){try{res.json(await service.updateProject(req.params.id,updateProjectSchema.parse(req.body)));}catch(e){next(e);}}
