# My Reminder Hub

A lightweight, zero-build, installable Progressive Web App (PWA) for tracking daily routines and long-running projects — backed up and synced across devices via a **private GitHub repository**.

No personal tasks or secrets are stored in this repository. All your data stays in your own private GitHub backup repo and syncs directly from your browser via the GitHub REST API.

## Features

- **Daily Routines & Projects**: Track daily check-ins with automatic streak counters, and manage projects with subtasks or manual progress sliders.
- **2-Way GitHub Cloud Sync**: Conflict-free merge across devices using `updatedAt` timestamps, daily completion unions, and deletion tombstones.
- **Versioned Backups**: Every sync creates a commit in your private data repository. Browse and restore any snapshot from the built-in Backup History viewer.
- **Offline-First PWA**: Install on iOS, Android, or desktop ("Add to Home Screen") and keep working offline via Service Worker caching.
- **Browser Notifications**: Optional daily reminder notifications at your chosen `HH:MM` times.
- **Import / Export JSON**: Portable local backup and restore at any time.
- **Dark & Light Themes**: Crisp, responsive mobile-first design.

## Setup & Connecting Your Private Backup Repo

1. Create a **private** GitHub repository (for example, `my-reminder-hub-data`).
2. Create a **Fine-Grained Personal Access Token**:
   - Open [GitHub → Fine-grained tokens](https://github.com/settings/personal-access-tokens/new)
   - Under **Repository access**, select **Only select repositories** and choose your private backup repo.
   - Under **Permissions → Repository permissions**, set **Contents** to **Read and write**.
   - Generate and copy the token.
3. Open **My Reminder Hub** (you can append `?owner=YOUR_USERNAME&repo=YOUR_DATA_REPO` to pre-fill the repo fields), click **Connect GitHub**, paste your token, and click **Test & Connect**.

> **Security Note:** Your token is stored only in your browser's `localStorage` and is sent exclusively to `api.github.com`. Never share or commit your token.
