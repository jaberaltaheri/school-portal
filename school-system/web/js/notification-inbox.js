import { db } from "./firebase-config.js";
import {
  collection,
  query,
  where,
  getDocs,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

// Each query describes an audience allowed by firestore.rules. Merge overlapping audiences by document ID.
export async function loadInbox(role, uid, students) {
  const source = collection(db, "notifications");
  const filters = [
    [
      where("audienceType", "in", [
        "all",
        "all_both",
        role === "parent" ? "all_parents" : "all_students",
        "class",
        "section",
      ]),
    ],
  ];
  if (role === "student")
    filters.push([where("audienceType", "==", "service_owner"), where("serviceOwner", "==", uid)]);
  if (role === "parent") filters.push([where("targetParentIds", "array-contains", uid)]);
  for (const student of students) {
    if (role === "parent")
      filters.push([where("academicParentUid", "==", uid), where("childRef", "==", student.id)]);
    if (role === "parent")
      filters.push([
        where("audienceType", "==", "service_owner"),
        where("serviceOwner", "==", uid),
        where("serviceStudent", "==", student.id),
      ]);
    filters.push([where("targetStudentId", "==", student.id)]);
    if (role === "parent")
      filters.push([
        where("audienceType", "in", ["student", "student_and_parent"]),
        where("recipientIds", "array-contains", student.id),
      ]);
    else filters.push([where("recipientIds", "array-contains", student.id)]);
  }
  const results = await Promise.allSettled(filters.map((f) => getDocs(query(source, ...f))));
  const inbox = new Map();
  for (const result of results)
    if (result.status === "fulfilled")
      for (const d of result.value.docs) inbox.set(d.id, { id: d.id, ...d.data() });
  if (results.every((r) => r.status === "rejected")) throw results[0].reason;
  return [...inbox.values()];
}
