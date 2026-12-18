const API_BASE_URL =
  import.meta.env.VITE_API_URL || "http://localhost:5000/api";

export function getSocketUrl() {
  return API_BASE_URL.replace(/\/api\/?$/, "");
}

const TOKEN_KEY = "foodrescue_token";

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request(path, options = {}) {
  const token = getStoredToken();
  const headers = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {})
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw err;
    }
    throw new Error("Unable to reach the server. Please check that the API is running.");
  }

  let data = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await response.json();
  }

  if (!response.ok) {
    const error = new Error(data?.message || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }

  return data;
}

export const authApi = {
  register(payload) {
    return request("/auth/register", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  login(payload) {
    return request("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  getMe() {
    return request("/auth/me");
  },
  updateLocation(location) {
    return request("/auth/me/location", {
      method: "PATCH",
      body: JSON.stringify({ location })
    });
  }
};

export const donationApi = {
  create(payload) {
    return request("/donations", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  getMine(requestOptions = {}) {
    return request("/donations/mine", requestOptions);
  },
  update(id, payload) {
    return request(`/donations/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
  },
  cancel(id) {
    return request(`/donations/${id}/cancel`, {
      method: "PATCH"
    });
  },
  getAvailable() {
    return request("/donations/available");
  },
  getNearby({ maxDistance, limit } = {}, requestOptions = {}) {
    const params = new URLSearchParams();
    if (maxDistance !== undefined && maxDistance !== null && maxDistance !== "") {
      params.set("maxDistance", String(maxDistance));
    }
    if (limit !== undefined && limit !== null && limit !== "") {
      params.set("limit", String(limit));
    }
    const query = params.toString();
    return request(`/donations/nearby${query ? `?${query}` : ""}`, requestOptions);
  }
};

export const pickupApi = {
  requestPickup(foodId) {
    return request("/pickups", {
      method: "POST",
      body: JSON.stringify({ foodId })
    });
  },
  getNgoPickups(requestOptions = {}) {
    return request("/pickups/ngo", requestOptions);
  },
  cancelNgoPickup(id) {
    return request(`/pickups/${id}/cancel`, {
      method: "PATCH"
    });
  },
  confirmNgoReceipt(id) {
    return request(`/pickups/${id}/confirm`, {
      method: "PATCH"
    });
  },
  getVolunteerPickups(requestOptions = {}) {
    return request("/pickups/volunteer", requestOptions);
  },
  acceptTask(id) {
    return request(`/pickups/${id}/accept`, {
      method: "PATCH"
    });
  },
  declineTask(id) {
    return request(`/pickups/${id}/decline`, {
      method: "PATCH"
    });
  },
  markPickedUp(id) {
    return request(`/pickups/${id}/pickup`, {
      method: "PATCH"
    });
  },
  markDelivered(id) {
    return request(`/pickups/${id}/deliver`, {
      method: "PATCH"
    });
  }
};

export const adminApi = {
  getNgos(requestOptions = {}) {
    return request("/admin/ngos", requestOptions);
  },
  approveNgo(id) {
    return request(`/admin/ngos/${id}/approve`, {
      method: "PATCH"
    });
  },
  getVolunteers(requestOptions = {}) {
    return request("/admin/volunteers", requestOptions);
  },
  getDonations(requestOptions = {}) {
    return request("/admin/donations", requestOptions);
  },
  getPickups(requestOptions = {}) {
    return request("/admin/pickups", requestOptions);
  },
  assignVolunteer(pickupId, volunteerId) {
    return request(`/admin/pickups/${pickupId}/assign`, {
      method: "PATCH",
      body: JSON.stringify({ volunteerId })
    });
  },
  rejectPickup(pickupId) {
    return request(`/admin/pickups/${pickupId}/reject`, {
      method: "PATCH"
    });
  },
  resolveExpiredPickup(pickupId) {
    return request(`/admin/pickups/${pickupId}/resolve-expired`, {
      method: "PATCH"
    });
  }
};

export const notificationApi = {
  getAll({ page = 1, limit = 20 } = {}) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit)
    });
    return request(`/notifications?${params.toString()}`);
  },
  markRead(id) {
    return request(`/notifications/${id}/read`, {
      method: "PATCH"
    });
  },
  markAllRead() {
    return request("/notifications/read-all", {
      method: "PATCH"
    });
  }
};
