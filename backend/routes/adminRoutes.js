const router = require("express").Router();
const {
  getNgos,
  approveNgo,
  getVolunteers,
  getAllDonations,
  getAllPickups,
  assignVolunteer,
  rejectPickup
} = require("../controllers/adminController");
const { protect, authorizeRoles } = require("../middleware/authMiddleWare");

router.use(protect, authorizeRoles("admin"));

router.get("/ngos", getNgos);
router.patch("/ngos/:id/approve", approveNgo);
router.get("/volunteers", getVolunteers);
router.get("/donations", getAllDonations);
router.get("/pickups", getAllPickups);
router.patch("/pickups/:id/assign", assignVolunteer);
router.patch("/pickups/:id/reject", rejectPickup);

module.exports = router;
