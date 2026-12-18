const Notification = require("../models/Notification");
const { isValidObjectId } = require("../utils/statusHelpers");

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function parsePageParam(raw, { defaultValue, maxValue, fieldName }) {
  if (raw === undefined) {
    return { value: defaultValue };
  }
  if (typeof raw !== "string" || raw === "" || /\s/.test(raw)) {
    return { error: `${fieldName} must be a positive integer` };
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return { error: `${fieldName} must be a positive integer` };
  }
  return { value: maxValue ? Math.min(parsed, maxValue) : parsed };
}

exports.getMyNotifications = async (req, res) => {
  const bracketKey = Object.keys(req.query).find(
    (key) => key.includes("[") || key.includes("]")
  );
  if (bracketKey) {
    return res
      .status(400)
      .json({ message: `Invalid query parameter: ${bracketKey}` });
  }

  const pageResult = parsePageParam(req.query.page, {
    defaultValue: 1,
    fieldName: "page"
  });
  if (pageResult.error) {
    return res.status(400).json({ message: pageResult.error });
  }

  const limitResult = parsePageParam(req.query.limit, {
    defaultValue: DEFAULT_LIMIT,
    maxValue: MAX_LIMIT,
    fieldName: "limit"
  });
  if (limitResult.error) {
    return res.status(400).json({ message: limitResult.error });
  }

  const page = pageResult.value;
  const limit = limitResult.value;
  const skip = (page - 1) * limit;

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find({ user: req.user.id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Notification.countDocuments({ user: req.user.id }),
    Notification.countDocuments({ user: req.user.id, read: false })
  ]);

  res.json({
    notifications,
    unreadCount,
    meta: { page, limit, total }
  });
};

exports.markNotificationRead = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid notification ID" });
  }

  const notification = await Notification.findById(id);
  if (!notification) {
    return res.status(404).json({ message: "Notification not found" });
  }

  if (notification.user.toString() !== req.user.id) {
    return res
      .status(403)
      .json({ message: "You can only update your own notifications" });
  }

  if (!notification.read) {
    notification.read = true;
    await notification.save();
  }

  res.json({ notification });
};

exports.markAllNotificationsRead = async (req, res) => {
  const result = await Notification.updateMany(
    { user: req.user.id, read: false },
    { $set: { read: true } }
  );

  res.json({
    message: "All notifications marked as read",
    modifiedCount: result.modifiedCount || 0
  });
};
