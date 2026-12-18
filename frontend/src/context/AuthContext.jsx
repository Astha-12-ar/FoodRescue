import { useCallback, useEffect, useState } from "react";
import { authApi, getStoredToken, setStoredToken } from "../api/api";
import { AuthContext } from "./authHelpers";

const USER_KEY = "foodrescue_user";

function toBasicUserInfo(user) {
  if (!user) return null;
  return {
    name: user.name,
    role: user.role
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem(USER_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(() => Boolean(getStoredToken()));
  const [sessionError, setSessionError] = useState("");

  const saveSession = useCallback((token, nextUser) => {
    setStoredToken(token);
    setSessionError("");
    if (nextUser) {
      localStorage.setItem(USER_KEY, JSON.stringify(toBasicUserInfo(nextUser)));
      setUser(nextUser);
    } else {
      localStorage.removeItem(USER_KEY);
      setUser(null);
    }
  }, []);

  const logout = useCallback(() => {
    saveSession(null, null);
  }, [saveSession]);

  const refreshUser = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      saveSession(null, null);
      setLoading(false);
      return null;
    }

    setLoading(true);
    setSessionError("");
    try {
      const data = await authApi.getMe();
      localStorage.setItem(USER_KEY, JSON.stringify(toBasicUserInfo(data.user)));
      setUser(data.user);
      return data.user;
    } catch (err) {
      if (err.status === 401) {
        saveSession(null, null);
        return null;
      }
      setUser(null);
      setSessionError(err.message || "Unable to reach the server.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [saveSession]);

  useEffect(() => {
    let active = true;
    const token = getStoredToken();
    if (!token) return undefined;

    authApi
      .getMe()
      .then((data) => {
        if (!active) return;
        setSessionError("");
        localStorage.setItem(USER_KEY, JSON.stringify(toBasicUserInfo(data.user)));
        setUser(data.user);
      })
      .catch((err) => {
        if (!active) return;
        if (err.status === 401) {
          saveSession(null, null);
        } else {
          setUser(null);
          setSessionError(err.message || "Unable to reach the server.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [saveSession]);

  const login = useCallback(
    async (email, password) => {
      const data = await authApi.login({ email, password });
      saveSession(data.token, data.user);
      return data.user;
    },
    [saveSession]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sessionError,
        login,
        logout,
        refreshUser
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
