import type {Prisma} from "@prisma/client";import bcrypt from "bcryptjs";import {prisma} from "../../config/database";import type {CreateEmployeeInput} from "./employee.types";import {HttpError} from "../../shared/http-error";
type Actor={id:string;roles:string[]};
export const listEmployees=()=>prisma.employee.findMany({include:{user:{select:{id:true,name:true,email:true,status:true}},department:true,skills:{include:{skill:true}}},orderBy:{joinedAt:"desc"}});
export async function createEmployee(input:CreateEmployeeInput,actor:Actor){
  const allowedRoles=["CEO","ADMIN","HR_MANAGER","PROJECT_MANAGER","TEAM_LEAD","DEVELOPER","QA_ENGINEER","FINANCE_MANAGER"];
  if(!allowedRoles.includes(input.role))throw new HttpError(400,"Unknown role");
  if(input.role==="CEO"&&!actor.roles.includes("CEO"))throw new HttpError(403,"Only the CEO can grant the CEO role");
  if(["ADMIN","FINANCE_MANAGER","HR_MANAGER"].includes(input.role)&&!actor.roles.some(role=>["CEO","ADMIN"].includes(role)))throw new HttpError(403,"Only a CEO or administrator can grant this role");
  const role=await prisma.role.findUnique({where:{name:input.role}});if(!role)throw new HttpError(400,"Unknown role");
  return prisma.$transaction(async tx=>{
    const user=await tx.user.create({data:{name:input.name,email:input.email.toLowerCase(),passwordHash:await bcrypt.hash(input.password,12),department:input.departmentId?{connect:{id:input.departmentId}}:undefined,roles:{create:{roleId:role.id}}}});
    const employee=await tx.employee.create({data:{employeeCode:input.employeeCode,userId:user.id,departmentId:input.departmentId,jobTitle:input.jobTitle},include:{user:{select:{id:true,name:true,email:true}},department:true}});
    await tx.auditLog.create({data:{actorId:actor.id,action:"EMPLOYEE_CREATED",entityType:"Employee",entityId:employee.id,metadata:{role:input.role}}});
    return employee;
  });
}
export async function updateEmployee(id:string,data:Prisma.EmployeeUncheckedUpdateInput,actor:Actor){
  return prisma.$transaction(async tx=>{
    const employee=await tx.employee.update({where:{id},data,include:{user:{select:{id:true,name:true,email:true}},department:true}});
    await tx.auditLog.create({data:{actorId:actor.id,action:"EMPLOYEE_UPDATED",entityType:"Employee",entityId:id}});
    return employee;
  });
}
