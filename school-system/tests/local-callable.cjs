// Local HTTP adapter for the exported Firebase callable; Auth, Firestore and Storage use the Firebase emulators.
const http = require("node:http");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const backend = createRequire(resolve(__dirname, "../portal-backend/index.js"));
const express = backend("express");
if (
  !process.env.FIRESTORE_EMULATOR_HOST ||
  !process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  !process.env.FIREBASE_STORAGE_EMULATOR_HOST
)
  throw Error("Start all three local emulators.");
process.env.AI_PER_MINUTE = "35"; // allow the regression suite to exercise all roles in one minute
process.env.GCLOUD_PROJECT = "demo-school-services";
process.env.PORTAL_WHATSAPP_ENABLED = "true";
process.env.PORTAL_PRIVATE_BUCKET = "demo-school-services.appspot.com";
process.env.FIREBASE_CONFIG = JSON.stringify({
  projectId: "demo-school-services",
  storageBucket: process.env.PORTAL_PRIVATE_BUCKET,
});
const app = express();
app.use(express.json({ limit: "5mb" }));
app.all("/demo-school-services/us-central1/schoolServices", backend("./index.js").schoolServices);
app.all("/demo-school-services/us-central1/schoolAssistant", backend("./index.js").schoolAssistant);
app.all("/demo-school-services/us-central1/schoolAcademics", backend("./index.js").schoolAcademics);
http.createServer(app).listen(5003, "127.0.0.1");
