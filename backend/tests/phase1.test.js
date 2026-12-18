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
const {
  DEFAULT_EXPIRY_SWEEP_CRON,
  resolveSweepSchedule,
  sweepExpiredDonations,
  startExpiryScheduler
} = require("../utils/expirySweep");
const { calculatePriority, getPriorityLevel } = require("../utils/priority");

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

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri(), { dbName: "foodrescue_phase1_test" });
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

describe("Phase 1: Expiry sweep scheduler", () => {
  test("expires old Available and Reserved donations and cancels open pickups", async () => {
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

    const pastDate = new Date(Date.now() - 10 * 60 * 1000);

    const expiredAvailable = await FoodDonation.create({
      donor: donor._id,
      foodName: "Old Bread",
      quantity: 5,
      unit: "loaves",
      address: "100 Baker St",
      expiresAt: pastDate,
      status: "Available"
    });

    const expiredReserved = await FoodDonation.create({
      donor: donor._id,
      foodName: "Old Curry",
      quantity: 12,
      unit: "meals",
      address: "200 Spice Rd",
      expiresAt: pastDate,
      status: "Reserved"
    });

    const openPickup = await Pickup.create({
      food: expiredReserved._id,
      donor: donor._id,
      ngo: ngo._id,
      status: "Assigned"
    });

    const result = await sweepExpiredDonations(new Date());
    expect(result.processed).toBe(2);

    const updatedAvailable = await FoodDonation.findById(expiredAvailable._id);
    const updatedReserved = await FoodDonation.findById(expiredReserved._id);
    const updatedPickup = await Pickup.findById(openPickup._id);

    expect(updatedAvailable.status).toBe("Expired");
    expect(updatedReserved.status).toBe("Expired");
    expect(updatedPickup.status).toBe("Cancelled");
    expect(updatedPickup.cancellationReason).toBe("Food expired");
  });

  test("ignores donations that have not expired yet", async () => {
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

    const futureDate = new Date(Date.now() + 2 * 60 * 60 * 1000);

    const freshAvailable = await FoodDonation.create({
      donor: donor._id,
      foodName: "Fresh Salad",
      quantity: 8,
      unit: "bowls",
      address: "50 Green Ave",
      expiresAt: futureDate,
      status: "Available"
    });

    const freshReserved = await FoodDonation.create({
      donor: donor._id,
      foodName: "Fresh Pasta",
      quantity: 15,
      unit: "trays",
      address: "60 Olive Way",
      expiresAt: futureDate,
      status: "Reserved"
    });

    const pickup = await Pickup.create({
      food: freshReserved._id,
      donor: donor._id,
      ngo: ngo._id,
      status: "Pending"
    });

    const result = await sweepExpiredDonations(new Date());
    expect(result.processed).toBe(0);

    expect((await FoodDonation.findById(freshAvailable._id)).status).toBe("Available");
    expect((await FoodDonation.findById(freshReserved._id)).status).toBe("Reserved");
    expect((await Pickup.findById(pickup._id)).status).toBe("Pending");
  });

  test("continues processing remaining expired donations when one donation fails", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const pastDate = new Date(Date.now() - 10 * 60 * 1000);

    const first = await FoodDonation.create({
      donor: donor._id,
      foodName: "Failing Item",
      quantity: 3,
      unit: "kg",
      address: "10 First St",
      expiresAt: pastDate,
      status: "Available"
    });

    const second = await FoodDonation.create({
      donor: donor._id,
      foodName: "Succeeding Item",
      quantity: 4,
      unit: "kg",
      address: "20 Second St",
      expiresAt: pastDate,
      status: "Available"
    });

    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const saveSpy = jest
      .spyOn(FoodDonation.prototype, "save")
      .mockRejectedValueOnce(new Error("Simulated DB write failure"));

    try {
      const result = await sweepExpiredDonations(new Date());
      expect(result).toMatchObject({ skipped: false, processed: 1, failed: 1 });
      expect((await FoodDonation.findById(first._id)).status).toBe("Available");
      expect((await FoodDonation.findById(second._id)).status).toBe("Expired");
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      saveSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  test("overlap lock skips a second concurrent sweep and resets afterwards", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const pastDate = new Date(Date.now() - 10 * 60 * 1000);

    const expired = await FoodDonation.create({
      donor: donor._id,
      foodName: "Overlap Item",
      quantity: 5,
      unit: "meals",
      address: "1 Lock Way",
      expiresAt: pastDate,
      status: "Available"
    });

    let releaseFind;
    const findPending = new Promise((resolve) => {
      releaseFind = resolve;
    });
    const originalFind = FoodDonation.find.bind(FoodDonation);
    const findSpy = jest
      .spyOn(FoodDonation, "find")
      .mockImplementationOnce(async (...args) => {
        await findPending;
        return originalFind(...args);
      });

    let firstRun;
    try {
      firstRun = sweepExpiredDonations(new Date());
      const secondRunResult = await sweepExpiredDonations(new Date());
      expect(secondRunResult).toMatchObject({
        skipped: true,
        processed: 0,
        failed: 0
      });

      releaseFind();
      const firstRunResult = await firstRun;
      expect(firstRunResult).toMatchObject({
        skipped: false,
        processed: 1,
        failed: 0
      });
      expect((await FoodDonation.findById(expired._id)).status).toBe("Expired");

      const thirdRunResult = await sweepExpiredDonations(new Date());
      expect(thirdRunResult).toMatchObject({
        skipped: false,
        processed: 0,
        failed: 0
      });
    } finally {
      releaseFind();
      if (firstRun) {
        await firstRun;
      }
      findSpy.mockRestore();
    }
  });

  test("keeps Picked Up, Delivered, and Completed pickups uncancelled during sweep", async () => {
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
    const pastDate = new Date(Date.now() - 10 * 60 * 1000);

    const donations = await FoodDonation.create([
      {
        donor: donor._id,
        foodName: "Picked Up Meal",
        quantity: 5,
        unit: "meals",
        address: "1 Transit Rd",
        expiresAt: pastDate,
        status: "Reserved"
      },
      {
        donor: donor._id,
        foodName: "Delivered Meal",
        quantity: 5,
        unit: "meals",
        address: "2 Transit Rd",
        expiresAt: pastDate,
        status: "Reserved"
      },
      {
        donor: donor._id,
        foodName: "Completed Meal",
        quantity: 5,
        unit: "meals",
        address: "3 Transit Rd",
        expiresAt: pastDate,
        status: "Reserved"
      }
    ]);

    const pickups = await Pickup.create([
      { food: donations[0]._id, donor: donor._id, ngo: ngo._id, status: "Picked Up" },
      { food: donations[1]._id, donor: donor._id, ngo: ngo._id, status: "Delivered" },
      { food: donations[2]._id, donor: donor._id, ngo: ngo._id, status: "Completed" }
    ]);

    const result = await sweepExpiredDonations(new Date());
    expect(result.processed).toBe(3);

    expect((await Pickup.findById(pickups[0]._id)).status).toBe("Picked Up");
    expect((await Pickup.findById(pickups[1]._id)).status).toBe("Delivered");
    expect((await Pickup.findById(pickups[2]._id)).status).toBe("Completed");
  });

  test("invalid EXPIRY_SWEEP_CRON falls back to default schedule without throwing", () => {
    const prevCron = process.env.EXPIRY_SWEEP_CRON;
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    process.env.EXPIRY_SWEEP_CRON = "invalid cron expression";

    let task;
    try {
      expect(resolveSweepSchedule()).toBe(DEFAULT_EXPIRY_SWEEP_CRON);
      task = startExpiryScheduler();
      expect(task).toBeDefined();
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      if (task && typeof task.stop === "function") {
        task.stop();
      }
      warnSpy.mockRestore();
      if (prevCron === undefined) {
        delete process.env.EXPIRY_SWEEP_CRON;
      } else {
        process.env.EXPIRY_SWEEP_CRON = prevCron;
      }
    }
  });
});

describe("Phase 1: Priority calculation and available donation ordering", () => {
  test("calculatePriority scores sooner-expiring food higher and gives small boost for quantity", () => {
    const now = new Date("2026-12-19T00:00:00.000Z");
    const in1Hour = new Date(now.getTime() + 1 * 60 * 60 * 1000);
    const in10Hours = new Date(now.getTime() + 10 * 60 * 60 * 1000);
    const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const urgentSmall = calculatePriority({ expiresAt: in1Hour, quantity: 2 }, now);
    const laterLarge = calculatePriority({ expiresAt: in10Hours, quantity: 200 }, now);
    const equalExpirySmall = calculatePriority({ expiresAt: in10Hours, quantity: 2 }, now);
    const equalExpiryLarge = calculatePriority({ expiresAt: in10Hours, quantity: 50 }, now);
    const farFuture = calculatePriority({ expiresAt: in24Hours, quantity: 5 }, now);

    expect(urgentSmall).toBeGreaterThan(laterLarge);
    expect(equalExpiryLarge).toBeGreaterThan(equalExpirySmall);
    expect(laterLarge).toBeGreaterThan(farFuture);

    expect(getPriorityLevel(urgentSmall)).toBe("High");
    expect(getPriorityLevel(calculatePriority({ expiresAt: new Date(now.getTime() + 6 * 60 * 60 * 1000), quantity: 5 }, now))).toBe("Medium");
    expect(getPriorityLevel(farFuture)).toBe("Low");
  });

  test("calculatePriority handles edge cases safely and never returns NaN", () => {
    const now = new Date("2026-12-19T00:00:00.000Z");
    const past = new Date(now.getTime() - 30 * 60 * 1000);
    const future = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    expect(calculatePriority(null, now)).toBe(0);
    expect(calculatePriority(undefined, now)).toBe(0);
    expect(calculatePriority({}, now)).toBe(0);
    expect(calculatePriority({ expiresAt: "not-a-date", quantity: 5 }, now)).toBe(0);
    expect(calculatePriority({ expiresAt: future, quantity: "invalid" }, now)).toBe(0);
    expect(calculatePriority({ expiresAt: future, quantity: NaN }, now)).toBe(0);
    expect(calculatePriority({ expiresAt: future, quantity: Infinity }, now)).toBe(0);
    expect(calculatePriority({ expiresAt: future, quantity: 5 }, "bad-now")).toBe(0);

    const zeroQtyScore = calculatePriority({ expiresAt: future, quantity: 0 }, now);
    expect(Number.isFinite(zeroQtyScore)).toBe(true);
    expect(zeroQtyScore).toBeGreaterThan(0);

    const alreadyExpiredScore = calculatePriority({ expiresAt: past, quantity: 5 }, now);
    expect(Number.isFinite(alreadyExpiredScore)).toBe(true);
    expect(alreadyExpiredScore).toBeGreaterThanOrEqual(100);
  });

  test("GET /api/donations/available returns donations sorted by priority with priorityLevel", async () => {
    const { user: donor } = await createUser({
      name: "Donor",
      email: "donor@test.com",
      role: "donor"
    });
    const { token: ngoToken } = await createUser({
      name: "Approved NGO",
      email: "ngo@test.com",
      role: "ngo",
      isApproved: true
    });

    const now = Date.now();
    await FoodDonation.create([
      {
        donor: donor._id,
        foodName: "Later Low Priority",
        quantity: 5,
        unit: "meals",
        address: "1 Low St",
        expiresAt: new Date(now + 30 * 60 * 60 * 1000),
        status: "Available"
      },
      {
        donor: donor._id,
        foodName: "Urgent High Priority",
        quantity: 10,
        unit: "meals",
        address: "2 High St",
        expiresAt: new Date(now + 1 * 60 * 60 * 1000),
        status: "Available"
      },
      {
        donor: donor._id,
        foodName: "Mid Medium Priority",
        quantity: 10,
        unit: "meals",
        address: "3 Mid St",
        expiresAt: new Date(now + 6 * 60 * 60 * 1000),
        status: "Available"
      }
    ]);

    const res = await request(app)
      .get("/api/donations/available")
      .set("Authorization", `Bearer ${ngoToken}`);

    expect(res.status).toBe(200);
    expect(res.body.donations).toHaveLength(3);
    expect(res.body.donations.map((d) => d.foodName)).toEqual([
      "Urgent High Priority",
      "Mid Medium Priority",
      "Later Low Priority"
    ]);
    expect(res.body.donations.map((d) => d.priorityLevel)).toEqual([
      "High",
      "Medium",
      "Low"
    ]);
    expect(res.body.donations[0].priorityScore).toBeGreaterThan(
      res.body.donations[1].priorityScore
    );
  });
});
