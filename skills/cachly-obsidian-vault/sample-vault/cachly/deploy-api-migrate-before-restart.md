---
cachly_id: 00000000-0000-0000-0000-000000000001
topic: deploy:api
outcome: success
severity: major
tags: [deploy, database]
date: 2026-11-20
---

# deploy:api

## What worked

API NEEDS `npm run migrate` BEFORE RESTART, else the 500s start after 30 s.

## What failed

Restarting first and migrating afterwards: requests hit missing columns.

## Commands

- `npm run migrate`

## Files

- `api/src/db/migrations/`

Own notes: [[Deploy checklist]] (lives outside `cachly/`, never overwritten)
