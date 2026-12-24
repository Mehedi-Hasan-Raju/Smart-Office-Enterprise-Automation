import {z} from "zod";
export const createEmployeeSchema=z.object({name:z.string().min(2),email:z.string().email(),password:z.string().min(8),employeeCode:z.string().min(2),departmentId:z.string().optional(),jobTitle:z.string().optional(),role:z.string().default("DEVELOPER")});
export const updateEmployeeSchema=z.object({jobTitle:z.string().optional(),employmentStatus:z.enum(["ACTIVE","ON_LEAVE","RESIGNED"]).optional(),departmentId:z.string().nullable().optional()});
