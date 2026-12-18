const router = require("express").Router();
const {
  createDonation,
  getMyDonations,
  updateDonation,
  cancelDonation,
  getAvailableDonations,
  getNearbyDonations
} = require("../controllers/donationController");
const {
  protect,
  authorizeRoles,
  requireApprovedNgo
} = require("../middleware/authMiddleWare");

router.post("/", protect, authorizeRoles("donor"), createDonation);
router.get("/mine", protect, authorizeRoles("donor"), getMyDonations);
router.put("/:id", protect, authorizeRoles("donor"), updateDonation);
router.patch("/:id/cancel", protect, authorizeRoles("donor"), cancelDonation);

router.get(
  "/available",
  protect,
  authorizeRoles("ngo"),
  requireApprovedNgo,
  getAvailableDonations
);

router.get(
  "/nearby",
  protect,
  authorizeRoles("ngo"),
  requireApprovedNgo,
  getNearbyDonations
);

module.exports = router;
