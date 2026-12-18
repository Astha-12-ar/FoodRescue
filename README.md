# FoodRescue

FoodRescue is a full-stack MERN surplus food redistribution platform connecting **Donors**, **NGOs**, **Volunteers**, and **Admins** to rescue surplus food before it expires.

## Roles

- **Donor:** Posts surplus food listings with quantity, pickup address, optional coordinates, and expiry time; edits or cancels listings while `Available`.
- **NGO:** Registers in a pending state (`isApproved: false`). Once approved by an Admin, sets optional organization coordinates, browses prioritized/nearby `Available` food, atomically reserves donations, cancels requests before pickup, and confirms receipt (`Completed`).
- **Volunteer:** Reviews assigned pickup tasks, views pickup and NGO drop-off coordinates on a map, accepts or declines assignments, marks food `Picked Up`, and marks deliveries `Delivered`.
- **Admin:** Created via CLI seed or server startup (blocked from public signup). Approves NGO accounts, assigns volunteers to `Pending` pickups, rejects pickups before collection, and monitors all donations and requests.

## Implemented Features

- **JWT Authentication & Role-Based Access:** Passwords hashed with `bcryptjs`; JWT verification middleware (`protect`), role guards (`authorizeRoles`), and NGO approval gate (`requireApprovedNgo`).
- **Donation Lifecycle & Pickup State Machine:** Atomic `findOneAndUpdate` food reservation prevents concurrent double-booking, with validated pickup transitions (`Pending` -> `Assigned` -> `Accepted` -> `Picked Up` -> `Delivered` -> `Completed`, plus `Cancelled`/`Rejected`) and synced `FoodDonation` statuses (`Available` -> `Reserved` -> `Collected` -> `Delivered`, plus `Cancelled`/`Expired`).
- **Scheduled Expiry Sweep (`node-cron`):** Background job checks expired `Available`/`Reserved` donations on a configurable cron schedule, cancels open pickups with `"Food expired"`, and sends a one-time warning notification for donations expiring within 1 hour.
- **Priority Scoring:** Pure urgency + quantity scoring ranks available donations so listings expiring sooner appear first with `High`, `Medium`, or `Low` priority badges.
- **Geospatial Matching (`2dsphere`):** Optional GeoJSON `[longitude, latitude]` coordinates on users and donations with MongoDB `$geoNear` filtering (`5`–`50 km` filter in UI) and combined distance + priority matching (gracefully falling back to priority-only ordering when an NGO has no saved location).
- **Interactive Maps (Leaflet + OpenStreetMap):** Reusable `MapView` component using free OpenStreetMap tiles for picking donation coordinates, browsing nearby NGO donations, and viewing pickup/drop-off points.
- **Real-Time Updates (`Socket.IO`) & Notifications:** JWT-authenticated sockets scoped to `user:<id>` and `role:<role>` rooms trigger debounced dashboard refreshes without full page reloads, alongside a persistent `Notification` inbox with navbar bell badge and read/unread controls.
- **Accessible Confirmation Modals:** Native `<dialog>` confirmation modal guards destructive actions (`Cancel donation`, `Cancel request`, `Decline task`, `Reject pickup`).

## Tech Stack

- **Frontend:** React 19, Vite, `react-router-dom`, `leaflet`, `react-leaflet`, `socket.io-client`, native `fetch`, plain CSS
- **Backend:** Node.js, Express 5, MongoDB with Mongoose 9, `jsonwebtoken`, `bcryptjs`, `node-cron`, `socket.io`, `cors`, `dotenv`
- **Testing & Tooling:** Jest, Supertest, `mongodb-memory-server`, `oxlint`

## Setup

### Prerequisites

- Node.js (v18+ recommended) and `npm`
- MongoDB running locally (`mongodb://127.0.0.1:27017`) or a MongoDB Atlas connection string

### 1. Install Dependencies

```bash
cd backend
npm install

cd ../frontend
npm install
```

### 2. Environment Variables

Copy `backend/.env.example` to `backend/.env` and configure:

| Variable | Description |
| :--- | :--- |
| `PORT` | HTTP and Socket.IO port for the backend server (default `5000`). |
| `NODE_ENV` | Set to `development` to include 500 error details in responses; otherwise returns generic errors. |
| `MONGO_URI` | MongoDB connection URI (`mongodb://127.0.0.1:27017/foodrescue` for local MongoDB or your `mongodb+srv://...` Atlas URI). |
| `JWT_SECRET` | Secret key used to sign and verify REST and Socket.IO JWT tokens. |
| `ADMIN_EMAIL` | Optional email for the seeded Admin account (defaults to `admin@foodrescue.com`). |
| `ADMIN_PASSWORD` | Password for seeding/resetting the Admin account (minimum 8 characters). |
| `EXPIRY_SWEEP_CRON` | Cron expression for background expiry checks (defaults to `*/5 * * * *`). |
| `CORS_ORIGIN` | Allowed frontend origin(s), comma-separated (defaults to `http://localhost:5173`). |

Optionally copy `frontend/.env.example` to `frontend/.env`:

| Variable | Description |
| :--- | :--- |
| `VITE_API_URL` | Backend REST base URL; Socket.IO strips `/api` from this URL (defaults to `http://localhost:5000/api`). |

### 3. Seed Admin Account

Run the CLI seeder (the server also attempts auto-seeding at startup when `ADMIN_PASSWORD` is set):

```bash
cd backend
npm run seed
```

To reset the Admin password later using `.env` values:

```bash
node scripts/resetAdminPassword.js
```

### 4. Run the Application

Start backend and frontend in separate terminals:

```bash
# Terminal 1 (API + Socket.IO on http://localhost:5000)
cd backend
npm run dev

# Terminal 2 (Vite app on http://localhost:5173)
cd frontend
npm run dev
```

### 5. Run Tests & Checks

```bash
# Backend integration tests (Jest + Supertest + mongodb-memory-server)
cd backend
npm test

# Frontend lint and production build
cd frontend
npm run lint
npm run build
```

## Role Workflows

1. **Donor:** Create surplus listing (with optional map coordinates) -> listing starts `Available` -> edit/cancel while `Available` and unexpired -> receives live alerts when reserved, picked up, delivered, or expiring soon.
2. **NGO:** Register -> wait for Admin approval -> set organization location (optional) -> browse prioritized/nearby map and list -> click **Request Food** to reserve (`Pending` pickup) -> cancel before pickup (re-lists food if unexpired) or confirm receipt after delivery (`Completed`).
3. **Admin:** Sign in with seeded credentials -> approve pending NGOs -> assign a volunteer to `Pending` pickups (`Assigned`) or reject requests prior to pickup (`Rejected`).
4. **Volunteer:** View assigned pickups and pickup/drop-off map markers -> accept (`Accepted`) or decline back to `Pending` -> mark `Picked Up` (`Collected` food) -> mark `Delivered` (`Delivered` food).

## API Overview

| Route Group | Key Endpoints | Access |
| :--- | :--- | :--- |
| **Health** | `GET /api/health` | Public |
| **Auth** (`/api/auth`) | `POST /register`, `POST /login`, `GET /me`, `PATCH /me/location` | Public (`register`, `login`); authenticated user (`me`, `me/location`) |
| **Donations** (`/api/donations`) | `POST /`, `GET /mine`, `PUT /:id`, `PATCH /:id/cancel`, `GET /available`, `GET /nearby` | `donor` (create/own CRUD); approved `ngo` (`available`, `nearby`) |
| **Pickups** (`/api/pickups`) | `POST /`, `GET /ngo`, `PATCH /:id/cancel`, `PATCH /:id/confirm`, `GET /volunteer`, `PATCH /:id/accept`, `PATCH /:id/decline`, `PATCH /:id/pickup`, `PATCH /:id/deliver` | Approved `ngo` (NGO actions); `volunteer` (task actions) |
| **Admin** (`/api/admin`) | `GET /ngos`, `PATCH /ngos/:id/approve`, `GET /volunteers`, `GET /donations`, `GET /pickups`, `PATCH /pickups/:id/assign`, `PATCH /pickups/:id/reject`, `PATCH /pickups/:id/resolve-expired` | `admin` only |
| **Notifications** (`/api/notifications`) | `GET /`, `PATCH /read-all`, `PATCH /:id/read` | Authenticated user (own notifications only) |

## Known Limitations

- No OSRM or turn-by-turn routing/ETA calculation on maps.
- No ML/AI demand or expiry prediction (priority uses a deterministic urgency/quantity formula).
- No email/SMS notifications or Cloudinary/S3 image uploads.
- No Docker configuration or CI/CD pipeline.
- No automated frontend unit or end-to-end browser tests (`oxlint` and `vite build` are used on the frontend).
- JWT is stored in `localStorage` rather than `httpOnly` cookies; `helmet` and auth rate limiting are not configured.
- Multi-document status updates are not wrapped in MongoDB replica-set transactions (`requestPickup` uses atomic `findOneAndUpdate` with rollback).
- Main donation, pickup, and admin list endpoints are not paginated (`GET /api/notifications` and `GET /api/donations/nearby` paginate/cap results).

## Screenshots

- _Add Donor Dashboard screenshot here_
- _Add NGO Nearby Map & Requests screenshot here_
- _Add Volunteer Pickup Map screenshot here_
- _Add Admin Dashboard screenshot here_
