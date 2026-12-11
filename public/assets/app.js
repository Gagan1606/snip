const app = document.querySelector("#app");
const csrfStorageKey = "snip.csrf";
const noticeStorageKey = "snip.notice";
let currentCursor = null;
let pageNumber = 1;
let activePageCursor = null;
const cursorHistory = [];

function setNotice(
  message,
  type = "success",
  persist = false,
  role = type === "error" ? "alert" : "status",
) {
  if (persist)
    sessionStorage.setItem(
      noticeStorageKey,
      JSON.stringify({ message, type, role }),
    );
  else sessionStorage.removeItem(noticeStorageKey);
  const notice = document.querySelector("#notice");
  if (!notice) return;
  notice.textContent = message;
  notice.className = `notice ${type}`;
  notice.setAttribute("role", role);
  notice.hidden = false;
}

function showSavedNotice() {
  const saved = sessionStorage.getItem(noticeStorageKey);
  if (!saved) return;
  sessionStorage.removeItem(noticeStorageKey);
  try {
    const { message, type, role } = JSON.parse(saved);
    setNotice(message, type, false, role);
  } catch {
    sessionStorage.removeItem(noticeStorageKey);
  }
}

function go(path, replace = false) {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  renderRoute();
}

function routeLink(path, label, className = "") {
  const link = document.createElement("a");
  link.href = path;
  link.className = className;
  link.textContent = label;
  link.addEventListener("click", (event) => {
    if (
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      event.preventDefault();
      go(path);
    }
  });
  return link;
}

function introMarkup() {
  return `<section class="intro">
    <span class="eyebrow">A clearer way to share</span>
    <h1>Long links.<br /><span>Short story.</span></h1>
    <p class="intro-copy">Keep your favorite links tidy, easy to share, and all in one place.</p>
    <div class="feature-list"><span>Free to use</span><span>Private by default</span><span>Ready in seconds</span></div>
  </section>`;
}

function noticeMarkup() {
  return '<p id="notice" class="notice" role="status" aria-live="polite" hidden></p>';
}

function showSignup() {
  document.querySelector(".header-nav").hidden = true;
  app.innerHTML = `<div class="auth-layout">${introMarkup()}
    <section class="auth-card" aria-labelledby="form-title">
      <span class="eyebrow">Get started</span><h2 id="form-title">Create your account</h2>
      <p class="card-subtitle">A home for the links you want to keep close.</p>
      ${noticeMarkup()}
      <form id="signup-form" novalidate>
        <div class="field"><label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" required /></div>
        <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="new-password" minlength="8" required /></div>
        <button class="button full" type="submit">Create account</button>
      </form>
      <p class="auth-switch">Already have an account? <a href="/login" data-route="/login">Log in</a></p>
    </section></div>`;
  bindRouteLinks();
  showSavedNotice();
  document
    .querySelector("#signup-form")
    .addEventListener("submit", submitSignup);
}

async function submitSignup(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const data = new FormData(form);
  const email = String(data.get("email") ?? "").trim();
  const password = String(data.get("password") ?? "");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setNotice("Enter a valid email address.", "error");
    return;
  }
  if (password.length < 8) {
    setNotice("Password must be at least 8 characters.", "error");
    return;
  }
  button.disabled = true;
  button.textContent = "Creating account…";
  try {
    const response = await fetch("/api/v1/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) throw new Error(await readError(response));
    setNotice("Account created. Log in to continue.", "success");
  } catch (error) {
    setNotice(
      error.message || "We could not create your account. Try again.",
      "error",
    );
  } finally {
    button.disabled = false;
    button.textContent = "Create account";
  }
}

function showLogin() {
  document.querySelector(".header-nav").hidden = false;
  app.innerHTML = `<div class="auth-layout">${introMarkup()}
    <section class="auth-card" aria-labelledby="form-title">
      <span class="eyebrow">Welcome back</span><h2 id="form-title">Log in to Snip</h2>
      <p class="card-subtitle">Your links are right where you left them.</p>
      ${noticeMarkup()}
      <form id="login-form" novalidate>
        <div class="field"><label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" required /></div>
        <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required /></div>
        <button class="button full" type="submit">Log in</button>
      </form>
      <p class="auth-switch">New to Snip? <a href="/signup" data-route="/signup">Sign up</a></p>
    </section></div>`;
  bindRouteLinks();
  showSavedNotice();
  document.querySelector("#login-form").addEventListener("submit", submitLogin);
}

async function submitLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const data = new FormData(form);
  const email = String(data.get("email") ?? "").trim();
  const password = String(data.get("password") ?? "");
  if (!email || !password) {
    setNotice("Enter your email and password.", "error");
    return;
  }
  button.disabled = true;
  button.textContent = "Logging in…";
  try {
    const response = await fetch("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) throw new Error(await readError(response));
    const user = await response.json();
    sessionStorage.setItem(csrfStorageKey, user.csrfToken);
    go("/dashboard", true);
  } catch (error) {
    setNotice(error.message || "We could not log you in. Try again.", "error");
  } finally {
    button.disabled = false;
    button.textContent = "Log in";
  }
}

async function readError(response) {
  try {
    const body = await response.json();
    return body.error?.message || "Something went wrong. Try again.";
  } catch {
    return "Something went wrong. Try again.";
  }
}

function bindRouteLinks() {
  for (const link of document.querySelectorAll("[data-route]")) {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      go(link.dataset.route);
    });
  }
}

function showLoading() {
  document.querySelector(".header-nav").hidden = true;
  app.innerHTML = '<p class="loading" role="status">Loading your links…</p>';
}

function dashboardShell(user) {
  document.querySelector(".header-nav").hidden = true;
  app.innerHTML = `<div class="dashboard-head">
      <div><span class="eyebrow">Your workspace</span><h1>Dashboard</h1><p>Good to see you, <span id="user-email"></span></p></div>
      <button id="logout" class="button secondary" type="button">Log out</button>
    </div>
    <section class="dashboard-card" aria-labelledby="create-title">
      <h2 id="create-title">Make a link shorter</h2><p class="form-intro">Paste a URL and we’ll make it easier to share.</p>
      ${noticeMarkup()}
      <form id="create-form" novalidate>
        <div class="create-grid">
          <div class="field url-field"><label for="url">Long URL</label><input id="url" name="url" type="url" placeholder="https://example.com/a-long-link" maxlength="2048" required /></div>
          <div class="field"><label for="alias">Custom alias <span class="muted">(optional)</span></label><input id="alias" name="alias" type="text" minlength="3" maxlength="20" pattern="[A-Za-z0-9-]+" placeholder="my-link" /></div>
          <div class="field"><label for="expiresIn">Expires</label><select id="expiresIn" name="expiresIn"><option value="never">Never</option><option value="1h">In 1 hour</option><option value="1d">In 1 day</option><option value="7d">In 7 days</option><option value="30d">In 30 days</option></select></div>
          <button class="button" type="submit">Shorten link</button>
        </div>
      </form>
      <div class="list-head"><h2>Your links</h2><p id="link-count"></p></div>
      <div id="link-list"></div>
      <div id="pagination" class="pagination" hidden></div>
    </section>`;
  document.querySelector("#user-email").textContent = user.email;
  document.querySelector("#logout").addEventListener("click", logout);
  document
    .querySelector("#create-form")
    .addEventListener("submit", createLinkFromForm);
  showSavedNotice();
}

async function renderDashboard() {
  showLoading();
  const response = await fetch("/api/v1/me");
  if (response.status === 401) {
    sessionStorage.removeItem(csrfStorageKey);
    setNotice("Your session expired. Log in again.", "error", true, "status");
    go("/login", true);
    return;
  }
  if (!response.ok) {
    app.innerHTML =
      '<p class="notice error" role="alert">We could not load your account. Refresh to try again.</p>';
    return;
  }
  const user = await response.json();
  dashboardShell(user);
  await loadLinks(null);
}

async function logout() {
  const csrfToken = sessionStorage.getItem(csrfStorageKey);
  try {
    await fetch("/api/v1/auth/logout", {
      method: "POST",
      headers: { "x-csrf-token": csrfToken ?? "" },
    });
  } finally {
    sessionStorage.removeItem(csrfStorageKey);
    go("/login", true);
    setNotice("You are logged out.", "success", true);
  }
}

async function createLinkFromForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const data = new FormData(form);
  const url = String(data.get("url") ?? "").trim();
  const alias = String(data.get("alias") ?? "").trim();
  const expiresIn = String(data.get("expiresIn") ?? "never");
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    setNotice(
      "Enter a valid URL that starts with http:// or https://.",
      "error",
    );
    return;
  }
  if (!["http:", "https:"].includes(parsed.protocol) || url.length > 2048) {
    setNotice(
      "Enter a valid URL that starts with http:// or https://.",
      "error",
    );
    return;
  }
  if (alias && !/^[A-Za-z0-9-]{3,20}$/.test(alias)) {
    setNotice("Aliases must be 3–20 letters, numbers, or hyphens.", "error");
    return;
  }
  button.disabled = true;
  button.textContent = "Shortening…";
  try {
    const response = await fetch("/api/v1/links", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-csrf-token": sessionStorage.getItem(csrfStorageKey) ?? "",
        "idempotency-key": crypto.randomUUID(),
      },
      body: JSON.stringify({ url, ...(alias ? { alias } : {}), expiresIn }),
    });
    if (response.status === 401) return expireSession();
    if (!response.ok) throw new Error(await readError(response));
    form.reset();
    setNotice("Your short link is ready.", "success");
    await loadLinks(null);
  } catch (error) {
    setNotice(
      error.message || "We could not create your link. Try again.",
      "error",
    );
  } finally {
    button.disabled = false;
    button.textContent = "Shorten link";
  }
}

async function loadLinks(cursor) {
  const list = document.querySelector("#link-list");
  if (!list) return;
  list.innerHTML = '<p class="loading" role="status">Loading links…</p>';
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  const response = await fetch(`/api/v1/links${query}`);
  if (response.status === 401) return expireSession();
  if (!response.ok) {
    list.innerHTML =
      '<p class="notice error" role="alert">We could not load your links. Try again.</p>';
    return;
  }
  const data = await response.json();
  currentCursor = data.nextCursor;
  document.querySelector("#link-count").textContent =
    `${data.items.length} ${data.items.length === 1 ? "link" : "links"} on this page`;
  list.replaceChildren();
  if (!data.items.length) {
    list.innerHTML =
      '<div class="empty-state"><span class="empty-icon" aria-hidden="true">↗</span><strong>No links yet</strong><span>Short links you add will appear here.</span></div>';
  } else {
    list.append(renderLinkTable(data.items));
  }
  renderPagination(Boolean(data.nextCursor));
}

function renderLinkTable(items) {
  const wrapper = document.createElement("div");
  wrapper.className = "table-wrap";
  const table = document.createElement("table");
  table.innerHTML = `<thead><tr><th>Short link</th><th>Destination</th><th>Created</th><th>Expires</th><th>Clicks</th><th>Actions</th></tr></thead><tbody></tbody>`;
  const body = table.querySelector("tbody");
  for (const item of items) body.append(createLinkRow(item));
  wrapper.append(table);
  return wrapper;
}

function createLinkRow(item) {
  const row = document.createElement("tr");
  row.setAttribute("role", "row");
  const shortCell = cell("Short link");
  const shortLink = document.createElement("a");
  shortLink.className = "short-link";
  shortLink.href = item.shortUrl;
  shortLink.textContent = item.shortUrl;
  shortCell.append(shortLink);
  row.append(shortCell);

  const destinationCell = cell("Destination");
  const destination = document.createElement("span");
  destination.className = "url-text";
  destination.title = item.originalUrl;
  destination.textContent = item.originalUrl;
  destinationCell.append(destination);
  row.append(destinationCell);

  row.append(cell("Created", formatDate(item.createdAt)));
  row.append(
    cell("Expires", item.expiresAt ? formatDate(item.expiresAt) : "Never"),
  );
  row.append(cell("Clicks", String(item.clickCount)));
  const actions = cell("Actions");
  const actionGroup = document.createElement("div");
  actionGroup.className = "row-actions";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "button secondary";
  copy.textContent = "Copy";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(item.shortUrl);
      setNotice("Short link copied to clipboard.", "success");
    } catch {
      setNotice("Clipboard access is unavailable in this browser.", "error");
    }
  });
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "button secondary";
  remove.textContent = "Delete";
  remove.addEventListener("click", async () => {
    if (
      !window.confirm("Delete this short link? This action cannot be undone.")
    )
      return;
    await removeLink(item.id);
  });
  actionGroup.append(copy, remove);
  actions.append(actionGroup);
  row.append(actions);
  return row;
}

function cell(label, text) {
  const element = document.createElement("td");
  element.dataset.label = label;
  if (text !== undefined) element.textContent = text;
  return element;
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(value),
  );
}

async function removeLink(id) {
  const response = await fetch(`/api/v1/links/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: {
      "x-csrf-token": sessionStorage.getItem(csrfStorageKey) ?? "",
      "idempotency-key": crypto.randomUUID(),
    },
  });
  if (response.status === 401) return expireSession();
  if (!response.ok) {
    setNotice(await readError(response), "error");
    return;
  }
  setNotice("Link deleted.", "success");
  await loadLinks(activePageCursor);
}

function renderPagination(hasMore) {
  const pagination = document.querySelector("#pagination");
  pagination.replaceChildren();
  pagination.hidden = pageNumber === 1 && !hasMore;
  if (pageNumber > 1) {
    const previous = document.createElement("button");
    previous.className = "button secondary";
    previous.textContent = "Previous";
    previous.addEventListener("click", async () => {
      pageNumber -= 1;
      activePageCursor = cursorHistory.pop() ?? null;
      await loadLinks(activePageCursor);
    });
    pagination.append(previous);
  }
  const label = document.createElement("span");
  label.textContent = `Page ${pageNumber}`;
  pagination.append(label);
  if (hasMore) {
    const next = document.createElement("button");
    next.className = "button secondary";
    next.textContent = "Next";
    next.addEventListener("click", async () => {
      cursorHistory.push(activePageCursor);
      activePageCursor = currentCursor;
      pageNumber += 1;
      await loadLinks(activePageCursor);
    });
    pagination.append(next);
  }
}

function expireSession() {
  sessionStorage.removeItem(csrfStorageKey);
  setNotice("Your session expired. Log in again.", "error", true, "status");
  go("/login", true);
}

function renderRoute() {
  const path = window.location.pathname;
  if (path === "/login") showLogin();
  else if (path === "/dashboard") void renderDashboard();
  else {
    if (path !== "/signup" && path !== "/")
      history.replaceState(null, "", "/signup");
    showSignup();
  }
}

window.addEventListener("popstate", renderRoute);
renderRoute();
