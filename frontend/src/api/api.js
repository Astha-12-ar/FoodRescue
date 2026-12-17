const API_BASE_URL =
  import.meta.env.VITE_API_URL || "http://localhost:5000/api";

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
  } catch {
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
  }
};

export const donationApi = {
  create(payload) {
    return request("/donations", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  getMine() {
    return request("/donations/mine");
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
  }
};

export const pickupApi = {
  requestPickup(foodId) {
    return request("/pickups", {
      method: "POST",
      body: JSON.stringify({ foodId })
    });
  },
  getNgoPickups() {
    return request("/pickups/ngo");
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
  getVolunteerPickups() {
    return request("/pickups/volunteer");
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
  getNgos() {
    return request("/admin/ngos");
  },
  approveNgo(id) {
    return request(`/admin/ngos/${id}/approve`, {
      method: "PATCH"
    });
  },
  getVolunteers() {
    return request("/admin/volunteers");
  },
  getDonations() {
    return request("/admin/donations");
  },
  getPickups() {
    return request("/admin/pickups");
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
  }
};
