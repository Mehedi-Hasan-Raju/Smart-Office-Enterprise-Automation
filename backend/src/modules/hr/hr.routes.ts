import { Router } from "express";
import { authenticate, allowPermissions } from "../../middleware/authenticate";
import * as controller from "./hr.controller";

const router = Router();
router.use(authenticate);
router.get("/attendance", allowPermissions("hr:read"), controller.attendanceList);
router.post("/attendance", allowPermissions("hr:attendance:write"), controller.attendanceRecord);
router.get("/leaves", allowPermissions("hr:read"), controller.leavesList);
router.post("/leaves", allowPermissions("hr:leave:request"), controller.leaveCreate);
router.patch("/leaves/:id/decision", allowPermissions("hr:leave:decide"), controller.leaveDecision);
router.get("/recruitment", allowPermissions("hr:read"), controller.recruitmentList);
router.post("/recruitment", allowPermissions("hr:write"), controller.recruitmentCreate);
router.patch("/recruitment/:id", allowPermissions("hr:write"), controller.recruitmentUpdate);
router.get("/skills", allowPermissions("hr:read"), controller.skillsList);
router.put("/employees/:id/skills", allowPermissions("hr:write"), controller.employeeSkillsReplace);

export default router;
