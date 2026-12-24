import type {Prisma} from "@prisma/client";import {prisma} from "../../config/database";import type {CreateProjectInput} from "./project.types";
export const listProjects=()=>prisma.project.findMany({include:{_count:{select:{tasks:true,members:true,milestones:true}},members:{include:{user:{select:{id:true,name:true}}}}},orderBy:{updatedAt:"desc"}});
export async function createProject(input:CreateProjectInput,actorId:string){const row=await prisma.project.create({data:input});await prisma.auditLog.create({data:{actorId,action:"PROJECT_CREATED",entityType:"Project",entityId:row.id}});return row;}
export const getProject=(id:string)=>prisma.project.findUnique({where:{id},include:{tasks:{include:{assignee:{select:{id:true,name:true}}}},members:{include:{user:{select:{id:true,name:true,email:true}}}},milestones:true}});
export const updateProject=(id:string,data:Prisma.ProjectUncheckedUpdateInput)=>prisma.project.update({where:{id},data});
