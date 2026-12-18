import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { getSocketUrl, getStoredToken, notificationApi } from "../api/api";
import { SocketContext } from "./socketHelpers";
import { useAuth } from "./useAuth";

export function SocketProvider({ children }) {
  const { user, loading } = useAuth();
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadingNotifications, setLoadingNotifications] = useState(false);
  const subscribersRef = useRef(new Set());

  const userId = user?.id || null;

  const refreshNotifications = useCallback(async () => {
    if (!getStoredToken()) {
      return;
    }

    setLoadingNotifications(true);
    try {
      const data = await notificationApi.getAll({ page: 1, limit: 20 });
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // Keep UI usable even if notifications endpoint fails transiently
    } finally {
      setLoadingNotifications(false);
    }
  }, []);

  const markAsRead = useCallback(async (id) => {
    try {
      const data = await notificationApi.markRead(id);
      const updated = data.notification;
      setNotifications((prev) =>
        prev.map((item) => (item._id === id ? { ...item, read: true } : item))
      );
      if (updated?.read) {
        setUnreadCount((prev) => Math.max(0, prev - 1));
      }
    } catch {
      // Ignore transient mark-read failure
    }
  }, []);

  const markAllAsRead = useCallback(async () => {
    try {
      await notificationApi.markAllRead();
      setNotifications((prev) => prev.map((item) => ({ ...item, read: true })));
      setUnreadCount(0);
    } catch {
      // Ignore transient mark-all failure
    }
  }, []);

  const subscribeUpdates = useCallback((listener) => {
    subscribersRef.current.add(listener);
    return () => {
      subscribersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (loading || !userId || !token) {
      return undefined;
    }

    let active = true;
    const socket = io(getSocketUrl(), {
      auth: { token },
      autoConnect: true,
      reconnection: true
    });

    function loadLatestNotifications() {
      notificationApi
        .getAll({ page: 1, limit: 20 })
        .then((data) => {
          if (!active) return;
          setNotifications(data.notifications || []);
          setUnreadCount(data.unreadCount || 0);
        })
        .catch(() => {
          // Keep UI usable even if notifications endpoint fails transiently
        });
    }

    function handleConnect() {
      if (active) {
        loadLatestNotifications();
      }
    }

    function handleNewNotification(notification) {
      if (!active || !notification?._id) return;
      setNotifications((prev) => {
        if (prev.some((item) => item._id === notification._id)) {
          return prev;
        }
        return [notification, ...prev].slice(0, 20);
      });
      setUnreadCount((prev) => prev + 1);
    }

    function handleUpdate(event) {
      if (!active) return;
      for (const listener of subscribersRef.current) {
        listener(event);
      }
    }

    socket.on("connect", handleConnect);
    socket.on("notification:new", handleNewNotification);
    socket.on("foodrescue:update", handleUpdate);

    loadLatestNotifications();

    return () => {
      active = false;
      socket.off("connect", handleConnect);
      socket.off("notification:new", handleNewNotification);
      socket.off("foodrescue:update", handleUpdate);
      socket.disconnect();
    };
  }, [loading, userId]);

  return (
    <SocketContext.Provider
      value={{
        notifications: !loading && userId ? notifications : [],
        unreadCount: !loading && userId ? unreadCount : 0,
        loadingNotifications,
        markAsRead,
        markAllAsRead,
        refreshNotifications,
        subscribeUpdates
      }}
    >
      {children}
    </SocketContext.Provider>
  );
}
