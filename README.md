# FoodRescue

FoodRescue is a full-stack surplus food redistribution platform connecting **Donors**, **NGOs**, **Volunteers**, and **Admins** to reduce food waste.

## Tech Stack

- **Frontend:** React (Vite), `react-router-dom`, `fetch`, plain CSS
- **Backend:** Node.js, Express 5, MongoDB with Mongoose, JSON Web Tokens (`jsonwebtoken`), `bcryptjs`

## Features by Role

- **Donor:** Register/log in, create surplus food listings, view own donations, and edit or cancel them while `Available`.
- **NGO:** Register (starts pending approval). Once approved by an Admin, browse unexpired `Available` donations, atomically reserve food, cancel requests before pickup, and confirm delivery receipt (`Completed`).
- **Admin:** Seeded via CLI/startup (cannot be created through public registration). Approve NGO accounts, view all donations and pickup requests, reject requests before pickup, and assign volunteers to `Pending` pickups.
- **Volunteer:** View assigned pickup tasks, accept or decline (`Pending` with no volunteer), mark food `Picked Up` (syncs donation to `Collected`), and mark `Delivered` (syncs donation to `Delivered`).

## Project Structure

```text
FoodRescue/
├── backend/
│   ├── controllers/      # auth, donation, pickup, admin logic
│   ├── middleware/       # JWT verification, role & NGO approval guards
│   ├── models/           # User, FoodDonation, Pickup schemas
│   ├── routes/           # Express routers
│   ├── scripts/          # Admin CLI seeder (seedAdmin.js)
│   ├── utils/            # Status transitions, expiry sync, admin seed helper
│   ├── .env.example      # Environment variable placeholders
│   └── server.js
└── frontend/
    └── src/
        ├── api/          # Shared fetch API client (api.js)
        ├── components/   # Navbar, ProtectedRoute, StatusBadge, AlertMessage
        ├── context/      # AuthContext & helpers
        ├── pages/        # Login, Register, Donor/NGO/Admin/Volunteer dashboards
        └── utils/        # Date formatting helpers
```

## Setup Steps

### 1. Backend Setup

1. Open a terminal in `backend/`:
   ```bash
   cd backend
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your values:
   - `PORT=5000`
   - `MONGO_URI=your_mongodb_connection_string`
   - `JWT_SECRET=your_secret_key`
   - `ADMIN_PASSWORD=your_admin_password` (minimum 8 characters)
   - Optional: `ADMIN_EMAIL=admin@foodrescue.com` (defaults to `admin@foodrescue.com`)
3. Seed the admin account (or let the server seed it automatically on startup when `ADMIN_PASSWORD` is set):
   ```bash
   npm run seed
   ```
4. Start the backend server:
   ```bash
   npm run dev
   ```
   The API runs on `http://localhost:5000`.

### 2. Frontend Setup

1. Open a second terminal in `frontend/`:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
2. Open the local Vite URL (default `http://localhost:5173`).
   - Optionally set `VITE_API_URL` in `frontend/.env` if your backend runs on a different host/port (defaults to `http://localhost:5000/api`).

## Status Sync Rules

- **FoodDonation:** `Available` → `Reserved` → `Collected` → `Delivered` (or `Cancelled` / `Expired`)
- **Pickup:** `Pending` → `Assigned` → `Accepted` → `Picked Up` → `Delivered` → `Completed` (or `Rejected` / `Cancelled`)
- Cancelling (NGO, before pickup) or rejecting (Admin, before pickup) moves an unexpired reserved donation back to `Available` (or `Expired` if past `expiresAt`).
- Declining a task (Volunteer) moves the pickup back to `Pending` with `volunteer = null`.
- Expired food cannot be requested or picked up.

## API Endpoints

### Health
- `GET /api/health` — API health check

### Auth (`/api/auth`)
- `POST /api/auth/register` — Register a `donor`, `ngo`, or `volunteer` (`admin` blocked)
- `POST /api/auth/login` — Log in and receive JWT + user profile
- `GET /api/auth/me` — Get currently authenticated user (JWT required)

### Donations (`/api/donations`)
- `POST /api/donations` — Create donation (`donor`)
- `GET /api/donations/mine` — List own donations (`donor`)
- `PUT /api/donations/:id` — Edit own `Available` unexpired donation (`donor`)
- `PATCH /api/donations/:id/cancel` — Cancel own `Available` unexpired donation (`donor`)
- `GET /api/donations/available` — Browse unexpired `Available` donations (`ngo`, approved)

### Pickups (`/api/pickups`)
- `POST /api/pickups` — Atomically reserve food and create `Pending` pickup (`ngo`, approved)
- `GET /api/pickups/ngo` — List NGO's own pickup requests (`ngo`, approved)
- `PATCH /api/pickups/:id/cancel` — Cancel own pickup before `Picked Up` (`ngo`, approved)
- `PATCH /api/pickups/:id/confirm` — Confirm `Delivered` pickup as `Completed` (`ngo`, approved)
- `GET /api/pickups/volunteer` — List tasks assigned to logged-in volunteer (`volunteer`)
- `PATCH /api/pickups/:id/accept` — Accept `Assigned` task (`volunteer`)
- `PATCH /api/pickups/:id/decline` — Decline `Assigned` task back to `Pending` (`volunteer`)
- `PATCH /api/pickups/:id/pickup` — Mark `Accepted` task `Picked Up` and food `Collected` (`volunteer`)
- `PATCH /api/pickups/:id/deliver` — Mark `Picked Up` task `Delivered` and food `Delivered` (`volunteer`)

### Admin (`/api/admin`)
- `GET /api/admin/ngos` — List all NGOs (`admin`)
- `PATCH /api/admin/ngos/:id/approve` — Approve an NGO account (`admin`)
- `GET /api/admin/volunteers` — List all volunteers (`admin`)
- `GET /api/admin/donations` — List all donations (`admin`)
- `GET /api/admin/pickups` — List all pickup requests (`admin`)
- `PATCH /api/admin/pickups/:id/assign` — Assign a volunteer to a `Pending` pickup (`admin`)
- `PATCH /api/admin/pickups/:id/reject` — Reject a pickup request before `Picked Up` (`admin`)
