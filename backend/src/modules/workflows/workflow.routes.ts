import { Router } from "express";
import { authenticate, allowPermissions } from "../../middleware/authenticate";
import * as controller from "./workflow.controller";

const router = Router();
router.use(authenticate);
router.get("/", allowPermissions("workflow:read"), controller.listWorkflows);
router.post("/", allowPermissions("workflow:write"), controller.createWorkflow);
router.get("/runs", allowPermissions("workflow:read"), controller.listRuns);
router.post("/:workflowId/runs", allowPermissions("workflow:write"), controller.createRun);
router.get("/runs/:id", allowPermissions("workflow:read"), controller.getRun);
router.post("/runs/:id/steps", allowPermissions("workflow:write"), controller.updateStep);
router.post("/runs/:id/complete", allowPermissions("workflow:write"), controller.completeRun);
router.post("/runs/:id/resume", allowPermissions("workflow:write"), controller.resumeRun);
router.post("/runs/:id/pause", allowPermissions("workflow:write"), controller.pauseRun);
router.post("/runs/:id/cancel", allowPermissions("workflow:write"), controller.cancelRun);
router.post("/runs/:id/approvals", allowPermissions("workflow:write"), controller.requestApproval);

export default router;
