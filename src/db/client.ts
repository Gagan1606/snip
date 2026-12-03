import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");

const connection = new URL(connectionString);
const schema = connection.searchParams.get("schema") ?? "public";
const adapter = new PrismaPg(
  {
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
  },
  { schema },
);
export const prisma = new PrismaClient({ adapter });
