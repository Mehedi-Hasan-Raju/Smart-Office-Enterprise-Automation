import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { authenticate } from "../../middleware/authenticate";
import { loginController, logoutController, meController, refreshController } from "./auth.controller";

const router = Router();
const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many login attempts. Try again later." },
});

router.post("/login", loginRateLimit, loginController);
router.post("/refresh", loginRateLimit, refreshController);
router.post("/logout", authenticate, logoutController);
router.get("/me", authenticate, meController);
export default router;
