import { Router } from "express";
import { authenticate, allowPermissions } from "../../middleware/authenticate";
import * as controller from "./qa.controller";

const router = Router();
router.use(authenticate);
router.get("/test-cases", allowPermissions("qa:read"), controller.casesList);
router.post("/test-cases", allowPermissions("qa:write"), controller.casesCreate);
router.patch("/test-cases/:id", allowPermissions("qa:write"), controller.casesUpdate);
router.get("/test-runs", allowPermissions("qa:read"), controller.runsList);
router.post("/test-runs", allowPermissions("qa:write"), controller.runsCreate);
router.post("/test-runs/:id/results", allowPermissions("qa:write"), controller.resultCreate);
router.post("/test-runs/:id/complete", allowPermissions("qa:write"), controller.runComplete);
router.get("/bugs", allowPermissions("qa:read"), controller.bugsList);
router.post("/bugs", allowPermissions("qa:write"), controller.bugCreate);
router.patch("/bugs/:id", allowPermissions("qa:write"), controller.bugUpdate);

export default router;
