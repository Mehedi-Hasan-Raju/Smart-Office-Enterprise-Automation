import {Router} from "express";import {authenticate,allowRoles} from "../../middleware/authenticate";import * as c from "./employee.controller";
const router=Router();router.use(authenticate);router.get("/",c.list);router.post("/",allowRoles("CEO","ADMIN","HR_MANAGER"),c.create);router.patch("/:id",allowRoles("CEO","ADMIN","HR_MANAGER"),c.update);export default router;
