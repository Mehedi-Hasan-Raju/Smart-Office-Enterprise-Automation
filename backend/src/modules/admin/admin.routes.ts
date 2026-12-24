import { Router } from "express";
import { authenticate, allowPermissions } from "../../middleware/authenticate";
import * as controller from "./admin.controller";

const router = Router();
router.use(authenticate);
router.get("/departments", allowPermissions("departments:read"), controller.departments);
router.post("/departments", allowPermissions("departments:write"), controller.createDepartment);
router.put("/departments/:id", allowPermissions("departments:write"), controller.updateDepartment);
router.get("/companies", allowPermissions("company:manage"), controller.companies);
router.post("/companies", allowPermissions("company:manage"), controller.createCompany);
router.put("/companies/:id", allowPermissions("company:manage"), controller.updateCompany);
router.get("/users", allowPermissions("company:manage"), controller.users);
router.patch("/users/:id/status", allowPermissions("company:manage"), controller.updateUserStatus);
router.post("/users/:userId/roles/:roleId", allowPermissions("company:manage"), controller.assignUserRole);
router.get("/roles", allowPermissions("company:manage"), controller.roles);
router.get("/permissions", allowPermissions("company:manage"), controller.permissions);
router.put("/roles/:id/permissions", allowPermissions("company:manage"), controller.replaceRolePermissions);
router.get("/audit", allowPermissions("audit:read"), controller.audit);
router.get("/agents", allowPermissions("agents:manage"), controller.agents);
router.post("/agents", allowPermissions("agents:manage"), controller.createAgent);
router.patch("/agents/:id", allowPermissions("agents:manage"), controller.updateAgent);
router.put("/agents/:id/tools/:name", allowPermissions("agents:manage"), controller.upsertAgentTool);
router.delete("/agents/:id/tools/:name", allowPermissions("agents:manage"), controller.deleteAgentTool);

export default router;
