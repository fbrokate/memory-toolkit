---
title: "Watering Schedule"
category: "spec"
status: "active"
summary: "When a bed is watered, given soil moisture and the next six hours of forecast."
schemaVersion: 1
owner: "irrigation"
---

# Watering Schedule

A bed is watered when its soil is dry and no rain is expected in six hours. The
rule lives in `src/schedule.js`; readings come from the store chosen in
[the storage decision](../decisions/reading-storage.md).
