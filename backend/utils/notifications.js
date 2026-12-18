const Notification = require("../models/Notification");
const User = require("../models/User");
const { getIO } = require("./socket");

function normalizeId(value) {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (value._id) return value._id.toString();
  return value.toString();
}

async function notifyAndEmit({
  userIds = [],
  includeAdmins = false,
  roleRooms = [],
  type,
  message,
  status = null,
  relatedPickup = null,
  relatedDonation = null
}) {
  try {
    const recipientSet = new Set();
    for (const rawId of userIds) {
      const id = normalizeId(rawId);
      if (id) recipientSet.add(id);
    }

    if (includeAdmins) {
      const admins = await User.find({ role: "admin" }).select("_id");
      for (const admin of admins) {
        recipientSet.add(admin._id.toString());
      }
    }

    const recipients = Array.from(recipientSet);
    const pickupId = normalizeId(relatedPickup);
    const donationId = normalizeId(relatedDonation);

    let createdDocs = [];
    if (recipients.length > 0 && type && message) {
      const docsToInsert = recipients.map((userId) => ({
        user: userId,
        type,
        message,
        relatedPickup: pickupId,
        relatedDonation: donationId,
        read: false
      }));
      createdDocs = await Notification.insertMany(docsToInsert, { ordered: false });
    }

    const io = getIO();
    if (!io) {
      return createdDocs;
    }

    const updatePayload = {
      type,
      message,
      status,
      relatedPickup: pickupId,
      relatedDonation: donationId,
      createdAt: new Date().toISOString()
    };

    for (const doc of createdDocs) {
      const targetRoom = `user:${doc.user.toString()}`;
      io.to(targetRoom).emit("notification:new", {
        _id: doc._id.toString(),
        type: doc.type,
        message: doc.message,
        status,
        relatedPickup: pickupId,
        relatedDonation: donationId,
        read: false,
        createdAt: doc.createdAt
      });
    }

    const recipientRooms = recipients.map((userId) => `user:${userId}`);
    for (const userRoom of recipientRooms) {
      io.to(userRoom).emit("foodrescue:update", updatePayload);
    }

    for (const room of roleRooms) {
      if (room) {
        const broadcaster =
          recipientRooms.length > 0 ? io.to(room).except(recipientRooms) : io.to(room);
        broadcaster.emit("foodrescue:update", updatePayload);
      }
    }

    return createdDocs;
  } catch (err) {
    console.error("Notification/socket emit error:", err);
    return [];
  }
}

module.exports = {
  notifyAndEmit
};
