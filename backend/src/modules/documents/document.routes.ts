import { Router } from "express";
import { authenticate, allowPermissions } from "../../middleware/authenticate";
import * as controller from "./document.controller";

const router = Router();
router.use(authenticate);
router.get("/", allowPermissions("documents:read"), controller.list);
router.post("/", allowPermissions("documents:write"), controller.create);
router.post("/search", allowPermissions("documents:read"), controller.search);
router.get("/:id", allowPermissions("documents:read"), controller.get);
router.delete("/:id", allowPermissions("documents:write"), controller.remove);

export default router;
