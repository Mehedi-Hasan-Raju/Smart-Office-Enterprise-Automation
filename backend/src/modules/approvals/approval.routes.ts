import {Router} from "express";import {authenticate,allowRoles} from "../../middleware/authenticate";import * as c from "./approval.controller";
const router=Router();router.use(authenticate);router.get("/",c.list);router.post("/",c.create);router.patch("/:id/decision",allowRoles("CEO","ADMIN","PROJECT_MANAGER","FINANCE_MANAGER"),c.decide);export default router;
