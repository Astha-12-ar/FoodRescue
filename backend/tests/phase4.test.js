process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-for-jest";

const http = require("http");
const request = require("supertest");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { io: createClient } = require("socket.io-client");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../server");
const User = require("../models/User");
const FoodDonation = require("../models/FoodDonation");
const Pickup = require("../models/Pickup");
const Notification = require("../models/Notification");
const { attachSocketServer, closeSocketServer, getIO } = require("../utils/socket");
const { sweepExpiredDonations } = require("../utils/expirySweep");
const { syncExpiredDonations } = require("../utils/statusHelpers");

let mongoServer;
let httpServer;
let baseUrl;

async function createUser({ name, email, role, isApproved = true }) {
  const passwordHash = await bcrypt.hash("password123", 4);
  const user = await User.create({
    name,
    email,
    passwordHash,
    role,
    isApproved
  });
  const token = jwt.sign(
    { id: user._id.toString(), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1d" }
  );
  return { user, token };
}

function connectSocket(token, origin = "http://localhost:5173") {
  return new Promise((resolve, reject) => {
    const client = createClient(baseUrl, {
      auth: token ? { token } : undefined,
      extraHeaders: { Origin: origin },
      transports: ["websocket"],
      reconnection: false
    });

    const timer = setTimeout(() => {
      client.close();
      reject(new Error("Socket connection timed out"));
    }, 5000);

    client.once("connect", () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once("connect_error", (err) => {
      clearTimeout(timer);
      client.close();
      reject(err);
    });
  });
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri(), { dbName: "foodrescue_phase4_test" });

  httpServer = http.createServer(app);
  attachSocketServer(httpServer);
  await new Promise((resolve) => {
    httpServer.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = httpServer.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
}, 180000);

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    FoodDonation.deleteMany({}),
    Pickup.deleteMany({}),
    Notification.deleteMany({})
  ]);
});

afterAll(async () => {
  await closeSocketServer();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(() => resolve()));
  }
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

describe("Phase 4: Socket.IO authentication, targeting, and payload minimization", () => {
  test("rejects unauthenticated, invalid-token, and deleted-user socket connections", async () => {
    await expect(connectSocket("")).rejects.toThrow(/authentication token required/i);
    await expect(connectSocket("bad.token.value")).rejects.toThrow(/invalid or expired token/i);

    const { user: tempUser, token: deletedUserToken } = await createUser({
      name: "Temp",
      email: "temp@test.com",
      role: "donor"
    });
    await User.deleteOne({ _id: tempUser._id });

    await expect(connectSocket(deletedUserToken)).rejects.toThrow(
      /no longer exists/i
    );
  });

  test("delivers events only to affected users and strips PII/location fields from payloads", async () => {
    const { user: donorA, token: donorAToken } = await createUser({
      name: "Donor A",
      email: "donora@test.com",
      role: "donor"
    });
    const { token: donorBToken } = await createUser({
      name: "Donor B",
      email: "donorb@test.com",
      role: "donor"
    });
    const { user: ngoA, token: ngoAToken } = await createUser({
      name: "NGO A",
      email: "ngoa@test.com",
      role: "ngo",
      isApproved: true
    });
    const { user: volunteerA, token: volAToken } = await createUser({
      name: "Volunteer A",
      email: "vola@test.com",
      role: "volunteer"
    });
    const { token: adminToken } = await createUser({
      name: "Admin",
      email: "admin@test.com",
      role: "admin"
    });

    const donorASocket = await connectSocket(donorAToken);
    const donorBSocket = await connectSocket(donorBToken);
    const ngoASocket = await connectSocket(ngoAToken);
    const volASocket = await connectSocket(volAToken);

    const donorAEvents = [];
    const donorBEvents = [];
    const ngoAUpdates = [];
    const volANotifs = [];

    donorASocket.on("notification:new", (p) => donorAEvents.push(p));
    donorBSocket.on("notification:new", (p) => donorBEvents.push(p));
    donorBSocket.on("foodrescue:update", (p) => donorBEvents.push(p));
    ngoASocket.on("foodrescue:update", (p) => ngoAUpdates.push(p));
    volASocket.on("notification:new", (p) => volANotifs.push(p));

    try {
      const donRes = await request(app)
        .post("/api/donations")
        .set("Authorization", `Bearer ${donorAToken}`)
        .send({
          foodName: "Hot Soup",
          quantity: 15,
          unit: "bowls",
          address: "123 Secret St",
          expiresAt: new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
          location: { type: "Point", coordinates: [77.21, 28.63] }
        });
      expect(donRes.status).toBe(201);

      const pickupRes = await request(app)
        .post("/api/pickups")
        .set("Authorization", `Bearer ${ngoAToken}`)
        .send({ foodId: donRes.body.donation._id });
      expect(pickupRes.status).toBe(201);

      const assignRes = await request(app)
        .patch(`/api/admin/pickups/${pickupRes.body.pickup._id}/assign`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ volunteerId: volunteerA._id.toString() });
      expect(assignRes.status).toBe(200);

      await new Promise((resolve) => setTimeout(resolve, 150));

      // Donor B is unrelated to any of these actions
      expect(donorBEvents).toHaveLength(0);

      // Donor A got pickup_reserved and pickup_assigned notifications
      expect(donorAEvents.map((e) => e.type)).toEqual([
        "pickup_reserved",
        "pickup_assigned"
      ]);

      // Volunteer A only got pickup_assigned (not pickup_reserved)
      expect(volANotifs.map((e) => e.type)).toEqual(["pickup_assigned"]);

      // Payloads must not contain addresses, locations, phones, or emails
      const samplePayload = ngoAUpdates[0];
      expect(samplePayload).toBeDefined();
      expect(samplePayload.location).toBeUndefined();
      expect(samplePayload.address).toBeUndefined();
      expect(samplePayload.phone).toBeUndefined();
      expect(samplePayload.email).toBeUndefined();
      expect(JSON.stringify(samplePayload)).not.toContain("123 Secret St");

      // DB notifications were created for donorA, ngoA, and volunteerA
      const donorANotifsDb = await Notification.find({ user: donorA._id });
      const ngoANotifsDb = await Notification.find({ user: ngoA._id });
      expect(donorANotifsDb).toHaveLength(2);
      expect(ngoANotifsDb).toHaveLength(2);
    } finally {
      donorASocket.disconnect();
      donorBSocket.disconnect();
      ngoASocket.disconnect();
      volASocket.disconnect();
    }
  });
});

describe("Phase 4: Notification API, isolation, and fault tolerance", () => {
  test("creates notifications on status change, paginates, and blocks cross-user reads/updates", async () => {
    const { user: donor, token: donorToken } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { user: ngo, token: ngoToken } = await createUser({
      name: "NGO",
      email: "ngo@test.com",
      role: "ngo",
      isApproved: true
    });

    const donation = await FoodDonation.create({
      donor: donor._id,
      foodName: "Veg Biryani",
      quantity: 20,
      unit: "boxes",
      address: "9 Food Ln",
      expiresAt: new Date(Date.now() + 3600 * 1000),
      status: "Available"
    });

    const reqRes = await request(app)
      .post("/api/pickups")
      .set("Authorization", `Bearer ${ngoToken}`)
      .send({ foodId: donation._id.toString() });
    expect(reqRes.status).toBe(201);

    const donorList = await request(app)
      .get("/api/notifications?page=1&limit=10")
      .set("Authorization", `Bearer ${donorToken}`);
    expect(donorList.status).toBe(200);
    expect(donorList.body.notifications).toHaveLength(1);
    expect(donorList.body.unreadCount).toBe(1);
    expect(donorList.body.meta).toEqual({ page: 1, limit: 10, total: 1 });

    const donorNotifId = donorList.body.notifications[0]._id;

    // NGO cannot mark Donor's notification as read
    const crossUserPatch = await request(app)
      .patch(`/api/notifications/${donorNotifId}/read`)
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(crossUserPatch.status).toBe(403);

    // Donor can mark their own notification as read
    const ownPatch = await request(app)
      .patch(`/api/notifications/${donorNotifId}/read`)
      .set("Authorization", `Bearer ${donorToken}`);
    expect(ownPatch.status).toBe(200);
    expect(ownPatch.body.notification.read).toBe(true);

    // Add an extra unread notification for NGO & mark-all-read
    await Notification.create({
      user: ngo._id,
      type: "test_extra",
      message: "Extra notice",
      read: false
    });

    const markAllRes = await request(app)
      .patch("/api/notifications/read-all")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(markAllRes.status).toBe(200);
    expect(markAllRes.body.modifiedCount).toBe(2);

    const ngoListAfter = await request(app)
      .get("/api/notifications")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(ngoListAfter.body.unreadCount).toBe(0);

    // Query param validation (caps limit at 50, rejects invalid/bracketed/whitespace)
    const cappedRes = await request(app)
      .get("/api/notifications?limit=200")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(cappedRes.status).toBe(200);
    expect(cappedRes.body.meta.limit).toBe(50);

    const badPage = await request(app)
      .get("/api/notifications?page=%201")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(badPage.status).toBe(400);

    const bracketQuery = await request(app)
      .get("/api/notifications?limit[$gt]=0")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(bracketQuery.status).toBe(400);
  });

  test("main API status change succeeds even if notification creation fails", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { user: ngo } = await createUser({
      name: "NGO",
      email: "ngo@test.com",
      role: "ngo",
      isApproved: true
    });
    const { user: volunteer, token: volToken } = await createUser({
      name: "Volunteer",
      email: "vol@test.com",
      role: "volunteer"
    });

    const donation = await FoodDonation.create({
      donor: donor._id,
      foodName: "Sandwiches",
      quantity: 10,
      unit: "packs",
      address: "1 Deli Way",
      expiresAt: new Date(Date.now() + 3600 * 1000),
      status: "Reserved"
    });
    const pickup = await Pickup.create({
      food: donation._id,
      donor: donor._id,
      ngo: ngo._id,
      volunteer: volunteer._id,
      status: "Assigned"
    });

    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const insertSpy = jest
      .spyOn(Notification, "insertMany")
      .mockRejectedValueOnce(new Error("Simulated notification DB failure"));

    try {
      const acceptRes = await request(app)
        .patch(`/api/pickups/${pickup._id}/accept`)
        .set("Authorization", `Bearer ${volToken}`);
      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.pickup.status).toBe("Accepted");
      expect((await Pickup.findById(pickup._id)).status).toBe("Accepted");
      expect(errSpy).toHaveBeenCalled();
    } finally {
      insertSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});

describe("Phase 4: Scheduler 1-hour expiry warning deduplication & resilience", () => {
  test("creates 'expiring within 1 hour' warning once per donation and continues if notification insert fails", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });

    const now = new Date();
    const soon = await FoodDonation.create({
      donor: donor._id,
      foodName: "Expiring Soon Fruit",
      quantity: 8,
      unit: "kg",
      address: "1 Market St",
      expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
      status: "Available"
    });

    const later = await FoodDonation.create({
      donor: donor._id,
      foodName: "Later Pasta",
      quantity: 8,
      unit: "kg",
      address: "2 Market St",
      expiresAt: new Date(now.getTime() + 3 * 60 * 60 * 1000),
      status: "Available"
    });

    const firstSweep = await sweepExpiredDonations(now);
    expect(firstSweep.warned).toBe(1);

    const warnings1 = await Notification.find({
      user: donor._id,
      type: "donation_expiring_soon"
    });
    expect(warnings1).toHaveLength(1);
    expect(warnings1[0].relatedDonation.toString()).toBe(soon._id.toString());
    expect((await FoodDonation.findById(soon._id)).expiryWarningSent).toBe(true);
    expect((await FoodDonation.findById(later._id)).expiryWarningSent).toBe(false);

    // Second sweep must NOT duplicate the warning
    const secondSweep = await sweepExpiredDonations(now);
    expect(secondSweep.warned).toBe(0);
    const warnings2 = await Notification.find({
      user: donor._id,
      type: "donation_expiring_soon"
    });
    expect(warnings2).toHaveLength(1);

    // If notification creation fails during sweep, expired food still expires cleanly
    const expiredDonation = await FoodDonation.create({
      donor: donor._id,
      foodName: "Already Expired",
      quantity: 4,
      unit: "kg",
      address: "3 Market St",
      expiresAt: new Date(now.getTime() - 5 * 60 * 1000),
      status: "Available"
    });

    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const insertSpy = jest
      .spyOn(Notification, "insertMany")
      .mockRejectedValue(new Error("Notification DB unavailable"));

    try {
      const thirdSweep = await sweepExpiredDonations(now);
      expect(thirdSweep.processed).toBe(1);
      expect((await FoodDonation.findById(expiredDonation._id)).status).toBe(
        "Expired"
      );
    } finally {
      insertSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});

describe("Phase 4 (F-08): CORS origin, ngo_approved, pagination/errors, donation_expired & resilience", () => {
  test("rejects socket connections from disallowed Origin", async () => {
    const { token } = await createUser({
      name: "Donor Origin",
      email: "origin@test.com",
      role: "donor"
    });

    await expect(
      connectSocket(token, "https://evil.example.com")
    ).rejects.toThrow();
  });

  test("delivers ngo_approved update to pending NGO socket when admin approves", async () => {
    const { user: pendingNgo, token: ngoToken } = await createUser({
      name: "Pending NGO",
      email: "pending-ngo@test.com",
      role: "ngo",
      isApproved: false
    });
    const { token: adminToken } = await createUser({
      name: "Admin",
      email: "admin-approve@test.com",
      role: "admin"
    });

    const ngoSocket = await connectSocket(ngoToken);
    try {
      const updatePromise = new Promise((resolve) => {
        ngoSocket.on("foodrescue:update", (payload) => {
          if (payload?.type === "ngo_approved") {
            resolve(payload);
          }
        });
      });

      const approveRes = await request(app)
        .patch(`/api/admin/ngos/${pendingNgo._id}/approve`)
        .set("Authorization", `Bearer ${adminToken}`);
      expect(approveRes.status).toBe(200);

      const received = await updatePromise;
      expect(received.type).toBe("ngo_approved");
      expect(received.status).toBe("Approved");

      const notif = await Notification.findOne({
        user: pendingNgo._id,
        type: "ngo_approved"
      });
      expect(notif).toBeTruthy();
    } finally {
      ngoSocket.close();
    }
  });

  test("enforces 401 on GET /api/notifications, paginates page 2, and rejects invalid/missing IDs on PATCH read", async () => {
    const unauthRes = await request(app).get("/api/notifications");
    expect(unauthRes.status).toBe(401);

    const { user: donor, token: donorToken } = await createUser({
      name: "Paged Donor",
      email: "paged-donor@test.com",
      role: "donor"
    });

    await Notification.insertMany([
      { user: donor._id, type: "n1", message: "First" },
      { user: donor._id, type: "n2", message: "Second" },
      { user: donor._id, type: "n3", message: "Third" }
    ]);

    const page2Res = await request(app)
      .get("/api/notifications?page=2&limit=2")
      .set("Authorization", `Bearer ${donorToken}`);
    expect(page2Res.status).toBe(200);
    expect(page2Res.body.notifications).toHaveLength(1);
    expect(page2Res.body.meta).toMatchObject({ page: 2, limit: 2, total: 3 });

    const invalidIdRes = await request(app)
      .patch("/api/notifications/not-a-valid-id/read")
      .set("Authorization", `Bearer ${donorToken}`);
    expect(invalidIdRes.status).toBe(400);

    const missingId = new mongoose.Types.ObjectId().toString();
    const notFoundRes = await request(app)
      .patch(`/api/notifications/${missingId}/read`)
      .set("Authorization", `Bearer ${donorToken}`);
    expect(notFoundRes.status).toBe(404);
  });

  test("emits donation_expired only to donor, affected NGO, volunteer, and admin, and emits once on inline expiry", async () => {
    const { user: donorA, token: donorAToken } = await createUser({
      name: "Donor A",
      email: "exp-donora@test.com",
      role: "donor"
    });
    const { token: donorBToken } = await createUser({
      name: "Donor B",
      email: "exp-donorb@test.com",
      role: "donor"
    });
    const { user: ngoA, token: ngoAToken } = await createUser({
      name: "Affected NGO",
      email: "exp-ngoa@test.com",
      role: "ngo",
      isApproved: true
    });
    const { token: ngoBToken } = await createUser({
      name: "Unaffected NGO",
      email: "exp-ngob@test.com",
      role: "ngo",
      isApproved: true
    });
    const { user: volunteerA, token: volAToken } = await createUser({
      name: "Volunteer A",
      email: "exp-vola@test.com",
      role: "volunteer"
    });
    const { token: adminToken } = await createUser({
      name: "Admin",
      email: "exp-admin@test.com",
      role: "admin"
    });

    const donorASocket = await connectSocket(donorAToken);
    const donorBSocket = await connectSocket(donorBToken);
    const ngoASocket = await connectSocket(ngoAToken);
    const ngoBSocket = await connectSocket(ngoBToken);
    const volASocket = await connectSocket(volAToken);
    const adminSocket = await connectSocket(adminToken);

    const donorAUpdates = [];
    const donorBUpdates = [];
    const ngoAUpdates = [];
    const ngoBUpdates = [];
    const volAUpdates = [];
    const adminUpdates = [];

    donorASocket.on("foodrescue:update", (p) => donorAUpdates.push(p));
    donorBSocket.on("foodrescue:update", (p) => donorBUpdates.push(p));
    ngoASocket.on("foodrescue:update", (p) => ngoAUpdates.push(p));
    ngoBSocket.on("foodrescue:update", (p) => ngoBUpdates.push(p));
    volASocket.on("foodrescue:update", (p) => volAUpdates.push(p));
    adminSocket.on("foodrescue:update", (p) => adminUpdates.push(p));

    try {
      const expiredReserved = await FoodDonation.create({
        donor: donorA._id,
        foodName: "Reserved Stew",
        quantity: 6,
        unit: "liters",
        address: "10 Kitchen Ave",
        expiresAt: new Date(Date.now() - 10 * 60 * 1000),
        status: "Reserved"
      });
      await Pickup.create({
        food: expiredReserved._id,
        donor: donorA._id,
        ngo: ngoA._id,
        volunteer: volunteerA._id,
        status: "Assigned"
      });

      const sweepRes = await sweepExpiredDonations();
      expect(sweepRes.processed).toBe(1);

      await new Promise((resolve) => setTimeout(resolve, 150));

      expect(donorAUpdates.some((e) => e.type === "donation_expired")).toBe(true);
      expect(ngoAUpdates.some((e) => e.type === "donation_expired")).toBe(true);
      expect(volAUpdates.some((e) => e.type === "donation_expired")).toBe(true);
      expect(adminUpdates.some((e) => e.type === "donation_expired")).toBe(true);
      expect(donorBUpdates).toHaveLength(0);
      expect(ngoBUpdates).toHaveLength(0);

      // Verify payload has only allowed summary fields (no PII/location)
      const expEvent = ngoAUpdates.find((e) => e.type === "donation_expired");
      expect(expEvent.status).toBe("Expired");
      expect(expEvent.relatedDonation).toBe(expiredReserved._id.toString());
      expect(expEvent.address).toBeUndefined();
      expect(expEvent.location).toBeUndefined();

      // Inline expiry via syncExpiredDonations marks expired Available food and emits once
      const expiredAvail = await FoodDonation.create({
        donor: donorA._id,
        foodName: "Inline Expired Salad",
        quantity: 3,
        unit: "trays",
        address: "11 Kitchen Ave",
        expiresAt: new Date(Date.now() - 5 * 60 * 1000),
        status: "Available"
      });
      await syncExpiredDonations();
      await new Promise((resolve) => setTimeout(resolve, 100));

      const inlineEvents = donorAUpdates.filter(
        (e) =>
          e.type === "donation_expired" &&
          e.relatedDonation === expiredAvail._id.toString()
      );
      expect(inlineEvents).toHaveLength(1);
      expect((await FoodDonation.findById(expiredAvail._id)).status).toBe("Expired");
    } finally {
      donorASocket.close();
      donorBSocket.close();
      ngoASocket.close();
      ngoBSocket.close();
      volASocket.close();
      adminSocket.close();
    }
  });

  test("sweep continues cleanly if socket emit throws", async () => {
    const { user: donor } = await createUser({
      name: "Emit Fail Donor",
      email: "emitfail@test.com",
      role: "donor"
    });
    const expiredDonation = await FoodDonation.create({
      donor: donor._id,
      foodName: "Socket Fail Bread",
      quantity: 5,
      unit: "loaves",
      address: "9 Bakery Rd",
      expiresAt: new Date(Date.now() - 5 * 60 * 1000),
      status: "Available"
    });

    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const ioToSpy = jest.spyOn(getIO(), "to").mockImplementation(() => {
      throw new Error("Simulated socket emit failure");
    });

    try {
      const result = await sweepExpiredDonations();
      expect(result.processed).toBe(1);
      expect((await FoodDonation.findById(expiredDonation._id)).status).toBe(
        "Expired"
      );
      expect(errSpy).toHaveBeenCalled();
    } finally {
      ioToSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  test("fresh reconnect after disconnect receives a single event per emission", async () => {
    const { token: donorToken } = await createUser({
      name: "Reconnect Donor",
      email: "reconnect-donor@test.com",
      role: "donor"
    });
    const { token: ngoToken } = await createUser({
      name: "Reconnect NGO",
      email: "reconnect-ngo@test.com",
      role: "ngo",
      isApproved: true
    });

    const firstSocket = await connectSocket(donorToken);
    firstSocket.close();

    const reloadedSocket = await connectSocket(donorToken);
    const received = [];
    reloadedSocket.on("foodrescue:update", (p) => received.push(p));

    try {
      const donRes = await request(app)
        .post("/api/donations")
        .set("Authorization", `Bearer ${donorToken}`)
        .send({
          foodName: "Fresh Pasta",
          quantity: 4,
          unit: "trays",
          address: "22 Olive St",
          expiresAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString()
        });
      expect(donRes.status).toBe(201);

      const reqRes = await request(app)
        .post("/api/pickups")
        .set("Authorization", `Bearer ${ngoToken}`)
        .send({ foodId: donRes.body.donation._id });
      expect(reqRes.status).toBe(201);

      await new Promise((resolve) => setTimeout(resolve, 150));

      const reservedEvents = received.filter(
        (e) => e.type === "pickup_reserved"
      );
      expect(reservedEvents).toHaveLength(1);
    } finally {
      reloadedSocket.close();
    }
  });
});
