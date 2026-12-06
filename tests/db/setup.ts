import { loadEnv, assertLocalDatabase } from "../helpers/reset-db";

loadEnv();

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL not set. Database tests use the local dev database.");
}
assertLocalDatabase(connectionString);
