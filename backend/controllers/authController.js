const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { formatUserResponse } = require("../utils/statusHelpers");
const { parseLocationInput } = require("../utils/location");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PUBLIC_ROLES = ["donor", "ngo", "volunteer"];

exports.register = async (req, res) => {
  const { name, email, password, role, phone, address, location } = req.body || {};

  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ message: "Name is required" });
  }
  if (typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
    return res.status(400).json({ message: "A valid email address is required" });
  }
  if (typeof password !== "string" || password.length < 8) {
    return res.status(400).json({ message: "Password must be at least 8 characters" });
  }
  if (!PUBLIC_ROLES.includes(role)) {
    return res.status(400).json({ message: "Role must be donor, ngo, or volunteer" });
  }
  if (phone !== undefined && typeof phone !== "string") {
    return res.status(400).json({ message: "Phone must be a text value" });
  }
  if (address !== undefined && typeof address !== "string") {
    return res.status(400).json({ message: "Address must be a text value" });
  }

  const locationResult = parseLocationInput(location);
  if (locationResult.error) {
    return res.status(400).json({ message: locationResult.error });
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (await User.findOne({ email: normalizedEmail })) {
    return res.status(409).json({ message: "Email already registered" });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  await User.create({
    name: name.trim(),
    email: normalizedEmail,
    passwordHash,
    role,
    phone: phone ? phone.trim() : "",
    address: address ? address.trim() : "",
    isApproved: role !== "ngo",
    ...(locationResult.value ? { location: locationResult.value } : {})
  });

  const message =
    role === "ngo"
      ? "Registered successfully. Your NGO account is pending admin approval."
      : "Registered successfully";

  res.status(201).json({ message });
};

exports.login = async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
    return res.status(400).json({ message: "Email and password are required" });
  }

  const user = await User.findOne({ email: email.trim().toLowerCase() });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ message: "Wrong email or password" });
  }

  const token = jwt.sign(
    { id: user._id.toString(), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1d" }
  );

  res.json({
    token,
    user: formatUserResponse(user)
  });
};

exports.getMe = async (req, res) => {
  const user = await User.findById(req.user.id).select("-passwordHash");
  if (!user) {
    return res.status(404).json({ message: "User not found" });
  }
  res.json({ user: formatUserResponse(user) });
};

exports.updateMyLocation = async (req, res) => {
  const { location } = req.body || {};
  if (location === undefined) {
    return res.status(400).json({ message: "Location payload is required" });
  }

  const locationResult = parseLocationInput(location);
  if (locationResult.error) {
    return res.status(400).json({ message: locationResult.error });
  }

  const update = locationResult.value
    ? { $set: { location: locationResult.value } }
    : { $unset: { location: 1 } };

  const user = await User.findByIdAndUpdate(req.user.id, update, {
    returnDocument: "after"
  }).select("-passwordHash");

  if (!user) {
    return res.status(404).json({ message: "User not found" });
  }

  res.json({
    message: locationResult.value ? "Location updated" : "Location cleared",
    user: formatUserResponse(user)
  });
};
