const router = require("express").Router();
const {
  requestPickup,
  getNgoPickups,
  cancelNgoPickup,
  confirmNgoReceipt,
  getVolunteerPickups,
  acceptVolunteerTask,
  declineVolunteerTask,
  markPickedUp,
  markDelivered
} = require("../controllers/pickupController");
const {
  protect,
  authorizeRoles,
  requireApprovedNgo
} = require("../middleware/authMiddleWare");

// NGO routes
router.post("/", protect, authorizeRoles("ngo"), requireApprovedNgo, requestPickup);
router.get("/ngo", protect, authorizeRoles("ngo"), requireApprovedNgo, getNgoPickups);
router.patch(
  "/:id/cancel",
  protect,
  authorizeRoles("ngo"),
  requireApprovedNgo,
  cancelNgoPickup
);
router.patch(
  "/:id/confirm",
  protect,
  authorizeRoles("ngo"),
  requireApprovedNgo,
  confirmNgoReceipt
);

// Volunteer routes
router.get("/volunteer", protect, authorizeRoles("volunteer"), getVolunteerPickups);
router.patch("/:id/accept", protect, authorizeRoles("volunteer"), acceptVolunteerTask);
router.patch("/:id/decline", protect, authorizeRoles("volunteer"), declineVolunteerTask);
router.patch("/:id/pickup", protect, authorizeRoles("volunteer"), markPickedUp);
router.patch("/:id/deliver", protect, authorizeRoles("volunteer"), markDelivered);

module.exports = router;
