import "dotenv/config";

if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required for integration tests");
}
if (!process.env.TEST_REDIS_URL) {
  throw new Error("TEST_REDIS_URL is required for integration tests");
}
// if (
//   process.env.REDIS_URL &&
//   process.env.REDIS_URL === process.env.TEST_REDIS_URL
// ) {
//   throw new Error(
//     "TEST_REDIS_URL must be isolated from the application Redis database",
//   );
// }

// const database = new URL(process.env.TEST_DATABASE_URL);
// const databaseName = database.pathname.split("/").at(-1) ?? "";
// const schemaName = database.searchParams.get("schema") ?? "";
// if (
//   !/(^|_)test($|_)/i.test(databaseName) &&
//   !/(^|_)test($|_)/i.test(schemaName)
// ) {
//   throw new Error(
//     "TEST_DATABASE_URL must point to a test database or test-only schema",
//   );
// }

process.env.NODE_ENV = "test";
// console.log("setup is fine")
// process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// process.env.REDIS_URL = process.env.TEST_REDIS_URL;
