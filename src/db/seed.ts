import "dotenv/config";
import { eq } from "drizzle-orm";
import { getDb } from "./index";
import { users } from "./schema";
import { hashPassword } from "@/lib/auth";
import { requireEnv } from "@/lib/env";

async function seed() {
  const password = requireEnv("SEED_USER_PASSWORD");
  const passwordHash = await hashPassword(password);
  const db = getDb();

  const seedUsers = [
    {
      username: "creator1",
      email: "creator1@pepbrands.in",
      displayName: "Creator One (Ops Executive)",
      roles: ["CREATOR"],
    },
    {
      username: "creator2",
      email: "creator2@pepbrands.in",
      displayName: "Creator Two (Ops Executive)",
      roles: ["CREATOR"],
    },
    {
      username: "approver1",
      email: "approver1@pepbrands.in",
      displayName: "Approver One (Finance Manager)",
      roles: ["APPROVER"],
    },
    {
      username: "lead1",
      email: "lead1@pepbrands.in",
      displayName: "Lead One (Ops + Finance Lead)",
      roles: ["CREATOR", "APPROVER"],
    },
  ];

  for (const u of seedUsers) {
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, u.username))
      .limit(1);

    if (existing) {
      await db
        .update(users)
        .set({
          email: u.email,
          displayName: u.displayName,
          roles: u.roles,
          passwordHash,
        })
        .where(eq(users.id, existing.id));
    } else {
      await db.insert(users).values({
        username: u.username,
        email: u.email,
        displayName: u.displayName,
        roles: u.roles,
        passwordHash,
      });
    }
  }

  console.log(`Seeded ${seedUsers.length} users successfully.`);
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
