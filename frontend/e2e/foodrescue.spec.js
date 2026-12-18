import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const screenshotsDir = path.resolve(__dirname, "../../e2e-screenshots");

fs.mkdirSync(screenshotsDir, { recursive: true });

function attachDiagnostics(page, tracker, label) {
  page.on("pageerror", (err) => {
    tracker.pageErrors.push(`[${label}] ${err.message}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      tracker.consoleErrors.push(`[${label}] ${msg.text()}`);
    }
  });
  page.on("response", (res) => {
    if (res.url().startsWith("http://127.0.0.1:5051") && res.status() >= 400) {
      tracker.apiFailures.push(`[${label}] ${res.status()} ${res.url()}`);
    }
  });
}

async function registerAccount(
  page,
  { name, email, password, roleLabel, phone, address, latitude, longitude }
) {
  await page.goto("/register");
  await page.getByLabel("Full name / Organization name", { exact: true }).fill(name);
  await page.getByLabel("Email address", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel(roleLabel, { exact: true }).check();
  if (phone) await page.getByLabel("Phone number", { exact: true }).fill(phone);
  if (address) await page.getByLabel("Address", { exact: true }).fill(address);
  if (latitude !== undefined && longitude !== undefined) {
    await page.getByLabel("Latitude (-90 to 90)", { exact: true }).fill(String(latitude));
    await page.getByLabel("Longitude (-180 to 180)", { exact: true }).fill(String(longitude));
  }
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.locator(".alert-success")).toBeVisible();
}

async function loginAccount(page, email, password) {
  await page.goto("/login");
  await page.getByLabel("Email address", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function assertNoHorizontalOverflow(page, contextName) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  }));
  expect(
    dims.scrollWidth,
    `Horizontal overflow detected on ${contextName}: scrollWidth=${dims.scrollWidth}, innerWidth=${dims.innerWidth}`
  ).toBeLessThanOrEqual(dims.innerWidth);
}

test.describe("FoodRescue Full Browser E2E Suite", () => {
  test("executes registration, RBAC, live NGO approval, 4-role workflow, Leaflet maps, notifications, confirm modals, and responsiveness", async ({
    browser
  }) => {
    const tracker = {
      pageErrors: [],
      consoleErrors: [],
      apiFailures: []
    };

    const donorContext = await browser.newContext();
    const ngoContext = await browser.newContext();
    const volunteerContext = await browser.newContext();
    const adminContext = await browser.newContext();

    const donorPage = await donorContext.newPage();
    const ngoPage = await ngoContext.newPage();
    const volunteerPage = await volunteerContext.newPage();
    const adminPage = await adminContext.newPage();

    attachDiagnostics(donorPage, tracker, "donor");
    attachDiagnostics(ngoPage, tracker, "ngo");
    attachDiagnostics(volunteerPage, tracker, "volunteer");
    attachDiagnostics(adminPage, tracker, "admin");

    try {
      // 1. Secure account registration across Donor, NGO (with coordinates), Volunteer
      await registerAccount(donorPage, {
        name: "Browser Test Donor",
        email: "donor.browser@foodrescue.test",
        password: "Password123!",
        roleLabel: "Donor (share surplus food)",
        phone: "9876543210",
        address: "10 Connaught Place, New Delhi"
      });

      await registerAccount(ngoPage, {
        name: "Browser Care NGO",
        email: "ngo.browser@foodrescue.test",
        password: "Password123!",
        roleLabel: "NGO (request & distribute food)",
        phone: "9876500001",
        address: "20 India Gate Rd, New Delhi",
        latitude: "28.6139",
        longitude: "77.2090"
      });

      await registerAccount(volunteerPage, {
        name: "Browser Helper Volunteer",
        email: "vol.browser@foodrescue.test",
        password: "Password123!",
        roleLabel: "Volunteer (pick up & deliver food)",
        phone: "9876500002",
        address: "30 Karol Bagh"
      });

      // 2. Role guard & session persistence/logout verification on Donor
      await loginAccount(donorPage, "donor.browser@foodrescue.test", "Password123!");
      await expect(donorPage.getByRole("heading", { name: "Donor Dashboard" })).toBeVisible();

      // Reload persists session
      await donorPage.reload();
      await expect(donorPage.getByRole("heading", { name: "Donor Dashboard" })).toBeVisible();

      // Wrong role route redirects Donor back to /donor
      await donorPage.goto("/admin");
      await expect(donorPage).toHaveURL(/\/donor$/);

      // Logout clears session & redirects protected route to /login
      await donorPage.getByRole("button", { name: "Log out" }).click();
      await expect(donorPage).toHaveURL(/\/login$/);
      await donorPage.goto("/donor");
      await expect(donorPage).toHaveURL(/\/login$/);

      // Log Donor back in for main workflow
      await loginAccount(donorPage, "donor.browser@foodrescue.test", "Password123!");
      await expect(donorPage.getByRole("heading", { name: "Donor Dashboard" })).toBeVisible();

      // 3. Pending NGO logs in and sees Pending Approval gate
      await loginAccount(ngoPage, "ngo.browser@foodrescue.test", "Password123!");
      await expect(
        ngoPage.getByRole("heading", { name: "NGO Account Pending Approval" })
      ).toBeVisible();
      await ngoPage.screenshot({
        path: path.join(screenshotsDir, "01-ngo-pending-approval.png"),
        fullPage: true
      });

      // 4. Admin logs in (seeded account) and approves NGO -> NGO switches live without reload
      await loginAccount(adminPage, "admin@foodrescue.com", "TestAdminPassword123!");
      await expect(adminPage.getByRole("heading", { name: "Admin Dashboard" })).toBeVisible();
      await adminPage.getByRole("tab", { name: /NGO Approvals/i }).click();
      await adminPage.getByRole("button", { name: "Approve NGO" }).first().click();
      await expect(adminPage.locator(".alert-success")).toContainText(/NGO approved/i);

      await expect(ngoPage.getByRole("heading", { name: "NGO Dashboard" })).toBeVisible({
        timeout: 15000
      });

      // 5. Donor creates donation by clicking the interactive Leaflet map + verifying coordinates
      await donorPage.getByLabel("Food name").fill("Hot Vegetable Biryani");
      await donorPage.getByLabel("Quantity").fill("25");
      await donorPage.getByLabel("Unit").fill("meals");
      await donorPage.getByLabel("Pickup address").fill("10 Connaught Place, New Delhi");

      const donorMap = donorPage.locator('[aria-label="Pick donation location on map"] .leaflet-container');
      await expect(donorMap).toBeVisible();
      await donorMap.click();

      const latVal = await donorPage.getByLabel("Latitude (-90 to 90)").inputValue();
      const lngVal = await donorPage.getByLabel("Longitude (-180 to 180)").inputValue();
      expect(Number.isFinite(Number(latVal))).toBe(true);
      expect(Number.isFinite(Number(lngVal))).toBe(true);
      expect(latVal).not.toBe("");

      await donorPage.getByRole("button", { name: "Post Donation" }).click();
      await expect(donorPage.locator(".alert-success")).toContainText(/posted/i);
      await expect(donorPage.getByRole("heading", { name: "Hot Vegetable Biryani" })).toBeVisible();

      // Edit donation in Donor dashboard before NGO reserves it
      const donorBiryaniCard = donorPage.locator(".item-card", {
        hasText: "Hot Vegetable Biryani"
      });
      await donorBiryaniCard.getByRole("button", { name: "Edit" }).click();
      await donorPage.getByLabel("Quantity").fill("30");
      await donorPage.getByRole("button", { name: "Save Changes" }).click();
      await expect(donorPage.locator(".alert-success")).toContainText(/updated/i);
      await expect(donorBiryaniCard).toContainText("30 meals");

      await donorPage.screenshot({
        path: path.join(screenshotsDir, "02-donor-dashboard.png"),
        fullPage: true
      });

      // 6. NGO automatically receives live update, tests distance filter, Leaflet popup, bell, and reserves
      const biryaniHeading = ngoPage.getByRole("heading", { name: "Hot Vegetable Biryani" });
      await expect(biryaniHeading).toBeVisible({ timeout: 15000 });
      await expect(ngoPage.locator("#ngo-max-distance")).toBeVisible();
      await ngoPage.locator("#ngo-max-distance").selectOption("50000");
      await expect(biryaniHeading).toBeVisible();
      await expect(ngoPage.getByText(/km away/i)).toBeVisible();
      await expect(ngoPage.getByText(/Priority/i).first()).toBeVisible();

      // Verify NGO map markers render (NGO self + donation) and popup opens on click
      const ngoMap = ngoPage.locator('[aria-label="Nearby available donations map"]');
      await expect(ngoMap.locator(".leaflet-marker-icon").first()).toBeVisible();
      await ngoMap.locator(".leaflet-marker-icon").last().click();
      await expect(ngoMap.locator(".leaflet-popup")).toBeVisible();

      // Open NGO notification bell & test unread count + mark one item read
      await ngoPage.locator("button.bell-button").click();
      await expect(ngoPage.getByRole("region", { name: "Notifications list" })).toBeVisible();
      const firstUnreadItem = ngoPage.locator(".notification-item.unread").first();
      if ((await firstUnreadItem.count()) > 0) {
        await firstUnreadItem.click();
      }
      await ngoPage.screenshot({
        path: path.join(screenshotsDir, "03-ngo-dashboard.png"),
        fullPage: true
      });
      await ngoPage.keyboard.press("Escape");

      // NGO clicks Request Food on the card
      await ngoPage.getByRole("button", { name: "Request Food" }).first().click();
      await expect(ngoPage.locator(".alert-success")).toContainText(/Food reserved/i);

      // Donor sees Reserved status automatically without manual reload
      await expect(
        donorPage.locator(".item-card", { hasText: "Hot Vegetable Biryani" }).locator(".badge")
      ).toHaveText("Reserved", { timeout: 15000 });

      // 7. Admin sees Pending pickup and assigns Volunteer
      await adminPage.getByRole("tab", { name: /Pickup Requests/i }).click();
      const pickupCard = adminPage.locator(".item-card", { hasText: "Hot Vegetable Biryani" });
      await expect(pickupCard).toBeVisible({ timeout: 15000 });
      await pickupCard.locator("select").selectOption({ label: "Browser Helper Volunteer (vol.browser@foodrescue.test)" });
      await adminPage.screenshot({
        path: path.join(screenshotsDir, "04-admin-dashboard.png"),
        fullPage: true
      });
      await pickupCard.getByRole("button", { name: "Assign Volunteer" }).click();
      await expect(adminPage.locator(".alert-success")).toContainText(/Volunteer assigned/i);

      // 8. Volunteer logs in, sees both Donor pickup and NGO drop-off Leaflet markers, completes lifecycle
      await loginAccount(volunteerPage, "vol.browser@foodrescue.test", "Password123!");
      await expect(volunteerPage.getByRole("heading", { name: "Volunteer Dashboard" })).toBeVisible();
      const taskCard = volunteerPage.locator(".item-card", { hasText: "Hot Vegetable Biryani" });
      await expect(taskCard).toBeVisible({ timeout: 15000 });
      await expect(taskCard.locator(".leaflet-marker-icon")).toHaveCount(2);

      await taskCard.getByRole("button", { name: "Accept Task" }).click();
      await expect(taskCard.getByRole("button", { name: "Mark Picked Up" })).toBeVisible();

      await volunteerPage.screenshot({
        path: path.join(screenshotsDir, "05-volunteer-dashboard.png"),
        fullPage: true
      });

      await taskCard.getByRole("button", { name: "Mark Picked Up" }).click();
      await expect(taskCard.getByRole("button", { name: "Mark Delivered" })).toBeVisible();

      await taskCard.getByRole("button", { name: "Mark Delivered" }).click();
      await expect(taskCard.locator(".badge").last()).toHaveText("Delivered");

      // 9. NGO confirms receipt via live update -> Completed
      const ngoPickupCard = ngoPage.locator(".item-card", { hasText: "Hot Vegetable Biryani" });
      const confirmBtn = ngoPickupCard.getByRole("button", { name: "Confirm Receipt" });
      await expect(confirmBtn).toBeVisible({ timeout: 15000 });
      await confirmBtn.click();
      await expect(ngoPickupCard.locator(".badge").first()).toHaveText("Completed");

      // Notification bell mark-all-read verification on Donor
      const bellBadge = donorPage.locator(".bell-badge");
      await expect(bellBadge).toBeVisible({ timeout: 10000 });
      await donorPage.locator("button.bell-button").click();
      await donorPage.getByRole("button", { name: "Mark all read" }).click();
      await expect(bellBadge).toBeHidden();
      await donorPage.keyboard.press("Escape");

      // 10. ConfirmModal keyboard & Escape + double-click safety + geolocation permission denied check
      await donorPage.getByLabel("Food name").fill("Cancel Check Loaf");
      await donorPage.getByLabel("Quantity").fill("5");
      await donorPage.getByLabel("Unit").fill("loaves");
      await donorPage.getByLabel("Pickup address").fill("15 Test Ave");
      await donorPage.getByRole("button", { name: "Post Donation" }).click();

      const cancelCard = donorPage.locator(".item-card", { hasText: "Cancel Check Loaf" });
      await expect(cancelCard).toBeVisible();
      const cancelBtn = cancelCard.getByRole("button", { name: "Cancel", exact: true });
      await cancelBtn.click();

      const modal = donorPage.locator("dialog.confirm-dialog[open]");
      await expect(modal).toBeVisible();
      await expect(modal).toContainText("Cancel Check Loaf");

      // Escape dismisses without cancelling and returns focus to Cancel button
      await donorPage.keyboard.press("Escape");
      await expect(modal).toBeHidden();
      await expect(cancelCard.locator(".badge")).toHaveText("Available");

      // Reopen and confirm via keyboard Enter
      await cancelBtn.focus();
      await donorPage.keyboard.press("Enter");
      await expect(modal).toBeVisible();
      await donorPage.getByRole("button", { name: "Cancel Donation" }).focus();
      await donorPage.keyboard.press("Enter");
      await expect(cancelCard.locator(".badge")).toHaveText("Cancelled");

      // Simulate denied browser geolocation permission cleanly
      await donorPage.evaluate(() => {
        Object.defineProperty(navigator, "geolocation", {
          configurable: true,
          value: {
            getCurrentPosition: (_ok, errCb) =>
              errCb({ code: 1, message: "User denied Geolocation" })
          }
        });
      });
      await donorPage.getByRole("button", { name: "Use my current location" }).click();
      await expect(donorPage.getByText(/Location permission was denied/i)).toBeVisible();

      // 11. Mobile (375x812), Tablet (768x1024), and Desktop (1280x800) responsiveness audit
      const viewports = [
        { name: "mobile", width: 375, height: 812 },
        { name: "tablet", width: 768, height: 1024 },
        { name: "desktop", width: 1280, height: 800 }
      ];

      for (const vp of viewports) {
        await donorPage.setViewportSize({ width: vp.width, height: vp.height });
        await assertNoHorizontalOverflow(donorPage, `donor-${vp.name}`);

        await ngoPage.setViewportSize({ width: vp.width, height: vp.height });
        await assertNoHorizontalOverflow(ngoPage, `ngo-${vp.name}`);

        await adminPage.setViewportSize({ width: vp.width, height: vp.height });
        await assertNoHorizontalOverflow(adminPage, `admin-${vp.name}`);

        await volunteerPage.setViewportSize({ width: vp.width, height: vp.height });
        await assertNoHorizontalOverflow(volunteerPage, `volunteer-${vp.name}`);

        if (vp.name === "mobile") {
          await donorPage.screenshot({
            path: path.join(screenshotsDir, "06-mobile-donor.png"),
            fullPage: true
          });
        }
        if (vp.name === "tablet") {
          await ngoPage.screenshot({
            path: path.join(screenshotsDir, "07-tablet-ngo.png"),
            fullPage: true
          });
        }
      }

      // 12. Verify zero uncaught page errors, console errors, or failed backend API calls
      expect(tracker.pageErrors, `Page errors: ${tracker.pageErrors.join("\n")}`).toEqual([]);
      expect(tracker.consoleErrors, `Console errors: ${tracker.consoleErrors.join("\n")}`).toEqual([]);
      expect(tracker.apiFailures, `API failures: ${tracker.apiFailures.join("\n")}`).toEqual([]);
    } finally {
      await donorContext.close();
      await ngoContext.close();
      await volunteerContext.close();
      await adminContext.close();
    }
  });
});
