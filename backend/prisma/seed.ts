import "dotenv/config";
import { PrismaClient, type Role } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import { env } from "../src/config/env";

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
});
const roleNames = [
  "CEO",
  "ADMIN",
  "HR_MANAGER",
  "PROJECT_MANAGER",
  "TEAM_LEAD",
  "DEVELOPER",
  "QA_ENGINEER",
  "FINANCE_MANAGER",
];
const permissionDefinitions: Record<string, string[]> = {
  "ai:use": roleNames,
  "employees:read": ["CEO", "ADMIN", "HR_MANAGER"],
  "employees:write": ["CEO", "ADMIN", "HR_MANAGER"],
  "projects:read": roleNames,
  "projects:write": ["CEO", "ADMIN", "PROJECT_MANAGER"],
  "tasks:read": roleNames,
  "tasks:create": ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD"],
  "tasks:update": ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD", "DEVELOPER"],
  "tasks:assign": ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD"],
  "tasks:delete": ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD"],
  "tasks:transition": ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD", "DEVELOPER", "QA_ENGINEER"],
  "approvals:read": roleNames,
  "approvals:request": roleNames,
  "approvals:decide": ["CEO", "ADMIN", "HR_MANAGER", "PROJECT_MANAGER", "TEAM_LEAD", "FINANCE_MANAGER"],
  "dashboard:read": roleNames,
  "hr:read": ["CEO", "ADMIN", "HR_MANAGER"],
  "hr:write": ["CEO", "ADMIN", "HR_MANAGER"],
  "hr:attendance:write": roleNames,
  "hr:leave:request": roleNames,
  "hr:leave:decide": ["CEO", "ADMIN", "HR_MANAGER"],
  "qa:read": ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD", "DEVELOPER", "QA_ENGINEER"],
  "qa:write": ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD", "QA_ENGINEER"],
  "finance:read": ["CEO", "ADMIN", "FINANCE_MANAGER"],
  "finance:write": ["CEO", "ADMIN", "FINANCE_MANAGER"],
  "finance:expense:read": roleNames,
  "finance:expense:submit": roleNames,
  "finance:payroll:read": ["CEO", "ADMIN", "FINANCE_MANAGER"],
  "finance:payroll:write": ["CEO", "ADMIN", "FINANCE_MANAGER"],
  "workflow:read": roleNames,
  "workflow:write": ["CEO", "ADMIN", "PROJECT_MANAGER"],
  "notifications:read": roleNames,
  "notifications:write": roleNames,
  "documents:read": roleNames,
  "documents:write": ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD", "DEVELOPER"],
  "departments:read": ["CEO", "ADMIN", "HR_MANAGER"],
  "departments:write": ["CEO", "ADMIN", "HR_MANAGER"],
  "company:manage": ["CEO", "ADMIN"],
  "agents:manage": ["CEO", "ADMIN"],
  "audit:read": ["CEO", "ADMIN"],
};

async function main() {
  const roles: Role[] = [];
  for (const name of roleNames) {
    roles.push(await prisma.role.upsert({
      where: { name },
      update: {},
      create: { name, description: `${name.replaceAll("_", " ")} workspace role` },
    }));
  }
  const rolesByName = new Map(roles.map((role) => [role.name, role]));

  const departments = [
    "Engineering",
    "Quality Assurance",
    "Human Resources",
    "Finance",
    "Operations",
    "Product & Design",
  ];
  for (const name of departments) {
    await prisma.department.upsert({ where: { name }, update: {}, create: { name } });
  }

  const permissions = [];
  for (const [key] of Object.entries(permissionDefinitions)) {
    permissions.push(await prisma.permission.upsert({
      where: { key },
      update: { label: key },
      create: { key, label: key },
    }));
  }
  const permissionsByKey = new Map(permissions.map((permission) => [permission.key, permission]));
  const rolePermissionRows = Object.entries(permissionDefinitions).flatMap(([key, permittedRoles]) =>
    permittedRoles.flatMap((roleName) => {
      const role = rolesByName.get(roleName);
      const permission = permissionsByKey.get(key);
      return role && permission ? [{ roleId: role.id, permissionId: permission.id }] : [];
    }),
  );
  await prisma.$transaction(async (tx) => {
    await tx.rolePermission.deleteMany({ where: { roleId: { in: roles.map((role) => role.id) } } });
    await tx.rolePermission.createMany({ data: rolePermissionRows, skipDuplicates: true });
  });

  if (process.env.NODE_ENV === "production" && !process.env.SEED_ADMIN_PASSWORD) {
    throw new Error("SEED_ADMIN_PASSWORD must be set before seeding in production");
  }
  const email = process.env.SEED_ADMIN_EMAIL ?? "admin@synapseos.local";
  const password = process.env.SEED_ADMIN_PASSWORD ?? "ChangeMe123!";
  const adminRole = rolesByName.get("ADMIN");
  if (!adminRole) throw new Error("ADMIN role was not seeded");

  const admin = await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      name: "SynapseOS Admin",
      email,
      passwordHash: await bcrypt.hash(password, 12),
      roles: { create: { roleId: adminRole.id } },
    },
  });
  console.log(`Seed completed. Admin: ${admin.email}. Change the seed password before production.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
