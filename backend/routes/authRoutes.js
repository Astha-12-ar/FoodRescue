const router = require("express").Router();
const { register, login, getMe } = require("../controllers/authController");
const { protect } = require("../middleware/authMiddleWare");

router.post("/register", register);
router.post("/login", login);
router.get("/me", protect, getMe);

module.exports = router;
