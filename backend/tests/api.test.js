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

async function createDonation(donorId, expiresOffsetMs = 60 * 60 * 1000) {
  return FoodDonation.create({
    donor: donorId,
    foodName: "Cooked Rice",
    quantity: 10,
    unit: "kg",
    address: "123 Main St",
    expiresAt: new Date(Date.now() + expiresOffsetMs),
    status: "Available"
  });
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri(), { dbName: "foodrescue_test" });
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

describe("Auth guards", () => {
  test("rejects requests without a token with 401", async () => {
    const res1 = await request(app).get("/api/auth/me");
    const res2 = await request(app).post("/api/donations").send({});
    const res3 = await request(app).get("/api/admin/ngos");

    expect(res1.status).toBe(401);
    expect(res2.status).toBe(401);
    expect(res3.status).toBe(401);
  });

  test("rejects invalid token with 401", async () => {
    const res = await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Bearer invalid.token.value");

    expect(res.status).toBe(401);
  });

  test("rejects wrong role and unapproved NGO with 403", async () => {
    const { token: donorToken } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { token: pendingNgoToken } = await createUser({
      name: "Pending NGO",
      email: "pending-ngo@test.com",
      role: "ngo",
      isApproved: false
    });
    const { token: approvedNgoToken } = await createUser({
      name: "Approved NGO",
      email: "approved-ngo@test.com",
      role: "ngo",
      isApproved: true
    });

    const donorHitsAdmin = await request(app)
      .get("/api/admin/ngos")
      .set("Authorization", `Bearer ${donorToken}`);
    expect(donorHitsAdmin.status).toBe(403);

    const donorHitsVolunteer = await request(app)
      .get("/api/pickups/volunteer")
      .set("Authorization", `Bearer ${donorToken}`);
    expect(donorHitsVolunteer.status).toBe(403);

    const ngoHitsDonor = await request(app)
      .post("/api/donations")
      .set("Authorization", `Bearer ${approvedNgoToken}`)
      .send({ foodName: "Bread" });
    expect(ngoHitsDonor.status).toBe(403);

    const pendingNgoAvailable = await request(app)
      .get("/api/donations/available")
      .set("Authorization", `Bearer ${pendingNgoToken}`);
    expect(pendingNgoAvailable.status).toBe(403);
    expect(pendingNgoAvailable.body.message).toMatch(/pending admin approval/i);
  });
});

describe("Atomic food reservation concurrency", () => {
  test("two simultaneous pickup requests on the same donation allow only one winner", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { token: ngo1Token } = await createUser({
      name: "NGO 1",
      email: "ngo1@test.com",
      role: "ngo",
      isApproved: true
    });
    const { token: ngo2Token } = await createUser({
      name: "NGO 2",
      email: "ngo2@test.com",
      role: "ngo",
      isApproved: true
    });

    const donation = await createDonation(donor._id);

    const [res1, res2] = await Promise.all([
      request(app)
        .post("/api/pickups")
        .set("Authorization", `Bearer ${ngo1Token}`)
        .send({ foodId: donation._id.toString() }),
      request(app)
        .post("/api/pickups")
        .set("Authorization", `Bearer ${ngo2Token}`)
        .send({ foodId: donation._id.toString() })
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const pickups = await Pickup.find({ food: donation._id });
    expect(pickups).toHaveLength(1);

    const updatedDonation = await FoodDonation.findById(donation._id);
    expect(updatedDonation.status).toBe("Reserved");
  });
});

describe("Pickup and donation status transitions", () => {
  test("supports full delivery lifecycle and rejects invalid transitions", async () => {
    const { token: donorToken } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { token: ngoToken } = await createUser({
      name: "NGO",
      email: "ngo@test.com",
      role: "ngo",
      isApproved: true
    });
    const { user: volunteer, token: volunteerToken } = await createUser({
      name: "Volunteer",
      email: "vol@test.com",
      role: "volunteer"
    });
    const { token: adminToken } = await createUser({
      name: "Admin",
      email: "admin@test.com",
      role: "admin"
    });

    const createRes = await request(app)
      .post("/api/donations")
      .set("Authorization", `Bearer ${donorToken}`)
      .send({
        foodName: "Vegetable Soup",
        quantity: 20,
        unit: "meals",
        address: "42 Oak Ave",
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString()
      });
    expect(createRes.status).toBe(201);
    const donationId = createRes.body.donation._id;

    const reqRes = await request(app)
      .post("/api/pickups")
      .set("Authorization", `Bearer ${ngoToken}`)
      .send({ foodId: donationId });
    expect(reqRes.status).toBe(201);
    const pickupId = reqRes.body.pickup._id;
    expect(reqRes.body.pickup.status).toBe("Pending");

    const assignRes = await request(app)
      .patch(`/api/admin/pickups/${pickupId}/assign`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ volunteerId: volunteer._id.toString() });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.pickup.status).toBe("Assigned");

    // Cannot skip Accepted -> Picked Up
    const badPickupRes = await request(app)
      .patch(`/api/pickups/${pickupId}/pickup`)
      .set("Authorization", `Bearer ${volunteerToken}`);
    expect(badPickupRes.status).toBe(400);

    const acceptRes = await request(app)
      .patch(`/api/pickups/${pickupId}/accept`)
      .set("Authorization", `Bearer ${volunteerToken}`);
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.pickup.status).toBe("Accepted");

    const pickedUpRes = await request(app)
      .patch(`/api/pickups/${pickupId}/pickup`)
      .set("Authorization", `Bearer ${volunteerToken}`);
    expect(pickedUpRes.status).toBe(200);
    expect(pickedUpRes.body.pickup.status).toBe("Picked Up");
    expect((await FoodDonation.findById(donationId)).status).toBe("Collected");

    // NGO cannot cancel after Picked Up
    const badCancelRes = await request(app)
      .patch(`/api/pickups/${pickupId}/cancel`)
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(badCancelRes.status).toBe(400);

    const deliverRes = await request(app)
      .patch(`/api/pickups/${pickupId}/deliver`)
      .set("Authorization", `Bearer ${volunteerToken}`);
    expect(deliverRes.status).toBe(200);
    expect(deliverRes.body.pickup.status).toBe("Delivered");
    expect((await FoodDonation.findById(donationId)).status).toBe("Delivered");

    const confirmRes = await request(app)
      .patch(`/api/pickups/${pickupId}/confirm`)
      .set("Authorization", `Bearer ${ngoToken}`);
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.pickup.status).toBe("Completed");
  });

  test("auto-cancels Pending pickup with reason when food expires before assignVolunteer", async () => {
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
    const { user: volunteer } = await createUser({
      name: "Volunteer",
      email: "vol@test.com",
      role: "volunteer"
    });
    const { token: adminToken } = await createUser({
      name: "Admin",
      email: "admin@test.com",
      role: "admin"
    });

    const donation = await createDonation(donor._id, -60 * 1000);
    donation.status = "Reserved";
    await donation.save();

    const pickup = await Pickup.create({
      food: donation._id,
      donor: donor._id,
      ngo: ngo._id,
      status: "Pending"
    });

    const res = await request(app)
      .patch(`/api/admin/pickups/${pickup._id}/assign`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ volunteerId: volunteer._id.toString() });

    expect(res.status).toBe(400);
    expect((await FoodDonation.findById(donation._id)).status).toBe("Expired");
    const updatedPickup = await Pickup.findById(pickup._id);
    expect(updatedPickup.status).toBe("Cancelled");
    expect(updatedPickup.cancellationReason).toBe("Food expired");
  });

  test("auto-cancels Assigned pickup with reason when food expires before acceptVolunteerTask", async () => {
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
    const { user: volunteer, token: volunteerToken } = await createUser({
      name: "Volunteer",
      email: "vol@test.com",
      role: "volunteer"
    });

    const donation = await createDonation(donor._id, -60 * 1000);
    donation.status = "Reserved";
    await donation.save();

    const pickup = await Pickup.create({
      food: donation._id,
      donor: donor._id,
      ngo: ngo._id,
      volunteer: volunteer._id,
      status: "Assigned"
    });

    const res = await request(app)
      .patch(`/api/pickups/${pickup._id}/accept`)
      .set("Authorization", `Bearer ${volunteerToken}`);

    expect(res.status).toBe(400);
    expect((await FoodDonation.findById(donation._id)).status).toBe("Expired");
    const updatedPickup = await Pickup.findById(pickup._id);
    expect(updatedPickup.status).toBe("Cancelled");
    expect(updatedPickup.cancellationReason).toBe("Food expired");
  });

  test("auto-cancels Accepted pickup with reason when food expires before markPickedUp", async () => {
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
    const { user: volunteer, token: volunteerToken } = await createUser({
      name: "Volunteer",
      email: "vol@test.com",
      role: "volunteer"
    });

    const donation = await createDonation(donor._id, -60 * 1000);
    donation.status = "Reserved";
    await donation.save();

    const pickup = await Pickup.create({
      food: donation._id,
      donor: donor._id,
      ngo: ngo._id,
      volunteer: volunteer._id,
      status: "Accepted"
    });

    const res = await request(app)
      .patch(`/api/pickups/${pickup._id}/pickup`)
      .set("Authorization", `Bearer ${volunteerToken}`);

    expect(res.status).toBe(400);
    expect((await FoodDonation.findById(donation._id)).status).toBe("Expired");
    const updatedPickup = await Pickup.findById(pickup._id);
    expect(updatedPickup.status).toBe("Cancelled");
    expect(updatedPickup.cancellationReason).toBe("Food expired");
  });
});
