const jwt = require("jsonwebtoken");
const User = require("../models/User");

async function protect(req, res, next) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Authentication token required" });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ message: "Authentication token required" });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  if (!decoded || !decoded.id) {
    return res.status(401).json({ message: "Invalid authentication token" });
  }

  const user = await User.findById(decoded.id).select("-passwordHash");
  if (!user) {
    return res.status(401).json({ message: "User account no longer exists" });
  }

  req.user = {
    id: user._id.toString(),
    role: user.role,
    isApproved: Boolean(user.isApproved),
    name: user.name,
    email: user.email
  };

  next();
}

function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ message: "Access denied for your role" });
    }
    next();
  };
}

function requireApprovedNgo(req, res, next) {
  if (!req.user || req.user.role !== "ngo") {
    return res.status(403).json({ message: "NGO access required" });
  }
  if (!req.user.isApproved) {
    return res.status(403).json({ message: "NGO account is pending admin approval" });
  }
  next();
}

module.exports = {
  protect,
  authorizeRoles,
  requireApprovedNgo
};
