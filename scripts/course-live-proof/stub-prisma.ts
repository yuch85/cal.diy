import { PrismaClient } from "../gen/client/index.js";
export const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
