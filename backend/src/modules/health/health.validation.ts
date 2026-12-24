import { z } from "zod";
export const healthQuerySchema = z.object({ detail: z.enum(["true", "false"]).optional() });
