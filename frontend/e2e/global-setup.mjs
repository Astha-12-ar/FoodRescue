import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const backendDir = path.resolve(frontendDir, "../backend");

const requireFromBackend = createRequire(path.join(backendDir, "package.json"));
const { MongoMemoryServer } = requireFromBackend("mongodb-memory-server");

const BACKEND_PORT = 5051;
const FRONTEND_PORT = 5174;

async function waitForHttp(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function runCommand(cmd, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, options);
    let stderr = "";
    child.stderr?.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} failed (${code}): ${stderr}`));
    });
    child.on("error", reject);
  });
}

export default async function globalSetup() {
  const mongoServer = await MongoMemoryServer.create();
  const mongoUri = mongoServer.getUri();

  const sharedBackendEnv = {
    ...process.env,
    PORT: String(BACKEND_PORT),
    NODE_ENV: "development",
    MONGO_URI: mongoUri,
    JWT_SECRET: "playwright-e2e-test-jwt-secret",
    ADMIN_EMAIL: "admin@foodrescue.com",
    ADMIN_PASSWORD: "TestAdminPassword123!",
    EXPIRY_SWEEP_CRON: "*/5 * * * *",
    CORS_ORIGIN: `http://127.0.0.1:${FRONTEND_PORT}`
  };

  // Seed isolated admin account via official seed script
  await runCommand(process.execPath, ["scripts/seedAdmin.js"], {
    cwd: backendDir,
    env: sharedBackendEnv,
    stdio: ["ignore", "pipe", "pipe"]
  });

  const backendProc = spawn(process.execPath, ["server.js"], {
    cwd: backendDir,
    env: sharedBackendEnv,
    stdio: ["ignore", "pipe", "pipe"]
  });

  await waitForHttp(`http://127.0.0.1:${BACKEND_PORT}/api/health`);

  const viteBin = path.join(frontendDir, "node_modules/vite/bin/vite.js");
  const frontendProc = spawn(
    process.execPath,
    [viteBin, "--host", "127.0.0.1", "--port", String(FRONTEND_PORT), "--strictPort"],
    {
      cwd: frontendDir,
      env: {
        ...process.env,
        VITE_API_URL: `http://127.0.0.1:${BACKEND_PORT}/api`
      },
      stdio: ["ignore", "pipe", "pipe"]
    }
  );

  await waitForHttp(`http://127.0.0.1:${FRONTEND_PORT}`);

  globalThis.__FOODRESCUE_E2E__ = {
    mongoServer,
    backendProc,
    frontendProc
  };
}
