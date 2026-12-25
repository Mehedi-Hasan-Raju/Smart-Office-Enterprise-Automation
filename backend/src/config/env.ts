import dotenv from "dotenv";
import { z } from "zod";
dotenv.config();
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(24),
  FRONTEND_URL: z.string().default("http://localhost:3000"),
  AI_ENGINE_URL: z.string().url().default("http://localhost:8000"),
  AI_ENGINE_INTERNAL_SECRET: z.string().min(32).optional(),
});
export const env = schema.parse(process.env);
