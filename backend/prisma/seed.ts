import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
const prisma = new PrismaClient();
async function main() {
  const roleNames = ["CEO", "ADMIN", "HR_MANAGER", "PROJECT_MANAGER", "TEAM_LEAD", "DEVELOPER", "QA_ENGINEER", "FINANCE_MANAGER"];
  const roles = await Promise.all(roleNames.map((name) => prisma.role.upsert({ where: { name }, update: {}, create: { name, description: `${name.replaceAll("_", " ")} workspace role` } })));
  const departments = ["Engineering", "Quality Assurance", "Human Resources", "Finance", "Operations", "Product & Design"];
  for (const name of departments) await prisma.department.upsert({ where: { name }, update: {}, create: { name } });
  const email = process.env.SEED_ADMIN_EMAIL ?? "admin@synapseos.local";
  const password = process.env.SEED_ADMIN_PASSWORD ?? "ChangeMe123!";
  const admin = await prisma.user.upsert({ where: { email }, update: {}, create: { name: "SynapseOS Admin", email, passwordHash: await bcrypt.hash(password, 12), roles: { create: { roleId: roles.find((r) => r.name === "ADMIN")!.id } } } });
  console.log(`Seed completed. Admin: ${admin.email}. Change the seed password before production.`);
}
main().catch((error) => { console.error(error); process.exit(1); }).finally(async () => prisma.$disconnect());
