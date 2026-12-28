---
title: Sample Backend Manual
label: Backend
order: 2
description: A made-up manual with headings, a table, and code.
version: '1.0.0'
edition: Sample edition
owner: Sample role
---

This manual is made up, so its rules aren't real.

## Data

Give every table a primary key. **Keep names short.**

### Backups

Test a restore before you need one. See [releases](./release.md#rollback).

| Copy    | Where it is kept | How long it is kept | Who checks that it works        |
| ------- | ---------------- | ------------------- | ------------------------------- |
| Daily   | Another server   | One week            | The person on duty that week    |
| Monthly | Another provider | One year            | The person who runs the release |

## Errors

Return the same shape for every error.

```json
{
  "title": "We couldn’t find that.",
  "status": 404,
  "requestId": "00000000-0000-0000-0000-000000000000"
}
```

- [ ] The message says what to do next
- [ ] Nothing private is in it
