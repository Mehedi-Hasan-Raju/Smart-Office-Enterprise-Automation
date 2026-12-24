import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();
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
};

async function main() {
  const roles = [];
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
  await prisma.rolePermission.createMany({ data: rolePermissionRows, skipDuplicates: true });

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
