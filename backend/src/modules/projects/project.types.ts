export type CreateProjectInput={code:string;name:string;description?:string;status?:"PLANNING"|"ACTIVE"|"ON_HOLD"|"COMPLETED"|"CANCELLED";startDate?:Date;dueDate?:Date;budget?:number};
