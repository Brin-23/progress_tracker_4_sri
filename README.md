# Project Progress Tracker

A full-stack project tracking dashboard for team submissions and weekly progress monitoring.

## Features

- Team-wise progress table
- Search and filter by team, guide, or member
- Weekly submission summary
- Admin mode for toggling submission status
- Add and delete week columns
- Export to PDF
- MongoDB-backed persistence using Express + Mongoose
- Vercel deployment ready
- Email + password login for admins and class reps only, accounts created by the admin; reps' accounts expire automatically
- Roles: **admin** (everything) and **class rep** (edit only their own classes); viewing is public
- Multiple classes (e.g. IT G1 / IT G2), each with its own teams, guides, members and weeks
- Class reps / admins can edit guides, add / edit / remove members and teams

## Tech Stack

- Frontend: HTML, CSS, JavaScript
- Backend: Node.js, Express
- Database: MongoDB Atlas via Mongoose
- Deployment: Vercel

## Project Structure

```text
progress-report/
├── api/
│   ├── index.js
│   └── seedData.js
├── models/
│   ├── Class.js
│   ├── Student.js
│   └── User.js
├── public/
│   └── index.html
├── app.html
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── vercel.json
├── README.md
└── .env
```

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Create a local environment file:

```bash
copy .env.example .env
```

3. Update `.env` with your MongoDB connection string:

```env
MONGODB_URI=mongodb+srv://username:password@cluster.mongodb.net/project-tracker
```

4. Run the app locally:

```bash
npm start
```

The app (frontend + API) runs on `http://localhost:3001` and the health check on `http://localhost:3001/api/health`.

## Access model

- Anyone can **view** a class's tracker, no login needed.
- Only **admins** and **class reps** have accounts (email + password stored hashed in MongoDB).
- **Admin**: add / remove users, nominate reps per class, set expiry, reset passwords, create / rename / delete classes, seed data. Never expires.
- **Class rep**: toggle submissions, add / delete weeks, edit guide, add / edit / remove teams and members, only for the classes they were nominated for. Accounts **expire automatically** (default 1 year, editable) and are then deleted.
- Every request re-checks the users list, so removing or expiring a user cuts access at once.

### Accounts, step by step

1. **First run:** open the deployed site; it asks you to create the first admin account (only possible while there are no users).
2. Admin > **Users** > add the rep's `@psgtech.ac.in` email, choose their class(es). The app shows a 6-character temporary password **once**; send it to the rep.
3. The rep signs in with it and must choose their own password.
4. Forgot password? Admin presses the key icon next to the user to issue a new temporary one.
5. After 5 wrong passwords an account is locked for 15 minutes.

### Handover when you graduate

Promote the next admin in **Users** (role = Admin), then remove your own account. No code or environment changes are needed.

## Multiple classes

On first start the API creates **IT G1** and **IT G2** and attaches any existing students (from before multi-class support) to the first one. Admins can rename classes or add new ones (for example next year's batch) from the **Classes** button.

## API Endpoints

Public: `GET /api/health`, `GET /api/classes`, `GET /api/classes/:classId/data`, `GET /api/auth/status`

Auth: `POST /api/auth/setup` (first run only), `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/password`

Class rep or admin (for `:classId`):
- `POST /api/classes/:classId/teams/toggle`
- `POST /api/classes/:classId/weeks/add`, `DELETE /api/classes/:classId/weeks/:week`
- `POST /api/classes/:classId/teams`, `PATCH|DELETE /api/classes/:classId/teams/:team`
- `POST /api/classes/:classId/teams/:team/members`, `PATCH|DELETE /api/classes/:classId/members/:id`

Admin only:
- `POST /api/classes`, `PATCH|DELETE /api/classes/:classId`, `POST /api/classes/:classId/seed`
- `GET|POST /api/users`, `PATCH|DELETE /api/users/:id`, `POST /api/users/:id/reset`

## Vercel Deployment

1. Create a Vercel project and connect this repository.
2. Add environment variable in Vercel:

```text
MONGODB_URI, JWT_SECRET (optional: ALLOWED_EMAIL_DOMAIN)
```

3. Deploy the project.

## Notes

- Do not commit your real `.env` file.
- `node_modules` is not tracked in Git.
- The project is meant to be cloned and installed fresh with `npm install`.

## License

This project is for educational/demo use.
