import {Router} from "express";import {authenticate} from "../../middleware/authenticate";import {loginController,meController} from "./auth.controller";
const router=Router();router.post("/login",loginController);router.get("/me",authenticate,meController);export default router;
