// The note above the list on an iPhone's browser while signed out: the list may be deleted after 7 days unopened, so
// add the app to the Home Screen or sign in (see src/storageNote.js). Got it hides it on this device.

import { render } from "../main.js?v=db222d8e";
import { isAppleMobile, needsStorageNote } from "../storageNote.js?v=db222d8e";
import { isSignedIn } from "./account.js?v=db222d8e";
import { elements } from "./dom.js?v=db222d8e";
import { loadText, saveChoice, state } from "./store.js?v=db222d8e";

const DISMISSED_KEY = "homework-tracker.storageNoteSeen";

const note = document.getElementById("storage-note");

export function startStorageNote() {
  document.getElementById("storage-note-dismiss").addEventListener("click", () => {
    saveChoice(DISMISSED_KEY, "yes");
    render();
    // The button is gone, so give keyboard focus a place in the list.
    elements.listHeading.focus({ preventScroll: true });
  });
}

export function renderStorageNote() {
  note.hidden = !needsStorageNote({
    appleMobile: isAppleMobile(navigator),
    homeScreenApp: navigator.standalone === true || matchMedia("(display-mode: standalone)").matches,
    signedIn: isSignedIn(),
    hasAssignments: state.assignments.length > 0,
    dismissed: loadText(DISMISSED_KEY) === "yes",
  });
}
