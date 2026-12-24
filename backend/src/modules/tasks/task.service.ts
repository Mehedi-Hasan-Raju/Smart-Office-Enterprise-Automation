import type {Prisma} from "@prisma/client";import {prisma} from "../../config/database";import type {CreateTaskInput} from "./task.types";
export const listTasks=(projectId?:string)=>prisma.task.findMany({where:projectId?{projectId}:{},include:{project:{select:{id:true,name:true,code:true}},assignee:{select:{id:true,name:true}},creator:{select:{id:true,name:true}}},orderBy:{updatedAt:"desc"}});
export const createTask=(input:CreateTaskInput,creatorId:string)=>prisma.task.create({data:{...input,creatorId}});
export const updateTask=(id:string,data:Prisma.TaskUncheckedUpdateInput)=>prisma.task.update({where:{id},data});
export const deleteTask=(id:string)=>prisma.task.delete({where:{id}});
