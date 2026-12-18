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
const { attachSocketServer, closeSocketServer } = require("../utils/socket");
const { sweepExpiredDonations } = require("../utils/expirySweep");

let mongoServer;
let httpServer;
let baseUrl;

async function createUser({
  name,
  email,
  role,
  isApproved = true,
  location
}) {
  const passwordHash = await bcrypt.hash("password123", 4);
  const user = await User.create({
    name,
    email,
    passwordHash,
    role,
    isApproved,
    ...(location ? { location } : {})
  });
  const token = jwt.sign(
    { id: user._id.toString(), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1d" }
  );
  return { user, token };
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const client = createClient(baseUrl, {
      auth: token ? { token } : undefined,
      extraHeaders: { Origin: "http://localhost:5173" },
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
  await mongoose.connect(mongoServer.getUri(), { dbName: "foodrescue_phase7_test" });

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

describe("Phase 7: Auth, RBAC, and complete 4-role E2E workflow", () => {
  test("enforces registration rules, expired JWT rejection, and full E2E delivery + notification flow", async () => {
    // Reject admin public registration & short password
    const adminReg = await request(app).post("/api/auth/register").send({
      name: "Rogue Admin",
      email: "rogue@test.com",
      password: "password123",
      role: "admin"
    });
    expect(adminReg.status).toBe(400);

    const shortPw = await request(app).post("/api/auth/register").send({
      name: "Short",
      email: "short@test.com",
      password: "short",
      role: "donor"
    });
    expect(shortPw.status).toBe(400);

    // Register Donor, NGO (pending), Volunteer, and seed Admin
    await request(app)
      .post("/api/auth/register")
      .send({
        name: "E2E Donor",
        email: "e2e-donor@test.com",
        password: "password123",
        role: "donor",
        phone: "1112223333",
        address: "10 Donor Plaza"
      })
      .expect(201);

    await request(app)
      .post("/api/auth/register")
      .send({
        name: "E2E NGO",
        email: "e2e-ngo@test.com",
        password: "password123",
        role: "ngo",
        phone: "4445556666",
        address: "20 NGO Center",
        location: { type: "Point", coordinates: [77.21, 28.62] }
      })
      .expect(201);

    await request(app)
      .post("/api/auth/register")
      .send({
        name: "E2E Volunteer",
        email: "e2e-vol@test.com",
        password: "password123",
        role: "volunteer",
        phone: "7778889999"
      })
      .expect(201);

    const { user: admin, token: adminToken } = await createUser({
      name: "E2E Admin",
      email: "e2e-admin@test.com",
      role: "admin"
    });

    const donorLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "e2e-donor@test.com", password: "password123" })
      .expect(200);
    const ngoLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "e2e-ngo@test.com", password: "password123" })
      .expect(200);
    const volLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "e2e-vol@test.com", password: "password123" })
      .expect(200);

    const donorToken = donorLogin.body.token;
    const ngoToken = ngoLogin.body.token;
    const volToken = volLogin.body.token;

    expect(ngoLogin.body.user.isApproved).toBe(false);

    // Expired JWT rejected
    const expiredToken = jwt.sign(
      { id: donorLogin.body.user.id, role: "donor" },
      process.env.JWT_SECRET,
      { expiresIn: "-5s" }
    );
    await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${expiredToken}`)
      .expect(401);

    // Unapproved NGO cannot browse or reserve
    await request(app)
      .get("/api/donations/nearby")
      .set("Authorization", `Bearer ${ngoToken}`)
      .expect(403);

    const ngoSocket = await connectSocket(ngoToken);
    const donorSocket = await connectSocket(donorToken);
    const volSocket = await connectSocket(volToken);

    const ngoEvents = [];
    const donorEvents = [];
    const volEvents = [];
    ngoSocket.on("foodrescue:update", (e) => ngoEvents.push(e));
    donorSocket.on("foodrescue:update", (e) => donorEvents.push(e));
    volSocket.on("foodrescue:update", (e) => volEvents.push(e));

    try {
      // Admin approves NGO
      await request(app)
        .patch(`/api/admin/ngos/${ngoLogin.body.user.id}/approve`)
        .set("Authorization", `Bearer ${adminToken}`)
        .expect(200);

      // Donor validates invalid inputs then creates & edits donation
      await request(app)
        .post("/api/donations")
        .set("Authorization", `Bearer ${donorToken}`)
        .send({
          foodName: "Bad Food",
          quantity: 0,
          unit: "kg",
          address: "10 Donor Plaza",
          expiresAt: new Date(Date.now() + 3600 * 1000).toISOString()
        })
        .expect(400);

      const createdRes = await request(app)
        .post("/api/donations")
        .set("Authorization", `Bearer ${donorToken}`)
        .send({
          foodName: "Fresh Biryani",
          quantity: 25,
          unit: "meals",
          address: "10 Donor Plaza",
          expiresAt: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
          location: { type: "Point", coordinates: [77.215, 28.625] }
        })
        .expect(201);

      const donationId = createdRes.body.donation._id;

      await request(app)
        .put(`/api/donations/${donationId}`)
        .set("Authorization", `Bearer ${donorToken}`)
        .send({
          foodName: "Fresh Veg Biryani",
          quantity: 30,
          unit: "meals",
          address: "10 Donor Plaza",
          expiresAt: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
          location: { type: "Point", coordinates: [77.215, 28.625] }
        })
        .expect(200);

      // NGO finds donation in nearby query with distanceKm
      const nearbyRes = await request(app)
        .get("/api/donations/nearby?maxDistance=10000")
        .set("Authorization", `Bearer ${ngoToken}`)
        .expect(200);
      expect(nearbyRes.body.donations).toHaveLength(1);
      expect(typeof nearbyRes.body.donations[0].distanceKm).toBe("number");

      // Approved NGO reserves food
      const reserveRes = await request(app)
        .post("/api/pickups")
        .set("Authorization", `Bearer ${ngoToken}`)
        .send({ foodId: donationId })
        .expect(201);
      const pickupId = reserveRes.body.pickup._id;
      expect((await FoodDonation.findById(donationId)).status).toBe("Reserved");

      // Admin assigns volunteer
      await request(app)
        .patch(`/api/admin/pickups/${pickupId}/assign`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ volunteerId: volLogin.body.user.id })
        .expect(200);

      // Volunteer accepts, picks up, and delivers
      await request(app)
        .patch(`/api/pickups/${pickupId}/accept`)
        .set("Authorization", `Bearer ${volToken}`)
        .expect(200);

      await request(app)
        .patch(`/api/pickups/${pickupId}/pickup`)
        .set("Authorization", `Bearer ${volToken}`)
        .expect(200);
      expect((await FoodDonation.findById(donationId)).status).toBe("Collected");

      await request(app)
        .patch(`/api/pickups/${pickupId}/deliver`)
        .set("Authorization", `Bearer ${volToken}`)
        .expect(200);
      expect((await FoodDonation.findById(donationId)).status).toBe("Delivered");

      // NGO confirms receipt -> Completed
      const confirmRes = await request(app)
        .patch(`/api/pickups/${pickupId}/confirm`)
        .set("Authorization", `Bearer ${ngoToken}`)
        .expect(200);
      expect(confirmRes.body.pickup.status).toBe("Completed");

      await new Promise((resolve) => setTimeout(resolve, 150));

      expect(ngoEvents.some((e) => e.type === "ngo_approved")).toBe(true);
      expect(donorEvents.some((e) => e.type === "pickup_completed")).toBe(true);
      expect(volEvents.some((e) => e.type === "pickup_assigned")).toBe(true);

      const adminNotifs = await Notification.find({ user: admin._id });
      expect(adminNotifs.length).toBeGreaterThanOrEqual(4);
    } finally {
      ngoSocket.close();
      donorSocket.close();
      volSocket.close();
    }
  });

  test("handles volunteer decline/reassignment, unauthorized volunteer action, NGO cancel, and donor ownership", async () => {
    const { token: donorAToken } = await createUser({
      name: "Donor A",
      email: "d-a@test.com",
      role: "donor"
    });
    const { token: donorBToken } = await createUser({
      name: "Donor B",
      email: "d-b@test.com",
      role: "donor"
    });
    const { token: ngoToken } = await createUser({
      name: "NGO",
      email: "n-a@test.com",
      role: "ngo",
      isApproved: true
    });
    const { user: vol1, token: vol1Token } = await createUser({
      name: "Vol 1",
      email: "v1@test.com",
      role: "volunteer"
    });
    const { user: vol2, token: vol2Token } = await createUser({
      name: "Vol 2",
      email: "v2@test.com",
      role: "volunteer"
    });
    const { token: adminToken } = await createUser({
      name: "Admin",
      email: "adm@test.com",
      role: "admin"
    });

    const donRes = await request(app)
      .post("/api/donations")
      .set("Authorization", `Bearer ${donorAToken}`)
      .send({
        foodName: "Soup Pots",
        quantity: 12,
        unit: "liters",
        address: "1 Soup Rd",
        expiresAt: new Date(Date.now() + 3 * 3600 * 1000).toISOString()
      })
      .expect(201);
    const donationId = donRes.body.donation._id;

    // Donor B cannot cancel Donor A's donation
    await request(app)
      .patch(`/api/donations/${donationId}/cancel`)
      .set("Authorization", `Bearer ${donorBToken}`)
      .expect(403);

    const reqRes = await request(app)
      .post("/api/pickups")
      .set("Authorization", `Bearer ${ngoToken}`)
      .send({ foodId: donationId })
      .expect(201);
    const pickupId = reqRes.body.pickup._id;

    await request(app)
      .patch(`/api/admin/pickups/${pickupId}/assign`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ volunteerId: vol1._id.toString() })
      .expect(200);

    // Volunteer 1 declines -> back to Pending with volunteer: null
    const declineRes = await request(app)
      .patch(`/api/pickups/${pickupId}/decline`)
      .set("Authorization", `Bearer ${vol1Token}`)
      .expect(200);
    expect(declineRes.body.pickup.status).toBe("Pending");
    expect(declineRes.body.pickup.volunteer).toBeNull();

    // Admin reassigns to Volunteer 2; Volunteer 1 cannot accept Volunteer 2's task
    await request(app)
      .patch(`/api/admin/pickups/${pickupId}/assign`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ volunteerId: vol2._id.toString() })
      .expect(200);

    await request(app)
      .patch(`/api/pickups/${pickupId}/accept`)
      .set("Authorization", `Bearer ${vol1Token}`)
      .expect(403);

    // Volunteer 2 accepts, then NGO cancels before Picked Up -> food Available again
    await request(app)
      .patch(`/api/pickups/${pickupId}/accept`)
      .set("Authorization", `Bearer ${vol2Token}`)
      .expect(200);

    await request(app)
      .patch(`/api/pickups/${pickupId}/cancel`)
      .set("Authorization", `Bearer ${ngoToken}`)
      .expect(200);

    expect((await FoodDonation.findById(donationId)).status).toBe("Available");

    // Donor A can cancel the re-listed donation
    await request(app)
      .patch(`/api/donations/${donationId}/cancel`)
      .set("Authorization", `Bearer ${donorAToken}`)
      .expect(200);
    expect((await FoodDonation.findById(donationId)).status).toBe("Cancelled");
  });
});

describe("Phase 7: In-transit expiry flagging, delivery prevention, deduplication, and admin intervention", () => {
  test("flags expired Collected/Picked Up food during sweep, prevents delivery and duplicate notifications, and lets admin resolve", async () => {
    const { user: donor } = await createUser({
      name: "Transit Donor",
      email: "tdonor@test.com",
      role: "donor"
    });
    const { user: ngo } = await createUser({
      name: "Transit NGO",
      email: "tngo@test.com",
      role: "ngo",
      isApproved: true
    });
    const { user: volunteer, token: volToken } = await createUser({
      name: "Transit Volunteer",
      email: "tvol@test.com",
      role: "volunteer"
    });
    const { user: admin, token: adminToken } = await createUser({
      name: "Transit Admin",
      email: "tadmin@test.com",
      role: "admin"
    });

    const pastExpiry = new Date(Date.now() - 10 * 60 * 1000);
    const donation = await FoodDonation.create({
      donor: donor._id,
      foodName: "In-Transit Meals",
      quantity: 10,
      unit: "meals",
      address: "99 Expiry Blvd",
      expiresAt: pastExpiry,
      status: "Collected"
    });

    const pickup = await Pickup.create({
      food: donation._id,
      donor: donor._id,
      ngo: ngo._id,
      volunteer: volunteer._id,
      status: "Picked Up"
    });

    const sweep1 = await sweepExpiredDonations(new Date());
    expect(sweep1.processed).toBe(1);

    const expiredFood = await FoodDonation.findById(donation._id);
    expect(expiredFood.status).toBe("Expired");
    expect(expiredFood.expiryNotified).toBe(true);

    const flaggedPickup = await Pickup.findById(pickup._id);
    expect(flaggedPickup.status).toBe("Picked Up");
    expect(flaggedPickup.requiresAdminIntervention).toBe(true);
    expect(flaggedPickup.interventionReason).toMatch(/expired in transit/i);

    // Affected users notified once
    for (const userId of [donor._id, ngo._id, volunteer._id, admin._id]) {
      const notifs = await Notification.find({
        user: userId,
        relatedDonation: donation._id
      });
      expect(notifs).toHaveLength(1);
      expect(notifs[0].type).toBe("donation_expired_in_transit");
    }

    // Second sweep and blocked markDelivered must NOT create duplicate notifications
    await sweepExpiredDonations(new Date());
    const deliverRes = await request(app)
      .patch(`/api/pickups/${pickup._id}/deliver`)
      .set("Authorization", `Bearer ${volToken}`)
      .expect(400);
    expect(deliverRes.body.message).toMatch(/flagged for admin intervention/i);
    expect((await Pickup.findById(pickup._id)).status).toBe("Picked Up");
    expect((await FoodDonation.findById(donation._id)).status).toBe("Expired");

    for (const userId of [donor._id, ngo._id, volunteer._id, admin._id]) {
      const notifs = await Notification.find({
        user: userId,
        relatedDonation: donation._id
      });
      expect(notifs).toHaveLength(1);
    }

    // Non-admin cannot resolve expired pickup
    await request(app)
      .patch(`/api/admin/pickups/${pickup._id}/resolve-expired`)
      .set("Authorization", `Bearer ${volToken}`)
      .expect(403);

    // Admin closes flagged expired in-transit pickup
    const resolveRes = await request(app)
      .patch(`/api/admin/pickups/${pickup._id}/resolve-expired`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(resolveRes.body.pickup.status).toBe("Cancelled");
    expect(resolveRes.body.pickup.requiresAdminIntervention).toBe(false);
    expect(resolveRes.body.pickup.cancellationReason).toMatch(/admin intervention/i);
  });

  test("blocks markDelivered inline when Collected food expired before sweep and blocks confirmNgoReceipt on expired Delivered food", async () => {
    const { user: donor } = await createUser({
      name: "Inline Donor",
      email: "idonor@test.com",
      role: "donor"
    });
    const { user: ngo, token: ngoToken } = await createUser({
      name: "Inline NGO",
      email: "ingo@test.com",
      role: "ngo",
      isApproved: true
    });
    const { user: volunteer, token: volToken } = await createUser({
      name: "Inline Vol",
      email: "ivol@test.com",
      role: "volunteer"
    });

    const pastExpiry = new Date(Date.now() - 5 * 60 * 1000);
    const inTransitDonation = await FoodDonation.create({
      donor: donor._id,
      foodName: "Spoiled Curry",
      quantity: 5,
      unit: "bowls",
      address: "1 Curry Ln",
      expiresAt: pastExpiry,
      status: "Collected"
    });
    const inTransitPickup = await Pickup.create({
      food: inTransitDonation._id,
      donor: donor._id,
      ngo: ngo._id,
      volunteer: volunteer._id,
      status: "Picked Up"
    });

    await request(app)
      .patch(`/api/pickups/${inTransitPickup._id}/deliver`)
      .set("Authorization", `Bearer ${volToken}`)
      .expect(400);

    expect((await FoodDonation.findById(inTransitDonation._id)).status).toBe(
      "Expired"
    );
    const afterInline = await Pickup.findById(inTransitPickup._id);
    expect(afterInline.status).toBe("Picked Up");
    expect(afterInline.requiresAdminIntervention).toBe(true);

    // Delivered pickup whose food is expired cannot be confirmed Completed
    const deliveredExpiredFood = await FoodDonation.create({
      donor: donor._id,
      foodName: "Late Confirm Salad",
      quantity: 4,
      unit: "trays",
      address: "2 Salad Ln",
      expiresAt: pastExpiry,
      status: "Delivered"
    });
    const deliveredPickup = await Pickup.create({
      food: deliveredExpiredFood._id,
      donor: donor._id,
      ngo: ngo._id,
      volunteer: volunteer._id,
      status: "Delivered"
    });

    await request(app)
      .patch(`/api/pickups/${deliveredPickup._id}/confirm`)
      .set("Authorization", `Bearer ${ngoToken}`)
      .expect(400);

    expect((await Pickup.findById(deliveredPickup._id)).status).toBe("Delivered");
    expect(
      (await Pickup.findById(deliveredPickup._id)).requiresAdminIntervention
    ).toBe(true);
    expect((await FoodDonation.findById(deliveredExpiredFood._id)).status).toBe(
      "Expired"
    );
  });
});
