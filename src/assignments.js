// Pure logic for assignments: no DOM and no storage, so it can be unit-tested with Node.

import { formatNumber, t, tCount } from "./i18n.js?v=6dd264b0";
import { withTimerStopped } from "./timer.js?v=6dd264b0";

// Sizes, most important first: ties in due time and busy calendar days follow this order.
export const PRIORITIES = ["big", "regular", "small"];
// Names in the chosen language (src/i18n.js), read each time they're used, so a language change shows everywhere.
export const PRIORITY_LABELS = translatedNames(PRIORITIES, "size");
export const DEFAULT_DUE_TIME = "23:59";

// Assignment types, each with its own color. "" means no type. The form also offers AUTO_TYPE.
export const TYPES = ["exam", "quiz", "mp", "lab", "homework", "reading"];
export const TYPE_LABELS = translatedNames(TYPES, "type");
export const AUTO_TYPE = "auto";

/** { key: name } where each name is looked up in the chosen language when read, e.g. TYPE_LABELS.exam. */
function translatedNames(keys, prefix) {
  const names = {};
  for (const key of keys) {
    Object.defineProperty(names, key, { get: () => t(`${prefix}.${key}`), enumerable: true });
  }
  return names;
}

// Checked in order, so "Midterm quiz review" counts as an exam. Each matches whole words only.
const TYPE_PATTERNS = [
  ["exam", /\b(exams?|midterms?|final exam)\b/i],
  ["quiz", /\b(quiz|quizzes)\b/i],
  ["mp", /\b(mp\s*\d+|machine problem)/i],
  ["lab", /\blabs?\b/i],
  ["homework", /\b(homework|hw\s*\d*|problem sets?|psets?)\b/i],
  ["reading", /\breadings?\b/i],
];

/** A type guessed from the title, e.g. "MP3: Checkpoint 1" is "mp"; "" when nothing matches. */
export function guessType(title) {
  return TYPE_PATTERNS.find(([, pattern]) => pattern.test(title))?.[0] ?? "";
}

// Where an assignment is done and handed in, since CS 124 work alone is spread over several sites. "" means not said.
export const PLATFORMS = ["prairielearn", "canvas", "gradescope", "cs124"];
export const PLATFORM_LABELS = { prairielearn: "PrairieLearn", canvas: "Canvas", gradescope: "Gradescope", cs124: "cs124.org" };

/** Where it's done; Canvas imports count as Canvas, including ones imported before this existed. */
export function assignmentPlatform(assignment) {
  return assignment.platform || (assignment.canvasUid ? "canvas" : "");
}

/** The assignment's type; ones saved before types existed get one guessed from their title. */
/**
 * Whether an assignment uses any of the form's More options (a type other than the title's guess, where it's done, an
 * estimate, a weight, a repeat or steps), so Edit and Copy open them instead of hiding something it has.
 */
export function usesMoreOptions(assignment) {
  const typeChosen = Boolean(assignment.type) && assignment.type !== guessType(assignment.title);
  return typeChosen || Boolean(assignment.platform) || Boolean(assignment.hours) || Boolean(assignment.weight) || Boolean(assignment.seriesId) || (assignment.steps?.length ?? 0) > 0;
}

export function assignmentType(assignment) {
  return assignment.type ?? guessType(assignment.title);
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;
const MAX_TITLE_LENGTH = 200;
const MAX_NOTES_LENGTH = 5000;
// Steps inside an assignment, like an MP's checkpoints: enough for real work, short enough to stay a checklist.
const MAX_STEPS = 20;
const MAX_STEP_LENGTH = 200;
// Time estimates, in hours: from a quarter hour up to a week of full-time work.
const MIN_HOURS = 0.25;
// Grade weights, as a percent of the course grade (optional).
const MIN_WEIGHT = 0.5;
const MAX_WEIGHT = 100;
const MAX_HOURS = 40;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Checks raw form input and turns it into clean assignment fields.
 * Returns { ok: true, fields } or { ok: false, errors }, where errors maps a field name to a message.
 */
export function validateAssignmentInput(input) {
  const title = (input.title ?? "").trim();
  const course = (input.course ?? "").trim();
  const dueDate = (input.dueDate ?? "").trim();
  const dueTime = (input.dueTime ?? "").trim() || DEFAULT_DUE_TIME;
  const priority = input.priority ?? "big";
  const notes = (input.notes ?? "").trim();
  const chosenType = input.type ?? AUTO_TYPE;
  // The estimate is optional: empty means "no estimate", stored as null.
  const hoursText = String(input.hours ?? "").trim();
  const hours = hoursText === "" ? null : Number(hoursText);
  const steps = readSteps(input.steps);
  const platform = input.platform ?? "";
  // Worth is optional too: empty means no weight, stored as null.
  const weightText = String(input.weight ?? "").trim();
  const weight = weightText === "" ? null : Number(weightText);
  const errors = {};

  if (title === "") {
    errors.title = t("err.title_empty");
  } else if (title.length > MAX_TITLE_LENGTH) {
    errors.title = t("err.title_long", { n: MAX_TITLE_LENGTH });
  }
  if (!DATE_PATTERN.test(dueDate) || Number.isNaN(toDueDate(dueDate, DEFAULT_DUE_TIME).getTime())) {
    errors.dueDate = t("err.date");
  }
  if (!TIME_PATTERN.test(dueTime)) {
    errors.dueTime = t("err.time");
  }
  if (!PRIORITIES.includes(priority)) {
    errors.priority = t("err.priority");
  }
  if (notes.length > MAX_NOTES_LENGTH) {
    errors.notes = t("err.notes_long", { n: MAX_NOTES_LENGTH });
  }
  if (chosenType !== AUTO_TYPE && chosenType !== "" && !TYPES.includes(chosenType)) {
    errors.type = t("err.type");
  }
  if (hours !== null && !(hours >= MIN_HOURS && hours <= MAX_HOURS)) {
    errors.hours = t("err.hours", { min: MIN_HOURS, max: MAX_HOURS });
  }
  if (weight !== null && !(weight >= MIN_WEIGHT && weight <= MAX_WEIGHT)) {
    errors.weight = t("err.weight");
  }
  if (platform !== "" && !PLATFORMS.includes(platform)) {
    errors.platform = t("err.platform");
  }
  if (steps.length > MAX_STEPS) {
    errors.steps = t("err.steps_many", { n: MAX_STEPS });
  } else if (steps.some((step) => step.text.length > MAX_STEP_LENGTH)) {
    errors.steps = t("err.step_long", { n: MAX_STEP_LENGTH });
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  // "Guess from title" is saved as the guess, so renaming the assignment later doesn't change its type.
  const type = chosenType === AUTO_TYPE ? guessType(title) : chosenType;
  return { ok: true, fields: { title, course, dueDate, dueTime, priority, notes, type, hours, steps, platform, weight } };
}

/**
 * Steps as [{ text, done }], from the form's text (one step per line, all unticked) or from a saved list.
 * Blank lines are dropped.
 */
function readSteps(steps) {
  let list = [];
  if (typeof steps === "string") {
    list = steps.split("\n").map((line) => ({ text: line.trim(), done: false }));
  } else if (Array.isArray(steps)) {
    list = steps.map((step) => ({ text: String(step?.text ?? "").trim(), done: step?.done === true }));
  }
  return list.filter((step) => step.text !== "");
}

/**
 * After editing the steps, keeps the ticks of the ones that are still there: a step whose text is unchanged
 * stays ticked, while new or reworded steps start unticked.
 */
export function keepStepTicks(previousSteps = [], steps) {
  const ticked = previousSteps.filter((step) => step.done).map((step) => step.text);
  return steps.map((step) => {
    const index = ticked.indexOf(step.text);
    if (index === -1) {
      return step;
    }
    ticked.splice(index, 1);
    return { ...step, done: true };
  });
}

/** A new list where step `index` of the assignment with this id is ticked or unticked. */
export function toggleStep(assignments, id, index) {
  return assignments.map((a) =>
    a.id === id ? { ...a, steps: a.steps.map((step, i) => (i === index ? { ...step, done: !step.done } : step)) } : a,
  );
}

/** { done, total } for an assignment's steps, or null if it has none. */
export function stepProgress(assignment) {
  const steps = assignment.steps ?? [];
  return steps.length === 0 ? null : { done: steps.filter((step) => step.done).length, total: steps.length };
}

/** Builds a new assignment from validated fields. */
export function createAssignment(fields, { id = crypto.randomUUID(), now = new Date() } = {}) {
  return { id, ...fields, done: false, createdAt: now.toISOString() };
}

/** A new list where the assignment with this id has `changes` applied, e.g. { done: true }. */
export function updateAssignment(assignments, id, changes) {
  return assignments.map((a) => (a.id === id ? { ...a, ...changes } : a));
}

/**
 * Marks an assignment done or not done. Done records when (doneAt), for the streak and the Finished line in the
 * Weekly review, and stops its timer so the time so far is kept; not done clears doneAt.
 */
export function setDone(assignments, id, done, now = new Date()) {
  return assignments.map((a) => {
    if (a.id !== id) {
      return a;
    }
    const { doneAt, ...rest } = withTimerStopped(a, now);
    return done ? { ...rest, done: true, doneAt: now.toISOString() } : { ...rest, done: false };
  });
}

/** A new list where every assignment whose id is in `ids` (a Set) has `changes` applied, for Select. */
export function changeAssignments(assignments, ids, changes) {
  return assignments.map((a) => (ids.has(a.id) ? { ...a, ...changes } : a));
}

/** A new list without the assignments whose ids are in `ids` (a Set), for Select. */
export function removeAssignmentsById(assignments, ids) {
  return assignments.filter((a) => !ids.has(a.id));
}

/**
 * Marks the unfinished assignments among `ids` done, each with its finish time (finished ones are left alone, so
 * their finish times don't move). Returns { assignments, changed }, changed being how many were marked.
 */
export function markManyDone(assignments, ids, now = new Date()) {
  const toMark = assignments.filter((a) => ids.has(a.id) && !a.done).map((a) => a.id);
  return { assignments: toMark.reduce((list, id) => setDone(list, id, true, now), assignments), changed: toMark.length };
}

/** A new list without the assignment with this id. */
export function removeAssignment(assignments, id) {
  return assignments.filter((a) => a.id !== id);
}

/**
 * Extensions: `after` is the edited assignment, `before` it as it was. Extend… (`extending`) moving the due date
 * keeps the original in originalDueDate and originalDueTime; an already extended assignment keeps its original
 * through later edits; setting the date back to the original removes the extension. An ordinary Edit of an
 * assignment that isn't extended is a correction, so no original is kept.
 */
export function withExtension(before, after, extending = false) {
  const { originalDueDate, originalDueTime, ...rest } = after;
  let original = null;
  if (before.originalDueDate) {
    original = { date: before.originalDueDate, time: before.originalDueTime };
  } else if (extending && (after.dueDate !== before.dueDate || after.dueTime !== before.dueTime)) {
    original = { date: before.dueDate, time: before.dueTime };
  }
  if (!original || after.dueDate === original.date) {
    return rest;
  }
  return { ...rest, originalDueDate: original.date, originalDueTime: original.time };
}

/**
 * Dragging an assignment to another day on the calendar: the due date changes and the time stays. Moving
 * unfinished big or regular work later counts as an extension (the original date is kept, as with Extend…);
 * moving a small reminder, or moving earlier, is a plain move; dropping it back on the original date ends the
 * extension. Returns the moved assignment.
 */
export function rescheduleTo(assignment, date) {
  const extending = !assignment.done && assignment.priority !== "small" && date > assignment.dueDate;
  return withExtension(assignment, { ...assignment, dueDate: date }, extending);
}

/** Extend… is offered on unfinished big and regular work that's overdue or due within a week (small has Tomorrow). */
export function canExtend(assignment, now = new Date()) {
  const weekAhead = now.getTime() + 7 * DAY_MS;
  return !assignment.done && assignment.priority !== "small" && toDueDate(assignment.dueDate, assignment.dueTime).getTime() <= weekAhead;
}

/**
 * Snooze ("Tomorrow"): only for unfinished small reminders due today or earlier, since moving a big
 * assignment would hide a real deadline, and moving one due later to tomorrow would make it sooner.
 */
export function canSnooze(assignment, now = new Date()) {
  return !assignment.done && assignment.priority === "small" && assignment.dueDate <= localDateKey(now);
}

/** Tomorrow's date as "YYYY-MM-DD", the date a snoozed reminder moves to (its time stays the same). */
export function snoozeDate(now = new Date()) {
  return localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
}

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The due moment as a Date, read in the browser's local time zone. */
export function toDueDate(dueDate, dueTime) {
  return new Date(`${dueDate}T${dueTime}`);
}

/** Returns a new array sorted soonest-due first; ties keep big items ahead of small ones. */
export function sortByDue(assignments) {
  return [...assignments].sort((a, b) => {
    const difference = toDueDate(a.dueDate, a.dueTime) - toDueDate(b.dueDate, b.dueTime);
    if (difference !== 0) {
      return difference;
    }
    return PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority);
  });
}

/** Splits assignments into the to-do list and the completed list, each sorted by due date. */
export function groupAssignments(assignments) {
  const sorted = sortByDue(assignments);
  return {
    todo: sorted.filter((a) => !a.done),
    done: sorted.filter((a) => a.done),
  };
}

/**
 * Splits finished work into recent and older, so Completed doesn't grow all semester: older is work due
 * before the day `days` days ago. By due date, since the app doesn't record when work was finished.
 */
export function splitRecentDone(done, now = new Date(), days = 14) {
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  const isOlder = (a) => toDueDate(a.dueDate, "00:00") < cutoff;
  return { recent: done.filter((a) => !isOlder(a)), older: done.filter(isOlder) };
}

/**
 * How many of the list's filters are narrowing it (the same filters as filterAssignments), for the count on the
 * Filters button that folds them away on phones. Showing small reminders is the usual setting, so only hiding them
 * counts.
 */
export function activeFilterCount({ course = "", platform = "", hideSmall = false, hideDone = false, search = "" } = {}) {
  return [course !== "", platform !== "", hideSmall, hideDone, search.trim() !== ""].filter(Boolean).length;
}

/**
 * The assignments that pass the list's filters, used by both the list and the calendar so they agree.
 * course: only that course ("" for all); hideSmall: hide small reminders; hideDone: hide finished work;
 * search: words that must all appear in the title, course or notes (the list only). While searching,
 * finished work that matches is shown even if hideDone is set, since finding old work is what search is for.
 */
export function filterAssignments(assignments, { course = "", platform = "", hideSmall = false, hideDone = false, search = "" } = {}) {
  const words = searchWords(search);
  const searching = words.length > 0;
  return assignments.filter(
    (a) =>
      (course === "" || a.course === course) &&
      (platform === "" || assignmentPlatform(a) === platform) &&
      (!hideSmall || a.priority !== "small") &&
      (searching || !hideDone || !a.done) &&
      words.every((word) => searchableText(a).includes(word)),
  );
}

/**
 * The filters saved in this browser (as JSON), or the usual ones if nothing is saved or it can't be read:
 * { course: "" for all courses, platform: "" for anywhere, showSmall: true, hideDone: false }.
 */
export function parseSavedFilters(text) {
  const defaults = { course: "", platform: "", showSmall: true, hideDone: false };
  try {
    const saved = JSON.parse(text ?? "null");
    return {
      course: typeof saved?.course === "string" ? saved.course : defaults.course,
      platform: PLATFORMS.includes(saved?.platform) ? saved.platform : defaults.platform,
      showSmall: typeof saved?.showSmall === "boolean" ? saved.showSmall : defaults.showSmall,
      hideDone: typeof saved?.hideDone === "boolean" ? saved.hideDone : defaults.hideDone,
    };
  } catch {
    return defaults;
  }
}

/** The separate words of a search, in lowercase, so "MP  Slides" looks for "mp" and "slides". */
export function searchWords(search) {
  return search.toLowerCase().split(/\s+/).filter((word) => word !== "");
}

function searchableText(assignment) {
  return `${assignment.title} ${assignment.course ?? ""} ${assignment.notes ?? ""}`.toLowerCase();
}

/**
 * Unfinished assignments that are overdue or due within the next `hours`, soonest first: the
 * "Due soon" reminder. Every size counts, and the list's filters don't apply, so nothing urgent hides.
 */
export function dueSoon(assignments, now = new Date(), hours = 24) {
  const cutoff = now.getTime() + hours * 60 * 60 * 1000;
  return sortByDue(assignments.filter((a) => !a.done && toDueDate(a.dueDate, a.dueTime).getTime() <= cutoff));
}

/** "~3 h", "~1.5 h", or "~30 min" for under an hour. */
export function formatHours(hours) {
  return hours < 1 ? t("hours.min", { n: formatNumber(Math.round(hours * 60)) }) : t("hours.h", { n: formatNumber(Math.round(hours * 10) / 10) });
}

/** "9 h" or "30 min", without the "~", for sentences that already say "about". */
export function formatHoursPlain(hours) {
  return hours < 1 ? t("hours.min_plain", { n: formatNumber(Math.round(hours * 60)) }) : t("hours.h_plain", { n: formatNumber(Math.round(hours * 10) / 10) });
}

/** Total estimated hours of the unfinished assignments given (those without an estimate count as 0). */
export function totalHours(assignments) {
  return assignments.reduce((sum, a) => sum + (!a.done && a.hours ? a.hours : 0), 0);
}

/**
 * The other unfinished work due on `dueDate`, for the busy-day line under the form's due date, leaving out
 * `exceptId` (the assignment being edited). Returns { titles, count, hours } with big work first, then by due time,
 * or null when nothing else is due that day. Hours count only the work that has an estimate.
 */
export function dayLoad(assignments, dueDate, exceptId = null) {
  const due = assignments
    .filter((a) => !a.done && a.dueDate === dueDate && a.id !== exceptId)
    .sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || (a.dueTime ?? "").localeCompare(b.dueTime ?? ""));
  if (due.length === 0) {
    return null;
  }
  return { titles: due.map((a) => a.title), count: due.length, hours: totalHours(due) };
}

/**
 * The workload for the next `days` days: unfinished assignments that are overdue or due by then.
 * Returns { count, hours, unestimated, busiest }, where busiest is { dueDate, hours } for the day
 * with the most estimated hours (null if nothing has an estimate). Every assignment counts,
 * whatever the filters, like the Due soon reminder.
 */
export function workload(assignments, now = new Date(), days = 7) {
  const cutoff = now.getTime() + days * DAY_MS;
  const upcoming = assignments.filter((a) => !a.done && toDueDate(a.dueDate, a.dueTime).getTime() <= cutoff);
  const hoursByDay = new Map();
  for (const a of upcoming.filter((a) => a.hours)) {
    hoursByDay.set(a.dueDate, (hoursByDay.get(a.dueDate) ?? 0) + a.hours);
  }
  let busiest = null;
  for (const [dueDate, hours] of [...hoursByDay].sort(([a], [b]) => a.localeCompare(b))) {
    if (!busiest || hours > busiest.hours) {
      busiest = { dueDate, hours };
    }
  }
  return {
    count: upcoming.length,
    hours: totalHours(upcoming),
    unestimated: upcoming.filter((a) => !a.hours).length,
    busiest,
  };
}

/** Every course name used in the list, sorted, without blanks or repeats. */
export function courseNames(assignments) {
  return [...new Set(assignments.map((a) => a.course).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * A short, human description of how far away a due date is, e.g. "due in 3 days" or "overdue by 2 hours".
 * `urgency` is "overdue", "soon" (within 48 hours) or "later", for styling.
 */
export function describeDue(assignment, now = new Date()) {
  const remaining = toDueDate(assignment.dueDate, assignment.dueTime) - now;
  const urgency = remaining < 0 ? "overdue" : remaining <= 2 * DAY ? "soon" : "later";
  const amount = formatDuration(Math.abs(remaining));
  const text = t(remaining < 0 ? "due.overdue" : "due.in", { amount });
  return { text, urgency };
}

function formatDuration(milliseconds) {
  if (milliseconds < HOUR) {
    return tCount("unit.minute", Math.max(1, Math.round(milliseconds / MINUTE)));
  }
  if (milliseconds < DAY) {
    return tCount("unit.hour", Math.round(milliseconds / HOUR));
  }
  return tCount("unit.day", Math.round(milliseconds / DAY));
}

