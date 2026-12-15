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
- Google sign-in restricted to emails the admin registers (remove the email and access is revoked immediately)
- Roles: **admin** (everything), **class rep** (edit only their own classes), **member** (view only)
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

- Anyone can **view** a class's tracker.
- Editing needs sign-in with a registered `@psgtech.ac.in` (configurable) Google account.
- **Admin** (`ADMIN_EMAILS` are permanent admins): add / remove users, nominate reps per class, create / rename / delete classes, seed data.
- **Class rep**: toggle submissions, add / delete weeks, edit guide, add / edit / remove teams and members, only for the classes they were nominated for.
- Every request re-checks the registered-users list, so removing a user cuts access at once.

## Google sign-in setup

1. Google Cloud Console > APIs & Services > Credentials > *Create credentials* > **OAuth client ID** > Web application.
2. Add **Authorized JavaScript origins**: your Vercel URL(s) (production and the preview URL), and `http://localhost:3001` for local work.
3. Put the client ID in `GOOGLE_CLIENT_ID`, plus `JWT_SECRET` and `ADMIN_EMAILS` (see `.env.example`), in `.env` locally and in the Vercel project's environment variables.

## Multiple classes

On first start the API creates **IT G1** and **IT G2** and attaches any existing students (from before multi-class support) to the first one. Admins can rename classes or add new ones (for example next year's batch) from the **Classes** button.

## API Endpoints

Public: `GET /api/health`, `GET /api/classes`, `GET /api/classes/:classId/data`, `GET /api/auth/config`

Auth: `POST /api/auth/google`, `GET /api/auth/me`

Class rep or admin (for `:classId`):
- `POST /api/classes/:classId/teams/toggle`
- `POST /api/classes/:classId/weeks/add`, `DELETE /api/classes/:classId/weeks/:week`
- `POST /api/classes/:classId/teams`, `PATCH|DELETE /api/classes/:classId/teams/:team`
- `POST /api/classes/:classId/teams/:team/members`, `PATCH|DELETE /api/classes/:classId/members/:id`

Admin only:
- `POST /api/classes`, `PATCH|DELETE /api/classes/:classId`, `POST /api/classes/:classId/seed`
- `GET|POST /api/users`, `PATCH|DELETE /api/users/:id`

## Vercel Deployment

1. Create a Vercel project and connect this repository.
2. Add environment variable in Vercel:

```text
MONGODB_URI, GOOGLE_CLIENT_ID, JWT_SECRET, ADMIN_EMAILS, ALLOWED_EMAIL_DOMAIN
```

3. Deploy the project.

## Notes

- Do not commit your real `.env` file.
- `node_modules` is not tracked in Git.
- The project is meant to be cloned and installed fresh with `npm install`.

## License

This project is for educational/demo use.
