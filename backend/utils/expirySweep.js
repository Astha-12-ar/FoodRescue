const cron = require("node-cron");
const FoodDonation = require("../models/FoodDonation");
const { expireFoodAndCancelOpenPickups } = require("./statusHelpers");

const DEFAULT_EXPIRY_SWEEP_CRON = "*/5 * * * *";

let isSweeping = false;

async function sweepExpiredDonations(now = new Date()) {
  if (isSweeping) {
    return { skipped: true, processed: 0, failed: 0 };
  }

  isSweeping = true;
  try {
    const expiredDonations = await FoodDonation.find({
      status: { $in: ["Available", "Reserved"] },
      expiresAt: { $lte: now }
    });

    let processed = 0;
    let failed = 0;

    for (const donation of expiredDonations) {
      try {
        await expireFoodAndCancelOpenPickups(donation);
        processed += 1;
      } catch (err) {
        failed += 1;
        console.error(
          `Expiry sweep failed for donation ${donation._id}:`,
          err
        );
      }
    }

    return { skipped: false, processed, failed };
  } finally {
    isSweeping = false;
  }
}

function resolveSweepSchedule() {
  const configured = (process.env.EXPIRY_SWEEP_CRON || "").trim();
  if (!configured) {
    return DEFAULT_EXPIRY_SWEEP_CRON;
  }
  if (!cron.validate(configured)) {
    console.warn(
      `Invalid EXPIRY_SWEEP_CRON "${configured}", falling back to "${DEFAULT_EXPIRY_SWEEP_CRON}"`
    );
    return DEFAULT_EXPIRY_SWEEP_CRON;
  }
  return configured;
}

function startExpiryScheduler() {
  const schedule = resolveSweepSchedule();

  const task = cron.schedule(schedule, async () => {
    try {
      const result = await sweepExpiredDonations();
      if (result.skipped) {
        console.warn("Expiry sweep skipped: previous sweep is still running");
        return;
      }
      if (result.processed > 0 || result.failed > 0) {
        console.log(
          `Expiry sweep processed ${result.processed} donation(s), ${result.failed} failed`
        );
      }
    } catch (err) {
      console.error("Expiry sweep failed:", err);
    }
  });

  return task;
}

module.exports = {
  DEFAULT_EXPIRY_SWEEP_CRON,
  resolveSweepSchedule,
  sweepExpiredDonations,
  startExpiryScheduler
};
