function stopProcess(proc) {
  return new Promise((resolve) => {
    if (!proc || proc.killed || proc.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Ignore already exited
      }
      resolve();
    }, 3000);

    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });

    try {
      proc.kill("SIGTERM");
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

export default async function globalTeardown() {
  const state = globalThis.__FOODRESCUE_E2E__;
  if (!state) return;

  await stopProcess(state.frontendProc);
  await stopProcess(state.backendProc);
  if (state.mongoServer) {
    await state.mongoServer.stop();
  }
  delete globalThis.__FOODRESCUE_E2E__;
}
