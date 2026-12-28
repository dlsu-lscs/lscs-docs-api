---
title: Sample Release Manual
label: Release
order: 3
description: A made-up manual with diagrams.
version: '1.0.0'
---

This manual is made up, so its rules aren't real.

## Steps

```mermaid
flowchart LR
  A["WRITE"] --> B["TEST<br/>Unit and browser"] --> C["REVIEW"] --> D["MERGE"] --> E["DEPLOY"] --> F["CHECK<br/>Errors and speed"] --> G["ANNOUNCE"]
```

## Rollback

Go back to the last working version first, and look for the cause after.

```mermaid
flowchart TB
  A["DEPLOYED"] --> B{"WORKING?"}
  B -->|YES| C["DONE"]
  B -->|NO| D["ROLL BACK"]
```
