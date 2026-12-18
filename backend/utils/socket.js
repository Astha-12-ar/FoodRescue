const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const User = require("../models/User");

const DEFAULT_ORIGINS = ["http://localhost:5173"];

let ioInstance = null;

function getAllowedOrigins() {
  const raw = (process.env.CORS_ORIGIN || "").trim();
  if (!raw) {
    return DEFAULT_ORIGINS;
  }
  const origins = raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item && item !== "*");

  return origins.length > 0 ? origins : DEFAULT_ORIGINS;
}

function extractSocketToken(socket) {
  const authToken = socket.handshake?.auth?.token;
  if (typeof authToken === "string" && authToken.trim()) {
    return authToken.startsWith("Bearer ")
      ? authToken.slice(7).trim()
      : authToken.trim();
  }

  const header = socket.handshake?.headers?.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    return header.slice(7).trim();
  }

  return "";
}

function attachSocketServer(httpServer) {
  const allowedOrigins = getAllowedOrigins();
  const io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins,
      methods: ["GET", "POST"],
      credentials: true
    },
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback("Origin not allowed", false);
    }
  });

  io.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (!token) {
        return next(new Error("Authentication token required"));
      }

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch {
        return next(new Error("Invalid or expired token"));
      }

      if (!decoded || !decoded.id) {
        return next(new Error("Invalid authentication token"));
      }

      const user = await User.findById(decoded.id).select("-passwordHash");
      if (!user) {
        return next(new Error("User account no longer exists"));
      }

      socket.user = {
        id: user._id.toString(),
        role: user.role,
        name: user.name,
        isApproved: Boolean(user.isApproved)
      };

      return next();
    } catch (err) {
      return next(err);
    }
  });

  io.on("connection", (socket) => {
    socket.join(`user:${socket.user.id}`);
    socket.join(`role:${socket.user.role}`);
  });

  ioInstance = io;
  return io;
}

function getIO() {
  return ioInstance;
}

async function closeSocketServer() {
  if (ioInstance) {
    const current = ioInstance;
    ioInstance = null;
    await new Promise((resolve) => {
      current.close(() => resolve());
    });
  }
}

module.exports = {
  getAllowedOrigins,
  attachSocketServer,
  getIO,
  closeSocketServer
};
