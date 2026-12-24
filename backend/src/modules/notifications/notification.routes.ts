import { Router } from "express";
import { authenticate, allowPermissions } from "../../middleware/authenticate";
import * as controller from "./notification.controller";

const router = Router();
router.use(authenticate, allowPermissions("notifications:read"));
router.get("/", controller.list);
router.get("/preferences", controller.preferences);
router.put("/preferences/:eventType", controller.updatePreference);
router.patch("/:id/read", controller.markRead);

export default router;
