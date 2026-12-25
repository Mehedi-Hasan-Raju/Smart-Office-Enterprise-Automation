import { Router } from "express";
import { authenticate, allowPermissions } from "../../middleware/authenticate";
import * as controller from "./ai.controller";

const router = Router();

router.post("/command", authenticate, allowPermissions("ai:use"), controller.command);
router.get("/agents", authenticate, allowPermissions("ai:use"), controller.agents);
router.get("/workflows", authenticate, allowPermissions("ai:use"), controller.listRuns);
router.get("/workflows/:id", authenticate, allowPermissions("ai:use"), controller.getRun);
router.post("/workflows/:id/:action", authenticate, allowPermissions("ai:use"), controller.controlRun);

router.use("/internal", controller.requireAiEngineSecret, authenticate, allowPermissions("ai:use"));
router.post("/internal/workflows", controller.createRun);
router.get("/internal/workflows/:id", controller.getInternalRun);
router.patch("/internal/workflows/:id", controller.updateRun);
router.post("/internal/workflows/:id/steps", controller.updateStep);
router.post("/internal/workflows/:id/agents", controller.createAgentRun);
router.patch("/internal/agent-runs/:id", controller.updateAgentRun);
router.post(
  "/internal/workflows/:id/approvals",
  allowPermissions("approvals:request"),
  controller.requestApproval,
);
router.post(
  "/internal/workflows/:id/actions/assignments",
  allowPermissions("tasks:assign"),
  controller.applyAssignments,
);

export default router;
