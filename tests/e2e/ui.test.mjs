import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { chromium } from "playwright";
import { prisma } from "../../src/db/client.ts";
import { connectRedis, redis } from "../../src/db/redis.ts";
import { createApp } from "../../src/app.ts";

let server;
let baseUrl;
let browser;
const password = "correct horse battery staple";

function uniqueEmail() {
  return `m4-ui-${crypto.randomUUID()}@example.test`;
}

async function countLinks(email) {
  const user = await prisma.user.findUnique({
    where: { emailNormalized: email },
  });
  if (!user) return 0;
  return prisma.link.count({ where: { ownerId: user.id, deletedAt: null } });
}

async function signup(page, email) {
  await page.goto(baseUrl);
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole("button", { name: /create account|sign up/i }).click();
}

async function login(page, email) {
  await page.goto(baseUrl);
  await page.getByRole("link", { name: /log in|sign in/i }).click();
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole("button", { name: /log in|sign in/i }).click();
  await page.getByRole("heading", { name: /dashboard/i }).waitFor();
}

before(async () => {
  process.env.AUTH_RATE_LIMIT_MAX = "1000";
  await prisma.$connect();
  await connectRedis();
  server = createApp().listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (redis.isOpen) await redis.quit();
  await prisma.$disconnect();
});

describe("M4 browser journey", () => {
  it("signs up, logs in, creates, copies, lists, and confirms deletion", async () => {
    const email = uniqueEmail();
    const context = await browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();

    await signup(page, email);
    await page
      .getByRole("status")
      .getByText(/account created|sign up/i)
      .waitFor();
    assert.equal(
      await prisma.user.count({ where: { emailNormalized: email } }),
      1,
      "signup persists the account",
    );

    await login(page, email);
    await page.getByText(/no links yet|create your first link/i).waitFor();
    assert.equal(await countLinks(email), 0, "new account starts empty");

    const destination = `https://example.test/path/${crypto.randomUUID()}?q=%3Cscript%3E`;
    await page.getByLabel(/long url|destination url|url/i).fill(destination);
    await page.getByRole("button", { name: /shorten|create link/i }).click();
    await page.getByText(destination, { exact: true }).waitFor();
    assert.equal(await countLinks(email), 1, "create persists a link");

    const row = page.getByRole("row").filter({ hasText: destination });
    const shortUrl = await row.locator("a").first().getAttribute("href");
    assert.ok(shortUrl, "the created short link is displayed as a link");
    await row.getByRole("button", { name: /copy/i }).click();
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      shortUrl,
    );
    await page
      .getByRole("status")
      .getByText(/copied/i)
      .waitFor();

    await page.reload();
    await page.getByRole("heading", { name: /dashboard/i }).waitFor();
    await page.getByText(destination, { exact: true }).waitFor();
    assert.equal(
      await countLinks(email),
      1,
      "refresh retains the database record",
    );

    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button", { name: /delete/i }).click();
    await page.getByText(/no links yet|create your first link/i).waitFor();
    const deleted = await prisma.link.findFirstOrThrow({
      where: { owner: { emailNormalized: email }, destinationUrl: destination },
    });
    assert.ok(
      deleted.deletedAt instanceof Date,
      "confirmed delete soft deletes the link",
    );
    assert.equal(await countLinks(email), 0);

    await context.close();
  });

  it("shows validation feedback and does not create an invalid link", async () => {
    const email = uniqueEmail();
    const context = await browser.newContext();
    const page = await context.newPage();
    await signup(page, email);
    await page
      .getByRole("status")
      .getByText(/account created|sign up/i)
      .waitFor();
    await login(page, email);

    await page
      .getByLabel(/long url|destination url|url/i)
      .fill("javascript:alert(1)");
    await page.getByRole("button", { name: /shorten|create link/i }).click();
    await page
      .getByRole("alert")
      .getByText(/http|valid url/i)
      .waitFor();
    assert.equal(
      await countLinks(email),
      0,
      "invalid input creates no database row",
    );

    await context.close();
  });

  it("renders another user's links nowhere and handles expired sessions", async () => {
    const ownerEmail = uniqueEmail();
    const visitorEmail = uniqueEmail();
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await signup(ownerPage, ownerEmail);
    await ownerPage
      .getByRole("status")
      .getByText(/account created|sign up/i)
      .waitFor();
    await login(ownerPage, ownerEmail);
    const privateDestination = `https://private.example.test/${crypto.randomUUID()}`;
    await ownerPage
      .getByLabel(/long url|destination url|url/i)
      .fill(privateDestination);
    await ownerPage
      .getByRole("button", { name: /shorten|create link/i })
      .click();
    await ownerPage.getByText(privateDestination, { exact: true }).waitFor();
    await ownerContext.close();

    const visitorContext = await browser.newContext();
    const visitorPage = await visitorContext.newPage();
    await signup(visitorPage, visitorEmail);
    await visitorPage
      .getByRole("status")
      .getByText(/account created|sign up/i)
      .waitFor();
    await login(visitorPage, visitorEmail);
    await visitorPage
      .getByText(/no links yet|create your first link/i)
      .waitFor();
    assert.equal(
      await visitorPage.getByText(privateDestination, { exact: true }).count(),
      0,
    );

    await visitorContext.clearCookies();
    await visitorPage.reload();
    await visitorPage.getByRole("link", { name: /log in|sign in/i }).waitFor();
    await visitorPage
      .getByRole("status")
      .getByText(/session expired|log in again/i)
      .waitFor();
    assert.equal(
      await countLinks(visitorEmail),
      0,
      "expired session creates no link state",
    );
    await visitorContext.close();
  });

  it("fits a phone viewport and safely displays an encoded destination", async () => {
    const email = uniqueEmail();
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
    });
    const page = await context.newPage();
    await signup(page, email);
    await page
      .getByRole("status")
      .getByText(/account created|sign up/i)
      .waitFor();
    await login(page, email);

    const destination = `https://example.test/${encodeURIComponent('<img src=x onerror="alert(1)">')}`;
    await page.getByLabel(/long url|destination url|url/i).fill(destination);
    await page.getByRole("button", { name: /shorten|create link/i }).click();
    const destinationText = page.getByText(destination, { exact: true });
    await destinationText.waitFor();
    assert.equal(
      await page.locator("img[onerror]").count(),
      0,
      "URL stays text, not markup",
    );
    assert.equal(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.window.innerWidth,
      ),
      true,
      "phone layout has no horizontal overflow",
    );
    assert.equal(await countLinks(email), 1);
    await context.close();
  });
});
