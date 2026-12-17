const router = require("express").Router();
const {
  createDonation,
  getMyDonations,
  updateDonation,
  cancelDonation,
  getAvailableDonations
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

module.exports = router;
