import { app } from "./firebase-config.js";
import {
  getFunctions,
  httpsCallable,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-functions.js";
import { mountPortal } from "./service-view.js";

import { dispatchWhatsAppDeliveries } from "./whatsapp-worker.js";

export function initServices() {
  const call = httpsCallable(getFunctions(app, "us-central1"), "schoolServices");
  mountPortal(
    document.querySelector("#serviceCenter"),
    async (payload) => (await call(payload)).data,
    dispatchWhatsAppDeliveries,
  );
}
