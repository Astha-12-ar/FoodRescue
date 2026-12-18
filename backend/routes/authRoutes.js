const router = require("express").Router();
const { register, login, getMe, updateMyLocation } = require("../controllers/authController");
const { protect } = require("../middleware/authMiddleWare");

router.post("/register", register);
router.post("/login", login);
router.get("/me", protect, getMe);
router.patch("/me/location", protect, updateMyLocation);

module.exports = router;
