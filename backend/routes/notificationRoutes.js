const router = require("express").Router();
const {
  getMyNotifications,
  markNotificationRead,
  markAllNotificationsRead
} = require("../controllers/notificationController");
const { protect } = require("../middleware/authMiddleWare");

router.use(protect);

router.get("/", getMyNotifications);
router.patch("/read-all", markAllNotificationsRead);
router.patch("/:id/read", markNotificationRead);

module.exports = router;
