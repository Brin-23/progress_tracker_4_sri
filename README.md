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

## Tech Stack

- Frontend: HTML, CSS, JavaScript
- Backend: Node.js, Express
- Database: MongoDB Atlas via Mongoose
- Deployment: Vercel

## Project Structure

```text
progress-report/
├── api/
│   └── index.js
├── models/
│   └── Student.js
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

The API will run on:

```text
http://localhost:3001/api/health
```

## API Endpoints

- `GET /api/health` – health check
- `GET /api/data` – fetch all student/team data and weeks
- `GET /api/teams` – fetch raw team records
- `GET /api/weeks` – fetch tracked week numbers
- `POST /api/teams/toggle` – toggle a team’s submission status for a week
- `POST /api/weeks/add` – add a new week to all students
- `DELETE /api/weeks/:week` – delete a week from all students
- `POST /api/seed` – seed the complete roster data into MongoDB

## Vercel Deployment

1. Create a Vercel project and connect this repository.
2. Add environment variable in Vercel:

```text
Name: MONGODB_URI
Value: mongodb+srv://username:password@cluster.mongodb.net/project-tracker
```

3. Deploy the project.

## Notes

- Do not commit your real `.env` file.
- `node_modules` is not tracked in Git.
- The project is meant to be cloned and installed fresh with `npm install`.

## License

This project is for educational/demo use.
