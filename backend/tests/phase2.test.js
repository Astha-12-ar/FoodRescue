process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-for-jest";

const request = require("supertest");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../server");
const User = require("../models/User");
const FoodDonation = require("../models/FoodDonation");
const Pickup = require("../models/Pickup");

let mongoServer;

async function createUser({ name, email, role, isApproved = true, location }) {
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

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri(), { dbName: "foodrescue_phase2_test" });
  await Promise.all([User.init(), FoodDonation.init(), Pickup.init()]);
}, 180000);

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    FoodDonation.deleteMany({}),
    Pickup.deleteMany({})
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

describe("Phase 2: GeoJSON location validation & old-document compatibility", () => {
  test("accepts valid [longitude, latitude] and works without location on User and FoodDonation", async () => {
    const regNoLoc = await request(app).post("/api/auth/register").send({
      name: "Plain Donor",
      email: "plain@test.com",
      password: "password123",
      role: "donor"
    });
    expect(regNoLoc.status).toBe(201);

    const regWithLoc = await request(app)
      .post("/api/auth/register")
      .send({
        name: "Geo NGO",
        email: "geo-ngo@test.com",
        password: "password123",
        role: "ngo",
        location: { type: "Point", coordinates: [-73.9857, 40.7484] }
      });
    expect(regWithLoc.status).toBe(201);

    const geoUser = await User.findOne({ email: "geo-ngo@test.com" });
    expect(geoUser.location.type).toBe("Point");
    expect(geoUser.location.coordinates).toEqual([-73.9857, 40.7484]);

    const plainUser = await User.findOne({ email: "plain@test.com" });
    expect(plainUser.location).toBeUndefined();

    const { token: donorToken } = await createUser({
      name: "Donor 2",
      email: "donor2@test.com",
      role: "donor"
    });

    const donWithoutLoc = await request(app)
      .post("/api/donations")
      .set("Authorization", `Bearer ${donorToken}`)
      .send({
        foodName: "Legacy Bread",
        quantity: 10,
        unit: "loaves",
        address: "1 Old St",
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString()
      });
    expect(donWithoutLoc.status).toBe(201);
    expect(donWithoutLoc.body.donation.location).toBeUndefined();

    const donWithLoc = await request(app)
      .post("/api/donations")
      .set("Authorization", `Bearer ${donorToken}`)
      .send({
        foodName: "Geo Meals",
        quantity: 15,
        unit: "meals",
        address: "2 Geo St",
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
        location: { type: "Point", coordinates: [-73.99, 40.75] }
      });
    expect(donWithLoc.status).toBe(201);
    expect(donWithLoc.body.donation.location.coordinates).toEqual([-73.99, 40.75]);
  });

  test("rejects invalid coordinate ranges, string coordinates, NaN, empty or half-filled arrays", async () => {
    const { token: donorToken } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });

    const invalidLocations = [
      { type: "Point", coordinates: [181, 40] },
      { type: "Point", coordinates: [-181, 40] },
      { type: "Point", coordinates: [10, 91] },
      { type: "Point", coordinates: [10, -91] },
      { type: "Point", coordinates: ["-73.9", "40.7"] },
      { type: "Point", coordinates: [] },
      { type: "Point", coordinates: [10] },
      { type: "Polygon", coordinates: [-73.9, 40.7] },
      "not-an-object"
    ];

    for (const badLocation of invalidLocations) {
      const res = await request(app)
        .post("/api/donations")
        .set("Authorization", `Bearer ${donorToken}`)
        .send({
          foodName: "Bad Geo Food",
          quantity: 5,
          unit: "kg",
          address: "1 Test St",
          expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
          location: badLocation
        });
      expect(res.status).toBe(400);
    }

    const badUserLoc = await request(app)
      .patch("/api/auth/me/location")
      .set("Authorization", `Bearer ${donorToken}`)
      .send({ location: { type: "Point", coordinates: [200, 10] } });
    expect(badUserLoc.status).toBe(400);
  });

  test("allows authenticated user to update and clear their own location", async () => {
    const { token: ngoToken } = await createUser({
      name: "NGO",
      email: "ngo@test.com",
      role: "ngo",
      isApproved: true
    });

    const setRes = await request(app)
      .patch("/api/auth/me/location")
      .set("Authorization", `Bearer ${ngoToken}`)
      .send({ location: { type: "Point", coordinates: [77.209, 28.6139] } });
    expect(setRes.status).toBe(200);
    expect(setRes.body.user.location.coordinates).toEqual([77.209, 28.6139]);

    const clearRes = await request(app)
      .patch("/api/auth/me/location")
      .set("Authorization", `Bearer ${ngoToken}`)
      .send({ location: null });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.user.location).toBeNull();
  });

  test("enforces ownership: cannot overwrite another user's profile location or donation location", async () => {
    const { user: donorA, token: donorAToken } = await createUser({
      name: "Donor A",
      email: "donora@test.com",
      role: "donor"
    });
    const { user: donorB, token: donorBToken } = await createUser({
      name: "Donor B",
      email: "donorb@test.com",
      role: "donor"
    });

    // Passing another userId in body only updates caller (req.user.id), never donorA
    const selfUpdate = await request(app)
      .patch("/api/auth/me/location")
      .set("Authorization", `Bearer ${donorBToken}`)
      .send({
        userId: donorA._id.toString(),
        location: { type: "Point", coordinates: [77.2, 28.6] }
      });
    expect(selfUpdate.status).toBe(200);
    expect((await User.findById(donorA._id)).location).toBeUndefined();
    expect((await User.findById(donorB._id)).location.coordinates).toEqual([77.2, 28.6]);

    const donation = await FoodDonation.create({
      donor: donorA._id,
      foodName: "Owner Food",
      quantity: 5,
      unit: "kg",
      address: "10 Owner Ave",
      expiresAt: new Date(Date.now() + 3600 * 1000),
      status: "Available",
      location: { type: "Point", coordinates: [77.21, 28.61] }
    });

    const otherEdit = await request(app)
      .put(`/api/donations/${donation._id}`)
      .set("Authorization", `Bearer ${donorBToken}`)
      .send({
        foodName: "Hijacked",
        quantity: 5,
        unit: "kg",
        address: "10 Owner Ave",
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
        location: { type: "Point", coordinates: [10, 20] }
      });
    expect(otherEdit.status).toBe(403);
    expect((await FoodDonation.findById(donation._id)).location.coordinates).toEqual([
      77.21,
      28.61
    ]);

    const clearDonationLoc = await request(app)
      .put(`/api/donations/${donation._id}`)
      .set("Authorization", `Bearer ${donorAToken}`)
      .send({
        foodName: "Owner Food",
        quantity: 5,
        unit: "kg",
        address: "10 Owner Ave",
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
        location: null
      });
    expect(clearDonationLoc.status).toBe(200);
    expect((await FoodDonation.findById(donation._id)).location).toBeUndefined();
  });
});

describe("Phase 2: Nearby matching endpoint (/api/donations/nearby)", () => {
  test("rejects unauthenticated, non-NGO, and unapproved NGO requests", async () => {
    const { token: donorToken } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { token: pendingNgoToken } = await createUser({
      name: "Pending NGO",
      email: "pending@test.com",
      role: "ngo",
      isApproved: false
    });

    const unauth = await request(app).get("/api/donations/nearby");
    expect(unauth.status).toBe(401);

    const wrongRole = await request(app)
      .get("/api/donations/nearby")
      .set("Authorization", `Bearer ${donorToken}`);
    expect(wrongRole.status).toBe(403);

    const unapproved = await request(app)
      .get("/api/donations/nearby")
      .set("Authorization", `Bearer ${pendingNgoToken}`);
    expect(unapproved.status).toBe(403);
    expect(unapproved.body.message).toMatch(/pending admin approval/i);
  });

  test("filters by distance, excludes expired/non-Available and missing-location donations, and sorts by combined score", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor",
      location: { type: "Point", coordinates: [77.2, 28.6] }
    });
    // NGO at Connaught Place, New Delhi: [77.2167, 28.6315]
    const { token: ngoToken } = await createUser({
      name: "Delhi NGO",
      email: "delhi-ngo@test.com",
      role: "ngo",
      isApproved: true,
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
    });

    const sameExpiry = new Date(Date.now() + 6 * 60 * 60 * 1000);
    const pastExpiry = new Date(Date.now() - 10 * 60 * 1000);

    await FoodDonation.create([
      {
        donor: donor._id,
        foodName: "Very Close Meal (~1 km)",
        quantity: 10,
        unit: "meals",
        address: "Near CP",
        expiresAt: sameExpiry,
        status: "Available",
        location: { type: "Point", coordinates: [77.225, 28.635] }
      },
      {
        donor: donor._id,
        foodName: "Mid Range Meal (~5 km)",
        quantity: 10,
        unit: "meals",
        address: "Mid Delhi",
        expiresAt: sameExpiry,
        status: "Available",
        location: { type: "Point", coordinates: [77.265, 28.65] }
      },
      {
        donor: donor._id,
        foodName: "Too Far Meal (~25 km)",
        quantity: 50,
        unit: "meals",
        address: "Far Out",
        expiresAt: sameExpiry,
        status: "Available",
        location: { type: "Point", coordinates: [77.45, 28.72] }
      },
      {
        donor: donor._id,
        foodName: "Expired Close Meal",
        quantity: 10,
        unit: "meals",
        address: "Near CP",
        expiresAt: pastExpiry,
        status: "Available",
        location: { type: "Point", coordinates: [77.217, 28.632] }
      },
      {
        donor: donor._id,
        foodName: "Reserved Close Meal",
        quantity: 10,
        unit: "meals",
        address: "Near CP",
        expiresAt: sameExpiry,
        status: "Reserved",
        location: { type: "Point", coordinates: [77.217, 28.632] }
      },
      {
        donor: donor._id,
        foodName: "No Location Meal",
        quantity: 10,
        unit: "meals",
        address: "Unknown coords",
        expiresAt: sameExpiry,
        status: "Available"
      }
    ]);

    const res = await request(app)
      .get("/api/donations/nearby?maxDistance=10000")
      .set("Authorization", `Bearer ${ngoToken}`);

    expect(res.status).toBe(200);
    expect(res.body.meta.hasNgoLocation).toBe(true);
    expect(res.body.donations).toHaveLength(2);
    expect(res.body.donations.map((d) => d.foodName)).toEqual([
      "Very Close Meal (~1 km)",
      "Mid Range Meal (~5 km)"
    ]);
    expect(typeof res.body.donations[0].distanceKm).toBe("number");
    expect(res.body.donations[0].distanceKm).toBeLessThan(
      res.body.donations[1].distanceKm
    );
    expect(res.body.donations[0].priorityLevel).toBeDefined();
    // Privacy: donor's personal location/email should not leak in nearby donor field
    expect(res.body.donations[0].donor.location).toBeUndefined();
    expect(res.body.donations[0].donor.email).toBeUndefined();
  });

  test("falls back to priority-only ordering when NGO has no location", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { token: ngoToken } = await createUser({
      name: "No-Loc NGO",
      email: "noloc-ngo@test.com",
      role: "ngo",
      isApproved: true
    });

    const now = Date.now();
    await FoodDonation.create([
      {
        donor: donor._id,
        foodName: "Later With Coords",
        quantity: 5,
        unit: "meals",
        address: "1 St",
        expiresAt: new Date(now + 24 * 60 * 60 * 1000),
        status: "Available",
        location: { type: "Point", coordinates: [77.21, 28.63] }
      },
      {
        donor: donor._id,
        foodName: "Urgent Without Coords",
        quantity: 10,
        unit: "meals",
        address: "2 St",
        expiresAt: new Date(now + 60 * 60 * 1000),
        status: "Available"
      }
    ]);

    const res = await request(app)
      .get("/api/donations/nearby")
      .set("Authorization", `Bearer ${ngoToken}`);

    expect(res.status).toBe(200);
    expect(res.body.meta.hasNgoLocation).toBe(false);
    expect(res.body.donations).toHaveLength(2);
    expect(res.body.donations[0].foodName).toBe("Urgent Without Coords");
    expect(res.body.donations[0].distanceKm).toBeNull();
    expect(res.body.donations[1].distanceKm).toBeNull();
  });

  test("rejects non-numeric/object query params and caps maxDistance and limit", async () => {
    const { token: ngoToken } = await createUser({
      name: "NGO",
      email: "ngo@test.com",
      role: "ngo",
      isApproved: true,
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
    });

    const badString = await request(app)
      .get("/api/donations/nearby?maxDistance=abc")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(badString.status).toBe(400);

    const badNegative = await request(app)
      .get("/api/donations/nearby?limit=-5")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(badNegative.status).toBe(400);

    const arrayInjection = await request(app)
      .get("/api/donations/nearby?maxDistance=1000&maxDistance=2000")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(arrayInjection.status).toBe(400);

    const badQueryCases = [
      "/api/donations/nearby?maxDistance=%205",
      "/api/donations/nearby?maxDistance=%20",
      "/api/donations/nearby?maxDistance=",
      "/api/donations/nearby?limit=%202",
      "/api/donations/nearby?radius=%205",
      "/api/donations/nearby?radius[$gt]=1",
      "/api/donations/nearby?maxDistance[$gt]=1",
      "/api/donations/nearby?limit[$ne]=0"
    ];
    for (const url of badQueryCases) {
      const badRes = await request(app)
        .get(url)
        .set("Authorization", `Bearer ${ngoToken}`);
      expect(badRes.status).toBe(400);
    }

    const capped = await request(app)
      .get("/api/donations/nearby?maxDistance=9999999&limit=500")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(capped.status).toBe(200);
    expect(capped.body.meta.maxDistanceMeters).toBe(100000);
    expect(capped.body.meta.limit).toBe(50);
  });

  test("enforces tight radius boundary (~9.75 km inside vs ~10.31 km outside) and limit", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { token: ngoToken } = await createUser({
      name: "Boundary NGO",
      email: "boundary-ngo@test.com",
      role: "ngo",
      isApproved: true,
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
    });

    const expiry = new Date(Date.now() + 6 * 60 * 60 * 1000);
    await FoodDonation.create([
      {
        donor: donor._id,
        foodName: "Just Inside (~9.75 km)",
        quantity: 5,
        unit: "meals",
        address: "Inside",
        expiresAt: expiry,
        status: "Available",
        location: { type: "Point", coordinates: [77.2167, 28.7195] }
      },
      {
        donor: donor._id,
        foodName: "Closer Inside (~1 km)",
        quantity: 5,
        unit: "meals",
        address: "Close",
        expiresAt: expiry,
        status: "Available",
        location: { type: "Point", coordinates: [77.225, 28.635] }
      },
      {
        donor: donor._id,
        foodName: "Just Outside (~10.31 km)",
        quantity: 50,
        unit: "meals",
        address: "Outside",
        expiresAt: expiry,
        status: "Available",
        location: { type: "Point", coordinates: [77.2167, 28.7245] }
      }
    ]);

    const res = await request(app)
      .get("/api/donations/nearby?maxDistance=10000")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(res.status).toBe(200);
    expect(res.body.donations.map((d) => d.foodName)).toEqual([
      "Closer Inside (~1 km)",
      "Just Inside (~9.75 km)"
    ]);
    expect(res.body.donations[1].distanceKm).toBeGreaterThan(9.5);
    expect(res.body.donations[1].distanceKm).toBeLessThan(10);

    const limited = await request(app)
      .get("/api/donations/nearby?maxDistance=10000&limit=1")
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(limited.status).toBe(200);
    expect(limited.body.donations).toHaveLength(1);
    expect(limited.body.donations[0].foodName).toBe("Closer Inside (~1 km)");
  });

  test("balances distance and urgency in combined matchScore (urgent 3 km beats non-urgent 0.5 km)", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { token: ngoToken } = await createUser({
      name: "Tradeoff NGO",
      email: "tradeoff-ngo@test.com",
      role: "ngo",
      isApproved: true,
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
    });

    const now = Date.now();
    await FoodDonation.create([
      {
        donor: donor._id,
        foodName: "Close Low Urgency (0.5 km, 24h)",
        quantity: 5,
        unit: "meals",
        address: "Very Close",
        expiresAt: new Date(now + 24 * 60 * 60 * 1000),
        status: "Available",
        location: { type: "Point", coordinates: [77.2167, 28.636] }
      },
      {
        donor: donor._id,
        foodName: "Urgent Mid Range (3 km, 30m)",
        quantity: 10,
        unit: "meals",
        address: "3 km away",
        expiresAt: new Date(now + 30 * 60 * 1000),
        status: "Available",
        location: { type: "Point", coordinates: [77.2167, 28.6585] }
      }
    ]);

    const res = await request(app)
      .get("/api/donations/nearby?maxDistance=10000")
      .set("Authorization", `Bearer ${ngoToken}`);

    expect(res.status).toBe(200);
    expect(res.body.donations.map((d) => d.foodName)).toEqual([
      "Urgent Mid Range (3 km, 30m)",
      "Close Low Urgency (0.5 km, 24h)"
    ]);
    expect(res.body.donations[0].matchScore).toBeGreaterThan(
      res.body.donations[1].matchScore
    );
  });
});
