# BrightPath — Tuition Management

A tuition centre management web app that tracks schedules, assigns tutors to students, and
manages booking sessions. Built with a calm blue–green–purple theme.

## Features

- 📅 **Weekly schedule** — visual timetable of all sessions
- 👥 **Tutor assignments** — assign tutors to students in one click
- 📖 **Bookings** — create, edit, confirm and cancel sessions
- 🔐 **Role-based access (RBAC)** — separate views for **Admin**, **Tutor** and **Student**
- ☁️ **Firebase backend** — Authentication (email/password + Google) and Cloud Firestore

## Tech stack

| Layer | Technology |
|-------|-----------|
| Frontend | HTML, CSS, vanilla JavaScript (no framework) |
| Backend | Firebase — Cloud Firestore (database) + Firebase Auth |
| Security | Firestore Security Rules (`firestore.rules`) |

## Running locally

Firebase Auth requires `http://localhost` (it does not work from `file://`), so serve the
folder with any static server:

```bash
python3 -m http.server 5500
```

Then open <http://localhost:5500>.

## Firebase setup

1. In the [Firebase Console](https://console.firebase.google.com/), enable **Email/Password**
   and **Google** sign-in under Authentication.
2. Create a **Cloud Firestore** database.
3. Publish the rules in [`firestore.rules`](firestore.rules) (Firestore → Rules → Publish).

Emails listed in `ADMIN_EMAILS` (in `firebase-config.js`) are granted the **admin** role
automatically on first sign-in. Everyone else chooses Student or Tutor at signup.

## Roles

| Role | Access |
|------|--------|
| **Admin** | Full control — manage tutors, students, sessions, and user roles |
| **Tutor** | Their own sessions and assigned students |
| **Student** | Their own schedule, bookings and assigned tutor |

> **Note on the API key:** the Firebase `apiKey` in `firebase-config.js` is a public
> identifier, not a secret — Firebase apps are secured by Firestore Rules, not by hiding the
> key. It is safe to commit.
