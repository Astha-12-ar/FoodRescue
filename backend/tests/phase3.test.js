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

async function createUser({
  name,
  email,
  role,
  phone = "",
  address = "",
  isApproved = true,
  location
}) {
  const passwordHash = await bcrypt.hash("password123", 4);
  const user = await User.create({
    name,
    email,
    passwordHash,
    role,
    phone,
    address,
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

async function createDonation(donorId, location) {
  return FoodDonation.create({
    donor: donorId,
    foodName: "Fresh Meals",
    quantity: 12,
    unit: "meals",
    address: "10 Donor Rd",
    expiresAt: new Date(Date.now() + 3600 * 1000),
    status: "Reserved",
    ...(location ? { location } : {})
  });
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri(), { dbName: "foodrescue_phase3_test" });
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

describe("Phase 3: Pickup query NGO location exposure & access control", () => {
  test("volunteer gets ngo.location only on assigned pickups and never receives ngo.email", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor",
      phone: "111",
      address: "Donor St"
    });
    const { user: ngoA } = await createUser({
      name: "NGO Alpha",
      email: "ngoa@test.com",
      role: "ngo",
      phone: "222",
      address: "Alpha Ave",
      isApproved: true,
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
    });
    const { user: ngoB } = await createUser({
      name: "NGO Beta",
      email: "ngob@test.com",
      role: "ngo",
      phone: "333",
      address: "Beta Blvd",
      isApproved: true,
      location: { type: "Point", coordinates: [-73.9857, 40.7484] }
    });
    const { user: volA, token: volAToken } = await createUser({
      name: "Volunteer A",
      email: "vola@test.com",
      role: "volunteer"
    });
    const { user: volB } = await createUser({
      name: "Volunteer B",
      email: "volb@test.com",
      role: "volunteer"
    });

    const foodA = await createDonation(donor._id, {
      type: "Point",
      coordinates: [77.22, 28.63]
    });
    const foodB = await createDonation(donor._id, {
      type: "Point",
      coordinates: [-73.99, 40.75]
    });
    const foodC = await createDonation(donor._id);

    const pickupA = await Pickup.create({
      food: foodA._id,
      donor: donor._id,
      ngo: ngoA._id,
      volunteer: volA._id,
      status: "Assigned"
    });
    const pickupB = await Pickup.create({
      food: foodB._id,
      donor: donor._id,
      ngo: ngoB._id,
      volunteer: volB._id,
      status: "Assigned"
    });
    const pickupC = await Pickup.create({
      food: foodC._id,
      donor: donor._id,
      ngo: ngoB._id,
      volunteer: null,
      status: "Pending"
    });

    // Volunteer A only sees pickupA with ngo name, phone, address, location (no email)
    const listRes = await request(app)
      .get("/api/pickups/volunteer")
      .set("Authorization", `Bearer ${volAToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.pickups).toHaveLength(1);
    expect(listRes.body.pickups[0]._id).toBe(pickupA._id.toString());
    expect(listRes.body.pickups[0].ngo).toEqual({
      _id: ngoA._id.toString(),
      name: "NGO Alpha",
      phone: "222",
      address: "Alpha Ave",
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
    });
    expect(listRes.body.pickups[0].ngo.email).toBeUndefined();
    expect(listRes.body.pickups[0].ngo.isApproved).toBeUndefined();
    expect(listRes.body.pickups[0].ngo.passwordHash).toBeUndefined();

    // Volunteer A cannot accept Volunteer B's or unassigned pickups
    const otherAccept = await request(app)
      .patch(`/api/pickups/${pickupB._id}/accept`)
      .set("Authorization", `Bearer ${volAToken}`);
    expect(otherAccept.status).toBe(403);

    const unassignedAccept = await request(app)
      .patch(`/api/pickups/${pickupC._id}/accept`)
      .set("Authorization", `Bearer ${volAToken}`);
    expect(unassignedAccept.status).toBe(403);

    // Accept -> Picked Up -> Delivered keep ngo.location and omit ngo.email
    const acceptRes = await request(app)
      .patch(`/api/pickups/${pickupA._id}/accept`)
      .set("Authorization", `Bearer ${volAToken}`);
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.pickup.ngo.location.coordinates).toEqual([77.2167, 28.6315]);
    expect(acceptRes.body.pickup.ngo.email).toBeUndefined();

    const pickupRes = await request(app)
      .patch(`/api/pickups/${pickupA._id}/pickup`)
      .set("Authorization", `Bearer ${volAToken}`);
    expect(pickupRes.status).toBe(200);
    expect(pickupRes.body.pickup.ngo.location.coordinates).toEqual([77.2167, 28.6315]);
    expect(pickupRes.body.pickup.ngo.email).toBeUndefined();

    const deliverRes = await request(app)
      .patch(`/api/pickups/${pickupA._id}/deliver`)
      .set("Authorization", `Bearer ${volAToken}`);
    expect(deliverRes.status).toBe(200);
    expect(deliverRes.body.pickup.ngo.location.coordinates).toEqual([77.2167, 28.6315]);
    expect(deliverRes.body.pickup.ngo.email).toBeUndefined();
  });

  test("volunteer decline returns minimal status without pickup/NGO/donor details", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { user: ngo } = await createUser({
      name: "NGO Alpha",
      email: "ngoa@test.com",
      role: "ngo",
      phone: "222",
      address: "Alpha Ave",
      isApproved: true,
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
    });
    const { user: volunteer, token: volToken } = await createUser({
      name: "Volunteer",
      email: "vol@test.com",
      role: "volunteer"
    });

    const food = await createDonation(donor._id, {
      type: "Point",
      coordinates: [77.22, 28.63]
    });
    const pickup = await Pickup.create({
      food: food._id,
      donor: donor._id,
      ngo: ngo._id,
      volunteer: volunteer._id,
      status: "Assigned"
    });

    const declineRes = await request(app)
      .patch(`/api/pickups/${pickup._id}/decline`)
      .set("Authorization", `Bearer ${volToken}`);
    expect(declineRes.status).toBe(200);
    expect(declineRes.body.pickup).toEqual({
      _id: pickup._id.toString(),
      status: "Pending",
      volunteer: null
    });
    expect(declineRes.body.pickup.ngo).toBeUndefined();
    expect(declineRes.body.pickup.donor).toBeUndefined();
    expect(declineRes.body.pickup.food).toBeUndefined();

    const listAfterDecline = await request(app)
      .get("/api/pickups/volunteer")
      .set("Authorization", `Bearer ${volToken}`);
    expect(listAfterDecline.status).toBe(200);
    expect(listAfterDecline.body.pickups).toHaveLength(0);
  });

  test("admin pickup endpoints return ngo location along with all existing NGO fields", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { user: ngo } = await createUser({
      name: "NGO Alpha",
      email: "ngoa@test.com",
      role: "ngo",
      phone: "222",
      address: "Alpha Ave",
      isApproved: true,
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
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

    const food1 = await createDonation(donor._id);
    const food2 = await createDonation(donor._id);

    const pendingPickup = await Pickup.create({
      food: food1._id,
      donor: donor._id,
      ngo: ngo._id,
      status: "Pending"
    });
    const rejectablePickup = await Pickup.create({
      food: food2._id,
      donor: donor._id,
      ngo: ngo._id,
      status: "Pending"
    });

    const allRes = await request(app)
      .get("/api/admin/pickups")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(allRes.status).toBe(200);
    expect(allRes.body.pickups[0].ngo).toEqual({
      _id: ngo._id.toString(),
      name: "NGO Alpha",
      email: "ngoa@test.com",
      phone: "222",
      address: "Alpha Ave",
      isApproved: true,
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
    });

    const assignRes = await request(app)
      .patch(`/api/admin/pickups/${pendingPickup._id}/assign`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ volunteerId: volunteer._id.toString() });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.pickup.ngo.location.coordinates).toEqual([77.2167, 28.6315]);
    expect(assignRes.body.pickup.ngo.email).toBe("ngoa@test.com");

    const rejectRes = await request(app)
      .patch(`/api/admin/pickups/${rejectablePickup._id}/reject`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.pickup.ngo.location.coordinates).toEqual([77.2167, 28.6315]);
    expect(rejectRes.body.pickup.ngo.isApproved).toBe(true);
  });

  test("an NGO and a donor never receive another NGO's location through pickup endpoints", async () => {
    const { user: donor, token: donorToken } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { user: ngoA, token: ngoAToken } = await createUser({
      name: "NGO A",
      email: "ngoa@test.com",
      role: "ngo",
      isApproved: true,
      location: { type: "Point", coordinates: [77.2167, 28.6315] }
    });
    const { user: ngoB } = await createUser({
      name: "NGO B",
      email: "ngob@test.com",
      role: "ngo",
      isApproved: true,
      location: { type: "Point", coordinates: [-73.9857, 40.7484] }
    });

    const foodA = await createDonation(donor._id);
    const foodB = await createDonation(donor._id);

    await Pickup.create({
      food: foodA._id,
      donor: donor._id,
      ngo: ngoA._id,
      status: "Pending"
    });
    const pickupB = await Pickup.create({
      food: foodB._id,
      donor: donor._id,
      ngo: ngoB._id,
      status: "Pending"
    });

    const ngoAList = await request(app)
      .get("/api/pickups/ngo")
      .set("Authorization", `Bearer ${ngoAToken}`);
    expect(ngoAList.status).toBe(200);
    expect(ngoAList.body.pickups).toHaveLength(1);
    expect(ngoAList.body.pickups[0].ngo._id).toBe(ngoA._id.toString());
    expect(ngoAList.body.pickups[0].ngo.location).toBeUndefined();

    const ngoACancelB = await request(app)
      .patch(`/api/pickups/${pickupB._id}/cancel`)
      .set("Authorization", `Bearer ${ngoAToken}`);
    expect(ngoACancelB.status).toBe(403);

    const donorHitsNgoPickups = await request(app)
      .get("/api/pickups/ngo")
      .set("Authorization", `Bearer ${donorToken}`);
    expect(donorHitsNgoPickups.status).toBe(403);

    const donorHitsVolunteerPickups = await request(app)
      .get("/api/pickups/volunteer")
      .set("Authorization", `Bearer ${donorToken}`);
    expect(donorHitsVolunteerPickups.status).toBe(403);

    const donorHitsAdminPickups = await request(app)
      .get("/api/admin/pickups")
      .set("Authorization", `Bearer ${donorToken}`);
    expect(donorHitsAdminPickups.status).toBe(403);
  });
});

describe("Phase 3: GeoJSON [lng, lat] to Leaflet [lat, lng] helper", () => {
  test("geoJsonToLatLng converts [longitude, latitude] to [latitude, longitude] and rejects invalid inputs", async () => {
    const { geoJsonToLatLng } = await import(
      "../../frontend/src/utils/locationHelpers.js"
    );

    expect(
      geoJsonToLatLng({ type: "Point", coordinates: [77.2167, 28.6315] })
    ).toEqual([28.6315, 77.2167]);
    expect(
      geoJsonToLatLng({ type: "Point", coordinates: [-73.9857, 40.7484] })
    ).toEqual([40.7484, -73.9857]);

    expect(geoJsonToLatLng(null)).toBeNull();
    expect(geoJsonToLatLng(undefined)).toBeNull();
    expect(geoJsonToLatLng({ type: "Point", coordinates: [] })).toBeNull();
    expect(geoJsonToLatLng({ type: "Point", coordinates: [200, 10] })).toBeNull();
    expect(geoJsonToLatLng({ type: "Point", coordinates: [10, 95] })).toBeNull();
    expect(geoJsonToLatLng({ type: "Point", coordinates: ["77.2", "28.6"] })).toBeNull();
  });
});
